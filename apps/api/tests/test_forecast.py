import pytest
from pydantic import ValidationError

from finruntime.contracts import ForecastInput
from finruntime.errors import Problem
from finruntime.forecast import run_forecast

INPUTS = {
    "opening_cash": "1000000.00",
    "monthly_cash_inflow": "200000.00",
    "monthly_cash_outflow": "300000.00",
    "inflow_growth_rate": "0.10",
    "outflow_growth_rate": "0.00",
    "horizon_months": 3,
    "currency": "INR",
    "period_start": "2027-01-01",
}


def test_master_fixture_and_equivalent_decimal_formats():
    baseline = run_forecast(ForecastInput(**INPUTS))
    equivalent = run_forecast(
        ForecastInput(**{**INPUTS, "opening_cash": "1000000", "inflow_growth_rate": "0.100"})
    )
    assert [row.closing_cash for row in baseline.periods] == ["900000.00", "820000.00", "762000.00"]
    assert baseline.preview_hash == equivalent.preview_hash
    assert baseline.input_hash == equivalent.input_hash


def test_half_even_rounding_and_month_rollover():
    preview = run_forecast(
        ForecastInput(
            **{
                **INPUTS,
                "opening_cash": "0",
                "monthly_cash_inflow": "0.05",
                "inflow_growth_rate": "0.5",
                "monthly_cash_outflow": "0",
                "period_start": "2027-12-01",
            }
        )
    )
    assert [row.inflow for row in preview.periods] == ["0.05", "0.08", "0.11"]
    assert preview.periods[1].period.isoformat() == "2028-01-01"
    assert preview.depletion_month == 0


@pytest.mark.parametrize(
    "field,value",
    [
        ("opening_cash", 100.01),
        ("opening_cash", "NaN"),
        ("opening_cash", "1.001"),
        ("period_start", "2027-01-03"),
        ("horizon_months", True),
        ("horizon_months", 13),
        ("source_snapshot_id", "some-dataset"),
    ],
)
def test_rejects_invalid_wire_inputs(field, value):
    with pytest.raises(ValidationError):
        ForecastInput(**{**INPUTS, field: value})


@pytest.mark.parametrize(
    "field,value", [("outflow_growth_rate", "-1"), ("monthly_cash_outflow", "-1")]
)
def test_rejects_invalid_business_inputs(field, value):
    with pytest.raises(Problem):
        run_forecast(ForecastInput(**{**INPUTS, field: value}))
