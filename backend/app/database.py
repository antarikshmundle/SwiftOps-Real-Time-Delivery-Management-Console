import logging
from collections.abc import AsyncGenerator

from sqlalchemy import inspect, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.config import settings

logger = logging.getLogger("swiftops.db")

_engine_kwargs: dict = {"pool_pre_ping": True}
if not settings.DATABASE_URL.startswith("sqlite"):
    _engine_kwargs.update(pool_size=10, max_overflow=20)

engine = create_async_engine(settings.DATABASE_URL, **_engine_kwargs)

SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False, autoflush=False)


class Base(DeclarativeBase):
    pass


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with SessionLocal() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise


# Lightweight additive migrations: (table, column, DDL type + default) added when missing.
# create_all() never alters existing tables, so columns introduced after first deploy go here.
_ADDITIVE_COLUMNS: list[tuple[str, str, dict[str, str]]] = [
    ("orders", "is_priority", {"postgresql": "BOOLEAN NOT NULL DEFAULT false", "default": "BOOLEAN NOT NULL DEFAULT 0"}),
    ("orders", "cancelled_at", {"postgresql": "TIMESTAMP WITH TIME ZONE", "default": "DATETIME"}),
]


def _ensure_columns(sync_conn) -> list[str]:
    insp = inspect(sync_conn)
    dialect = sync_conn.dialect.name
    added = []
    for table, column, ddl in _ADDITIVE_COLUMNS:
        if not insp.has_table(table):
            continue
        if column not in {c["name"] for c in insp.get_columns(table)}:
            sync_conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl.get(dialect, ddl['default'])}"))
            added.append(f"{table}.{column}")
    return added


async def init_db() -> None:
    from app import models  # noqa: F401  (register mappers)

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        added = await conn.run_sync(_ensure_columns)
    if added:
        logger.info("Schema migrated: added %s", ", ".join(added))
