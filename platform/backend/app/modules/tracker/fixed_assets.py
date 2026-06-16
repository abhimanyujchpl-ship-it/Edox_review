from __future__ import annotations

from datetime import date, datetime, timedelta
from decimal import Decimal
import json
import math
import re
from typing import Any
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import LocalAuthUser
from app.modules.tracker.service import _require_entity_id, assert_tracker_entity_access


class FixedAssetServiceError(Exception):
    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


FIXED_ASSET_COLUMNS = [
    "Asset No",
    "Asset Code",
    "Asset Category per CA 2013",
    "Asset Sub Category",
    "For Schedule III",
    "Detailed description",
    "Location",
    "Person in charge",
    "Supplier name",
    "Invoice number",
    "Invoice date",
    "Cost of the Asset including GST if GST not claimed",
    "GST if claimed",
    "Total invoice value",
    "GST Claimed",
    "Date of capitalisation",
    "Depreciation end date",
    "Date of sale of asset",
    "Sale value",
    "Residual value %",
    "Residual value of asset",
    "Useful Life as per Schedule II",
    "Rate of depreciation",
    "Depreciation method",
]


def _rows(result: Any) -> list[dict[str, Any]]:
    mappings = result.mappings()
    if hasattr(mappings, "all"):
        return [dict(row) for row in mappings.all()]
    return [dict(row) for row in mappings]


def _rowcount(result: Any) -> int:
    value = getattr(result, "rowcount", None)
    return int(value or 0)


def _commit(db: Session) -> None:
    commit = getattr(db, "commit", None)
    if callable(commit):
        commit()


def _normalize_text(value: Any) -> str:
    return str(value or "").strip()


def _string_id(value: Any) -> str:
    return "" if value is None else str(value)


def _normalize_code(value: Any) -> str:
    return re.sub(r"\s+", "-", _normalize_text(value)).upper()


def _normalize_method(value: Any) -> str:
    return "WDV" if _normalize_text(value).upper() == "WDV" else "SLM"


def _coalesce(*values: Any) -> Any:
    for value in values:
        if value is not None:
            return value
    return None


def _payload_value(payload: dict[str, Any] | None, *keys: str) -> Any:
    source = payload if isinstance(payload, dict) else {}
    for key in keys:
        value = source.get(key)
        if value is not None and str(value).strip() != "":
            return value
    return ""


def _payload_has_key(payload: dict[str, Any] | None, key: str) -> bool:
    return isinstance(payload, dict) and key in payload and payload.get(key) is not None


def _new_uuid() -> str:
    return str(uuid4())


def _attachment_list(value: Any) -> list[dict[str, Any]]:
    if isinstance(value, list):
        return [item for item in value if isinstance(item, dict)]
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except ValueError:
            return []
        if isinstance(parsed, list):
            return [item for item in parsed if isinstance(item, dict)]
    return []


def _current_user_actor(user: LocalAuthUser) -> str:
    return _normalize_text(getattr(user, "username", None) or getattr(user, "email", None) or "system") or "system"


def _to_float(value: Any, fallback: float = 0) -> float:
    candidate = fallback if value in (None, "") else value
    if isinstance(candidate, Decimal):
        candidate = float(candidate)
    try:
        numeric = float(candidate)
    except (TypeError, ValueError):
        numeric = float(fallback)
    return numeric if math.isfinite(numeric) else float(fallback)


def _to_number(value: Any, fallback: float = 0) -> int | float:
    numeric = _to_float(value, fallback)
    return int(numeric) if numeric.is_integer() else numeric


def _to_int(value: Any, fallback: int = 0) -> int:
    try:
        return int(str(value if value is not None else fallback).strip())
    except (TypeError, ValueError):
        return fallback


def _round2(value: Any) -> float:
    return math.floor((_to_float(value) + 2.220446049250313e-16) * 100 + 0.5) / 100


def _cap_between(value: float, min_value: float, max_value: float) -> float:
    return min(max(value, min_value), max_value)


def _parse_date_like(value: Any) -> date | None:
    if not value:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value

    raw = str(value).strip()
    if not raw:
        return None

    ymd = re.match(r"^(\d{4})-(\d{2})-(\d{2})$", raw)
    if ymd:
        try:
            return date(int(ymd.group(1)), int(ymd.group(2)), int(ymd.group(3)))
        except ValueError:
            return None

    dmy = re.match(r"^(\d{2})-(\d{2})-(\d{4})$", raw)
    if dmy:
        try:
            return date(int(dmy.group(3)), int(dmy.group(2)), int(dmy.group(1)))
        except ValueError:
            return None

    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00")).date()
    except ValueError:
        return None


def _date_to_ymd(value: Any) -> str:
    if not value:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return str(value)[:10]


def _add_days(value: date, days: int) -> date:
    return value + timedelta(days=days)


def _add_years(value: date, years: int) -> date:
    target_year = value.year + years
    try:
        return value.replace(year=target_year)
    except ValueError:
        return date(target_year, 3, 1)


def _difference_in_calendar_days(left: date, right: date) -> int:
    return (left - right).days


def _compute_depreciation_end_date(capitalisation_date: Any, useful_life_years: Any) -> str:
    start = _parse_date_like(capitalisation_date)
    useful_life = _to_float(useful_life_years)
    if not start or useful_life <= 0:
        return ""
    return _date_to_ymd(_add_days(_add_years(start, int(useful_life)), -1))


