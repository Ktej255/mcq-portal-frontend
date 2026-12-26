"""Tiered Hot/Cold image storage for Mains answer sheets.

Hot tier (0-30 days): Private Supabase Storage bucket (`mains-sheets`).
Cold tier (30+ days): Founder's 5 TB Google Drive via single admin OAuth2
(`drive.file` scope). Zero public URLs — all reads stream through FastAPI
after verifying student ownership or admin role.

Uses `httpx` directly so zero new pip dependencies are required.
"""
from __future__ import annotations

import json
import logging
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

import httpx
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

DEFAULT_BUCKET = "mains-sheets"
GDRIVE_ROOT_FOLDER = "UPSC_Command_Mains"


class StorageNotConfiguredError(RuntimeError):
    """Raised when neither Supabase Storage nor Google Drive env vars are set."""


class StorageBackendError(RuntimeError):
    """Raised when an upload, download, or delete fails."""


def _supabase_url() -> str:
    return (os.getenv("SUPABASE_URL") or "").strip().rstrip("/")


def _supabase_key() -> str:
    return (os.getenv("SUPABASE_SERVICE_ROLE_KEY") or "").strip()


def _supabase_bucket() -> str:
    return (os.getenv("SUPABASE_MAINS_BUCKET") or DEFAULT_BUCKET).strip()


def _gdrive_client_id() -> str:
    return (os.getenv("GOOGLE_DRIVE_CLIENT_ID") or "").strip()


def _gdrive_client_secret() -> str:
    return (os.getenv("GOOGLE_DRIVE_CLIENT_SECRET") or "").strip()


def _gdrive_refresh_token() -> str:
    return (os.getenv("GOOGLE_DRIVE_REFRESH_TOKEN") or "").strip()


def supabase_configured() -> bool:
    return bool(_supabase_url() and _supabase_key())


def s3_configured() -> bool:
    return bool(
        (os.getenv("MEDIA_STORE_S3_BUCKET") or "").strip()
        and (os.getenv("MEDIA_STORE_S3_ACCESS_KEY_ID") or "").strip()
        and (os.getenv("MEDIA_STORE_S3_SECRET_ACCESS_KEY") or "").strip()
    )


def gdrive_configured() -> bool:
    return bool(_gdrive_client_id() and _gdrive_client_secret() and _gdrive_refresh_token())


