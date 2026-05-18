from __future__ import annotations

from dataclasses import dataclass
import re
from typing import Any


@dataclass
class AggregateThresholdState:
    threshold_crossed: bool = False
    previous_unapplied_taxable_amount: float = 0.0
    cumulative_eligible_amount: float = 0.0


@dataclass
class ThresholdDecision:
    threshold_status: str
    threshold_passed: bool
    transaction_threshold_passed: bool
    pan_threshold_passed: bool
    single_threshold_status: str
    aggregate_threshold_status: str
    threshold_considered: float
    taxable_amount: float
    running_total_before: float
    running_total_after: float
    cumulative_group_total: float
    aggregate_threshold_crossed_before: bool
    aggregate_threshold_crossed_after: bool
    aggregate_breach_applied_on_cumulative: bool
    previous_unapplied_before: float
    previous_unapplied_after: float


def _normalize_key(value: Any) -> str:
    return str(value or "").strip().casefold()


def _canonical_field_key(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(value or "").strip().lower())


def _as_bool(value: Any, default: bool = False) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    text = str(value).strip().lower()
    if text in {"true", "1", "yes", "y"}:
        return True
    if text in {"false", "0", "no", "n"}:
        return False
    return default


def is_aggregate_tracking_excluded_transaction(payload: dict[str, Any], record_status: str) -> bool:
    blocked_statuses = {
        "cancelled",
        "canceled",
        "reversed",
        "reversal",
        "void",
        "voided",
    }
    status_keys = [
        "status",
        "record_status",
        "transaction_status",
        "entry_status",
        "voucher_status",
        "row_status",
    ]
    for key in status_keys:
        token = _normalize_key(payload.get(key))
        if token in blocked_statuses:
            return True
    if _normalize_key(record_status) in blocked_statuses:
        return True

    bool_keys = [
        "is_cancelled",
        "is_canceled",
        "cancelled",
        "canceled",
        "is_reversed",
        "reversed",
        "is_void",
        "is_voided",
        "voided",
    ]
    for key in bool_keys:
        if _as_bool(payload.get(key), False):
            return True

    text_probe = " ".join(
        [
            str(payload.get("entry_type") or ""),
            str(payload.get("voucher_type") or ""),
            str(payload.get("reference") or ""),
            str(payload.get("narration") or ""),
        ]
    ).lower()
    return bool(re.search(r"\b(reversal|reversed|cancel|cancelled|canceled|void|voided)\b", text_probe))


def resolve_taxable_base_amount(payload: dict[str, Any], fallback: float = 0.0) -> float:
    if not isinstance(payload, dict):
        return float(fallback)

    def _has_value(value: Any) -> bool:
        if value is None:
            return False
        if isinstance(value, str):
            return value.strip() != ""
        return True

    def _to_float(value: Any, default: float = 0.0) -> float:
        try:
            return float(value)
        except (TypeError, ValueError):
            return default

    ordered_aliases = [
        "taxable",
        "taxable amount",
        "taxable value",
        "taxable_amount",
        "taxable_value",
        "amount",
        "payment_amount",
        "payment amount",
        "base_amount",
        "base amount",
        "transaction_amount",
        "transaction amount",
        "total_invoice_amount",
        "total invoice amount",
    ]

    lower_map: dict[str, Any] = {}
    canonical_map: dict[str, Any] = {}
    for key, value in payload.items():
        if not _has_value(value):
            continue
        key_text = str(key or "").strip()
        if not key_text:
            continue
        lower_map.setdefault(key_text.lower(), value)
        canonical = _canonical_field_key(key_text)
        if canonical and canonical not in canonical_map:
            canonical_map[canonical] = value

    for alias in ordered_aliases:
        alias_text = str(alias or "").strip()
        if not alias_text:
            continue
        if alias_text in payload:
            direct_value = payload.get(alias_text)
            if _has_value(direct_value):
                return _to_float(direct_value, float(fallback))

        lower_alias = alias_text.lower()
        if lower_alias in lower_map:
            return _to_float(lower_map.get(lower_alias), float(fallback))

        canonical_alias = _canonical_field_key(alias_text)
        if canonical_alias in canonical_map:
            return _to_float(canonical_map.get(canonical_alias), float(fallback))

    return float(fallback)


def sync_taxable_to_amount_fields(payload: dict[str, Any], taxable_amount: float) -> float:
    rounded_value = round(max(0.0, float(taxable_amount or 0.0)), 2)
    payload["amount"] = rounded_value
    payload["taxable_value"] = rounded_value

    aliases = {
        "amount",
        "taxable",
        "taxable_value",
        "taxable value",
        "taxable amount",
        "payment_amount",
        "payment amount",
        "base_amount",
        "base amount",
        "transaction_amount",
        "transaction amount",
    }
    canonical_aliases = {_canonical_field_key(x) for x in aliases}
    for key in list(payload.keys()):
        if _canonical_field_key(key) in canonical_aliases:
            payload[key] = rounded_value
    return rounded_value


