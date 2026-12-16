import csv
import io

from app.database import SessionLocal
from app.models import Order
from app.services.simulation import tick
from tests.conftest import auth_headers, create_store, create_user

STORE_LAT, STORE_LNG = 21.1466, 79.0849


def body(store_id: int, name: str = "Cust", amount: float = 100) -> dict:
    # Customer ~33 m away: a rider at the store picks up on tick 1, delivers on tick 2.
    return {"store_id": store_id, "customer_name": name, "customer_lat": STORE_LAT + 0.0003,
            "customer_lng": STORE_LNG, "amount": amount}


async def run_ticks(n: int = 1) -> None:
    for _ in range(n):
        async with SessionLocal() as db:
            await tick(db)
            await db.commit()


async def get_order(order_id: int) -> Order:
    async with SessionLocal() as db:
        return await db.get(Order, order_id)


async def test_priority_toggle_and_queue_ordering(client, admin):
    store_id = await create_store(STORE_LAT, STORE_LNG)
    rider_id = await create_user("solo@test.dev", "rider", lat=STORE_LAT, lng=STORE_LNG)

    ids = [(await client.post("/api/orders", json=body(store_id, f"C{i}"), headers=admin)).json()["id"] for i in range(4)]
    o1, o2, o3, o4 = ids
    for oid in ids:
        assert (await client.post(f"/api/orders/{oid}/accept", headers=admin)).status_code == 200
    # Single rider capped at 2: o1, o2 assigned; o3 then o4 wait in FIFO order.
    assert [(await get_order(o)).status for o in ids] == ["rider_assigned", "rider_assigned", "accepted", "accepted"]

    # Toggle on/off/on; flag is part of the API payload.
    r = await client.post(f"/api/orders/{o4}/priority", headers=admin)
    assert r.status_code == 200 and r.json()["is_priority"] is True
    assert (await client.post(f"/api/orders/{o4}/priority", headers=admin)).json()["is_priority"] is False
    assert (await client.post(f"/api/orders/{o4}/priority", headers=admin)).json()["is_priority"] is True
    assert (await client.post(f"/api/orders/{o1}/priority", headers=admin)).json()["is_priority"] is True  # rider_assigned ok
    assert (await client.post(f"/api/orders/{o1}/priority", headers=admin)).json()["is_priority"] is False

    # Guards: terminal status, unknown order, rider role.
    done = (await client.post("/api/orders", json=body(store_id), headers=admin)).json()["id"]
    await client.post(f"/api/orders/{done}/cancel", headers=admin)
    r = await client.post(f"/api/orders/{done}/priority", headers=admin)
    assert r.status_code == 400 and "active orders" in r.json()["detail"]
    assert (await client.post("/api/orders/9999/priority", headers=admin)).status_code == 404
    rider_h = await auth_headers(client, "solo@test.dev")
    assert (await client.post(f"/api/orders/{o4}/priority", headers=rider_h)).status_code == 403

    # When the first slot frees, priority o4 jumps the FIFO queue ahead of older o3.
    for _ in range(6):
        await run_ticks()
        if (await get_order(o4)).status != "accepted":
            break
    assert (await get_order(o1)).status == "delivered"
    o4_row, o3_row = await get_order(o4), await get_order(o3)
    assert o4_row.rider_id == rider_id and o4_row.status in ("rider_assigned", "picked_up")
    assert o3_row.status == "accepted" and o3_row.rider_id is None

    # Rider task ordering: the priority order is served first. Since Phase 7's smart waypoint batching,
    # the older o2 at the same store (0 m away) may be stacked/picked up en route, but never delivered first.
    await run_ticks()
    assert (await get_order(o4)).status in ("picked_up", "delivered")
    assert (await get_order(o2)).status in ("rider_assigned", "picked_up")


async def test_csv_export(client, admin):
    store_id = await create_store(STORE_LAT, STORE_LNG)
    await create_user("csv@test.dev", "rider", lat=STORE_LAT, lng=STORE_LNG)
    delivered = (await client.post("/api/orders", json=body(store_id, "Delivered Dee", 250.5), headers=admin)).json()["id"]
    await client.post(f"/api/orders/{delivered}/accept", headers=admin)
    await run_ticks(2)
    cancelled = (await client.post("/api/orders", json=body(store_id, "=HYPERLINK(evil)"), headers=admin)).json()["id"]
    await client.post(f"/api/orders/{cancelled}/cancel", headers=admin)
    urgent = (await client.post("/api/orders", json=body(store_id, "Urgent Uma"), headers=admin)).json()["id"]
    await client.post(f"/api/orders/{urgent}/priority", headers=admin)

    r = await client.get("/api/analytics/export", headers=admin)
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/csv")
    assert "attachment" in r.headers["content-disposition"] and ".csv" in r.headers["content-disposition"]

    rows = list(csv.reader(io.StringIO(r.text)))
    assert rows[0] == ["order_id", "store", "rider", "customer_name", "amount", "status",
                       "is_priority", "created_at", "delivered_at", "delivery_seconds"]
    by_id = {int(row[0]): dict(zip(rows[0], row)) for row in rows[1:]}
    assert set(by_id) == {delivered, cancelled, urgent}

    d = by_id[delivered]
    assert d["status"] == "delivered" and d["rider"] == "csv" and d["amount"] == "250.50"
    assert d["created_at"].endswith("Z") and d["delivered_at"].endswith("Z")
    assert int(d["delivery_seconds"]) >= 0 and d["is_priority"] == "false"

    c = by_id[cancelled]
    assert c["status"] == "cancelled" and c["rider"] == "" and c["delivered_at"] == "" and c["delivery_seconds"] == ""
    assert c["customer_name"] == "'=HYPERLINK(evil)"  # formula injection neutralised

    assert by_id[urgent]["is_priority"] == "true" and by_id[urgent]["status"] == "placed"

    rider_h = await auth_headers(client, "csv@test.dev")
    assert (await client.get("/api/analytics/export", headers=rider_h)).status_code == 403
    assert (await client.get("/api/analytics/export")).status_code == 401
