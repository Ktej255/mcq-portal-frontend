from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from app.db.session import Base


class JourneySyllabusTopic(Base):
    __tablename__ = "journey_syllabus_topics"

    id = Column(Integer, primary_key=True, index=True)
    subject_slug = Column(String(80), nullable=False, index=True)
    subject_title_en = Column(String(160), nullable=False)
    subject_title_hi = Column(String(160), nullable=False)
    unit_title_en = Column(String(180), nullable=False, default="")
    unit_title_hi = Column(String(180), nullable=False, default="")
    paper_tag = Column(String(60), nullable=False, default="Prelims + Mains")
    official_note = Column(Text, nullable=True)
    topic_slug = Column(String(120), unique=True, nullable=False)
    title_en = Column(String(240), nullable=False)
    title_hi = Column(String(240), nullable=False)
    legacy_topic_names = Column(JSON, default=list)
    subject_order = Column(Integer, nullable=False, default=0)
    sort_order = Column(Integer, nullable=False, default=0)
    is_active = Column(Boolean, nullable=False, default=True)
    is_custom = Column(Boolean, nullable=False, default=False)
    created_by_user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    owner_scope = Column(String(40), nullable=False, default="ALL")
    is_dynamic = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class WeeklyStudyPlan(Base):
    __tablename__ = "weekly_study_plans"
    __table_args__ = (
        UniqueConstraint("student_email", "week_number", name="uq_wsp_email_week"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    student_email = Column(String(255), nullable=False, index=True)
    week_number = Column(Integer, nullable=False)
    week_start_date = Column(Date, nullable=False)
    week_end_date = Column(Date, nullable=True)
    linked_test_id = Column(Integer, ForeignKey("tests.id"), nullable=True)
    mentor_note = Column(Text, nullable=True)
    created_by_user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    topics = relationship(
        "WeeklyStudyPlanTopic",
        back_populates="plan",
        cascade="all, delete-orphan",
    )


class WeeklyStudyPlanTopic(Base):
    __tablename__ = "weekly_study_plan_topics"
    __table_args__ = (
        UniqueConstraint("plan_id", "syllabus_topic_id", name="uq_wspt_plan_topic"),
    )

    id = Column(Integer, primary_key=True, index=True)
    plan_id = Column(Integer, ForeignKey("weekly_study_plans.id", ondelete="CASCADE"), nullable=False, index=True)
    syllabus_topic_id = Column(Integer, ForeignKey("journey_syllabus_topics.id"), nullable=False)
    is_carry_forward = Column(Boolean, nullable=False, default=False)
    student_marked_studied = Column(Boolean, nullable=False, default=False)
    student_marked_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    plan = relationship("WeeklyStudyPlan", back_populates="topics")
    syllabus_topic = relationship("JourneySyllabusTopic")
