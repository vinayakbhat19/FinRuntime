from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

Identifier = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,39}$")]
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
DecimalText = Annotated[str, StringConstraints(pattern=r"^-?(0|[1-9][0-9]{0,13})(\.[0-9]{1,4})?$")]
FieldValue = str | int | bool | None
Values = Annotated[dict[Identifier, FieldValue], Field(max_length=50)]


class Shape(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ModuleField(Shape):
    key: Identifier
    label: Label | None = None
    type: Literal["text", "long_text", "integer", "decimal", "money", "boolean", "date", "select"]
    required: bool = False
    currency: Literal["INR"] | None = None
    min: DecimalText | None = None
    max: DecimalText | None = None
    options: list[Label] = Field(default_factory=list, max_length=30)
    default_value: FieldValue = None


class ThresholdCondition(Shape):
    field: Identifier
    op: Literal["gt"]
    value: DecimalText


class ThresholdAction(Shape):
    type: Literal["require_review"]
    role: Literal["approver", "reviewer"]


class ThresholdRule(Shape):
    key: Identifier
    when: ThresholdCondition
    action: ThresholdAction


class Workflow(Shape):
    initial: Literal["draft"] = "draft"
    states: list[Literal["draft", "submitted", "pending_review", "approved", "rejected"]] = Field(
        default_factory=lambda: ["draft", "pending_review", "approved", "rejected"],
        min_length=4,
        max_length=5,
    )

    @field_validator("states")
    @classmethod
    def supported_states(cls, states):
        if len(set(states)) != len(states) or not {
            "draft",
            "pending_review",
            "approved",
            "rejected",
        } <= set(states):
            raise ValueError("Include draft, pending_review, approved, and rejected once")
        return states


class ModuleConfig(Shape):
    format_version: Literal[1]
    module_key: Identifier
    label: Label
    fields: list[ModuleField] = Field(min_length=1, max_length=50)
    rules: list[ThresholdRule] = Field(default_factory=list, max_length=1)
    workflow: Workflow = Field(default_factory=Workflow)

    @model_validator(mode="after")
    def references(self):
        fields = {field.key: field for field in self.fields}
        if len(fields) != len(self.fields):
            raise ValueError("Field keys must be unique")
        for rule in self.rules:
            field = fields.get(rule.when.field)
            if not field or field.type != "money" or not field.required:
                raise ValueError("A threshold rule requires a required money field")
        return self


class ModulePayload(Shape):
    config: ModuleConfig


class RecordPayload(Shape):
    module_id: UUID
    values: Values


class SubmissionPayload(Shape):
    action: Literal["submit", "approve", "reject"]


class PolicyPayload(Shape):
    threshold: DecimalText
    currency: Literal["INR"]


class ModuleDetail(Shape):
    id: UUID
    key: Identifier
    label: str
    version: int
    config: ModuleConfig


class RecordDetail(Shape):
    id: UUID
    module_id: UUID
    schema_revision: int
    state: Literal["draft", "pending_review", "approved", "rejected"]
    values: Values
    version: int
    evaluation: dict[str, str | int | bool] | None = None


class PolicyDetail(Shape):
    id: UUID
    key: Identifier
    version: int
    currency: Literal["INR"]
    threshold: DecimalText
    rule: ThresholdRule


def iso_day(value: str) -> str:
    day = date.fromisoformat(value)
    if day.isoformat() != value:
        raise ValueError("Invalid ISO date")
    return value
