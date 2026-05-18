"""Helpers for basis-scoped ledger financial mapping persistence."""

from __future__ import annotations

from typing import Any

from app.modules.finance_reporting.services.financial_basis import (
    DEFAULT_FINANCIAL_BASIS,
    normalize_financial_basis,
)

LEGACY_MAPPING_KEY = "financial_mapping"
BASIS_MAPPING_KEY = "financial_mapping_by_basis"
_REQUIRED_MAPPING_KEYS = ("note_ref", "statement", "sign")
_OPTIONAL_MAPPING_KEYS = ("note_identifier", "note_section", "note_row_key", "note_row_label")


def _normalize_mapping_payload(payload: Any) -> dict[str, Any] | None:
    if not isinstance(payload, dict):
        return None
    if not all(k in payload for k in _REQUIRED_MAPPING_KEYS):
        return None
    try:
        sign = int(payload.get("sign"))
    except (TypeError, ValueError):
        return None
    out: dict[str, Any] = {
        "note_ref": str(payload.get("note_ref") or "").strip(),
        "statement": str(payload.get("statement") or "").strip(),
        "sign": sign,
    }
    if not out["note_ref"] or not out["statement"]:
        return None
    for key in _OPTIONAL_MAPPING_KEYS:
        value = payload.get(key)
        if isinstance(value, str) and value.strip():
            out[key] = value.strip()
    return out


def get_custom_mapping_for_basis(
    extra: Any,
    *,
    financial_basis: str | None,
) -> dict[str, Any] | None:
    basis = normalize_financial_basis(financial_basis)
    if not isinstance(extra, dict):
        return None

    by_basis = extra.get(BASIS_MAPPING_KEY)
    if isinstance(by_basis, dict):
        direct = _normalize_mapping_payload(by_basis.get(basis))
        if direct:
            return direct
        for raw_key, raw_value in by_basis.items():
            try:
                key_basis = normalize_financial_basis(str(raw_key))
            except ValueError:
                continue
            if key_basis == basis:
                resolved = _normalize_mapping_payload(raw_value)
                if resolved:
                    return resolved

    if basis == DEFAULT_FINANCIAL_BASIS:
        return _normalize_mapping_payload(extra.get(LEGACY_MAPPING_KEY))
    return None


def set_custom_mapping_for_basis(
    extra: Any,
    *,
    financial_basis: str | None,
    mapping: dict[str, Any] | None,
) -> dict[str, Any]:
    basis = normalize_financial_basis(financial_basis)
    payload = dict(extra or {})
    normalized_mapping = _normalize_mapping_payload(mapping) if mapping is not None else None

    existing = payload.get(BASIS_MAPPING_KEY)
    basis_map = dict(existing) if isinstance(existing, dict) else {}

    if normalized_mapping is None:
        basis_map.pop(basis, None)
    else:
        basis_map[basis] = normalized_mapping

    if basis_map:
        payload[BASIS_MAPPING_KEY] = basis_map
    else:
        payload.pop(BASIS_MAPPING_KEY, None)

    # Keep legacy key in sync only for default basis for backward compatibility.
    if basis == DEFAULT_FINANCIAL_BASIS:
        if normalized_mapping is None:
            payload.pop(LEGACY_MAPPING_KEY, None)
        else:
            payload[LEGACY_MAPPING_KEY] = normalized_mapping

    return payload