def _compute_asset_accounting(asset: dict[str, Any], *, method_override: str | None = None, as_of_date: Any = None) -> dict[str, Any]:
    effective_as_of = _parse_date_like(as_of_date) or date.today()
    cost = _to_float(asset.get("cost"))
    gst = _to_float(asset.get("gst"))
    total_invoice_value = _to_float(_coalesce(asset.get("totalValue"), asset.get("totalInvoiceValue")), cost + gst)
    gst_claimed = bool(_coalesce(asset.get("gstClaimed"), asset.get("gst_claimed"), False))

    useful_life = _to_float(asset.get("usefulLife"))
    residual_rate_percent = _cap_between(
        _to_float(_coalesce(asset.get("residualRatePercent"), asset.get("residual_rate_percent")), 5),
        0,
        100,
    )
    depreciation_method = _normalize_method(
        method_override or asset.get("depreciationMethod") or asset.get("depreciation_method") or "SLM"
    )

    depreciable_value = cost if gst_claimed else total_invoice_value
    residual_value_amount = _round2((depreciable_value * residual_rate_percent) / 100)
    base_for_depreciation = max(0, depreciable_value - residual_value_amount)
    depreciation_rate = _round2((100 - residual_rate_percent) / useful_life) if useful_life > 0 else 0

    capitalisation = _parse_date_like(asset.get("capitalisationDate"))
    depreciation_end_date = _compute_depreciation_end_date(capitalisation, useful_life)
    depreciation_end = _parse_date_like(depreciation_end_date)

    is_disposed = _normalize_text(asset.get("status")).lower() == "disposed"
    disposal_date = _parse_date_like(asset.get("disposalDate") or asset.get("disposal_date"))
    sale_value = _to_float(_coalesce(asset.get("saleValue"), asset.get("sale_value")), 0)

    effective_end = effective_as_of
    if depreciation_end and depreciation_end < effective_end:
        effective_end = depreciation_end
    if is_disposed and disposal_date and disposal_date < effective_end:
        effective_end = disposal_date

    accumulated_depreciation = 0.0
    annual_depreciation = 0.0
    if depreciation_method == "SLM" and useful_life > 0 and capitalisation and capitalisation <= effective_end:
        annual_depreciation = base_for_depreciation / useful_life
        total_life_days = max(
            1,
            _difference_in_calendar_days(_add_days(_add_years(capitalisation, int(useful_life)), -1), capitalisation) + 1,
        )
        elapsed_days = max(0, _difference_in_calendar_days(effective_end, capitalisation) + 1)
        accumulated_depreciation = (base_for_depreciation * min(elapsed_days, total_life_days)) / total_life_days
    elif depreciation_method == "WDV" and capitalisation and capitalisation <= effective_end:
        yearly_rate = _cap_between(_to_float(asset.get("depreciationRate"), depreciation_rate), 0, 100) / 100
        life_end = depreciation_end or effective_end
        period_start = capitalisation
        current_value = depreciable_value
        running_accumulated = 0.0

        while period_start <= effective_end and period_start <= life_end:
            period_end_candidate = _add_days(_add_years(period_start, 1), -1)
            period_end = period_end_candidate if period_end_candidate < effective_end else effective_end
            bounded_end = period_end if period_end < life_end else life_end
            if bounded_end < period_start:
                break

            period_days = max(1, _difference_in_calendar_days(period_end_candidate, period_start) + 1)
            elapsed_days = max(0, _difference_in_calendar_days(bounded_end, period_start) + 1)
            full_year_depreciation = current_value * yearly_rate
            period_depreciation = _round2(full_year_depreciation * (elapsed_days / period_days))
            max_depreciation_for_period = max(0, current_value - residual_value_amount)
            applied_depreciation = min(max_depreciation_for_period, period_depreciation)

            running_accumulated += applied_depreciation
            current_value = max(residual_value_amount, current_value - applied_depreciation)
            annual_depreciation = _round2(full_year_depreciation)

            if current_value <= residual_value_amount + 0.0001:
                break
            period_start = _add_days(bounded_end, 1)

        accumulated_depreciation = running_accumulated

    max_accumulated = max(0, base_for_depreciation)
    accumulated_depreciation = _cap_between(_round2(accumulated_depreciation), 0, max_accumulated)
    net_value = _round2(max(residual_value_amount, depreciable_value - accumulated_depreciation))

    profit_or_loss_on_sale = 0
    disposal_result = "No gain/loss"
    if is_disposed and disposal_date:
        profit_or_loss_on_sale = _round2(sale_value - net_value)
        if profit_or_loss_on_sale > 0:
            disposal_result = "Profit"
        elif profit_or_loss_on_sale < 0:
            disposal_result = "Loss"

    return {
        "gstClaimed": gst_claimed,
        "depreciableValue": _round2(depreciable_value),
        "residualRatePercent": _round2(residual_rate_percent),
        "residualValueAmount": _round2(residual_value_amount),
        "depreciationMethod": depreciation_method,
        "depreciationRate": depreciation_rate,
        "annualDepreciation": _round2(annual_depreciation),
        "accumulatedDepreciation": accumulated_depreciation,
        "netValue": net_value,
        "depreciationEndDate": depreciation_end_date,
        "disposalDate": _date_to_ymd(disposal_date) if disposal_date else "",
        "saleValue": _round2(sale_value),
        "profitOrLossOnSale": _round2(profit_or_loss_on_sale),
        "disposalResult": disposal_result,
    }


def _enrich_asset_accounting(asset: dict[str, Any], *, method_override: str | None = None, as_of_date: Any = None) -> dict[str, Any]:
    base = asset if isinstance(asset, dict) else {}
    return {**base, **_compute_asset_accounting(base, method_override=method_override, as_of_date=as_of_date)}


