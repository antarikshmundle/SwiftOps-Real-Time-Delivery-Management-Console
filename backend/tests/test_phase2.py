from datetime import timedelta

import pytest
from fastapi import HTTPException
from sqlalchemy import select, update

from app.database import SessionLocal
from app.models import Order, Rider, utcnow
from app.services.dispatch import can_transition, transition
from app.services.simulation import tick
from tests.conftest import auth_headers, create_store, create_user

STORE_LAT, STORE_LNG = 21.1466, 79.0849


def order_body(store_id: int, **kw) -> dict:
    # Customer ~33 m from store: a rider at the store delivers within one tick of pickup.
    return {
        "store_id": store_id,
        "customer_name": "Cust",
        "customer_lat": STORE_LAT + 0.0003,
        "customer_lng": STORE_LNG,
        "amount": 250.5,
        **kw,
    }


async def run_ticks(n: int = 1) -> None:
    for _ in range(n):
        async with SessionLocal() as db:
            await tick(db)
            await db.commit()


async def riders_by_id() -> dict[int, Rider]:
    async with SessionLocal() as db:
        return {r.id: r for r in (await db.scalars(select(Rider))).all()}


async def get_order(order_id: int) -> Order:
    async with SessionLocal() as db:
        return await db.get(Order, order_id)


# ---------------- auth & role guards ----------------
async def test_login_and_me(client, admin):
    bad = await client.post("/api/auth/login", json={"email": "admin@test.dev", "password": "wrong"})
    assert bad.status_code == 401
    missing = await client.post("/api/auth/login", json={"email": "nobody@test.dev", "password": "x"})
    assert missing.status_code == 401

    r = await client.post("/api/auth/login", json={"email": "admin@test.dev", "password": "secret123"})
    body = r.json()
    assert r.status_code == 200 and body["token_type"] == "bearer"
    assert set(body["user"]) == {"id", "name", "email", "role"} and body["user"]["role"] == "admin"

    me = await client.get("/api/auth/me", headers=admin)
    assert me.status_code == 200 and me.json()["email"] == "admin@test.dev"


async def test_role_guards(client, admin):
    store_id = await create_store(STORE_LAT, STORE_LNG)
    await create_user("rider@test.dev", "rider")
    rider = await auth_headers(client, "rider@test.dev")
    order_id = (await client.post("/api/orders", json=order_body(store_id), headers=admin)).json()["id"]

    for method, url in [
        ("GET", "/api/orders"),
        ("POST", "/api/orders"),
        ("POST", f"/api/orders/{order_id}/accept"),
        ("POST", f"/api/orders/{order_id}/cancel"),
        ("GET", "/api/riders"),
        ("GET", "/api/analytics"),
    ]:
        kw = {"json": order_body(store_id)} if method == "POST" else {}
        assert (await client.request(method, url, headers=rider, **kw)).status_code == 403, url
        assert (await client.request(method, url, **kw)).status_code == 401, url

    assert (await client.get("/api/stores", headers=rider)).status_code == 200
    assert (await client.get("/api/riders/me/orders", headers=rider)).status_code == 200
    assert (await client.get("/api/riders/me/orders", headers=admin)).status_code == 403
    assert (await client.get("/api/auth/me", headers={"Authorization": "Bearer garbage"})).status_code == 401
    assert (await get_order(order_id)).status == "placed"


# ---------------- state machine ----------------
@pytest.mark.parametrize(
    "current,target",
    [
        ("placed", "rider_assigned"),
        ("placed", "picked_up"),
        ("placed", "delivered"),
        ("accepted", "picked_up"),
        ("accepted", "delivered"),
        ("rider_assigned", "delivered"),
        ("rider_assigned", "cancelled"),
        ("picked_up", "cancelled"),
        ("delivered", "cancelled"),
        ("cancelled", "placed"),
        ("delivered", "placed"),
    ],
)
def test_invalid_transitions_rejected(current, target):
    assert not can_transition(current, target)
    with pytest.raises(HTTPException) as exc:
        transition(Order(status=current), target)
    assert exc.value.status_code == 400


def test_valid_transitions():
    chain = ["placed", "accepted", "rider_assigned", "picked_up", "delivered"]
    for a, b in zip(chain, chain[1:]):
        assert can_transition(a, b)
    assert can_transition("placed", "cancelled") and can_transition("accepted", "cancelled")


