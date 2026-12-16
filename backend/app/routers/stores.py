from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database import get_db
from app.schemas import StoreWithSurge
from app.services.surge import stores_with_surge

router = APIRouter(prefix="/api/stores", tags=["stores"], dependencies=[Depends(get_current_user)])


@router.get("", response_model=list[StoreWithSurge])
async def list_stores(db: AsyncSession = Depends(get_db)):
    """Stores with live surge: 1.0x / 1.25x / 1.5x from uncompleted orders vs nearby free rider slots."""
    return await stores_with_surge(db)
