"""Per-student optional Google Drive backup (`drive.file` scope only).

Mounted at `/api/v1/drive`.
Requires `GOOGLE_DRIVE_CLIENT_ID` and `GOOGLE_DRIVE_CLIENT_SECRET` in backend env
(and Google OAuth redirect URI pointing to `/api/v1/drive/callback`).
Never stores plaintext refresh tokens — encrypts with Fernet derived from SECRET_KEY.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import time
import urllib.parse
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import RedirectResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.core.config import settings
from app.core.mains_v2.models import MainsAssignment, MainsSubmissionPage
from app.core.mains_v2.tiered_storage import (
    _gdrive_find_or_create_folder,
    _safe_name,
    fetch_page_image,
)
from app.db.session import get_db
from app.models.domain import User

logger = logging.getLogger(__name__)
router = APIRouter()

_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file openid email"
_BACKUP_ROOT_FOLDER = "UPSC_Command_Backups"


def _client_id() -> str:
    return (os.getenv("GOOGLE_DRIVE_CLIENT_ID") or "").strip()


def _client_secret() -> str:
    return (os.getenv("GOOGLE_DRIVE_CLIENT_SECRET") or "").strip()


def _backend_base_url() -> str:
    explicit = (os.getenv("BACKEND_PUBLIC_URL") or "").strip().rstrip("/")
    if explicit:
        return explicit
    return "https://upsc-command-backend.vercel.app"


def _redirect_uri() -> str:
    return (os.getenv("GOOGLE_DRIVE_REDIRECT_URI") or f"{_backend_base_url()}/api/v1/drive/callback").strip()


def _oauth_configured() -> bool:
    return bool(_client_id() and _client_secret())


def _fernet() -> Fernet:
    digest = hashlib.sha256((settings.SECRET_KEY or "dev-fallback-secret").encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _encrypt_token(raw: str) -> str:
    return _fernet().encrypt(raw.encode("utf-8")).decode("utf-8")


def _decrypt_token(enc: str) -> str:
    return _fernet().decrypt(enc.encode("utf-8")).decode("utf-8")


def _sign_state(user_id: int) -> str:
    ts = int(time.time())
    payload = f"{user_id}:{ts}"
    sig = hmac.new(
        (settings.SECRET_KEY or "dev-fallback-secret").encode("utf-8"),
        payload.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:32]
    return base64.urlsafe_b64encode(f"{payload}:{sig}".encode("utf-8")).decode("utf-8")


def _verify_state(state: str, max_age_sec: int = 900) -> int:
    try:
        decoded = base64.urlsafe_b64decode(state.encode("utf-8")).decode("utf-8")
        uid_s, ts_s, sig = decoded.split(":", 2)
        payload = f"{uid_s}:{ts_s}"
        expected = hmac.new(
            (settings.SECRET_KEY or "dev-fallback-secret").encode("utf-8"),
            payload.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()[:32]
        if not hmac.compare_digest(sig, expected):
            raise ValueError("bad signature")
        if int(time.time()) - int(ts_s) > max_age_sec:
            raise ValueError("expired")
        return int(uid_s)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid or expired Google Drive OAuth state.")


def _refresh_access_token(refresh_token: str) -> str:
    with httpx.Client(timeout=20.0) as client:
        resp = client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "client_id": _client_id(),
                "client_secret": _client_secret(),
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            },
        )
    if resp.status_code != 200:
        logger.warning("Student Drive token refresh failed HTTP %s", resp.status_code)
        raise HTTPException(status_code=502, detail="Could not refresh Google Drive access. Please reconnect.")
    tok = resp.json().get("access_token")
    if not tok:
        raise HTTPException(status_code=502, detail="Google Drive did not return an access token.")
    return str(tok)


@router.get("/status")
def get_drive_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    row = db.execute(
        text("""
            SELECT google_email, drive_folder_id, last_backup_at, backed_up_count,
                   (refresh_token_encrypted IS NOT NULL AND refresh_token_encrypted <> '') AS has_token
            FROM public.student_drive_connections
            WHERE user_id = :uid
        """),
        {"uid": current_user.id},
    ).fetchone()
    return {
        "oauthConfigured": _oauth_configured(),
        "connected": bool(row and row.has_token),
        "googleEmail": row.google_email if row else None,
        "folderId": row.drive_folder_id if row else None,
        "lastBackupAt": row.last_backup_at.isoformat() if (row and row.last_backup_at) else None,
        "backedUpCount": int(row.backed_up_count or 0) if row else 0,
        "scope": "drive.file (only files created by UPSC Command)",
    }


@router.get("/connect-url")
def get_drive_connect_url(
    current_user: User = Depends(get_current_user),
):
    if not _oauth_configured():
        raise HTTPException(
            status_code=503,
            detail="Personal Google Drive backup is not enabled yet. Admin needs to add GOOGLE_DRIVE_CLIENT_ID and GOOGLE_DRIVE_CLIENT_SECRET.",
        )
    params = {
        "client_id": _client_id(),
        "redirect_uri": _redirect_uri(),
        "response_type": "code",
        "scope": _DRIVE_SCOPE,
        "access_type": "offline",
        "prompt": "consent",
        "state": _sign_state(current_user.id),
    }
    return {
        "url": f"https://accounts.google.com/o/oauth2/v2/auth?{urllib.parse.urlencode(params)}",
        "redirectUri": _redirect_uri(),
    }


@router.get("/callback")
def drive_oauth_callback(
    code: Optional[str] = Query(default=None),
    state: Optional[str] = Query(default=None),
    error: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    front_base = settings.FRONTEND_BASE_URL.rstrip("/")
    if error or not code or not state:
        return RedirectResponse(url=f"{front_base}/partner?drive=cancelled", status_code=302)
    if not _oauth_configured():
        return RedirectResponse(url=f"{front_base}/partner?drive=unconfigured", status_code=302)

    user_id = _verify_state(state)
    with httpx.Client(timeout=20.0) as client:
        tok_resp = client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": _client_id(),
                "client_secret": _client_secret(),
                "redirect_uri": _redirect_uri(),
                "grant_type": "authorization_code",
            },
        )
    if tok_resp.status_code != 200:
        logger.warning("Drive OAuth code exchange failed HTTP %s", tok_resp.status_code)
        return RedirectResponse(url=f"{front_base}/partner?drive=error", status_code=302)

    tok_json = tok_resp.json()
    refresh_token = tok_json.get("refresh_token")
    access_token = tok_json.get("access_token")
    google_email = None
    if access_token:
        try:
            with httpx.Client(timeout=15.0) as client:
                uinfo = client.get(
                    "https://www.googleapis.com/oauth2/v2/userinfo",
                    headers={"Authorization": f"Bearer {access_token}"},
                )
            if uinfo.status_code == 200:
                google_email = uinfo.json().get("email")
        except Exception:
            pass

    if not refresh_token:
        return RedirectResponse(url=f"{front_base}/partner?drive=no_refresh_token", status_code=302)

    enc = _encrypt_token(str(refresh_token))
    db.execute(
        text("""
            INSERT INTO public.student_drive_connections
                (user_id, google_email, refresh_token_encrypted, created_at, updated_at)
            VALUES
                (:uid, :email, :enc, NOW(), NOW())
            ON CONFLICT (user_id) DO UPDATE SET
                google_email = COALESCE(EXCLUDED.google_email, public.student_drive_connections.google_email),
                refresh_token_encrypted = EXCLUDED.refresh_token_encrypted,
                updated_at = NOW()
        """),
        {"uid": user_id, "email": google_email, "enc": enc},
    )
    db.commit()
    return RedirectResponse(url=f"{front_base}/partner?drive=connected", status_code=302)


@router.post("/disconnect")
def disconnect_drive(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db.execute(text("DELETE FROM public.student_drive_connections WHERE user_id = :uid"), {"uid": current_user.id})
    db.commit()
    return {"disconnected": True}


@router.post("/backup-now")
def backup_student_pages_to_drive(
    limit: int = Query(default=10, ge=1, le=25),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Copy up to `limit` of the signed-in student's Mains answer images into their own Google Drive."""
    if not _oauth_configured():
        raise HTTPException(
            status_code=503,
            detail="Personal Google Drive backup is not enabled yet. Admin needs to add Google Drive OAuth credentials.",
        )

    conn = db.execute(
        text("SELECT drive_folder_id, refresh_token_encrypted, backed_up_count FROM public.student_drive_connections WHERE user_id = :uid"),
        {"uid": current_user.id},
    ).fetchone()
    if not conn or not conn.refresh_token_encrypted:
        raise HTTPException(status_code=400, detail="Connect your Google Drive first.")

    try:
        refresh_token = _decrypt_token(conn.refresh_token_encrypted)
    except InvalidToken:
        raise HTTPException(status_code=400, detail="Stored Google Drive token could not be read. Please reconnect.")

    access_token = _refresh_access_token(refresh_token)
    pages = (
        db.query(MainsSubmissionPage)
        .filter(MainsSubmissionPage.student_id == current_user.id)
        .order_by(MainsSubmissionPage.uploaded_at.desc())
        .limit(limit)
        .all()
    )
    if not pages:
        return {"uploaded": 0, "skipped": 0, "message": "No Mains answer pages found to back up yet."}

    uploaded = 0
    failed = 0
    with httpx.Client(timeout=60.0) as client:
        root_id = conn.drive_folder_id or _gdrive_find_or_create_folder(client, access_token, _BACKUP_ROOT_FOLDER, None)
        for p in pages:
            try:
                data = fetch_page_image(p.storage_backend, p.storage_key, p.gdrive_file_id)
                assign = db.query(MainsAssignment).filter(MainsAssignment.id == p.assignment_id).first()
                folder_name = _safe_name(assign.title if assign else f"assignment_{p.assignment_id}")
                sub_id = _gdrive_find_or_create_folder(client, access_token, folder_name, root_id)
                ext = ".png" if "png" in (p.content_type or "") else (".webp" if "webp" in (p.content_type or "") else ".jpg")
                fname = f"page_{p.id}_p{p.page_order:02d}{ext}"
                # Skip if already uploaded by exact filename in student's backup folder
                chk = client.get(
                    "https://www.googleapis.com/drive/v3/files",
                    params={
                        "q": f"name = '{fname}' and '{sub_id}' in parents and trashed = false",
                        "fields": "files(id)",
                        "pageSize": 1,
                    },
                    headers={"Authorization": f"Bearer {access_token}"},
                )
                if chk.status_code == 200 and (chk.json().get("files") or []):
                    continue

                boundary = f"upsc_stu_{uuid.uuid4().hex}"
                meta = json.dumps({"name": fname, "parents": [sub_id]})
                body = (
                    f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta}\r\n"
                    f"--{boundary}\r\nContent-Type: {p.content_type or 'image/jpeg'}\r\n\r\n"
                ).encode("utf-8") + data + f"\r\n--{boundary}--\r\n".encode("utf-8")
                up = client.post(
                    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
                    content=body,
                    headers={
                        "Authorization": f"Bearer {access_token}",
                        "Content-Type": f"multipart/related; boundary={boundary}",
                    },
                )
                if up.status_code in (200, 201):
                    uploaded += 1
                else:
                    failed += 1
            except Exception as exc:
                failed += 1
                logger.warning("Student Drive backup skipped page=%s: %s", p.id, exc)

    db.execute(
        text("""
            UPDATE public.student_drive_connections
            SET drive_folder_id = :fid,
                last_backup_at = NOW(),
                backed_up_count = backed_up_count + :inc,
                updated_at = NOW()
            WHERE user_id = :uid
        """),
        {"fid": root_id, "inc": uploaded, "uid": current_user.id},
    )
    db.commit()
    return {
        "uploaded": uploaded,
        "failed": failed,
        "folderId": root_id,
        "message": f"Backed up {uploaded} page(s) to your Google Drive folder '{_BACKUP_ROOT_FOLDER}'." if uploaded else "Your recent Mains pages are already backed up.",
    }
