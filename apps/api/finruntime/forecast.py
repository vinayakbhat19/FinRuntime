import hashlib
import json
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_EVEN, Decimal, localcontext

from .contracts import ForecastInput, ForecastPeriod, ForecastPreview
from .errors import Problem

ENGINE_VERSION = "cash-growth-v1"
CENT = Decimal("0.01")


def canonical_hash(value: dict) -> str:
    data = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(data.encode("ascii")).hexdigest()


def money(value: Decimal) -> str:
    return format(value.quantize(CENT, rounding=ROUND_HALF_EVEN) or Decimal("0.00"), ".2f")


def run_forecast(
    inputs: ForecastInput,
    *,
    now: datetime | None = None,
    source_version=None,
    source_hash=None,
) -> ForecastPreview:
    inflow = Decimal(inputs.monthly_cash_inflow)
    outflow = Decimal(inputs.monthly_cash_outflow)
    opening = Decimal(inputs.opening_cash)
    growth_in = Decimal(inputs.inflow_growth_rate)
    growth_out = Decimal(inputs.outflow_growth_rate)
    for field, amount in (("monthly_cash_inflow", inflow), ("monthly_cash_outflow", outflow)):
        if amount < 0:
            raise Problem(422, "invalid_forecast", "Monthly flows must be nonnegative", field)
    for field, rate in (("inflow_growth_rate", growth_in), ("outflow_growth_rate", growth_out)):
        if not -1 < rate <= 1:
            raise Problem(422, "invalid_forecast", "Growth must be above -1 and at most 1", field)

    closing = opening
    depletion = 0 if opening <= 0 else None
    periods: list[ForecastPeriod] = []
    with localcontext() as context:
        # Covers the precision of the maximum 11 powers of a six-decimal growth factor.
        context.prec = 96
        normalized = inputs.model_copy(
            update={
                "opening_cash": money(opening),
                "monthly_cash_inflow": money(inflow),
                "monthly_cash_outflow": money(outflow),
                "inflow_growth_rate": format(growth_in or Decimal(0), ".6f"),
                "outflow_growth_rate": format(growth_out or Decimal(0), ".6f"),
            }
        )
        for offset in range(inputs.horizon_months):
            cash_in = (inflow * (1 + growth_in) ** offset).quantize(CENT, rounding=ROUND_HALF_EVEN)
            cash_out = (outflow * (1 + growth_out) ** offset).quantize(
                CENT, rounding=ROUND_HALF_EVEN
            )
            net = cash_in - cash_out
            closing += net
            if depletion is None and closing <= 0:
                depletion = offset + 1
            year_offset, month_index = divmod(inputs.period_start.month - 1 + offset, 12)
            periods.append(
                ForecastPeriod(
                    period=date(inputs.period_start.year + year_offset, month_index + 1, 1),
                    inflow=money(cash_in),
                    outflow=money(cash_out),
                    net_cash_flow=money(net),
                    closing_cash=money(closing),
                )
            )

    warnings = [
        "Monthly cash timing is assumed constant. Taxes, financing, debt and seasonality are excluded."
    ]
    if depletion is not None:
        warnings.append("Cash reaches zero or enters a funding shortfall within the projection.")
    input_data = normalized.model_dump(mode="json")
    if source_hash is not None:
        input_data.update(source_version=source_version, source_hash=source_hash)
    input_hash = canonical_hash(input_data)
    preview_hash = canonical_hash(
        {
            "engine_version": ENGINE_VERSION,
            "input_hash": input_hash,
            "periods": [row.model_dump(mode="json") for row in periods],
            "depletion_month": depletion,
            "warnings": warnings,
        }
    )
    return ForecastPreview(
        engine_version=ENGINE_VERSION,
        source_version=source_version,
        source_hash=source_hash,
        currency="INR",
        inputs=normalized,
        periods=periods,
        depletion_month=depletion,
        warnings=warnings,
        input_hash=input_hash,
        preview_hash=preview_hash,
        computed_at=now or datetime.now(UTC),
    )
