from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints, field_validator, model_validator

from .module_models import Identifier, Label, Shape

Amount = Annotated[str, StringConstraints(pattern=r"^(0|[1-9][0-9]{0,13})(\.[0-9]{1,2})?$")]


class FinancialLine(Shape):
    period: date
    category_key: Identifier
    kind: Literal["inflow", "outflow"]
    amount: Amount

    @field_validator("period")
    @classmethod
    def first_day(cls, day):
        if day.day != 1:
            raise ValueError("Use the first day of the month")
        return day


class BudgetPayload(Shape):
    name: Label
    currency: Literal["INR"]
    lines: list[FinancialLine] = Field(min_length=1, max_length=50)

    @model_validator(mode="after")
    def unique_lines(self):
        if len({(line.period, line.category_key, line.kind) for line in self.lines}) != len(
            self.lines
        ):
            raise ValueError("Budget lines must be unique by month, category, and direction")
        return self


class Snapshot(Shape):
    id: UUID
    version: int
    snapshot_hash: str
    currency: Literal["INR"] = "INR"
    as_of: date
    synthetic: bool


class ApprovedActual(Shape):
    id: UUID
    snapshot_id: UUID
    period: date
    category_key: Identifier
    kind: Literal["inflow", "outflow"]
    amount: str
    currency: Literal["INR"] = "INR"


class BudgetVersion(Shape):
    id: UUID
    version: int
    name: Label
    currency: Literal["INR"] = "INR"
    lines: list[FinancialLine]


class VarianceRow(Shape):
    period: date
    category_key: Identifier
    kind: Literal["inflow", "outflow"]
    planned_amount: str
    actual_amount: str
    variance_amount: str
    variance_pct: str | None
    favorable: bool | None


class VarianceReport(Shape):
    currency: Literal["INR"] = "INR"
    snapshot: Snapshot | None
    budget_version: int | None
    rows: list[VarianceRow]


class Overview(Shape):
    currency: Literal["INR"] = "INR"
    snapshot: Snapshot | None
    budget_version: int | None
    latest_forecast_id: UUID | None
    active_modules_count: int
    pending_proposals_count: int
    opening_cash: str | None
    mtd_inflow: str | None
    mtd_outflow: str | None
    mtd_net: str | None


class ActualsPayload(Shape):
    as_of: date
    opening_cash: Annotated[
        str, StringConstraints(pattern=r"^-?(0|[1-9][0-9]{0,13})(\.[0-9]{1,2})?$")
    ]
    currency: Literal["INR"]
    synthetic: Literal[True]
    lines: list[FinancialLine] = Field(min_length=1, max_length=50)

    @model_validator(mode="after")
    def valid_snapshot(self):
        if len({(line.period, line.category_key, line.kind) for line in self.lines}) != len(
            self.lines
        ):
            raise ValueError("Actuals must be unique by month, category, and direction")
        if any(line.period > self.as_of for line in self.lines):
            raise ValueError("Actuals periods may not be later than the snapshot date")
        return self
