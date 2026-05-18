from pathlib import Path
import sys


REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from modules.Compliance_TDS.backend.threshold_engine import (
    AggregateThresholdState,
    build_aggregate_threshold_key,
    evaluate_threshold_decision,
    is_aggregate_tracking_excluded_transaction,
    resolve_taxable_base_amount,
    sync_taxable_to_amount_fields,
)
from modules.Compliance_TDS.backend.filing.validators import compute_26q_tds


def _decide(
    states: dict[str, AggregateThresholdState],
    *,
    key: str,
    amount: float,
    single: float,
    aggregate: float,
    computation_type: str = "from_zero",
    aggregate_candidate: bool = True,
):
    state = states.setdefault(key, AggregateThresholdState())
    return evaluate_threshold_decision(
        state,
        amount=amount,
        single_threshold_limit=single,
        aggregate_threshold_limit=aggregate,
        computation_type=computation_type,
        aggregate_candidate=aggregate_candidate,
    )


def test_aggregate_not_crossed_no_tds() -> None:
    states: dict[str, AggregateThresholdState] = {}
    key = build_aggregate_threshold_key("ABCDE1234F", "professional_fees", "2025-26")

    first = _decide(states, key=key, amount=60, single=100, aggregate=250)
    second = _decide(states, key=key, amount=70, single=100, aggregate=250)

    assert first.threshold_status == "not_passed"
    assert second.threshold_status == "not_passed"
    assert first.taxable_amount == 0.0
    assert second.taxable_amount == 0.0
    assert states[key].threshold_crossed is False
    assert states[key].previous_unapplied_taxable_amount == 130.0


def test_single_transaction_threshold_crossed_applies_immediately() -> None:
    states: dict[str, AggregateThresholdState] = {}
    key = build_aggregate_threshold_key("ABCDE1234F", "professional_fees", "2025-26")

    from_zero = _decide(states, key=key, amount=120, single=100, aggregate=500, computation_type="from_zero")
    after_threshold = _decide(states, key=key, amount=120, single=100, aggregate=500, computation_type="after_threshold")

    assert from_zero.threshold_status == "single_passed"
    assert from_zero.taxable_amount == 120.0
    assert after_threshold.threshold_status == "single_passed"
    assert after_threshold.taxable_amount == 20.0


def test_single_transaction_equal_to_threshold_is_not_exceeded() -> None:
    states: dict[str, AggregateThresholdState] = {}
    key = build_aggregate_threshold_key("ABCDE1234F", "professional_fees", "2025-26")

    equal_amount = _decide(states, key=key, amount=30000, single=30000, aggregate=90000)
    above_amount = _decide(states, key=key, amount=30001, single=30000, aggregate=90000)

    assert equal_amount.threshold_status == "not_passed"
    assert equal_amount.threshold_passed is False
    assert equal_amount.taxable_amount == 0.0
    assert above_amount.threshold_status == "single_passed"
    assert above_amount.threshold_passed is True
    assert above_amount.taxable_amount == 30001.0


def test_aggregate_crossed_first_time_taxes_previous_unapplied_plus_current() -> None:
    states: dict[str, AggregateThresholdState] = {}
    key = build_aggregate_threshold_key("ABCDE1234F", "professional_fees", "2025-26")

    _decide(states, key=key, amount=80, single=100, aggregate=200, computation_type="after_threshold")
    _decide(states, key=key, amount=90, single=100, aggregate=200, computation_type="after_threshold")
    breach = _decide(states, key=key, amount=50, single=100, aggregate=200, computation_type="after_threshold")

    assert breach.threshold_status == "aggregate_passed"
    assert breach.taxable_amount == 220.0
    assert breach.aggregate_breach_applied_on_cumulative is True
    assert states[key].threshold_crossed is True
    assert states[key].previous_unapplied_taxable_amount == 0.0


def test_aggregate_equal_to_threshold_is_not_exceeded() -> None:
    states: dict[str, AggregateThresholdState] = {}
    key = build_aggregate_threshold_key("ABCDE1234F", "professional_fees", "2025-26")

    first = _decide(states, key=key, amount=20000, single=60000, aggregate=30000)
    equal_total = _decide(states, key=key, amount=10000, single=60000, aggregate=30000)

    assert first.threshold_status == "not_passed"
    assert equal_total.threshold_status == "not_passed"
    assert equal_total.threshold_passed is False
    assert equal_total.taxable_amount == 0.0
    assert states[key].threshold_crossed is False

    above_total = _decide(states, key=key, amount=1, single=60000, aggregate=30000)

    assert above_total.threshold_status == "aggregate_passed"
    assert above_total.threshold_passed is True
    assert above_total.taxable_amount == 30001.0
    assert above_total.aggregate_breach_applied_on_cumulative is True