def _map_asset_row(row: dict[str, Any]) -> dict[str, Any]:
    useful_life_months = (
        _to_int(_to_float(row.get("useful_life"), 0) * 12, 0)
        if row.get("useful_life_months") is None
        else _to_int(row.get("useful_life_months"), 0)
    )
    attachments = row.get("attachments")
    return _enrich_asset_accounting(
        {
            "id": row.get("id"),
            "entityId": row.get("entity_id"),
            "assetNo": row.get("asset_no") or "",
            "assetCode": row.get("asset_code") or "",
            "vendorCode": row.get("vendor_code") or "",
            "vendorName": row.get("vendor_name") or row.get("supplier_name") or "",
            "vendorCodeMode": row.get("vendor_code_mode") or "",
            "category": row.get("category") or "",
            "assetCategoryId": row.get("asset_category_id") or "",
            "subCategory": row.get("sub_category") or "",
            "scheduleIIIName": row.get("schedule_iii_name") or "",
            "description": row.get("description") or "",
            "accountDate": _date_to_ymd(row.get("account_date")),
            "capitalisedDate": _date_to_ymd(row.get("capitalised_date") or row.get("capitalisation_date")),
            "uploadedBy": row.get("uploaded_by") or "",
            "uploadMode": row.get("upload_mode") or "",
            "locationId": row.get("location_id") or "",
            "location": row.get("location") or "",
            "costCentreId": row.get("cost_centre_id") or "",
            "costCentreName": row.get("cost_centre_name") or "",
            "person": row.get("person_in_charge") or "",
            "supplier": row.get("supplier_name") or "",
            "invoiceNo": row.get("invoice_number") or "",
            "invoiceDate": _date_to_ymd(row.get("invoice_date")),
            "taxableAmount": _to_number(row.get("taxable_amount"), _to_float(row.get("cost"))),
            "gstAmount": _to_number(row.get("gst_amount"), _to_float(row.get("gst"))),
            "invoiceValue": _to_number(row.get("invoice_value"), _to_float(row.get("total_value"))),
            "depreciableBase": row.get("depreciable_base") or "WITH_GST",
            "cost": _to_number(row.get("cost")),
            "gst": _to_number(row.get("gst")),
            "totalValue": _to_number(row.get("total_value")),
            "capitalisationDate": _date_to_ymd(row.get("capitalisation_date")),
            "purchaseDate": _date_to_ymd(row.get("purchase_date") or row.get("invoice_date")),
            "usefulLifeMonths": useful_life_months,
            "usefulLife": _to_number(row.get("useful_life")),
            "residualValue": None if row.get("residual_value") is None else _to_number(row.get("residual_value")),
            "residualRatePercent": 5 if row.get("residual_rate_percent") is None else _to_number(row.get("residual_rate_percent")),
            "depreciationRate": _to_number(row.get("depreciation_rate")),
            "accumulatedDep": _to_number(row.get("accumulated_depreciation")),
            "netValue": _to_number(row.get("net_value")),
            "status": row.get("status") or "Active",
            "gstClaimed": True if row.get("gst_claimed") is None else bool(row.get("gst_claimed")),
            "depreciationMethod": row.get("depreciation_method") or "SLM",
            "disposalDate": _date_to_ymd(row.get("disposal_date")),
            "saleDate": _date_to_ymd(row.get("sale_date") or row.get("disposal_date")),
            "saleValue": _to_number(row.get("sale_value")),
            "isAssetSold": bool(row.get("sale_date") or row.get("disposal_date"))
            if row.get("is_asset_sold") is None
            else bool(row.get("is_asset_sold")),
            "depreciationEndDate": _date_to_ymd(row.get("depreciation_end_date")),
            "assetCondition": row.get("asset_condition") or "Good",
            "assetLedgerName": row.get("asset_ledger_name") or "",
            "remarks": row.get("remarks") or row.get("notes") or "",
            "assignedTo": row.get("assigned_to") or "",
            "notes": row.get("notes") or "",
            "attachments": attachments if isinstance(attachments, list) else [],
            "createdAt": row.get("created_at"),
            "updatedAt": row.get("updated_at"),
        }
    )


def _require_asset_entity_access(db: Session, user: LocalAuthUser, entity_id: str | None) -> str:
    normalized_entity_id = _require_entity_id(entity_id)
    assert_tracker_entity_access(db, user, normalized_entity_id)
    return normalized_entity_id


def _get_all_assets(db: Session, entity_id: str, *, method: str | None = None) -> list[dict[str, Any]]:
    method_override = _normalize_method(method)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM fixed_assets
                WHERE entity_id = :entity_id
                ORDER BY updated_at DESC, created_at DESC
                """
            ),
            {"entity_id": entity_id},
        )
    )
    return [_enrich_asset_accounting(_map_asset_row(row), method_override=method_override) for row in rows]


def get_fixed_asset_test_payload() -> dict[str, str]:
    return {"message": "Fixed Assets module working"}


def get_fixed_asset_template_payload() -> dict[str, Any]:
    return {"success": True, "columns": FIXED_ASSET_COLUMNS}


def get_fixed_assets(db: Session, user: LocalAuthUser, *, entity_id: str | None, method: str | None = None) -> list[dict[str, Any]]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    return _get_all_assets(db, normalized_entity_id, method=method)


def get_fixed_assets_export(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    method: str | None = None,
    search: str | None = None,
    category: str | None = None,
    status_filter: str | None = None,
) -> dict[str, Any]:
    assets = get_fixed_assets(db, user, entity_id=entity_id, method=method)
    search_value = _normalize_text(search)
    category_value = _normalize_text(category)
    status_value = _normalize_text(status_filter)
    data = [
        asset
        for asset in assets
        if (
            not search_value
            or search_value in _normalize_text(asset.get("assetCode"))
            or search_value in _normalize_text(asset.get("description"))
        )
        and (not category_value or _normalize_text(asset.get("category")) == category_value)
        and (not status_value or _normalize_text(asset.get("status")) == status_value)
    ]
    return {"success": True, "data": data}


def _get_asset_by_code(db: Session, entity_id: str, asset_code: str, *, method: str | None = None) -> dict[str, Any] | None:
    code = _normalize_text(asset_code).lower()
    if not code:
        return None
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM fixed_assets
                WHERE entity_id = :entity_id
                  AND LOWER(asset_code) = :asset_code
                LIMIT 1
                """
            ),
            {"entity_id": entity_id, "asset_code": code},
        )
    )
    if not rows:
        return None
    return _enrich_asset_accounting(_map_asset_row(rows[0]), method_override=_normalize_method(method))


def _to_financial_year_label(start_year: int) -> str:
    return f"{start_year}-{str((start_year + 1) % 100).zfill(2)}"


def _get_fy_start_year(value: Any) -> int:
    parsed = _parse_date_like(value) or date.today()
    return parsed.year if parsed.month >= 4 else parsed.year - 1


def generate_depreciation_schedule(asset: dict[str, Any]) -> list[dict[str, Any]]:
    enriched = _enrich_asset_accounting(asset)
    capitalisation_date = _parse_date_like(enriched.get("capitalisationDate"))
    end_date = _parse_date_like(enriched.get("depreciationEndDate"))
    if not capitalisation_date or not end_date:
        return []

    base = max(0, _to_float(enriched.get("depreciableValue")) - _to_float(enriched.get("residualValueAmount")))
    if base <= 0:
        return []

    total_life_days = max(1, _difference_in_calendar_days(end_date, capitalisation_date) + 1)
    daily_depreciation = base / total_life_days
    fy_start_year = _get_fy_start_year(capitalisation_date)

    running_accumulated = 0.0
    opening = _to_float(enriched.get("depreciableValue"))
    rows: list[dict[str, Any]] = []
    useful_life = _to_float(enriched.get("usefulLife"))

    for year_offset in range(0, int(useful_life) + 2):
        fy_start = date(fy_start_year + year_offset, 4, 1)
        fy_end = _add_days(date(fy_start_year + year_offset + 1, 4, 1), -1)
        slice_start = capitalisation_date if capitalisation_date > fy_start else fy_start
        slice_end = end_date if end_date < fy_end else fy_end
        if slice_end < slice_start:
            continue

        days = _difference_in_calendar_days(slice_end, slice_start) + 1
        if enriched.get("depreciationMethod") == "SLM":
            yearly_depreciation = min(base - running_accumulated, daily_depreciation * days)
        else:
            yearly_depreciation = min(
                max(0, opening - _to_float(enriched.get("residualValueAmount"))),
                opening * (_to_float(enriched.get("depreciationRate")) / 100) * (days / 365),
            )
        running_accumulated += yearly_depreciation
        closing = max(_to_float(enriched.get("residualValueAmount")), opening - yearly_depreciation)

        rows.append(
            {
                "assetNo": enriched.get("assetNo") or "",
                "assetCode": enriched.get("assetCode") or "",
                "description": enriched.get("description") or "",
                "category": enriched.get("category") or "",
                "subCategory": enriched.get("subCategory") or "",
                "financialYear": _to_financial_year_label(fy_start_year + year_offset),
                "openingValue": _round2(opening),
                "depreciationAmount": _round2(yearly_depreciation),
                "accumulatedDepreciation": _round2(running_accumulated),
                "closingValue": _round2(closing),
                "status": enriched.get("status") or "Active",
                "depreciationMethod": enriched.get("depreciationMethod"),
            }
        )

        opening = closing
        if running_accumulated >= base - 0.0001:
            break

    return rows


