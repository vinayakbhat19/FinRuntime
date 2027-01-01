from decimal import Decimal, InvalidOperation
from uuid import uuid4

from pydantic import TypeAdapter, ValidationError

from .db import query
from .errors import Problem
from .module_models import (
    DecimalText,
    ModuleConfig,
    ModuleDetail,
    PolicyDetail,
    RecordDetail,
    iso_day,
)

NUMERIC = {"money", "decimal", "integer"}
NUMBER = TypeAdapter(DecimalText)
PERMISSIONS = {
    "actuals.replace": ("actuals:propose", {"owner", "finance_admin", "designer"}),
    "module.update": ("module:propose", {"owner", "finance_admin", "designer"}),
    "workspace.unfreeze": ("workspace:unfreeze:propose", {"owner"}),
    "budget.update": ("budget:propose", {"owner", "finance_admin", "designer"}),
    "module.create": ("module:propose", {"owner", "finance_admin", "designer"}),
    "record.create": ("record:propose", {"owner", "finance_admin", "designer", "operator"}),
    "record.update": ("record:propose", {"owner", "finance_admin", "designer", "operator"}),
    "record.transition": ("record:propose", {"owner", "finance_admin", "designer", "operator"}),
    "policy.update": ("policy:propose", {"owner", "finance_admin", "designer"}),
    "forecast.save": ("forecast:propose", {"owner", "finance_admin", "designer", "operator"}),
}


def value_error(key):
    return Problem(422, "invalid_field", "Value does not match the approved field", f"values.{key}")


def normalize(field, value):
    if value is None:
        if field.required:
            raise value_error(field.key)
        return None
    kind = field.type
    try:
        if kind == "boolean" and type(value) is bool:
            return value
        if kind == "integer" and type(value) is int and abs(value) < 10**14:
            amount = Decimal(value)
        elif kind in {"money", "decimal"} and isinstance(value, str):
            amount = Decimal(NUMBER.validate_python(value))
            if kind == "money" and amount != amount.quantize(Decimal("0.01")):
                raise ValueError("Invalid precision")
        elif kind == "date" and isinstance(value, str):
            return iso_day(value)
        elif kind == "select" and value in field.options:
            return value
        elif kind in {"text", "long_text"} and isinstance(value, str):
            if (
                value.strip()
                and len(value) <= (256 if kind == "text" else 2048)
                and "\x00" not in value
            ):
                return value
            raise ValueError("Invalid length")
        else:
            raise ValueError("Invalid type")
        if field.min is not None and amount < Decimal(field.min):
            raise ValueError("Below minimum")
        if field.max is not None and amount > Decimal(field.max):
            raise ValueError("Above maximum")
        if kind == "integer":
            return value
        precision = 2 if kind == "money" else 4
        return format(amount or Decimal(0), f".{precision}f")
    except (ValueError, InvalidOperation, ValidationError) as exc:
        raise value_error(field.key) from exc


def validate_config(config: ModuleConfig):
    for field in config.fields:
        if (field.type == "money") != (field.currency is not None):
            raise Problem(
                422,
                "invalid_model",
                "Money fields require INR currency",
                f"fields.{field.key}.currency",
            )
        if field.type == "select":
            if not field.options or len(set(field.options)) != len(field.options):
                raise Problem(422, "invalid_model", "Select options must be unique and nonempty")
        elif field.options:
            raise Problem(422, "invalid_model", "Options require a select field")
        if (field.min is not None or field.max is not None) and field.type not in NUMERIC:
            raise Problem(422, "invalid_model", "Bounds require a numeric field")
        if (
            field.min is not None
            and field.max is not None
            and Decimal(field.min) > Decimal(field.max)
        ):
            raise Problem(422, "invalid_model", "Minimum may not exceed maximum")
        if field.default_value is not None:
            normalize(field, field.default_value)
    for rule in config.rules:
        check_threshold(rule.when.value)
    return config


def check_threshold(value):
    threshold = Decimal(value)
    if threshold < 0 or threshold != threshold.quantize(Decimal("0.01")):
        raise Problem(
            422, "invalid_threshold", "Use a nonnegative INR amount with two decimal places"
        )
    return format(threshold or Decimal(0), ".2f")