def build_aggregate_threshold_key(
    pan_key: str,
    nature_or_section_bucket: str,
    financial_year: str,
) -> str:
    pan_part = str(pan_key or "").strip().upper() or "UNKNOWN_PAN"
    raw_bucket = str(nature_or_section_bucket or "").strip().lower()
    bucket_part = re.sub(r"[^a-z0-9]+", "", raw_bucket) or "unmapped"
    fy_part = str(financial_year or "").strip().upper() or "UNKNOWN_FY"
    return f"{pan_part}::{bucket_part}::{fy_part}"


def _single_threshold_taxable_amount(
    amount: float,
    single_threshold_limit: float,
    computation_type: str,
) -> float:
    if str(computation_type or "").strip().lower() == "after_threshold" and single_threshold_limit > 0:
        return max(0.0, amount - single_threshold_limit)
    return max(0.0, amount)


def evaluate_threshold_decision(
    state: AggregateThresholdState,
    *,
    amount: float,
    single_threshold_limit: float,
    aggregate_threshold_limit: float,
    computation_type: str,
    aggregate_candidate: bool,
) -> ThresholdDecision:
    amount_value = max(0.0, float(amount or 0.0))
    single_limit = max(0.0, float(single_threshold_limit or 0.0))
    aggregate_limit = max(0.0, float(aggregate_threshold_limit or 0.0))
    threshold_considered = round(max(single_limit, aggregate_limit), 2)

    crossed_before = bool(state.threshold_crossed)
    previous_unapplied_before = max(0.0, float(state.previous_unapplied_taxable_amount or 0.0))
    cumulative_before = max(0.0, float(state.cumulative_eligible_amount or 0.0))
    cumulative_after = cumulative_before + amount_value if aggregate_candidate else cumulative_before
    running_total_before = previous_unapplied_before
    running_total_after = previous_unapplied_before
    breach_on_cumulative = False

    transaction_threshold_passed = amount_value > single_limit if single_limit > 0 else True
    single_threshold_status = "passed" if transaction_threshold_passed else "not_passed"
    pan_threshold_passed = False

    if transaction_threshold_passed:
        threshold_status = "single_passed"
        threshold_passed = True
        taxable_amount = _single_threshold_taxable_amount(
            amount=amount_value,
            single_threshold_limit=single_limit,
            computation_type=computation_type,
        )
    elif not aggregate_candidate:
        threshold_status = "not_passed"
        threshold_passed = False
        taxable_amount = 0.0
    elif crossed_before:
        running_total_after = previous_unapplied_before + amount_value
        threshold_status = "aggregate_passed"
        threshold_passed = True
        taxable_amount = amount_value
    else:
        running_total_after = previous_unapplied_before + amount_value
        if aggregate_limit <= 0:
            threshold_status = "aggregate_passed"
            threshold_passed = True
            taxable_amount = amount_value
        elif cumulative_after > aggregate_limit:
            threshold_status = "aggregate_passed"
            threshold_passed = True
            taxable_amount = running_total_after if running_total_after > 0 else amount_value
            breach_on_cumulative = True
            state.threshold_crossed = True
            state.previous_unapplied_taxable_amount = 0.0
        else:
            threshold_status = "not_passed"
            threshold_passed = False
            taxable_amount = 0.0
            state.previous_unapplied_taxable_amount = running_total_after

    if aggregate_candidate:
        state.cumulative_eligible_amount = round(cumulative_after, 2)
        if aggregate_limit <= 0:
            state.threshold_crossed = True
        elif cumulative_after > aggregate_limit:
            state.threshold_crossed = True

    if aggregate_candidate and (aggregate_limit <= 0 or state.threshold_crossed or cumulative_after > aggregate_limit):
        pan_threshold_passed = True

    aggregate_threshold_status = "passed" if pan_threshold_passed else "not_passed"
    previous_unapplied_after = max(0.0, float(state.previous_unapplied_taxable_amount or 0.0))

    return ThresholdDecision(
        threshold_status=threshold_status,
        threshold_passed=bool(threshold_passed),
        transaction_threshold_passed=bool(transaction_threshold_passed),
        pan_threshold_passed=bool(pan_threshold_passed),
        single_threshold_status=single_threshold_status,
        aggregate_threshold_status=aggregate_threshold_status,
        threshold_considered=threshold_considered,
        taxable_amount=round(max(0.0, taxable_amount), 2),
        running_total_before=round(max(0.0, running_total_before), 2),
        running_total_after=round(max(0.0, running_total_after), 2),
        cumulative_group_total=round(max(0.0, float(state.cumulative_eligible_amount or 0.0)), 2),
        aggregate_threshold_crossed_before=crossed_before,
        aggregate_threshold_crossed_after=bool(state.threshold_crossed),
        aggregate_breach_applied_on_cumulative=bool(breach_on_cumulative),
        previous_unapplied_before=round(previous_unapplied_before, 2),
        previous_unapplied_after=round(previous_unapplied_after, 2),
    )