def get_fixed_asset_depreciation(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    asset_code: str,
    method: str | None = None,
) -> dict[str, Any] | None:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    asset = _get_asset_by_code(db, normalized_entity_id, asset_code, method=method)
    if not asset:
        return None
    return {"success": True, "data": generate_depreciation_schedule(asset)}


def get_fixed_asset_depreciation_schedule(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    method: str | None = None,
) -> dict[str, Any]:
    assets = get_fixed_assets(db, user, entity_id=entity_id, method=method)
    return {"success": True, "data": [row for asset in assets for row in generate_depreciation_schedule(asset)]}


def _matches_month_year(value: Any, month: int, year: int) -> bool:
    parsed = _parse_date_like(value)
    return bool(parsed and parsed.month == month and parsed.year == year)


def generate_monthly_far(month: int, year: int, assets: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not isinstance(assets, list):
        return []
    next_month = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
    last_date = _add_days(next_month, -1)

    rows = []
    for asset in assets:
        enriched = _enrich_asset_accounting(asset, as_of_date=last_date)
        additions_during_month = _round2(enriched.get("depreciableValue")) if _matches_month_year(enriched.get("capitalisationDate"), month, year) else 0
        deductions_during_month = _round2(enriched.get("saleValue")) if _matches_month_year(enriched.get("disposalDate"), month, year) else 0
        opening_gross_block = _round2(enriched.get("depreciableValue"))
        closing_gross_block = _round2(opening_gross_block + additions_during_month - deductions_during_month)
        closing_accumulated_depreciation = _round2(enriched.get("accumulatedDepreciation"))
        opening_accumulated_depreciation = _round2(
            max(0, closing_accumulated_depreciation - (_to_float(enriched.get("annualDepreciation")) / 12))
        )
        depreciation_during_month = _round2(closing_accumulated_depreciation - opening_accumulated_depreciation)
        rows.append(
            {
                "assetNo": enriched.get("assetNo") or "",
                "assetCode": enriched.get("assetCode") or "",
                "description": enriched.get("description") or "",
                "category": enriched.get("category") or "",
                "subCategory": enriched.get("subCategory") or "",
                "location": enriched.get("location") or "",
                "openingGrossBlock": opening_gross_block,
                "additionsDuringMonth": additions_during_month,
                "deductionsDuringMonth": deductions_during_month,
                "closingGrossBlock": closing_gross_block,
                "openingAccumulatedDepreciation": opening_accumulated_depreciation,
                "depreciationDuringMonth": depreciation_during_month,
                "closingAccumulatedDepreciation": closing_accumulated_depreciation,
                "netCarryingValue": _round2(enriched.get("netValue")),
                "status": enriched.get("status") or "Active",
            }
        )
    return rows


def get_fixed_asset_monthly_far(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    month: int,
    year: int,
    method: str | None = None,
) -> dict[str, Any]:
    assets = get_fixed_assets(db, user, entity_id=entity_id, method=method)
    return {"success": True, "data": generate_monthly_far(month, year, assets)}


def generate_schedule_iii_report(assets: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not isinstance(assets, list):
        return []
    grouped: dict[str, dict[str, Any]] = {}
    for asset in assets:
        enriched = _enrich_asset_accounting(asset)
        schedule_iii_name = _normalize_text(enriched.get("scheduleIIIName") or enriched.get("category") or "Uncategorized") or "Uncategorized"
        category = _normalize_text(enriched.get("category") or "Uncategorized") or "Uncategorized"
        key = f"{schedule_iii_name}::{category}"
        existing = grouped.setdefault(
            key,
            {
                "scheduleIIIName": schedule_iii_name,
                "category": category,
                "openingGrossBlock": 0,
                "additions": 0,
                "deductions": 0,
                "closingGrossBlock": 0,
                "openingAccumulatedDepreciation": 0,
                "depreciation": 0,
                "closingAccumulatedDepreciation": 0,
                "netCarryingValue": 0,
            },
        )
        gross = _round2(enriched.get("depreciableValue"))
        existing["openingGrossBlock"] = _round2(existing["openingGrossBlock"] + gross)
        existing["additions"] = _round2(existing["additions"] + 0)
        existing["deductions"] = _round2(existing["deductions"] + (_to_float(enriched.get("saleValue")) if enriched.get("status") == "Disposed" else 0))
        existing["closingGrossBlock"] = _round2(existing["closingGrossBlock"] + gross)
        existing["openingAccumulatedDepreciation"] = _round2(existing["openingAccumulatedDepreciation"] + _to_float(enriched.get("accumulatedDepreciation")))
        existing["depreciation"] = _round2(existing["depreciation"] + (_to_float(enriched.get("annualDepreciation")) / 12))
        existing["closingAccumulatedDepreciation"] = _round2(existing["closingAccumulatedDepreciation"] + _to_float(enriched.get("accumulatedDepreciation")))
        existing["netCarryingValue"] = _round2(existing["netCarryingValue"] + _to_float(enriched.get("netValue")))
    return sorted(grouped.values(), key=lambda row: (row["scheduleIIIName"], row["category"]))


def get_fixed_asset_schedule_iii(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    method: str | None = None,
) -> dict[str, Any]:
    assets = get_fixed_assets(db, user, entity_id=entity_id, method=method)
    return {"success": True, "data": generate_schedule_iii_report(assets)}


def get_fixed_asset_tracker_status(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    method: str | None = None,
    status_filter: str | None = None,
    category: str | None = None,
    location: str | None = None,
    condition: str | None = None,
    assigned_to: str | None = None,
) -> dict[str, Any]:
    assets = get_fixed_assets(db, user, entity_id=entity_id, method=method)
    status_value = _normalize_text(status_filter)
    category_value = _normalize_text(category)
    location_value = _normalize_text(location)
    condition_value = _normalize_text(condition)
    assigned_to_value = _normalize_text(assigned_to)
    data = [
        asset
        for asset in assets
        if (not status_value or _normalize_text(asset.get("status")) == status_value)
        and (not category_value or _normalize_text(asset.get("category")) == category_value)
        and (not location_value or _normalize_text(asset.get("location")) == location_value)
        and (not condition_value or _normalize_text(asset.get("assetCondition")) == condition_value)
        and (not assigned_to_value or _normalize_text(asset.get("assignedTo")) == assigned_to_value)
    ]
    return {"success": True, "data": data}


def get_fixed_asset_tracker_history(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    asset_id: str,
) -> dict[str, Any]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, asset_id, entity_id, old_status, new_status, old_condition, new_condition, notes, updated_by, updated_at
                FROM fixed_asset_status_history
                WHERE entity_id = :entity_id
                  AND asset_id = :asset_id
                ORDER BY updated_at DESC
                """
            ),
            {"entity_id": normalized_entity_id, "asset_id": asset_id},
        )
    )
    return {
        "success": True,
        "data": [
            {
                "id": row.get("id"),
                "assetId": row.get("asset_id"),
                "entityId": row.get("entity_id"),
                "oldStatus": row.get("old_status") or "",
                "newStatus": row.get("new_status") or "",
                "oldCondition": row.get("old_condition") or "",
                "newCondition": row.get("new_condition") or "",
                "notes": row.get("notes") or "",
                "updatedBy": row.get("updated_by") or "",
                "updatedAt": row.get("updated_at"),
            }
            for row in rows
        ],
    }


def get_fixed_asset_useful_lives(db: Session, user: LocalAuthUser, *, entity_id: str | None) -> list[dict[str, Any]]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, name, useful_life_years, depreciation_rate
                FROM fixed_asset_useful_life_master
                WHERE entity_id = :entity_id
                ORDER BY updated_at DESC, created_at DESC
                """
            ),
            {"entity_id": normalized_entity_id},
        )
    )
    return [
        {
            "id": row.get("id"),
            "name": row.get("name"),
            "usefulLife": _to_number(row.get("useful_life_years")),
            "depreciationRate": _to_number(row.get("depreciation_rate")),
        }
        for row in rows
        if _normalize_text(row.get("name"))
    ]