async def test_accept_assigns_nearest_and_cancel_rules(client, admin):
    store_id = await create_store(STORE_LAT, STORE_LNG)
    far = await create_user("far@test.dev", "rider", lat=21.20, lng=79.15)
    near = await create_user("near@test.dev", "rider", lat=STORE_LAT + 0.001, lng=STORE_LNG)

    oid = (await client.post("/api/orders", json=order_body(store_id), headers=admin)).json()["id"]
    r = await client.post(f"/api/orders/{oid}/accept", headers=admin)
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "rider_assigned" and body["rider_id"] == near and body["accepted_at"]
    assert body["rider"]["name"] == "near" and body["store"]["id"] == store_id

    assert (await client.post(f"/api/orders/{oid}/accept", headers=admin)).status_code == 400
    cancel = await client.post(f"/api/orders/{oid}/cancel", headers=admin)
    assert cancel.status_code == 400 and "rider_assigned -> cancelled" in cancel.json()["detail"]

    riders = await riders_by_id()
    assert riders[near].active_orders_count == 1 and riders[far].active_orders_count == 0

    # placed -> cancelled ok; cancelled is terminal
    oid2 = (await client.post("/api/orders", json=order_body(store_id), headers=admin)).json()["id"]
    assert (await client.post(f"/api/orders/{oid2}/cancel", headers=admin)).json()["status"] == "cancelled"
    assert (await client.post(f"/api/orders/{oid2}/accept", headers=admin)).status_code == 400
    assert (await client.post(f"/api/orders/{oid2}/cancel", headers=admin)).status_code == 400

    assert (await client.post("/api/orders/99999/accept", headers=admin)).status_code == 404
    assert (await client.post("/api/orders", json=order_body(999), headers=admin)).status_code == 404


async def test_cancel_accepted_does_not_leak_slot(client, admin):
    store_id = await create_store(STORE_LAT, STORE_LNG)
    rider_id = await create_user("off@test.dev", "rider", online=False)

    oid = (await client.post("/api/orders", json=order_body(store_id), headers=admin)).json()["id"]
    r = await client.post(f"/api/orders/{oid}/accept", headers=admin)
    assert r.json()["status"] == "accepted" and r.json()["rider_id"] is None
    assert (await client.post(f"/api/orders/{oid}/cancel", headers=admin)).json()["status"] == "cancelled"
    assert (await riders_by_id())[rider_id].active_orders_count == 0

    # Defensive path: an 'accepted' order that somehow holds a rider slot releases it on cancel.
    oid2 = (await client.post("/api/orders", json=order_body(store_id), headers=admin)).json()["id"]
    async with SessionLocal() as db:
        await db.execute(update(Order).where(Order.id == oid2).values(status="accepted", rider_id=rider_id))
        await db.execute(update(Rider).where(Rider.id == rider_id).values(active_orders_count=1))
        await db.commit()
    body = (await client.post(f"/api/orders/{oid2}/cancel", headers=admin)).json()
    assert body["status"] == "cancelled" and body["rider_id"] is None
    assert (await riders_by_id())[rider_id].active_orders_count == 0


async def test_order_validation(client, admin):
    store_id = await create_store()
    for bad in ({"amount": 0}, {"amount": -1}, {"customer_lat": 95}, {"customer_lng": 200}):
        assert (await client.post("/api/orders", json=order_body(store_id, **bad), headers=admin)).status_code == 422


# ---------------- 2-order rider cap ----------------
async def test_rider_cap_eleventh_order_waits_until_slot_frees(client, admin):
    store_id = await create_store(STORE_LAT, STORE_LNG)
    rider_ids = [await create_user(f"r{i}@test.dev", "rider", lat=STORE_LAT, lng=STORE_LNG) for i in range(5)]

    order_ids = []
    for _ in range(11):
        oid = (await client.post("/api/orders", json=order_body(store_id), headers=admin)).json()["id"]
        order_ids.append(oid)
        assert (await client.post(f"/api/orders/{oid}/accept", headers=admin)).status_code == 200

    statuses = [(await get_order(o)).status for o in order_ids]
    assert statuses[:10] == ["rider_assigned"] * 10
    eleventh = await get_order(order_ids[10])
    assert eleventh.status == "accepted" and eleventh.rider_id is None
    assert all(r.active_orders_count == 2 for r in (await riders_by_id()).values())

    # Retry loop must NOT assign while everyone is full.
    async with SessionLocal() as db:
        from app.services.simulation import retry_assignments

        assert await retry_assignments(db) == set()
        await db.rollback()

    for _ in range(10):
        await run_ticks()
        for r in (await riders_by_id()).values():
            assert 0 <= r.active_orders_count <= 2
        if (await get_order(order_ids[10])).status != "accepted":
            break

    eleventh = await get_order(order_ids[10])
    assert eleventh.status in ("rider_assigned", "picked_up", "delivered")
    assert eleventh.rider_id in rider_ids
    first_ten = [(await get_order(o)).status for o in order_ids[:10]]
    assert "delivered" in first_ten


