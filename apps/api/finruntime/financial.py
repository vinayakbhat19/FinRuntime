import json
from datetime import date
from decimal import Decimal
from uuid import uuid4

from .db import query
from .errors import Problem
from .financial_models import (
    ApprovedActual,
    BudgetVersion,
    FinancialLine,
    Snapshot,
    VarianceReport,
    VarianceRow,
)
from .forecast import canonical_hash, money


def snapshot(db, ws, snapshot_id=None):
    return (
        query(
            db,
            """
        SELECT a.id,a.version,a.snapshot_hash,a.as_of,a.synthetic,a.opening_cash
        FROM actual_sets a LEFT JOIN financial_heads h
          ON h.workspace_id=a.workspace_id AND h.actual_set_id=a.id
        WHERE a.workspace_id=:ws AND (
            (CAST(:id AS uuid) IS NULL AND h.actual_set_id IS NOT NULL) OR a.id=:id
        )
    """,
            ws=ws,
            id=snapshot_id,
        )
        .mappings()
        .first()
    )


def snapshot_model(row):
    return Snapshot(**{key: value for key, value in row.items() if key != "opening_cash"})


def latest_flows(db, ws, row):
    if row is None:
        return None
    return (
        query(
            db,
            """
        SELECT sum(amount) FILTER (WHERE kind='inflow') AS inflow,
               sum(amount) FILTER (WHERE kind='outflow') AS outflow
        FROM actual_rows WHERE workspace_id=:ws AND snapshot_id=:id
        AND period=date_trunc('month', CAST(:as_of AS date))::date
    """,
            ws=ws,
            id=row["id"],
            as_of=row["as_of"],
        )
        .mappings()
        .one()
    )


def actuals(db, ws, cursor, limit):
    rows = query(
        db,
        """
        SELECT a.id,a.snapshot_id,a.period,a.category_key,a.kind,a.amount FROM actual_rows a
        JOIN financial_heads h ON h.workspace_id=a.workspace_id AND h.actual_set_id=a.snapshot_id
        WHERE a.workspace_id=:ws AND (CAST(:cursor AS uuid) IS NULL OR a.id<:cursor)
        ORDER BY a.id DESC LIMIT :limit
    """,
        ws=ws,
        cursor=cursor,
        limit=limit,
    ).mappings()
    return [ApprovedActual(**(dict(row) | {"amount": money(row["amount"])})) for row in rows]


def budgets(db, ws):
    row = (
        query(
            db,
            """
        SELECT b.id,b.version,b.name,b.lines FROM budget_versions b JOIN financial_heads h
        ON h.workspace_id=b.workspace_id AND h.budget_id=b.id WHERE b.workspace_id=:ws
    """,
            ws=ws,
        )
        .mappings()
        .first()
    )
    return BudgetVersion(**row) if row else None


def variance(db, ws, period):
    approved = snapshot(db, ws)
    budget = budgets(db, ws)
    approved_totals = {}
    if approved:
        approved_totals = {
            (row["period"], row["category_key"], row["kind"]): row["amount"]
            for row in query(
                db,
                """
                SELECT period,category_key,kind,amount FROM actual_rows
                WHERE workspace_id=:ws AND snapshot_id=:id
                AND (CAST(:period AS date) IS NULL OR period=:period)
                ORDER BY period,category_key,kind LIMIT 501
            """,
                ws=ws,
                id=approved["id"],
                period=period,
            ).mappings()
        }
    planned = (
        {
            (line.period, line.category_key, line.kind): Decimal(line.amount)
            for line in budget.lines
            if period is None or line.period == period
        }
        if budget
        else {}
    )
    keys = set(planned) | set(approved_totals)
    if len(keys) > 500:
        raise Problem(
            422, "period_required", "Select a specific month to limit the variance report"
        )
    rows = []
    for key in sorted(keys):
        month, category, kind = key
        actual = approved_totals.get(key, Decimal(0))
        plan = planned.get(key, Decimal(0))
        difference = actual - plan
        rows.append(
            VarianceRow(
                period=month,
                category_key=category,
                kind=kind,
                actual_amount=money(actual),
                planned_amount=money(plan),
                variance_amount=money(difference),
                variance_pct=money(difference / plan * 100) if plan else None,
                favorable=(difference > 0) == (kind == "inflow") if difference else None,
            )
        )
    return VarianceReport(
        snapshot=snapshot_model(approved) if approved else None,
        budget_version=budget.version if budget else None,
        rows=rows,
    )


def budget_diff(db, ws, request):
    current = budgets(db, ws)
    if current and (
        current.id != request.target_id or current.version != request.expected_target_version
    ):
        raise Problem(409, "stale_version", "Refresh the approved budget and submit a new proposal")
    if not current and (
        request.target_id is not None or request.expected_target_version is not None
    ):
        raise Problem(409, "stale_version", "There is no active budget with that version")
    payload = request.payload.model_dump(mode="json")
    for line in payload["lines"]:
        line["amount"] = money(Decimal(line["amount"]))
    payload["lines"].sort(key=lambda line: (line["period"], line["category_key"], line["kind"]))
    return (
        current.model_dump(mode="json") if current else None,
        {
            **payload,
            "version": current.version + 1 if current else 1,
        },
        ["The approved revision replaces the active budget. Historical revisions remain stored."],
    )