def get_fixed_asset_groups(db: Session, user: LocalAuthUser, *, entity_id: str | None) -> list[dict[str, Any]]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, class_name
                FROM fixed_asset_class_master
                WHERE entity_id = :entity_id
                ORDER BY updated_at DESC, created_at DESC
                """
            ),
            {"entity_id": normalized_entity_id},
        )
    )
    return [{"id": row.get("id"), "groupName": row.get("class_name")} for row in rows]


def get_fixed_asset_items(db: Session, user: LocalAuthUser, *, entity_id: str | None) -> list[dict[str, Any]]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT g.id, g.class_id, g.group_name, g.status, c.class_name
                FROM fixed_asset_group_master g
                INNER JOIN fixed_asset_class_master c
                  ON c.id = g.class_id AND c.entity_id = g.entity_id
                WHERE g.entity_id = :entity_id
                ORDER BY g.updated_at DESC, g.created_at DESC
                """
            ),
            {"entity_id": normalized_entity_id},
        )
    )
    return [
        {
            "id": row.get("id"),
            "itemName": row.get("group_name"),
            "groupId": row.get("class_id"),
            "groupName": row.get("class_name"),
            "status": row.get("status") or "Active",
        }
        for row in rows
    ]


def get_fixed_asset_vendors(db: Session, user: LocalAuthUser, *, entity_id: str | None) -> list[dict[str, Any]]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, vendor_code, vendor_name
                FROM fixed_asset_vendor_master
                WHERE entity_id = :entity_id
                ORDER BY LOWER(vendor_name) ASC
                """
            ),
            {"entity_id": normalized_entity_id},
        )
    )
    return [
        {
            "id": row.get("id"),
            "vendorCode": _normalize_code(row.get("vendor_code")),
            "vendorName": _normalize_text(row.get("vendor_name")),
        }
        for row in rows
    ]


def get_fixed_asset_locations(db: Session, user: LocalAuthUser, *, entity_id: str | None) -> list[dict[str, Any]]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, location_name
                FROM fixed_asset_location_master
                WHERE entity_id = :entity_id
                ORDER BY LOWER(location_name) ASC
                """
            ),
            {"entity_id": normalized_entity_id},
        )
    )
    return [{"id": row.get("id"), "locationName": _normalize_text(row.get("location_name"))} for row in rows]


def get_fixed_asset_cost_centres(db: Session, user: LocalAuthUser, *, entity_id: str | None) -> list[dict[str, Any]]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, cost_centre_name
                FROM fixed_asset_cost_centre_master
                WHERE entity_id = :entity_id
                ORDER BY LOWER(cost_centre_name) ASC
                """
            ),
            {"entity_id": normalized_entity_id},
        )
    )
    return [{"id": row.get("id"), "costCentreName": _normalize_text(row.get("cost_centre_name"))} for row in rows]


def delete_fixed_asset_asset(db: Session, user: LocalAuthUser, *, entity_id: str | None, asset_id: str) -> bool:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    result = db.execute(
        text(
            """
            DELETE FROM fixed_assets
            WHERE entity_id = :entity_id
              AND id = :asset_id
            """
        ),
        {"entity_id": normalized_entity_id, "asset_id": asset_id},
    )
    _commit(db)
    return _rowcount(result) > 0


def add_fixed_asset_attachment(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    asset_id: str,
    payload: dict[str, Any] | None,
) -> dict[str, Any] | None:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    file_url = _normalize_text(_payload_value(payload, "fileUrl", "file_url"))
    if not file_url:
        raise FixedAssetServiceError("fileUrl is required")
    filename = _normalize_text(_payload_value(payload, "filename")) or "attachment"

    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM fixed_assets
                WHERE entity_id = :entity_id
                  AND id = :asset_id
                LIMIT 1
                """
            ),
            {"entity_id": normalized_entity_id, "asset_id": asset_id},
        )
    )
    if not rows:
        return None

    current = _attachment_list(rows[0].get("attachments"))
    next_attachments = [
        *current,
        {
            "id": _new_uuid(),
            "filename": filename,
            "file_url": file_url,
        },
    ]
    updated_rows = _rows(
        db.execute(
            text(
                """
                UPDATE fixed_assets
                SET attachments = CAST(:attachments AS jsonb),
                    updated_at = NOW()
                WHERE entity_id = :entity_id
                  AND id = :asset_id
                RETURNING *
                """
            ),
            {
                "entity_id": normalized_entity_id,
                "asset_id": asset_id,
                "attachments": json.dumps(next_attachments),
            },
        )
    )
    _commit(db)
    return _map_asset_row(updated_rows[0]) if updated_rows else None