def storage_readiness() -> dict[str, bool]:
    """Boolean-only configuration status — never exposes secret values."""
    gemini_ok = bool((os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip())
    openrouter_ok = bool((os.getenv("OPENROUTER_API_KEY") or "").strip())
    return {
        "supabase_hot_configured": s3_configured() or supabase_configured(),
        "s3_hot_configured": s3_configured(),
        "gdrive_cold_configured": gdrive_configured(),
        "gemini_configured": gemini_ok,
        "openrouter_configured": openrouter_ok,
    }


def _safe_name(value: str, fallback: str = "item") -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", (value or "").strip())
    return cleaned.strip("_")[:64] or fallback


# ---------------------------------------------------------------------------
# Existing S3-compatible Supabase Storage (MEDIA_STORE_S3_*)
# ---------------------------------------------------------------------------
def _s3_client():
    import boto3

    kwargs = {
        "region_name": (os.getenv("MEDIA_STORE_S3_REGION") or "ap-northeast-2").strip(),
        "aws_access_key_id": (os.getenv("MEDIA_STORE_S3_ACCESS_KEY_ID") or "").strip(),
        "aws_secret_access_key": (os.getenv("MEDIA_STORE_S3_SECRET_ACCESS_KEY") or "").strip(),
    }
    ep = (os.getenv("MEDIA_STORE_S3_ENDPOINT_URL") or "").strip()
    if ep:
        kwargs["endpoint_url"] = ep
    return boto3.client("s3", **kwargs)


def s3_put(key: str, data: bytes, content_type: str = "image/jpeg") -> str:
    bucket = (os.getenv("MEDIA_STORE_S3_BUCKET") or "").strip()
    _s3_client().put_object(Bucket=bucket, Key=key, Body=data, ContentType=content_type)
    return key


def s3_get(key: str) -> bytes:
    bucket = (os.getenv("MEDIA_STORE_S3_BUCKET") or "").strip()
    obj = _s3_client().get_object(Bucket=bucket, Key=key)
    return obj["Body"].read()


def s3_delete(key: str) -> None:
    bucket = (os.getenv("MEDIA_STORE_S3_BUCKET") or "").strip()
    _s3_client().delete_object(Bucket=bucket, Key=key)


# ---------------------------------------------------------------------------
# Supabase Storage (Hot tier REST fallback)
# ---------------------------------------------------------------------------
def _supabase_headers(content_type: Optional[str] = None) -> dict[str, str]:
    key = _supabase_key()
    headers = {
        "Authorization": f"Bearer {key}",
        "apikey": key,
    }
    if content_type:
        headers["Content-Type"] = content_type
    return headers


def supabase_put(key: str, data: bytes, content_type: str = "image/jpeg") -> str:
    url = f"{_supabase_url()}/storage/v1/object/{_supabase_bucket()}/{key}"
    headers = _supabase_headers(content_type)
    headers["x-upsert"] = "true"
    with httpx.Client(timeout=30.0) as client:
        resp = client.post(url, content=data, headers=headers)
    if resp.status_code not in (200, 201):
        logger.error("Supabase upload failed status=%s", resp.status_code)
        raise StorageBackendError(f"Supabase upload failed (HTTP {resp.status_code}).")
    return key


def supabase_get(key: str) -> bytes:
    url = f"{_supabase_url()}/storage/v1/object/authenticated/{_supabase_bucket()}/{key}"
    with httpx.Client(timeout=30.0) as client:
        resp = client.get(url, headers=_supabase_headers())
    if resp.status_code != 200:
        raise StorageBackendError(f"Supabase read failed (HTTP {resp.status_code}).")
    return resp.content


def supabase_delete(key: str) -> None:
    url = f"{_supabase_url()}/storage/v1/object/{_supabase_bucket()}/{key}"
    with httpx.Client(timeout=20.0) as client:
        resp = client.delete(url, headers=_supabase_headers())
    if resp.status_code not in (200, 204, 404):
        raise StorageBackendError(f"Supabase delete failed (HTTP {resp.status_code}).")


# ---------------------------------------------------------------------------
# Google Drive v3 OAuth2 (Cold tier — single admin 5 TB Drive)
# ---------------------------------------------------------------------------
def _gdrive_access_token() -> str:
    with httpx.Client(timeout=20.0) as client:
        resp = client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "client_id": _gdrive_client_id(),
                "client_secret": _gdrive_client_secret(),
                "refresh_token": _gdrive_refresh_token(),
                "grant_type": "refresh_token",
            },
        )
    if resp.status_code != 200:
        logger.error("Google Drive OAuth refresh failed status=%s", resp.status_code)
        raise StorageBackendError("Google Drive OAuth token refresh failed.")
    token = resp.json().get("access_token")
    if not token:
        raise StorageBackendError("Google Drive OAuth response missing access_token.")
    return token


def _gdrive_find_or_create_folder(client: httpx.Client, token: str, name: str, parent_id: Optional[str] = None) -> str:
    safe_query_name = name.replace("'", "\\'")
    clauses = [
        f"name = '{safe_query_name}'",
        "mimeType = 'application/vnd.google-apps.folder'",
        "trashed = false",
    ]
    if parent_id:
        clauses.append(f"'{parent_id}' in parents")
    q = " and ".join(clauses)
    headers = {"Authorization": f"Bearer {token}"}
    search = client.get(
        "https://www.googleapis.com/drive/v3/files",
        params={"q": q, "fields": "files(id,name)", "pageSize": 5},
        headers=headers,
    )
    if search.status_code == 200:
        files = search.json().get("files") or []
        if files:
            return files[0]["id"]
    meta: dict = {
        "name": name,
        "mimeType": "application/vnd.google-apps.folder",
    }
    if parent_id:
        meta["parents"] = [parent_id]
    create = client.post(
        "https://www.googleapis.com/drive/v3/files",
        json=meta,
        headers=headers,
    )
    if create.status_code not in (200, 201):
        raise StorageBackendError(f"Google Drive folder create failed (HTTP {create.status_code}).")
    return create.json()["id"]


