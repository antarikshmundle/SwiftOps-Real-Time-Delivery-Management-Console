from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field

Role = Literal["admin", "rider"]
OrderStatus = Literal["placed", "accepted", "rider_assigned", "picked_up", "delivered", "cancelled"]

Lat = Annotated[float, Field(ge=-90, le=90)]
Lng = Annotated[float, Field(ge=-180, le=180)]
Amount = Annotated[Decimal, Field(gt=0, max_digits=10, decimal_places=2)]
Name = Annotated[str, Field(min_length=1, max_length=120)]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- Auth / Users ----------
class UserCreate(BaseModel):
    name: Name
    email: EmailStr
    password: str = Field(min_length=6, max_length=72)
    role: Role = "rider"
    # Required for riders: starting location
    lat: Lat | None = None
    lng: Lng | None = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=72)


class UserOut(ORMModel):
    id: int
    name: str
    email: EmailStr
    role: Role
    created_at: datetime


class Token(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: UserOut


class TokenPayload(BaseModel):
    sub: str
    role: Role
    exp: int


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


# ---------- Riders ----------
class RiderOut(ORMModel):
    id: int
    user_id: int
    current_lat: float
    current_lng: float
    is_online: bool
    active_orders_count: int = Field(ge=0, le=2)


class RiderWithUser(RiderOut):
    user: UserOut


class RiderStatusUpdate(BaseModel):
    is_online: bool


# ---------- Orders ----------
class OrderCreate(BaseModel):
    store_id: int = Field(gt=0)
    customer_name: Name
    customer_lat: Lat
    customer_lng: Lng
    amount: Amount


class OrderStatusUpdate(BaseModel):
    status: OrderStatus


class OrderOut(ORMModel):
    id: int
    store_id: int
    rider_id: int | None
    customer_name: str
    customer_lat: float
    customer_lng: float
    amount: Decimal
    status: OrderStatus
    created_at: datetime
    accepted_at: datetime | None
    picked_up_at: datetime | None
    delivered_at: datetime | None


# ---------- Analytics ----------
class AnalyticsSummary(BaseModel):
    total_orders: int
    orders_by_status: dict[OrderStatus, int]
    total_revenue: Decimal
    avg_delivery_seconds: float | None
    riders_online: int
    riders_busy: int