def update_fixed_asset_tracker_status(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    asset_id: str,
    payload: dict[str, Any] | None,
) -> dict[str, Any] | None:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    rows = _rows(
        db.execute(
            text(
                """
                SELECT *
                FROM fixed_assets
                WHERE entity_id = :entity_id
                  AND id = :asset_id
                LIMIT 1
                """
            ),
            {"entity_id": normalized_entity_id, "asset_id": asset_id},
        )
    )
    if not rows:
        return None

    existing = rows[0]
    status_value = _normalize_text(_payload_value(payload, "status")) or _normalize_text(existing.get("status")) or "Active"
    condition_value = (
        _normalize_text(payload.get("assetCondition") if isinstance(payload, dict) and "assetCondition" in payload else None)
        or _normalize_text(payload.get("condition") if isinstance(payload, dict) and "condition" in payload else None)
        or _normalize_text(existing.get("asset_condition"))
        or "Good"
    )
    location_value = (
        _normalize_text(payload.get("location") if _payload_has_key(payload, "location") else None)
        if _payload_has_key(payload, "location")
        else _normalize_text(existing.get("location"))
    )
    assigned_to_value = (
        _normalize_text(payload.get("assignedTo") if _payload_has_key(payload, "assignedTo") else None)
        if _payload_has_key(payload, "assignedTo")
        else _normalize_text(existing.get("assigned_to"))
    )
    notes_value = (
        _normalize_text(payload.get("notes") if _payload_has_key(payload, "notes") else None)
        if _payload_has_key(payload, "notes")
        else _normalize_text(existing.get("notes"))
    )

    updated_rows = _rows(
        db.execute(
            text(
                """
                UPDATE fixed_assets
                SET status = :status,
                    asset_condition = :asset_condition,
                    location = :location,
                    assigned_to = :assigned_to,
                    notes = :notes,
                    updated_at = NOW()
                WHERE entity_id = :entity_id
                  AND id = :asset_id
                RETURNING *
                """
            ),
            {
                "entity_id": normalized_entity_id,
                "asset_id": asset_id,
                "status": status_value,
                "asset_condition": condition_value,
                "location": location_value,
                "assigned_to": assigned_to_value,
                "notes": notes_value,
            },
        )
    )
    if not updated_rows:
        return None

    updated = _map_asset_row(updated_rows[0])
    db.execute(
        text(
            """
            INSERT INTO fixed_asset_status_history (
              id, asset_id, entity_id, old_status, new_status, old_condition, new_condition, notes, updated_by, updated_at
            ) VALUES (
              :id, :asset_id, :entity_id, :old_status, :new_status, :old_condition, :new_condition, :notes, :updated_by, NOW()
            )
            """
        ),
        {
            "id": _new_uuid(),
            "asset_id": asset_id,
            "entity_id": normalized_entity_id,
            "old_status": existing.get("status") or "",
            "new_status": updated.get("status") or "",
            "old_condition": existing.get("asset_condition") or "",
            "new_condition": updated.get("assetCondition") or "",
            "notes": _normalize_text(payload.get("notes") if isinstance(payload, dict) else ""),
            "updated_by": _current_user_actor(user),
        },
    )
    _commit(db)
    return updated


def add_fixed_asset_useful_life(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    payload: dict[str, Any] | None,
) -> dict[str, Any]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    name = _normalize_text(_payload_value(payload, "name"))
    useful_life = _to_float(_payload_value(payload, "usefulLife", "useful_life_years"), 0)
    depreciation_rate = _to_float(_payload_value(payload, "depreciationRate", "depreciation_rate"), 0)
    if not name or useful_life <= 0:
        raise FixedAssetServiceError("Useful life name and useful life years are required.")

    rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO fixed_asset_useful_life_master (id, entity_id, name, useful_life_years, depreciation_rate)
                VALUES (:id, :entity_id, :name, :useful_life, :depreciation_rate)
                ON CONFLICT (entity_id, name)
                DO UPDATE SET useful_life_years = EXCLUDED.useful_life_years,
                              depreciation_rate = EXCLUDED.depreciation_rate,
                              updated_at = NOW()
                RETURNING id, name, useful_life_years, depreciation_rate
                """
            ),
            {
                "id": _new_uuid(),
                "entity_id": normalized_entity_id,
                "name": name,
                "useful_life": useful_life,
                "depreciation_rate": depreciation_rate,
            },
        )
    )
    _commit(db)
    row = rows[0] if rows else {}
    return {
        "id": _string_id(row.get("id")),
        "name": row.get("name"),
        "usefulLife": _to_number(row.get("useful_life_years")),
        "depreciationRate": _to_number(row.get("depreciation_rate")),
    }


def update_fixed_asset_useful_life(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    useful_life_id: str,
    payload: dict[str, Any] | None,
) -> dict[str, Any] | None:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    name = _normalize_text(_payload_value(payload, "name"))
    useful_life = _to_float(_payload_value(payload, "usefulLife", "useful_life_years"), 0)
    depreciation_rate = _to_float(_payload_value(payload, "depreciationRate", "depreciation_rate"), 0)
    if not name or useful_life <= 0:
        raise FixedAssetServiceError("Useful life name and useful life years are required.")

    rows = _rows(
        db.execute(
            text(
                """
                UPDATE fixed_asset_useful_life_master
                SET name = :name,
                    useful_life_years = :useful_life,
                    depreciation_rate = :depreciation_rate,
                    updated_at = NOW()
                WHERE entity_id = :entity_id
                  AND id = :id
                RETURNING id, name, useful_life_years, depreciation_rate
                """
            ),
            {
                "entity_id": normalized_entity_id,
                "id": useful_life_id,
                "name": name,
                "useful_life": useful_life,
                "depreciation_rate": depreciation_rate,
            },
        )
    )
    _commit(db)
    if not rows:
        return None
    row = rows[0]
    return {
        "id": _string_id(row.get("id")),
        "name": row.get("name"),
        "usefulLife": _to_number(row.get("useful_life_years")),
        "depreciationRate": _to_number(row.get("depreciation_rate")),
    }


def delete_fixed_asset_useful_life(db: Session, user: LocalAuthUser, *, entity_id: str | None, useful_life_id: str) -> bool:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    result = db.execute(
        text(
            """
            DELETE FROM fixed_asset_useful_life_master
            WHERE entity_id = :entity_id
              AND id = :id
            """
        ),
        {"entity_id": normalized_entity_id, "id": useful_life_id},
    )
    _commit(db)
    return _rowcount(result) > 0


def add_fixed_asset_group(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    payload: dict[str, Any] | None,
) -> dict[str, Any]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    class_name = _normalize_text(_payload_value(payload, "groupName", "className"))
    if not class_name:
        raise FixedAssetServiceError("Class name is required.")

    rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO fixed_asset_class_master (id, entity_id, class_name)
                VALUES (:id, :entity_id, :class_name)
                ON CONFLICT (entity_id, class_name)
                DO UPDATE SET updated_at = NOW()
                RETURNING id, class_name
                """
            ),
            {"id": _new_uuid(), "entity_id": normalized_entity_id, "class_name": class_name},
        )
    )
    _commit(db)
    row = rows[0] if rows else {}
    return {"id": _string_id(row.get("id")), "groupName": row.get("class_name")}