def test_subsequent_transactions_after_aggregate_cross_use_current_only() -> None:
    states: dict[str, AggregateThresholdState] = {}
    key = build_aggregate_threshold_key("ABCDE1234F", "professional_fees", "2025-26")

    _decide(states, key=key, amount=80, single=100, aggregate=200)
    _decide(states, key=key, amount=90, single=100, aggregate=200)
    _decide(states, key=key, amount=50, single=100, aggregate=200)
    next_tx = _decide(states, key=key, amount=40, single=100, aggregate=200)

    assert next_tx.threshold_status == "aggregate_passed"
    assert next_tx.taxable_amount == 40.0
    assert next_tx.aggregate_breach_applied_on_cumulative is False
    assert states[key].previous_unapplied_taxable_amount == 0.0


def test_separate_pan_do_not_aggregate_together() -> None:
    states: dict[str, AggregateThresholdState] = {}
    key_pan_a = build_aggregate_threshold_key("AAAAA1111A", "rent", "2025-26")
    key_pan_b = build_aggregate_threshold_key("BBBBB2222B", "rent", "2025-26")

    _decide(states, key=key_pan_a, amount=90, single=200, aggregate=180)
    _decide(states, key=key_pan_b, amount=150, single=200, aggregate=180)
    pan_a_third = _decide(states, key=key_pan_a, amount=80, single=200, aggregate=180)
    pan_b_second = _decide(states, key=key_pan_b, amount=40, single=200, aggregate=180)

    assert pan_a_third.threshold_status == "not_passed"
    assert pan_a_third.taxable_amount == 0.0
    assert states[key_pan_a].threshold_crossed is False
    assert pan_b_second.threshold_status == "aggregate_passed"
    assert pan_b_second.taxable_amount == 190.0
    assert states[key_pan_b].threshold_crossed is True


def test_separate_nature_do_not_aggregate_together() -> None:
    states: dict[str, AggregateThresholdState] = {}
    key_rent = build_aggregate_threshold_key("ABCDE1234F", "rent", "2025-26")
    key_prof = build_aggregate_threshold_key("ABCDE1234F", "professional_fees", "2025-26")

    _decide(states, key=key_rent, amount=90, single=200, aggregate=150)
    _decide(states, key=key_prof, amount=90, single=200, aggregate=150)
    rent_breach = _decide(states, key=key_rent, amount=70, single=200, aggregate=150)

    assert rent_breach.threshold_status == "aggregate_passed"
    assert rent_breach.taxable_amount == 160.0
    assert states[key_rent].threshold_crossed is True
    assert states[key_prof].threshold_crossed is False
    assert states[key_prof].previous_unapplied_taxable_amount == 90.0


def test_separate_financial_year_do_not_aggregate_together_and_reset() -> None:
    states: dict[str, AggregateThresholdState] = {}
    key_fy_1 = build_aggregate_threshold_key("ABCDE1234F", "rent", "2025-26")
    key_fy_2 = build_aggregate_threshold_key("ABCDE1234F", "rent", "2026-27")

    _decide(states, key=key_fy_1, amount=120, single=200, aggregate=200)
    fy1_breach = _decide(states, key=key_fy_1, amount=100, single=200, aggregate=200)
    fy2_first = _decide(states, key=key_fy_2, amount=50, single=200, aggregate=200)

    assert fy1_breach.threshold_status == "aggregate_passed"
    assert fy1_breach.taxable_amount == 220.0
    assert states[key_fy_1].threshold_crossed is True
    assert fy2_first.threshold_status == "not_passed"
    assert fy2_first.taxable_amount == 0.0
    assert states[key_fy_2].previous_unapplied_taxable_amount == 50.0


def test_cancelled_reversed_voided_are_excluded_from_aggregate_tracking() -> None:
    assert is_aggregate_tracking_excluded_transaction({"transaction_status": "cancelled"}, "active") is True
    assert is_aggregate_tracking_excluded_transaction({"is_reversed": True}, "active") is True
    assert is_aggregate_tracking_excluded_transaction({"narration": "Voucher reversal entry"}, "active") is True
    assert is_aggregate_tracking_excluded_transaction({"voucher_status": "voided"}, "active") is True

    states: dict[str, AggregateThresholdState] = {}
    key = build_aggregate_threshold_key("ABCDE1234F", "rent", "2025-26")
    _decide(states, key=key, amount=90, single=200, aggregate=200, aggregate_candidate=True)
    excluded = _decide(states, key=key, amount=150, single=200, aggregate=200, aggregate_candidate=False)
    breach = _decide(states, key=key, amount=120, single=200, aggregate=200, aggregate_candidate=True)

    assert excluded.threshold_status == "not_passed"
    assert excluded.taxable_amount == 0.0
    assert breach.threshold_status == "aggregate_passed"
    assert breach.taxable_amount == 210.0


def test_aggregate_threshold_crossed_by_cumulative_including_single_passed_transactions() -> None:
    states: dict[str, AggregateThresholdState] = {}
    key = build_aggregate_threshold_key("ABCDE1234F", "commission", "2025-26")

    first_taxed = _decide(states, key=key, amount=200, single=150, aggregate=180)
    second = _decide(states, key=key, amount=70, single=150, aggregate=180)
    third = _decide(states, key=key, amount=90, single=150, aggregate=180)
    breach = _decide(states, key=key, amount=30, single=150, aggregate=180)

    assert first_taxed.threshold_status == "single_passed"
    assert first_taxed.taxable_amount == 200.0
    assert second.threshold_status == "aggregate_passed"
    assert second.taxable_amount == 70.0
    assert third.threshold_status == "aggregate_passed"
    assert third.taxable_amount == 90.0
    assert breach.threshold_status == "aggregate_passed"
    assert breach.taxable_amount == 30.0


