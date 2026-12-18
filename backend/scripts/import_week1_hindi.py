"""
Idempotent importer for Week 1 UPSC 2027 Prelims (Hindi) + Diagnostic Matrix.
Usage:
  cd backend
  venv\\Scripts\\python.exe scripts\\import_week1_hindi.py
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.db.session import SessionLocal
from app.models.domain import (
    Question,
    Subject,
    Test,
    TestAssignment,
    Topic,
    WorkflowStatusEnum,
)

CONTENT_DIR = Path(__file__).resolve().parents[1] / "content"
PARTS = [
    CONTENT_DIR / "week1_hindi_part1.json",
    CONTENT_DIR / "week1_hindi_part2.json",
    CONTENT_DIR / "week1_hindi_part3.json",
]


def main() -> None:
    items = []
    for p in PARTS:
        items.extend(json.loads(p.read_text(encoding="utf-8")))

    assert len(items) == 75, f"Expected 75 Hindi questions, got {len(items)}"
    q_nums = [item["q"] for item in items]
    assert q_nums == list(range(1, 76)), "Question numbers must be 1..75"

    db = SessionLocal()
    try:
        subj_cache = {}
        topic_cache = {}
        for item in items:
            s_name = item["subject"]
            t_name = item["topic"]
            if s_name not in subj_cache:
                s = db.query(Subject).filter(Subject.name == s_name).first()
                if not s:
                    s = Subject(name=s_name)
                    db.add(s)
                    db.flush()
                subj_cache[s_name] = s
            subj = subj_cache[s_name]

            if (s_name, t_name) not in topic_cache:
                t = db.query(Topic).filter(Topic.name == t_name, Topic.subject_id == subj.id).first()
                if not t:
                    t = Topic(name=t_name, subject_id=subj.id)
                    db.add(t)
                    db.flush()
                topic_cache[(s_name, t_name)] = t

        primary_subj = subj_cache["भारतीय राजव्यवस्था"]
        test_title = "Week 1 UPSC 2027 Prelims — 75-MCQ Master Test (Hindi)"
        test = db.query(Test).filter(Test.title == test_title).first()
        if not test:
            test = Test(
                title=test_title,
                description="भारतीय राजव्यवस्था (40) एवं भारतीय अर्थव्यवस्था (35) — 90 मिनट | +2.00 / -0.66",
                subject_id=primary_subj.id,
                duration_minutes=90,
                correct_marks=2.0,
                negative_marking_value=0.66,
                medium="HI",
                is_active=True,
            )
            db.add(test)
            db.flush()
        else:
            test.duration_minutes = 90
            test.correct_marks = 2.0
            test.negative_marking_value = 0.66
            test.medium = "HI"
            test.is_active = True

        for item in items:
            q_num = item["q"]
            topic = topic_cache[(item["subject"], item["topic"])]
            existing_q = (
                db.query(Question)
                .filter(Question.test_id == test.id, Question.question_number == q_num)
                .first()
            )
            if existing_q:
                existing_q.topic_id = topic.id
                existing_q.text_en = item["stem"]
                existing_q.text_hi = item["stem"]
                existing_q.options_en = item["options"]
                existing_q.options_hi = item["options"]
                existing_q.correct_option = item["correct"].upper()
                existing_q.explanation_en = item["explanation"]
                existing_q.explanation_hi = item["explanation"]
                existing_q.diagnostic_json = item["diagnostic"]
                existing_q.difficulty = item["difficulty"]
                existing_q.source = "Week 1 Prelims 2027 (Hindi)"
                existing_q.status = WorkflowStatusEnum.PUBLISHED
                existing_q.is_deleted = False
            else:
                db.add(
                    Question(
                        test_id=test.id,
                        topic_id=topic.id,
                        text_en=item["stem"],
                        text_hi=item["stem"],
                        options_en=item["options"],
                        options_hi=item["options"],
                        correct_option=item["correct"].upper(),
                        explanation_en=item["explanation"],
                        explanation_hi=item["explanation"],
                        diagnostic_json=item["diagnostic"],
                        source="Week 1 Prelims 2027 (Hindi)",
                        difficulty=item["difficulty"],
                        question_number=q_num,
                        status=WorkflowStatusEnum.PUBLISHED,
                    )
                )

        existing_assign = (
            db.query(TestAssignment)
            .filter(TestAssignment.test_id == test.id)
            .first()
        )
        if not existing_assign:
            db.add(
                TestAssignment(
                    test_id=test.id,
                    user_id=None,
                    student_email="riya.pending@example.com",
                    medium="HI",
                    is_active=True,
                )
            )

        db.commit()
        print(f"Imported Hindi Test ID={test.id} with 75 questions + 75 diagnostics.")
    finally:
        db.close()


if __name__ == "__main__":
    main()
