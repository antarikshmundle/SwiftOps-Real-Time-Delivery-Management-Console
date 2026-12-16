from sqlalchemy import Select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import Order, Rider


def order_load_options() -> tuple:
    return (selectinload(Order.store), selectinload(Order.rider).selectinload(Rider.user))


def lock_rows(stmt: Select, db: AsyncSession) -> Select:
    """Row-level lock on Postgres; SQLite (tests) has no FOR UPDATE and serialises writes anyway."""
    if db.get_bind().dialect.name == "postgresql":
        return stmt.with_for_update()
    return stmt
