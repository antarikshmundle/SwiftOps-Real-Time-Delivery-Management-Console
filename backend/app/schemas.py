from datetime import datetime, timezone
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, EmailStr, Field, PlainSerializer


def _as_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


# All stored timestamps are UTC; SQLite drops tzinfo, so normalise for clients.
UtcDatetime = Annotated[datetime, AfterValidator(_as_utc)]

Role = Literal["admin", "rider"]
OrderStatus = Literal["placed", "accepted", "rider_assigned", "picked_up", "delivered", "cancelled"]

Lat = Annotated[float, Field(ge=-90, le=90)]
Lng = Annotated[float, Field(ge=-180, le=180)]
Amount = Annotated[Decimal, Field(gt=0, max_digits=10, decimal_places=2)]
MoneyOut = Annotated[Decimal, PlainSerializer(float, return_type=float, when_used="json")]
Name = Annotated[str, Field(min_length=1, max_length=120)]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- Auth / Users ----------
class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=72)


class UserOut(ORMModel):
    id: int
    name: str
    email: str
    role: Role


class Token(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: UserOut


# ---------- Stores ----------
class StoreCreate(BaseModel):
    name: Name
    address: str = Field(min_length=1, max_length=255)
    lat: Lat
    lng: Lng


class StoreOut(ORMModel):
    id: int
    name: str
    address: str
    lat: float
    lng: float


class StoreWithSurge(StoreOut):
    surge_multiplier: float = 1.0  # 1.0 | 1.25 | 1.5
    active_orders: int = 0  # uncompleted orders at this store (demand)
    nearby_free_slots: int = 0  # free slots of online riders within SURGE_RADIUS_KM (supply)


# ---------- Riders ----------
class RiderBrief(ORMModel):
    id: int
    user_id: int
    name: str
    current_lat: float
    current_lng: float
    is_online: bool
    active_orders_count: int = Field(ge=0, le=2)


class RiderAvailabilityUpdate(BaseModel):
    is_online: bool


# ---------- Orders ----------
class OrderCreate(BaseModel):
    store_id: int = Field(gt=0)
    customer_name: Name
    customer_lat: Lat
    customer_lng: Lng
    amount: Amount


class BulkAcceptResult(BaseModel):
    accepted_count: int
    assigned_count: int
    waiting_count: int
    order_ids: list[int] = []


class ReassignRequest(BaseModel):
    rider_id: int | None = Field(default=None, gt=0)  # omit -> nearest eligible rider


class OrderOut(ORMModel):
    id: int
    store_id: int
    rider_id: int | None
    customer_name: str
    customer_lat: float
    customer_lng: float
    amount: MoneyOut
    status: OrderStatus
    is_priority: bool = False
    eta_seconds: int | None = None  # live, active orders only (Order.eta_seconds)
    created_at: UtcDatetime
    accepted_at: UtcDatetime | None
    picked_up_at: UtcDatetime | None
    delivered_at: UtcDatetime | None
    cancelled_at: UtcDatetime | None = None


class OrderDetail(OrderOut):
    store: StoreOut
    rider: RiderBrief | None


class RiderAdminOut(RiderBrief):
    email: str
    active_orders: list[OrderOut]


class RiderOrdersOut(BaseModel):
    rider: RiderBrief
    active: list[OrderDetail]
    past: list[OrderDetail]


# ---------- Analytics ----------
class RiderStats(BaseModel):
    rider_id: int
    name: str
    total: int
    delivered: int
    active: int


class AnalyticsOut(BaseModel):
    total_orders: int
    status_counts: dict[OrderStatus, int]
    avg_delivery_seconds: float | None
    avg_delivery_minutes: float | None
    cancellation_rate: float
    delivered_revenue: float
    orders_per_rider: list[RiderStats]
