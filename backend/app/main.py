import asyncio
import contextlib
import logging
from contextlib import asynccontextmanager

import socketio
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app.config import settings
from app.database import engine, init_db
from app.realtime import sio
from app.routers import analytics, auth, orders, riders, stores
from app.seed import seed_if_empty
from app.services.simulation import run_simulation

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("swiftops")


@asynccontextmanager
async def lifespan(_: FastAPI):
    await init_db()
    logger.info("Database tables ensured")
    if settings.AUTO_SEED_ON_EMPTY and await seed_if_empty():
        logger.info("Empty database auto-seeded with demo data")
    sim_task = asyncio.create_task(run_simulation()) if settings.SIMULATION_ENABLED else None
    try:
        yield
    finally:
        if sim_task:
            sim_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await sim_task
        await engine.dispose()


fastapi_app = FastAPI(title="SwiftOps API", version="0.2.0", lifespan=lifespan)

# Auth is bearer-token (no cookies); browsers reject "*" combined with credentials, so drop them for wildcard.
_wildcard_cors = "*" in settings.cors_origins_list
fastapi_app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if _wildcard_cors else settings.cors_origins_list,
    allow_credentials=not _wildcard_cors,
    expose_headers=["Content-Disposition"],  # lets the SPA read the CSV export filename
    allow_methods=["*"],
    allow_headers=["*"],
)

for r in (auth.router, stores.router, riders.router, orders.router, analytics.router):
    fastapi_app.include_router(r)


@fastapi_app.get("/health", tags=["health"])
async def health() -> dict:
    async with engine.connect() as conn:
        await conn.execute(text("SELECT 1"))
    return {"status": "ok", "database": "ok"}


# Socket.IO at /socket.io, everything else (incl. lifespan) -> FastAPI. Run with `uvicorn app.main:app`.
app = socketio.ASGIApp(sio, other_asgi_app=fastapi_app)