def apply_budget(db, ws, proposal, after):
    target = uuid4()
    query(
        db,
        """
        INSERT INTO budget_versions (workspace_id,id,version,name,lines,proposal_id)
        VALUES (:ws,:id,:version,:name,CAST(:lines AS jsonb),:proposal)
    """,
        ws=ws,
        id=target,
        version=after["version"],
        name=after["name"],
        lines=json.dumps(after["lines"]),
        proposal=proposal["id"],
    )
    query(
        db,
        """
        INSERT INTO financial_heads (workspace_id,budget_id) VALUES (:ws,:id)
        ON CONFLICT (workspace_id) DO UPDATE SET budget_id=EXCLUDED.budget_id
    """,
        ws=ws,
        id=target,
    )
    return "budget", target, after["version"]


def seed_synthetic(db, workspace_id):
    snapshot_id, budget_id = uuid4(), uuid4()
    actual_lines = []
    budget_lines = []
    for month in range(1, 7):
        period = date(2026, month, 1)
        for kind, category, actual, planned in (
            ("inflow", "sales", 180000 + 5000 * month, 200000),
            ("outflow", "operations", 220000 + 7500 * month, 240000),
        ):
            actual_lines.append(
                FinancialLine(
                    period=period,
                    category_key=category,
                    kind=kind,
                    amount=money(Decimal(actual)),
                ).model_dump(mode="json")
            )
            budget_lines.append(
                FinancialLine(
                    period=period,
                    category_key=category,
                    kind=kind,
                    amount=money(Decimal(planned)),
                ).model_dump(mode="json")
            )
    snapshot_hash = canonical_hash(
        {
            "currency": "INR",
            "as_of": "2026-06-30",
            "opening_cash": "1000000.00",
            "rows": actual_lines,
        }
    )
    query(
        db,
        """
        INSERT INTO actual_sets (workspace_id,id,version,snapshot_hash,as_of,synthetic,opening_cash)
        VALUES (:ws,:id,1,:hash,'2026-06-30',true,1000000.00)
    """,
        ws=workspace_id,
        id=snapshot_id,
        hash=snapshot_hash,
    )
    for line in actual_lines:
        query(
            db,
            """
            INSERT INTO actual_rows (workspace_id,id,snapshot_id,period,category_key,kind,amount)
            VALUES (:ws,:id,:snapshot,:period,:category_key,:kind,:amount)
        """,
            ws=workspace_id,
            id=uuid4(),
            snapshot=snapshot_id,
            **line,
        )
    query(
        db,
        """
        INSERT INTO budget_versions (workspace_id,id,version,name,lines)
        VALUES (:ws,:id,1,'Synthetic opening budget',CAST(:lines AS jsonb))
    """,
        ws=workspace_id,
        id=budget_id,
        lines=json.dumps(budget_lines),
    )
    query(
        db,
        """
        INSERT INTO financial_heads (workspace_id,actual_set_id,budget_id)
        VALUES (:ws,:actual,:budget)
    """,
        ws=workspace_id,
        actual=snapshot_id,
        budget=budget_id,
    )


def actuals_diff(db, ws, request):
    current = snapshot(db, ws)
    if current and (
        current["id"] != request.target_id or current["version"] != request.expected_target_version
    ):
        raise Problem(
            409, "stale_version", "Refresh the approved actuals and submit a new proposal"
        )
    if not current and (
        request.target_id is not None or request.expected_target_version is not None
    ):
        raise Problem(409, "stale_version", "There is no active snapshot with that version")
    payload = request.payload.model_dump(mode="json")
    payload["opening_cash"] = money(Decimal(payload["opening_cash"]))
    for line in payload["lines"]:
        line["amount"] = money(Decimal(line["amount"]))
    payload["lines"].sort(key=lambda line: (line["period"], line["category_key"], line["kind"]))
    return (
        snapshot_model(current).model_dump(mode="json") if current else None,
        {
            **payload,
            "version": current["version"] + 1 if current else 1,
            "snapshot_hash": canonical_hash(payload),
        },
        ["This publishes a synthetic snapshot. Older approved snapshots remain available."],
    )


def apply_actuals(db, ws, row, after):
    target = uuid4()
    query(
        db,
        """
        INSERT INTO actual_sets
          (workspace_id,id,version,snapshot_hash,as_of,synthetic,opening_cash,proposal_id)
        VALUES (:ws,:id,:v,:hash,:as_of,true,:opening_cash,:proposal)
    """,
        ws=ws,
        id=target,
        v=after["version"],
        hash=after["snapshot_hash"],
        as_of=after["as_of"],
        opening_cash=after["opening_cash"],
        proposal=row["id"],
    )
    for line in after["lines"]:
        query(
            db,
            """
            INSERT INTO actual_rows (workspace_id,id,snapshot_id,period,category_key,kind,amount)
            VALUES (:ws,:id,:snapshot,:period,:category_key,:kind,:amount)
        """,
            ws=ws,
            id=uuid4(),
            snapshot=target,
            **line,
        )
    query(
        db,
        """
        INSERT INTO financial_heads (workspace_id,actual_set_id) VALUES (:ws,:id)
        ON CONFLICT (workspace_id) DO UPDATE SET actual_set_id=EXCLUDED.actual_set_id
    """,
        ws=ws,
        id=target,
    )
    return "actuals", target, after["version"]