def test_prevent_double_taxation_after_aggregate_breach() -> None:
    states: dict[str, AggregateThresholdState] = {}
    key = build_aggregate_threshold_key("ABCDE1234F", "professional_fees", "2025-26")

    _decide(states, key=key, amount=80, single=100, aggregate=200)
    _decide(states, key=key, amount=90, single=100, aggregate=200)
    breach = _decide(states, key=key, amount=50, single=100, aggregate=200)
    next_tx = _decide(states, key=key, amount=30, single=100, aggregate=200)
    next_tx_2 = _decide(states, key=key, amount=20, single=100, aggregate=200)

    assert breach.taxable_amount == 220.0
    assert next_tx.taxable_amount == 30.0
    assert next_tx_2.taxable_amount == 20.0
    assert states[key].previous_unapplied_taxable_amount == 0.0


def test_aggregate_key_normalizes_nature_variants_to_same_bucket() -> None:
    key_a = build_aggregate_threshold_key("FICPS5513R", "TransportationCharges", "2025-26")
    key_b = build_aggregate_threshold_key("FICPS5513R", "Transportation Charges", "2025-26")
    key_c = build_aggregate_threshold_key("FICPS5513R", "transportation-charges", "2025-26")
    assert key_a == key_b == key_c


def test_pan_and_expense_bucket_can_be_isolated_for_aggregate_tracking() -> None:
    states: dict[str, AggregateThresholdState] = {}
    key_rent_expense = build_aggregate_threshold_key("ABCDE1234F", "professional_fees|rent_expense", "2025-26")
    key_consulting_expense = build_aggregate_threshold_key("ABCDE1234F", "professional_fees|consulting_expense", "2025-26")

    _decide(states, key=key_rent_expense, amount=90, single=200, aggregate=150)
    _decide(states, key=key_consulting_expense, amount=90, single=200, aggregate=150)
    rent_second = _decide(states, key=key_rent_expense, amount=70, single=200, aggregate=150)
    consulting_second = _decide(states, key=key_consulting_expense, amount=40, single=200, aggregate=150)

    assert rent_second.threshold_status == "aggregate_passed"
    assert rent_second.taxable_amount == 160.0
    assert consulting_second.threshold_status == "not_passed"
    assert consulting_second.taxable_amount == 0.0


def test_sync_taxable_to_amount_fields_updates_transaction_amount_aliases() -> None:
    payload = {
        "amount": 24000,
        "taxable_value": 24000,
        "Taxable value": 24000,
        "TAXABLE": 24000,
        "transaction amount": 24000,
        "payment_amount": 24000,
        "computed_amount": 1200,
    }
    rounded = sync_taxable_to_amount_fields(payload, 26000.126)
    assert rounded == 26000.13
    assert payload["amount"] == 26000.13
    assert payload["taxable_value"] == 26000.13
    assert payload["Taxable value"] == 26000.13
    assert payload["TAXABLE"] == 26000.13
    assert payload["transaction amount"] == 26000.13
    assert payload["payment_amount"] == 26000.13
    # Non-amount keys are intentionally unchanged by this helper.
    assert payload["computed_amount"] == 1200


def test_resolve_taxable_base_amount_prefers_taxable_over_stale_amount() -> None:
    payload = {
        "amount": 24000,
        "taxable_value": 26000,
    }
    assert resolve_taxable_base_amount(payload, 0.0) == 26000.0


def test_resolve_taxable_base_amount_prefers_uploaded_taxable_alias_over_stale_normalized_fields() -> None:
    payload = {
        "amount": 24000,
        "taxable_value": 24000,
        "Taxable amount": 124000,
    }
    assert resolve_taxable_base_amount(payload, 0.0) == 124000.0


def test_resolve_taxable_base_amount_supports_plain_taxable_alias() -> None:
    payload = {
        "amount": 24000,
        "taxable_value": 24000,
        "TAXABLE": 124000,
    }
    assert resolve_taxable_base_amount(payload, 0.0) == 124000.0


def test_filing_threshold_exceeded_requires_strictly_more_than_limit() -> None:
    equal_result = compute_26q_tds(
        {
            "section_code": "194C",
            "amount_paid_or_credited": 30000,
            "tds_rate": 1,
        },
        vendor_pan="ABCDE1234F",
    )
    above_result = compute_26q_tds(
        {
            "section_code": "194C",
            "amount_paid_or_credited": 30001,
            "tds_rate": 1,
        },
        vendor_pan="ABCDE1234F",
    )

    assert equal_result["threshold_exceeded"] is False
    assert equal_result["tds_amount"] == 0.0
    assert above_result["threshold_exceeded"] is True
    assert above_result["tds_amount"] == 300.01
