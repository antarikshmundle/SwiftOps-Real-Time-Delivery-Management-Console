from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database import get_db
from app.models import Store
from app.schemas import StoreOut

router = APIRouter(prefix="/api/stores", tags=["stores"], dependencies=[Depends(get_current_user)])


@router.get("", response_model=list[StoreOut])
async def list_stores(db: AsyncSession = Depends(get_db)):
    return (await db.scalars(select(Store).order_by(Store.id))).all()