def gdrive_put(data: bytes, *, filename: str, folder_parts: list[str], content_type: str = "image/jpeg") -> str:
    token = _gdrive_access_token()
    with httpx.Client(timeout=60.0) as client:
        parent_id: Optional[str] = None
        for part in [GDRIVE_ROOT_FOLDER, *folder_parts]:
            parent_id = _gdrive_find_or_create_folder(client, token, _safe_name(part), parent_id)

        boundary = f"upsc_{uuid.uuid4().hex}"
        metadata = json.dumps({"name": filename, "parents": [parent_id]})
        body = (
            f"--{boundary}\r\n"
            "Content-Type: application/json; charset=UTF-8\r\n\r\n"
            f"{metadata}\r\n"
            f"--{boundary}\r\n"
            f"Content-Type: {content_type}\r\n\r\n"
        ).encode("utf-8") + data + f"\r\n--{boundary}--\r\n".encode("utf-8")

        resp = client.post(
            "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,size",
            content=body,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": f"multipart/related; boundary={boundary}",
            },
        )
    if resp.status_code not in (200, 201):
        raise StorageBackendError(f"Google Drive upload failed (HTTP {resp.status_code}).")
    payload = resp.json()
    file_id = payload.get("id")
    if not file_id:
        raise StorageBackendError("Google Drive upload returned no file ID.")
    remote_size = payload.get("size")
    if remote_size is not None and int(remote_size) != len(data):
        raise StorageBackendError("Google Drive uploaded size mismatch.")
    return file_id


def gdrive_get(file_id: str) -> bytes:
    token = _gdrive_access_token()
    with httpx.Client(timeout=60.0) as client:
        resp = client.get(
            f"https://www.googleapis.com/drive/v3/files/{file_id}",
            params={"alt": "media"},
            headers={"Authorization": f"Bearer {token}"},
        )
    if resp.status_code != 200:
        raise StorageBackendError(f"Google Drive read failed (HTTP {resp.status_code}).")
    return resp.content


def gdrive_delete(file_id: str) -> None:
    token = _gdrive_access_token()
    with httpx.Client(timeout=20.0) as client:
        resp = client.delete(
            f"https://www.googleapis.com/drive/v3/files/{file_id}",
            headers={"Authorization": f"Bearer {token}"},
        )
    if resp.status_code not in (200, 204, 404):
        raise StorageBackendError(f"Google Drive delete failed (HTTP {resp.status_code}).")


# ---------------------------------------------------------------------------
# Unified Tiered Interface
# ---------------------------------------------------------------------------
def store_page_image(
    data: bytes,
    *,
    student_id: int,
    assignment_id: int,
    page_order: int,
    content_type: str = "image/jpeg",
    student_label: str = "student",
    assignment_label: str = "mains",
) -> tuple[str, str, Optional[str]]:
    """Persist an answer page image. Returns `(backend, storage_key, gdrive_file_id)`."""
    ext = ".png" if "png" in content_type else (".webp" if "webp" in content_type else ".jpg")
    token = uuid.uuid4().hex[:12]
    key = f"u{student_id}/a{assignment_id}/p{page_order:02d}_{token}{ext}"

    if s3_configured():
        s3_key = f"mains-v2/{key}"
        s3_put(s3_key, data, content_type=content_type)
        return "s3", s3_key, None

    if supabase_configured():
        supabase_put(key, data, content_type=content_type)
        return "supabase", key, None

    if gdrive_configured():
        month = datetime.now(timezone.utc).strftime("%Y-%m")
        fid = gdrive_put(
            data,
            filename=f"p{page_order:02d}_{token}{ext}",
            folder_parts=[month, f"{student_id}_{student_label}", f"{assignment_id}_{assignment_label}"],
            content_type=content_type,
        )
        return "gdrive", key, fid

    raise StorageNotConfiguredError(
        "Mains image storage is not configured yet. Add SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY "
        "(hot 30-day tier) and/or GOOGLE_DRIVE_CLIENT_ID / CLIENT_SECRET / REFRESH_TOKEN "
        "(5 TB Google Drive cold archive) in backend environment variables."
    )


