"""Socket.IO server. Clients connect with `auth: {token: <JWT>}`.

Rooms: admins join `admin` (all updates); riders join `rider:<rider_id>` (own orders only).
Event `state_update`: {ts, orders: OrderDetail[] (changed), riders: RiderBrief[]}.
"""
import logging
from collections import defaultdict
from collections.abc import Iterable

import jwt
import socketio
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.auth import decode_token
from app.database import SessionLocal
from app.models import Order, Rider, User, utcnow
from app.schemas import OrderDetail, RiderBrief
from app.services.queries import order_load_options
from app.services.surge import stores_with_surge

logger = logging.getLogger("swiftops.realtime")

sio = socketio.AsyncServer(async_mode="asgi", cors_allowed_origins="*")


@sio.event
async def connect(sid, environ, auth=None):
    token = auth.get("token") if isinstance(auth, dict) else None
    if not token:
        raise socketio.exceptions.ConnectionRefusedError("unauthorized")
    try:
        user_id = int(decode_token(token)["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise socketio.exceptions.ConnectionRefusedError("unauthorized")

    async with SessionLocal() as db:
        user = await db.get(User, user_id)
        rider_id = await db.scalar(select(Rider.id).where(Rider.user_id == user_id)) if user else None
    if user is None:
        raise socketio.exceptions.ConnectionRefusedError("unauthorized")

    if user.role == "admin":
        await sio.enter_room(sid, "admin")
    elif rider_id is not None:
        await sio.enter_room(sid, f"rider:{rider_id}")
    else:
        raise socketio.exceptions.ConnectionRefusedError("rider profile missing")


async def broadcast_state(
    order_ids: Iterable[int] = (), riders_moved: bool = False, rider_ids: Iterable[int] = ()
) -> None:
    """`rider_ids`: rider rooms to notify even without own-order changes (availability toggle, or the
    previous rider of a reassigned order — they receive the changed orders so their portal can drop them).
    Admins additionally receive live per-store surge (`stores`)."""
    ids = set(order_ids)
    extra_riders = set(rider_ids)
    if not ids and not riders_moved and not extra_riders:
        return
    try:
        async with SessionLocal() as db:
            orders = (
                (await db.scalars(select(Order).where(Order.id.in_(ids)).options(*order_load_options()))).all()
                if ids
                else []
            )
            riders = (await db.scalars(select(Rider).options(selectinload(Rider.user)).order_by(Rider.id))).all()
            stores = await stores_with_surge(db)

        ts = utcnow().isoformat()
        order_payload = [OrderDetail.model_validate(o).model_dump(mode="json") for o in orders]
        rider_payload = {r.id: RiderBrief.model_validate(r).model_dump(mode="json") for r in riders}

        await sio.emit(
            "state_update",
            {
                "ts": ts,
                "orders": order_payload,
                "riders": list(rider_payload.values()),
                "stores": [s.model_dump(mode="json") for s in stores],
            },
            room="admin",
        )

        per_rider: dict[int, list[dict]] = defaultdict(list)
        for o in order_payload:
            if o["rider_id"] is not None:
                per_rider[o["rider_id"]].append(o)
        targets = set(per_rider) | extra_riders
        if riders_moved:
            targets |= {rid for rid, r in rider_payload.items() if r["active_orders_count"] > 0}
        for rid in targets:
            if rid not in rider_payload:
                continue
            own = per_rider.get(rid, [])
            if rid in extra_riders:
                own = own + [o for o in order_payload if o["rider_id"] != rid]
            await sio.emit(
                "state_update",
                {"ts": ts, "orders": own, "riders": [rider_payload[rid]]},
                room=f"rider:{rid}",
            )
    except Exception:
        logger.exception("Failed to broadcast state_update")