def module_list(db, ws, *, module_id=None, cursor=None, limit=50):
    rows = query(
        db,
        """
        SELECT m.id,m.key,m.version,r.config FROM modules m JOIN module_revisions r
          ON r.workspace_id=m.workspace_id AND r.module_id=m.id AND r.version=m.version
        WHERE m.workspace_id=:ws AND (CAST(:id AS uuid) IS NULL OR m.id=:id)
          AND (CAST(:cursor AS uuid) IS NULL OR m.id<:cursor) ORDER BY m.id DESC LIMIT :limit
    """,
        ws=ws,
        id=module_id,
        cursor=cursor,
        limit=limit,
    ).mappings()
    return [ModuleDetail(**row, label=row["config"]["label"]) for row in rows]


def get_module(db, ws, module_id):
    modules = module_list(db, ws, module_id=module_id, limit=1)
    if not modules:
        raise Problem(404, "module_not_found", "Module was not found")
    return modules[0]


def records(db, ws, *, record_id=None, module_id=None, cursor=None, limit=50):
    rows = query(
        db,
        """
        SELECT id,module_id,schema_revision,state,values,evaluation,version FROM records
        WHERE workspace_id=:ws AND (CAST(:id AS uuid) IS NULL OR id=:id)
          AND (CAST(:module_id AS uuid) IS NULL OR module_id=:module_id)
          AND (CAST(:cursor AS uuid) IS NULL OR id<:cursor) ORDER BY id DESC LIMIT :limit
    """,
        ws=ws,
        id=record_id,
        module_id=module_id,
        cursor=cursor,
        limit=limit,
    ).mappings()
    return [RecordDetail(**row) for row in rows]


def get_record(db, ws, record_id):
    matches = records(db, ws, record_id=record_id, limit=1)
    if not matches:
        raise Problem(404, "record_not_found", "Record was not found")
    return matches[0]


def policy_for(module):
    if module.config.rules:
        rule = module.config.rules[0]
        return PolicyDetail(
            id=module.id,
            key=rule.key,
            version=module.version,
            currency="INR",
            threshold=rule.when.value,
            rule=rule,
        )
    raise Problem(404, "policy_not_found", "Policy was not found")


def target_version(request, version):
    if request.expected_target_version != version:
        raise Problem(409, "stale_version", "Refresh the resource and submit a new proposal")


def module_diff(db, ws, request):
    payload = request.payload
    if request.kind == "module.create":
        config = validate_config(payload.config)
        if query(
            db,
            "SELECT 1 FROM modules WHERE workspace_id=:ws AND key=:key",
            ws=ws,
            key=config.module_key,
        ).first():
            raise Problem(409, "module_exists", "The module key is already in use")
        return None, {"config": config.model_dump(mode="json"), "version": 1}, []
    if request.kind == "module.update":
        module = get_module(db, ws, request.target_id)
        target_version(request, module.version)
        config = validate_config(payload.config)
        if module.key != config.module_key:
            raise Problem(422, "immutable_module_key", "The module identifier cannot be changed")
        previous = {field.key: (field.type, field.currency) for field in module.config.fields}
        requested = {field.key: (field.type, field.currency) for field in config.fields}
        if any(requested.get(key) != signature for key, signature in previous.items()):
            raise Problem(
                422, "incompatible_schema", "Existing field keys and types must be preserved"
            )
        return (
            module.model_dump(mode="json"),
            {
                "config": config.model_dump(mode="json"),
                "version": module.version + 1,
            },
            ["Existing records retain their original schema revision."],
        )
    if request.kind == "policy.update":
        module = get_module(db, ws, request.target_id)
        target_version(request, module.version)
        policy = policy_for(module)
        threshold = check_threshold(payload.threshold)
        return (
            policy.model_dump(mode="json"),
            {
                "threshold": threshold,
                "currency": "INR",
                "version": module.version + 1,
            },
            ["This change applies to future submissions."],
        )
    record = None
    if request.kind != "record.create":
        record = get_record(db, ws, request.target_id)
        target_version(request, record.version)
    if request.kind == "record.transition":
        return transition_diff(db, ws, payload.action, record)
    module = get_module(db, ws, payload.module_id)
    if record is not None and (record.module_id != module.id or record.state != "draft"):
        raise Problem(409, "record_not_editable", "Only draft records in this module can be edited")
    revision = record.schema_revision if record else module.version
    config = query(
        db,
        """
        SELECT config FROM module_revisions WHERE workspace_id=:ws AND module_id=:id AND version=:version
    """,
        ws=ws,
        id=module.id,
        version=revision,
    ).scalar_one()
    fields = ModuleConfig.model_validate(config).fields
    keys = {field.key for field in fields}
    if set(payload.values) - keys:
        raise Problem(422, "unknown_field", "A value refers to an unknown field")
    raw = (record.values if record else {}) | payload.values
    values = {
        field.key: normalize(field, raw.get(field.key, field.default_value)) for field in fields
    }
    return (
        record.model_dump(mode="json") if record else None,
        {
            "module_id": str(module.id),
            "schema_revision": revision,
            "values": values,
            "state": "draft",
            "version": record.version + 1 if record else 1,
        },
        ["A saved draft does not authorize spending."],
    )