def fetch_page_image(storage_backend: str, storage_key: str, gdrive_file_id: Optional[str] = None) -> bytes:
    if storage_backend == "s3":
        if not s3_configured():
            raise StorageNotConfiguredError("S3 hot storage credentials missing.")
        return s3_get(storage_key)
    if storage_backend == "supabase":
        if not supabase_configured():
            raise StorageNotConfiguredError("Supabase Storage credentials missing.")
        return supabase_get(storage_key)
    if storage_backend == "gdrive":
        if not gdrive_configured() or not gdrive_file_id:
            raise StorageNotConfiguredError("Google Drive credentials or file ID missing.")
        return gdrive_get(gdrive_file_id)
    raise StorageBackendError(f"Unsupported storage backend: {storage_backend}")


def delete_page_image(storage_backend: str, storage_key: str, gdrive_file_id: Optional[str] = None) -> None:
    if storage_backend == "s3" and s3_configured():
        s3_delete(storage_key)
    elif storage_backend == "supabase" and supabase_configured():
        supabase_delete(storage_key)
    elif storage_backend == "gdrive" and gdrive_configured() and gdrive_file_id:
        gdrive_delete(gdrive_file_id)


def archive_old_pages(db: Session, *, older_than_days: int = 30, limit: int = 50) -> dict[str, int]:
    """Move hot Supabase/S3 pages older than `older_than_days` into 5 TB Google Drive."""
    from app.core.mains_v2.models import MainsAssignment, MainsSubmissionPage
    from app.models.domain import User

    if not (s3_configured() or supabase_configured()) or not gdrive_configured():
        raise StorageNotConfiguredError(
            "Both hot storage (Supabase S3/REST) and Google Drive credentials are required to run archival."
        )

    cutoff = datetime.now(timezone.utc) - timedelta(days=older_than_days)
    pages = (
        db.query(MainsSubmissionPage)
        .filter(
            MainsSubmissionPage.storage_backend.in_(["s3", "supabase"]),
            MainsSubmissionPage.uploaded_at < cutoff,
        )
        .order_by(MainsSubmissionPage.uploaded_at.asc())
        .limit(limit)
        .all()
    )

    moved = 0
    failed = 0
    for page in pages:
        try:
            old_backend = page.storage_backend
            data = s3_get(page.storage_key) if old_backend == "s3" else supabase_get(page.storage_key)
            user = db.query(User).filter(User.id == page.student_id).first()
            assignment = db.query(MainsAssignment).filter(MainsAssignment.id == page.assignment_id).first()
            month = page.uploaded_at.strftime("%Y-%m")
            student_label = _safe_name((user.full_name or user.email.split("@")[0]) if user else "student")
            assign_label = _safe_name(assignment.title if assignment else f"assign_{page.assignment_id}")
            ext = ".png" if "png" in page.content_type else (".webp" if "webp" in page.content_type else ".jpg")
            fid = gdrive_put(
                data,
                filename=f"page_{page.id}_p{page.page_order:02d}{ext}",
                folder_parts=[month, f"{page.student_id}_{student_label}", f"{page.assignment_id}_{assign_label}"],
                content_type=page.content_type,
            )
            page.gdrive_file_id = fid
            page.storage_backend = "gdrive"
            page.archived_at = datetime.now(timezone.utc)
            db.commit()
            if old_backend == "s3":
                s3_delete(page.storage_key)
            else:
                supabase_delete(page.storage_key)
            moved += 1
        except Exception as exc:
            db.rollback()
            logger.exception("Failed archiving mains page id=%s: %s", page.id, exc)
            failed += 1

    return {"scanned": len(pages), "moved": moved, "failed": failed}
