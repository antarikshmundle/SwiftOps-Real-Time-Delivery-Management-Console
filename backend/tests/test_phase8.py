from sqlalchemy import func, select

from app.database import SessionLocal
from app.models import Order, Rider
from tests.conftest import auth_headers, create_store, create_user


async def test_bulk_accept_respects_rider_cap(client, admin):
    store = await create_store(21.0, 79.0)
    r1 = await create_user("b1@test.dev", "rider", lat=21.0, lng=79.0)
    r2 = await create_user("b2@test.dev", "rider", lat=21.01, lng=79.0)
    await create_user("b3@test.dev", "rider", lat=21.0, lng=79.0, online=False)  # never eligible

    ids = []
    for i in range(12):
        body = {"store_id": store, "customer_name": f"C{i}", "customer_lat": 21.02, "customer_lng": 79.02, "amount": 100}
        ids.append((await client.post("/api/orders", json=body, headers=admin)).json()["id"])

    rider_headers = await auth_headers(client, "b1@test.dev")
    assert (await client.post("/api/orders/bulk-accept", headers=rider_headers)).status_code == 403

    res = await client.post("/api/orders/bulk-accept", headers=admin)
    assert res.status_code == 200, res.text
    data = res.json()
    # 10 oldest accepted; 2 online riders x 2-order cap = 4 assigned; rest queue as accepted.
    assert (data["accepted_count"], data["assigned_count"], data["waiting_count"]) == (10, 4, 6)
    assert data["order_ids"] == ids[:10]

    async with SessionLocal() as db:
        counts = dict((await db.execute(select(Order.status, func.count()).group_by(Order.status))).all())
        assert counts == {"rider_assigned": 4, "accepted": 6, "placed": 2}
        assigned = (await db.scalars(select(Order.id).where(Order.status == "rider_assigned").order_by(Order.id))).all()
        assert list(assigned) == ids[:4]  # oldest first
        for rid in (r1, r2):
            rider = await db.get(Rider, rid)
            assert rider.active_orders_count == 2
            n = await db.scalar(select(func.count()).where(Order.rider_id == rid, Order.status == "rider_assigned"))
            assert n == 2
        remaining = (await db.scalars(select(Order.id).where(Order.status == "placed").order_by(Order.id))).all()
        assert list(remaining) == ids[10:]

    # Second batch: remaining 2 accepted, but every online rider is full -> all waiting.
    data = (await client.post("/api/orders/bulk-accept", headers=admin)).json()
    assert (data["accepted_count"], data["assigned_count"], data["waiting_count"]) == (2, 0, 2)

    # Nothing left to accept.
    data = (await client.post("/api/orders/bulk-accept", headers=admin)).json()
    assert (data["accepted_count"], data["assigned_count"], data["waiting_count"]) == (0, 0, 0)