def update_fixed_asset_group(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    group_id: str,
    payload: dict[str, Any] | None,
) -> dict[str, Any] | None:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    class_name = _normalize_text(_payload_value(payload, "groupName", "className"))
    if not class_name:
        raise FixedAssetServiceError("Class name is required.")

    rows = _rows(
        db.execute(
            text(
                """
                UPDATE fixed_asset_class_master
                SET class_name = :class_name,
                    updated_at = NOW()
                WHERE entity_id = :entity_id
                  AND id = :id
                RETURNING id, class_name
                """
            ),
            {"entity_id": normalized_entity_id, "id": group_id, "class_name": class_name},
        )
    )
    _commit(db)
    return {"id": _string_id(rows[0].get("id")), "groupName": rows[0].get("class_name")} if rows else None


def delete_fixed_asset_group(db: Session, user: LocalAuthUser, *, entity_id: str | None, group_id: str) -> bool:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    result = db.execute(
        text(
            """
            DELETE FROM fixed_asset_class_master
            WHERE entity_id = :entity_id
              AND id = :id
            """
        ),
        {"entity_id": normalized_entity_id, "id": group_id},
    )
    _commit(db)
    return _rowcount(result) > 0


def add_fixed_asset_item(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    payload: dict[str, Any] | None,
) -> dict[str, Any]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    class_id = _normalize_text(_payload_value(payload, "groupId"))
    group_name = _normalize_text(_payload_value(payload, "itemName"))
    status_value = _normalize_text(_payload_value(payload, "status")) or "Active"
    if not class_id or not group_name:
        raise FixedAssetServiceError("Class and group name are required.")

    rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO fixed_asset_group_master (id, entity_id, class_id, group_name, status)
                VALUES (:id, :entity_id, :class_id, :group_name, :status)
                ON CONFLICT (entity_id, class_id, group_name)
                DO UPDATE SET status = EXCLUDED.status,
                              updated_at = NOW()
                RETURNING id, class_id, group_name, status
                """
            ),
            {
                "id": _new_uuid(),
                "entity_id": normalized_entity_id,
                "class_id": class_id,
                "group_name": group_name,
                "status": status_value,
            },
        )
    )
    class_rows = _rows(
        db.execute(
            text(
                """
                SELECT class_name
                FROM fixed_asset_class_master
                WHERE entity_id = :entity_id
                  AND id = :class_id
                LIMIT 1
                """
            ),
            {"entity_id": normalized_entity_id, "class_id": class_id},
        )
    )
    _commit(db)
    row = rows[0] if rows else {}
    return {
        "id": _string_id(row.get("id")),
        "itemName": row.get("group_name"),
        "groupId": _string_id(row.get("class_id")),
        "groupName": class_rows[0].get("class_name") if class_rows else _normalize_text(_payload_value(payload, "groupName")),
        "status": row.get("status") or "Active",
    }


def update_fixed_asset_item(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    item_id: str,
    payload: dict[str, Any] | None,
) -> dict[str, Any] | None:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    status_value = _normalize_text(_payload_value(payload, "status")) or "Active"
    rows = _rows(
        db.execute(
            text(
                """
                UPDATE fixed_asset_group_master
                SET status = :status,
                    updated_at = NOW()
                WHERE entity_id = :entity_id
                  AND id = :id
                RETURNING id, class_id, group_name, status
                """
            ),
            {"entity_id": normalized_entity_id, "id": item_id, "status": status_value},
        )
    )
    _commit(db)
    if not rows:
        return None
    row = rows[0]
    return {
        "id": _string_id(row.get("id")),
        "groupId": _string_id(row.get("class_id")),
        "itemName": row.get("group_name"),
        "status": row.get("status"),
    }


def delete_fixed_asset_item(db: Session, user: LocalAuthUser, *, entity_id: str | None, item_id: str) -> bool:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    result = db.execute(
        text(
            """
            DELETE FROM fixed_asset_group_master
            WHERE entity_id = :entity_id
              AND id = :id
            """
        ),
        {"entity_id": normalized_entity_id, "id": item_id},
    )
    _commit(db)
    return _rowcount(result) > 0


def _next_vendor_code(db: Session, entity_id: str) -> str:
    rows = _rows(
        db.execute(
            text(
                """
                SELECT vendor_code
                FROM fixed_asset_vendor_master
                WHERE entity_id = :entity_id
                ORDER BY updated_at DESC, created_at DESC
                LIMIT 500
                """
            ),
            {"entity_id": entity_id},
        )
    )
    max_serial = 0
    for row in rows:
        match = re.match(r"^VEND-(\d+)$", _normalize_text(row.get("vendor_code")), re.IGNORECASE)
        if match:
            max_serial = max(max_serial, int(match.group(1)))
    return f"VEND-{str(max_serial + 1).zfill(4)}"


def add_fixed_asset_vendor(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    payload: dict[str, Any] | None,
) -> dict[str, Any]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    vendor_name = _normalize_text(_payload_value(payload, "vendorName", "vendor_name"))
    vendor_code = _normalize_code(_payload_value(payload, "vendorCode", "vendor_code"))
    vendor_code_mode = _normalize_text(_payload_value(payload, "vendorCodeMode", "vendor_code_mode")).upper()
    if not vendor_name and not vendor_code:
        raise FixedAssetServiceError("Vendor name or vendor code is required.")

    if vendor_code:
        rows = _rows(
            db.execute(
                text(
                    """
                    SELECT id, vendor_code, vendor_name
                    FROM fixed_asset_vendor_master
                    WHERE entity_id = :entity_id
                      AND LOWER(vendor_code) = LOWER(:vendor_code)
                    LIMIT 1
                    """
                ),
                {"entity_id": normalized_entity_id, "vendor_code": vendor_code},
            )
        )
        if rows:
            row = rows[0]
            if vendor_name and _normalize_text(row.get("vendor_name")).lower() != vendor_name.lower():
                row = _rows(
                    db.execute(
                        text(
                            """
                            UPDATE fixed_asset_vendor_master
                            SET vendor_name = :vendor_name,
                                updated_at = NOW()
                            WHERE entity_id = :entity_id
                              AND id = :id
                            RETURNING id, vendor_code, vendor_name
                            """
                        ),
                        {"entity_id": normalized_entity_id, "id": row.get("id"), "vendor_name": vendor_name},
                    )
                )[0]
                _commit(db)
            return {
                "id": _string_id(row.get("id")),
                "vendorCode": _normalize_code(row.get("vendor_code")),
                "vendorName": _normalize_text(row.get("vendor_name")),
            }

    if vendor_name:
        rows = _rows(
            db.execute(
                text(
                    """
                    SELECT id, vendor_code, vendor_name
                    FROM fixed_asset_vendor_master
                    WHERE entity_id = :entity_id
                      AND LOWER(vendor_name) = LOWER(:vendor_name)
                    LIMIT 1
                    """
                ),
                {"entity_id": normalized_entity_id, "vendor_name": vendor_name},
            )
        )
        if rows:
            row = rows[0]
            if vendor_code and _normalize_text(row.get("vendor_code")).lower() != vendor_code.lower():
                row = _rows(
                    db.execute(
                        text(
                            """
                            UPDATE fixed_asset_vendor_master
                            SET vendor_code = :vendor_code,
                                updated_at = NOW()
                            WHERE entity_id = :entity_id
                              AND id = :id
                            RETURNING id, vendor_code, vendor_name
                            """
                        ),
                        {"entity_id": normalized_entity_id, "id": row.get("id"), "vendor_code": vendor_code},
                    )
                )[0]
                _commit(db)
            return {
                "id": _string_id(row.get("id")),
                "vendorCode": _normalize_code(row.get("vendor_code")),
                "vendorName": _normalize_text(row.get("vendor_name")),
            }

    if not vendor_code or vendor_code_mode != "MANUAL":
        vendor_code = _next_vendor_code(db, normalized_entity_id)

    rows = _rows(
        db.execute(
            text(
                """
                INSERT INTO fixed_asset_vendor_master (id, entity_id, vendor_code, vendor_name)
                VALUES (:id, :entity_id, :vendor_code, :vendor_name)
                RETURNING id, vendor_code, vendor_name
                """
            ),
            {
                "id": _new_uuid(),
                "entity_id": normalized_entity_id,
                "vendor_code": vendor_code,
                "vendor_name": vendor_name or vendor_code,
            },
        )
    )
    _commit(db)
    row = rows[0] if rows else {}
    return {
        "id": _string_id(row.get("id")),
        "vendorCode": _normalize_code(row.get("vendor_code")),
        "vendorName": _normalize_text(row.get("vendor_name")),
    }


def add_fixed_asset_location(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    payload: dict[str, Any] | None,
) -> dict[str, Any]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    location_name = _normalize_text(_payload_value(payload, "locationName", "location_name", "location"))
    if not location_name:
        raise FixedAssetServiceError("Location name is required.")

    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, location_name
                FROM fixed_asset_location_master
                WHERE entity_id = :entity_id
                  AND LOWER(location_name) = LOWER(:location_name)
                LIMIT 1
                """
            ),
            {"entity_id": normalized_entity_id, "location_name": location_name},
        )
    )
    if not rows:
        rows = _rows(
            db.execute(
                text(
                    """
                    INSERT INTO fixed_asset_location_master (id, entity_id, location_name)
                    VALUES (:id, :entity_id, :location_name)
                    RETURNING id, location_name
                    """
                ),
                {"id": _new_uuid(), "entity_id": normalized_entity_id, "location_name": location_name},
            )
        )
        _commit(db)
    row = rows[0] if rows else {}
    return {"id": _string_id(row.get("id")), "locationName": _normalize_text(row.get("location_name"))}


