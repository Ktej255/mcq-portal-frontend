"""Pydantic request/response schemas for the Cashfree Payment Integration API."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field, field_validator

VALID_PLAN_TIERS = ("foundation", "plus", "pro", "ultimate")
VALID_BILLING_CYCLES = ("monthly", "yearly", "two-year", "three-year")


class CreateOrderRequest(BaseModel):
    """Request body for creating a new payment order."""

    model_config = {"extra": "forbid"}

    plan_tier: str = Field(..., description="Subscription plan tier")
    billing_cycle: str = Field(..., description="Billing cycle duration")
    customer_phone: Optional[str] = Field(
        default=None,
        description="Student 10-digit Indian mobile number for Cashfree checkout receipts",
    )

    @field_validator("plan_tier")
    @classmethod
    def validate_plan_tier(cls, v: str) -> str:
        v = v.strip().lower()
        if v not in VALID_PLAN_TIERS:
            raise ValueError(
                f"Invalid plan_tier '{v}'. Must be one of: {', '.join(VALID_PLAN_TIERS)}"
            )
        return v

    @field_validator("billing_cycle")
    @classmethod
    def validate_billing_cycle(cls, v: str) -> str:
        v = v.strip().lower()
        if v not in VALID_BILLING_CYCLES:
            raise ValueError(
                f"Invalid billing_cycle '{v}'. Must be one of: {', '.join(VALID_BILLING_CYCLES)}"
            )
        return v

    @field_validator("customer_phone")
    @classmethod
    def validate_customer_phone(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        digits = re.sub(r"\D", "", v)
        if len(digits) == 12 and digits.startswith("91"):
            digits = digits[2:]
        if not digits:
            return None
        if len(digits) != 10:
            raise ValueError("Please provide a valid 10-digit mobile number.")
        return digits


class RefundRequest(BaseModel):
    """Request body for initiating a refund (admin-only)."""

    model_config = {"extra": "forbid"}

    amount: Optional[int] = Field(
        default=None,
        gt=0,
        description="Partial refund amount in INR. If omitted, full refund is issued.",
    )


class CreateOrderResponse(BaseModel):
    order_id: str
    payment_session_id: str
    amount: int
    currency: str = "INR"
    plan_tier: str
    billing_cycle: str


class SubscriptionResponse(BaseModel):
    status: str
    plan_tier: Optional[str] = None
    billing_cycle: Optional[str] = None
    start_date: Optional[datetime] = None
    end_date: Optional[datetime] = None
    remaining_days: Optional[int] = None
    order_id: Optional[str] = None


class OrderHistoryItem(BaseModel):
    order_id: str
    plan_tier: str
    billing_cycle: str
    amount: int
    status: str
    refund_status: Optional[str] = None
    created_at: datetime


class OrderHistoryResponse(BaseModel):
    orders: list[OrderHistoryItem] = []
    total: int
    page: int
    page_size: int


class ErrorResponse(BaseModel):
    code: str
    message: str
