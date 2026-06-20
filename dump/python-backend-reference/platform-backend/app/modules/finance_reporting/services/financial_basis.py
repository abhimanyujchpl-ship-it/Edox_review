"""Shared helpers for finance-reporting basis segregation."""

from __future__ import annotations

STANDARD_SCHEDULE_III = "schedule_iii"
STANDARD_IND_AS = "ind_as"

FINANCIAL_BASIS_GENERAL_MIS = "general_mis_fin"
FINANCIAL_BASIS_AS = "as_fin"
FINANCIAL_BASIS_IND_AS = "ind_as_fin"

DEFAULT_FINANCIAL_BASIS = FINANCIAL_BASIS_GENERAL_MIS

_BASIS_ALIAS_MAP = {
    FINANCIAL_BASIS_GENERAL_MIS: FINANCIAL_BASIS_GENERAL_MIS,
    "general_mis": FINANCIAL_BASIS_GENERAL_MIS,
    "general": FINANCIAL_BASIS_GENERAL_MIS,
    "mis": FINANCIAL_BASIS_GENERAL_MIS,
    "general_fin": FINANCIAL_BASIS_GENERAL_MIS,
    "general_financials": FINANCIAL_BASIS_GENERAL_MIS,
    FINANCIAL_BASIS_AS: FINANCIAL_BASIS_AS,
    "as": FINANCIAL_BASIS_AS,
    "as_financials": FINANCIAL_BASIS_AS,
    FINANCIAL_BASIS_IND_AS: FINANCIAL_BASIS_IND_AS,
    "ind_as": FINANCIAL_BASIS_IND_AS,
    "indas": FINANCIAL_BASIS_IND_AS,
    "ind_as_financials": FINANCIAL_BASIS_IND_AS,
}


def normalize_financial_basis(financial_basis: str | None) -> str:
    raw = (financial_basis or DEFAULT_FINANCIAL_BASIS).strip().lower().replace("-", "_")
    mapped = _BASIS_ALIAS_MAP.get(raw)
    if mapped:
        return mapped
    raise ValueError(f"Unsupported financial basis: {financial_basis}")


def basis_to_standard(financial_basis: str | None) -> str:
    basis = normalize_financial_basis(financial_basis)
    if basis == FINANCIAL_BASIS_IND_AS:
        return STANDARD_IND_AS
    return STANDARD_SCHEDULE_III
