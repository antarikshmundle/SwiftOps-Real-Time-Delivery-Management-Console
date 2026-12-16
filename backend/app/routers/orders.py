from fastapi import APIRouter

router = APIRouter(prefix="/orders", tags=["orders"])

# Phase 2: create/list/get orders, status transitions (validated in services.dispatch)
