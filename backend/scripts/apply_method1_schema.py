import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.db.session import Base, engine
from app.models import domain  # noqa: F401


def main() -> None:
    db_path = Path(__file__).resolve().parents[1] / "production.db"
    conn = sqlite3.connect(str(db_path))
    cur = conn.cursor()

    test_cols = {r[1] for r in cur.execute("PRAGMA table_info(tests)")}
    if "medium" not in test_cols:
        cur.execute("ALTER TABLE tests ADD COLUMN medium TEXT NOT NULL DEFAULT 'EN'")

    q_cols = {r[1] for r in cur.execute("PRAGMA table_info(questions)")}
    if "diagnostic_json" not in q_cols:
        cur.execute("ALTER TABLE questions ADD COLUMN diagnostic_json JSON")

    conn.commit()
    conn.close()

    Base.metadata.create_all(bind=engine)
    print("Method 1 schema updated cleanly.")


if __name__ == "__main__":
    main()
