from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker, declarative_base
from sqlalchemy.pool import QueuePool
from app.core.config import settings

_is_sqlite = settings.DATABASE_URL and settings.DATABASE_URL.startswith("sqlite")

if _is_sqlite:
    engine = create_engine(
        settings.DATABASE_URL,
        connect_args={"check_same_thread": False},
        pool_pre_ping=True,
    )

    @event.listens_for(engine, "connect")
    def _enable_sqlite_foreign_keys(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA foreign_keys=ON")
        finally:
            cursor.close()
else:
    # Small bounded pool: reuses TLS+Postgres connections across warm Vercel
    # invocations (eliminates ~500-900ms handshake per click) while capping
    # max connections safely for Supabase pooling.
    engine = create_engine(
        settings.DATABASE_URL,
        poolclass=QueuePool,
        pool_size=2,
        max_overflow=2,
        pool_recycle=180,
        pool_timeout=15,
        pool_pre_ping=False,
    )

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