def add_fixed_asset_cost_centre(
    db: Session,
    user: LocalAuthUser,
    *,
    entity_id: str | None,
    payload: dict[str, Any] | None,
) -> dict[str, Any]:
    normalized_entity_id = _require_asset_entity_access(db, user, entity_id)
    cost_centre_name = _normalize_text(_payload_value(payload, "costCentreName", "cost_centre_name"))
    if not cost_centre_name:
        raise FixedAssetServiceError("Cost centre name is required.")

    rows = _rows(
        db.execute(
            text(
                """
                SELECT id, cost_centre_name
                FROM fixed_asset_cost_centre_master
                WHERE entity_id = :entity_id
                  AND LOWER(cost_centre_name) = LOWER(:cost_centre_name)
                LIMIT 1
                """
            ),
            {"entity_id": normalized_entity_id, "cost_centre_name": cost_centre_name},
        )
    )
    if not rows:
        rows = _rows(
            db.execute(
                text(
                    """
                    INSERT INTO fixed_asset_cost_centre_master (id, entity_id, cost_centre_name)
                    VALUES (:id, :entity_id, :cost_centre_name)
                    RETURNING id, cost_centre_name
                    """
                ),
                {"id": _new_uuid(), "entity_id": normalized_entity_id, "cost_centre_name": cost_centre_name},
            )
        )
        _commit(db)
    row = rows[0] if rows else {}
    return {"id": _string_id(row.get("id")), "costCentreName": _normalize_text(row.get("cost_centre_name"))}
