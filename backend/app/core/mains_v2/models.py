"""SQLAlchemy models for Phase 2 Mains Answer Writing (v2)."""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import relationship

from app.db.session import Base


class MainsAssignment(Base):
    __tablename__ = "mains_assignments"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(255), nullable=False)
    track = Column(String(32), nullable=False, default="DAILY_1")  # DAILY_1 | WEEKEND_10 | OPTIONAL
    subject = Column(String(120), nullable=False, default="General Studies")
    gs_paper = Column(String(32), nullable=False, default="GS3")  # GS1..GS4 | OPTIONAL
    medium = Column(String(16), nullable=False, default="BILINGUAL")  # EN | HI | BILINGUAL
    scheduled_date = Column(Date, nullable=True)
    status = Column(String(24), nullable=False, default="PUBLISHED")  # DRAFT | PUBLISHED | ARCHIVED
    created_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), nullable=False)

    questions = relationship(
        "MainsAssignmentQuestion",
        back_populates="assignment",
        cascade="all, delete-orphan",
        order_by="MainsAssignmentQuestion.q_number",
    )
    targets = relationship(
        "MainsAssignmentTarget",
        back_populates="assignment",
        cascade="all, delete-orphan",
    )


class MainsAssignmentQuestion(Base):
    __tablename__ = "mains_assignment_questions"
    __table_args__ = (UniqueConstraint("assignment_id", "q_number"),)

    id = Column(Integer, primary_key=True, index=True)
    assignment_id = Column(Integer, ForeignKey("mains_assignments.id", ondelete="CASCADE"), nullable=False, index=True)
    q_number = Column(Integer, nullable=False)
    question_text_en = Column(Text, nullable=False)
    question_text_hi = Column(Text, nullable=True)
    directive = Column(String(64), nullable=True)
    max_marks = Column(Integer, nullable=False, default=10)
    word_limit = Column(Integer, nullable=False, default=150)
    model_answer_en = Column(Text, nullable=True)
    model_answer_hi = Column(Text, nullable=True)
    topic_label = Column(String(160), nullable=True)
    rubric_hint = Column(Text, nullable=True)

    assignment = relationship("MainsAssignment", back_populates="questions")


class MainsAssignmentTarget(Base):
    __tablename__ = "mains_assignment_targets"
    __table_args__ = (UniqueConstraint("assignment_id", "user_id"),)

    id = Column(Integer, primary_key=True, index=True)
    assignment_id = Column(Integer, ForeignKey("mains_assignments.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    assigned_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    assignment = relationship("MainsAssignment", back_populates="targets")


class MainsSubmission(Base):
    __tablename__ = "mains_submissions"
    __table_args__ = (UniqueConstraint("question_id", "student_id"),)

    id = Column(Integer, primary_key=True, index=True)
    assignment_id = Column(Integer, ForeignKey("mains_assignments.id", ondelete="CASCADE"), nullable=False, index=True)
    question_id = Column(Integer, ForeignKey("mains_assignment_questions.id", ondelete="CASCADE"), nullable=False, index=True)
    student_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    status = Column(String(24), nullable=False, default="DRAFT")  # DRAFT | QUEUED | EVALUATING | EVALUATED | NEEDS_RETRY | FAILED
    medium = Column(String(8), nullable=False, default="EN")
    ocr_text = Column(Text, nullable=True)
    ocr_confidence = Column(String(16), nullable=True)  # HIGH | MEDIUM | LOW
    writing_seconds = Column(Integer, nullable=True)
    provider_used = Column(String(120), nullable=True)
    eval_prompt_version = Column(String(24), nullable=False, default="v1.0")
    error_message = Column(Text, nullable=True)
    retry_count = Column(Integer, nullable=False, default=0)
    submitted_at = Column(DateTime(timezone=True), nullable=True)
    evaluated_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), nullable=False)

    pages = relationship(
        "MainsSubmissionPage",
        back_populates="submission",
        order_by="MainsSubmissionPage.page_order",
    )
    evaluation = relationship(
        "MainsEvaluation",
        back_populates="submission",
        uselist=False,
        cascade="all, delete-orphan",
    )


class MainsSubmissionPage(Base):
    __tablename__ = "mains_submission_pages"

    id = Column(Integer, primary_key=True, index=True)
    submission_id = Column(Integer, ForeignKey("mains_submissions.id", ondelete="SET NULL"), nullable=True, index=True)
    assignment_id = Column(Integer, ForeignKey("mains_assignments.id", ondelete="CASCADE"), nullable=False, index=True)
    student_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    page_order = Column(Integer, nullable=False, default=1)
    content_type = Column(String(64), nullable=False, default="image/jpeg")
    size_bytes = Column(Integer, nullable=False, default=0)
    storage_backend = Column(String(24), nullable=False, default="supabase")  # supabase | gdrive | local
    storage_key = Column(String(512), nullable=False)
    gdrive_file_id = Column(String(255), nullable=True)
    ai_suggested_q_number = Column(Integer, nullable=True)
    ai_match_confidence = Column(String(16), nullable=True)
    ai_mismatch_warning = Column(Text, nullable=True)
    archived_at = Column(DateTime(timezone=True), nullable=True)
    uploaded_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    submission = relationship("MainsSubmission", back_populates="pages")


class MainsEvaluation(Base):
    __tablename__ = "mains_evaluations"

    id = Column(Integer, primary_key=True, index=True)
    submission_id = Column(Integer, ForeignKey("mains_submissions.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    student_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    marks_awarded = Column(Float, nullable=True)
    max_marks = Column(Integer, nullable=False, default=10)
    demand_met_pct = Column(Integer, nullable=True)
    est_word_count = Column(Integer, nullable=True)
    diagram_status = Column(String(32), nullable=True)
    eval_prompt_version = Column(String(24), nullable=False, default="v1.0")
    provider_used = Column(String(120), nullable=True)
    report_json = Column(JSONB, nullable=False)
    original_report_json = Column(JSONB, nullable=True)
    overridden_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    override_note = Column(Text, nullable=True)
    overridden_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    submission = relationship("MainsSubmission", back_populates="evaluation")


class MainsFeedbackEvent(Base):
    __tablename__ = "mains_feedback_events"

    id = Column(Integer, primary_key=True, index=True)
    assignment_id = Column(Integer, ForeignKey("mains_assignments.id", ondelete="SET NULL"), nullable=True)
    submission_id = Column(Integer, ForeignKey("mains_submissions.id", ondelete="SET NULL"), nullable=True)
    page_id = Column(Integer, ForeignKey("mains_submission_pages.id", ondelete="SET NULL"), nullable=True)
    reported_by = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    role = Column(String(16), nullable=False, default="STUDENT")  # STUDENT | ADMIN
    category = Column(String(40), nullable=False)
    medium = Column(String(8), nullable=True)
    eval_prompt_version = Column(String(24), nullable=True)
    ai_output_snippet = Column(Text, nullable=True)
    corrected_value = Column(Text, nullable=True)
    note = Column(Text, nullable=True)
    resolved = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