# ---------------- simulation ----------------
async def test_auto_cancel_after_two_minutes(client, admin):
    store_id = await create_store()
    stale = (await client.post("/api/orders", json=order_body(store_id), headers=admin)).json()["id"]
    edge = (await client.post("/api/orders", json=order_body(store_id), headers=admin)).json()["id"]
    fresh = (await client.post("/api/orders", json=order_body(store_id), headers=admin)).json()["id"]
    accepted_old = (await client.post("/api/orders", json=order_body(store_id), headers=admin)).json()["id"]
    await client.post(f"/api/orders/{accepted_old}/accept", headers=admin)  # no riders -> stays accepted

    now = utcnow()
    async with SessionLocal() as db:
        await db.execute(update(Order).where(Order.id == stale).values(created_at=now - timedelta(seconds=121)))
        await db.execute(update(Order).where(Order.id == edge).values(created_at=now - timedelta(seconds=110)))
        await db.execute(update(Order).where(Order.id == accepted_old).values(created_at=now - timedelta(seconds=600)))
        await db.commit()

    await run_ticks()
    assert (await get_order(stale)).status == "cancelled"
    assert (await get_order(edge)).status == "placed"
    assert (await get_order(fresh)).status == "placed"
    assert (await get_order(accepted_old)).status == "accepted"  # only 'placed' auto-cancels


async def test_rider_moves_toward_store_then_customer(client, admin):
    store_id = await create_store(STORE_LAT, STORE_LNG)
    rider_id = await create_user("mover@test.dev", "rider", lat=STORE_LAT - 0.0025, lng=STORE_LNG)
    body = order_body(store_id, customer_lat=STORE_LAT + 0.0015)
    oid = (await client.post("/api/orders", json=body, headers=admin)).json()["id"]
    await client.post(f"/api/orders/{oid}/accept", headers=admin)

    await run_ticks()  # step = 0.0006 deg/tick
    r = (await riders_by_id())[rider_id]
    assert r.current_lat == pytest.approx(STORE_LAT - 0.0019)
    assert (await get_order(oid)).status == "rider_assigned"

    await run_ticks(4)  # 0.0019 remaining -> snaps to store on 4th tick
    order = await get_order(oid)
    assert order.status == "picked_up" and order.picked_up_at is not None
    assert (await riders_by_id())[rider_id].current_lat == STORE_LAT

    await run_ticks(3)  # 0.0015 to customer
    order = await get_order(oid)
    assert order.status == "delivered" and order.delivered_at is not None
    assert (await riders_by_id())[rider_id].active_orders_count == 0


async def test_analytics_and_rider_views(client, admin):
    store_id = await create_store(STORE_LAT, STORE_LNG)
    rider_id = await create_user("v@test.dev", "rider", lat=STORE_LAT, lng=STORE_LNG)
    a = (await client.post("/api/orders", json=order_body(store_id), headers=admin)).json()["id"]
    b = (await client.post("/api/orders", json=order_body(store_id), headers=admin)).json()["id"]
    await client.post(f"/api/orders/{a}/accept", headers=admin)
    await client.post(f"/api/orders/{b}/cancel", headers=admin)

    riders = (await client.get("/api/riders", headers=admin)).json()
    assert riders[0]["id"] == rider_id and [o["id"] for o in riders[0]["active_orders"]] == [a]

    mine = (await client.get("/api/riders/me/orders", headers=await auth_headers(client, "v@test.dev"))).json()
    assert [o["id"] for o in mine["active"]] == [a] and mine["past"] == []

    await run_ticks(3)
    stats = (await client.get("/api/analytics", headers=admin)).json()
    assert stats["total_orders"] == 2
    assert stats["status_counts"]["delivered"] == 1 and stats["status_counts"]["cancelled"] == 1
    assert stats["cancellation_rate"] == 50.0
    assert stats["avg_delivery_seconds"] is not None and stats["delivered_revenue"] == 250.5
    assert stats["orders_per_rider"][0] == {"rider_id": rider_id, "name": "v", "total": 1, "delivered": 1, "active": 0}

    filtered = (await client.get("/api/orders?status=cancelled", headers=admin)).json()
    assert [o["id"] for o in filtered] == [b]