def transition_diff(db, ws, action, record):
    if action == "submit" and record.state == "draft":
        module = get_module(db, ws, record.module_id)
        evaluation = {"policy_revision": module.version, "requires_review": False}
        if module.config.rules:
            rule = module.config.rules[0]
            value = record.values.get(rule.when.field)
            if value is None:
                raise Problem(422, "missing_policy_input", "Submission requires the policy amount")
            evaluation.update(
                {
                    "rule_key": rule.key,
                    "actual": value,
                    "threshold": rule.when.value,
                    "requires_review": Decimal(value) > Decimal(rule.when.value),
                }
            )
        state = "pending_review" if evaluation["requires_review"] else "approved"
    elif action in {"approve", "reject"} and record.state == "pending_review":
        state = "approved" if action == "approve" else "rejected"
        evaluation = record.evaluation
    else:
        raise Problem(409, "invalid_transition", "The requested transition is unavailable")
    return (
        record.model_dump(mode="json"),
        {
            "state": state,
            "evaluation": evaluation,
            "version": record.version + 1,
        },
        ["This is an internal authorization. No payment is initiated."],
    )


def apply_module_change(db, ws, row, after):
    import json

    kind = row["kind"]
    target = row["target_id"]
    version = after["version"]
    if kind == "module.create":
        target = uuid4()
        config = after["config"]
        query(
            db,
            "INSERT INTO modules (workspace_id,id,key) VALUES (:ws,:id,:key)",
            ws=ws,
            id=target,
            key=config["module_key"],
        )
    elif kind == "module.update":
        config = after["config"]
        query(
            db,
            "UPDATE modules SET version=:v WHERE workspace_id=:ws AND id=:id",
            ws=ws,
            id=target,
            v=version,
        )
    elif kind == "policy.update":
        module = get_module(db, ws, target)
        config = module.config.model_dump(mode="json")
        config["rules"][0]["when"]["value"] = after["threshold"]
        query(
            db,
            "UPDATE modules SET version=:v WHERE workspace_id=:ws AND id=:id",
            ws=ws,
            id=target,
            v=version,
        )
    if kind in {"module.create", "module.update", "policy.update"}:
        query(
            db,
            """
            INSERT INTO module_revisions (workspace_id,module_id,version,config,proposal_id)
            VALUES (:ws,:id,:v,CAST(:config AS jsonb),:proposal)
        """,
            ws=ws,
            id=target,
            v=version,
            config=json.dumps(config),
            proposal=row["id"],
        )
        return "module", target, version
    if kind == "record.create":
        target = uuid4()
        query(
            db,
            """
            INSERT INTO records (workspace_id,id,module_id,schema_revision,state,values)
            VALUES (:ws,:id,:module,:revision,'draft',CAST(:values AS jsonb))
        """,
            ws=ws,
            id=target,
            module=after["module_id"],
            revision=after["schema_revision"],
            values=json.dumps(after["values"]),
        )
    elif kind == "record.update":
        query(
            db,
            """
            UPDATE records SET values=CAST(:values AS jsonb),version=:v WHERE workspace_id=:ws AND id=:id
        """,
            ws=ws,
            id=target,
            v=version,
            values=json.dumps(after["values"]),
        )
    else:
        prior = get_record(db, ws, target)
        evaluation = json.dumps(after["evaluation"])
        query(
            db,
            """
            UPDATE records SET state=:state,evaluation=CAST(:evaluation AS jsonb),version=:v
            WHERE workspace_id=:ws AND id=:id
        """,
            ws=ws,
            id=target,
            v=version,
            state=after["state"],
            evaluation=evaluation,
        )
        query(
            db,
            """
            INSERT INTO record_transitions
              (workspace_id,record_id,record_version,from_state,to_state,evaluation,proposal_id)
            VALUES (:ws,:id,:v,:prior,:state,CAST(:evaluation AS jsonb),:proposal)
        """,
            ws=ws,
            id=target,
            v=version,
            prior=prior.state,
            state=after["state"],
            evaluation=evaluation,
            proposal=row["id"],
        )
    return "record", target, version
