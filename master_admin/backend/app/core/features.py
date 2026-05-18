from __future__ import annotations

from typing import Any


FEATURE_CATALOG: list[dict[str, str]] = [
    {"key": "admin", "label": "Admin", "description": "Admin module access"},
    {
        "key": "external_connectors",
        "label": "External Connectors",
        "description": "External connector access",
    },
    {"key": "connectors", "label": "Connectors", "description": "Connector management access"},
    {"key": "compliance", "label": "Compliance", "description": "Compliance and GST workflow access"},
    {"key": "gst_portal", "label": "GST Portal", "description": "GST portal workflow access"},
    {
        "key": "finance_reporting",
        "label": "Finance Reporting",
        "description": "Financial statements and MIS access",
    },
    {
        "key": "books_closure",
        "label": "Books Closure",
        "description": "Period close controls access",
    },
    {"key": "tracker", "label": "Tracker", "description": "Masters and tracking workflow access"},
    {"key": "books", "label": "Books", "description": "General books module access"},
]

FEATURE_KEYS: tuple[str, ...] = tuple(item["key"] for item in FEATURE_CATALOG)
FEATURE_KEY_SET: set[str] = set(FEATURE_KEYS)


def get_feature_catalog() -> list[dict[str, str]]:
    return [dict(item) for item in FEATURE_CATALOG]


def normalize_feature_keys(raw: Any) -> list[str]:
    if raw is None:
        return []

    candidates: list[str]
    if isinstance(raw, list):
        candidates = [str(item).strip().lower() for item in raw if str(item).strip()]
    elif isinstance(raw, dict):
        candidates = [str(key).strip().lower() for key, value in raw.items() if value]
    else:
        raise ValueError("allowed_features must be a list or object")

    invalid = sorted({key for key in candidates if key not in FEATURE_KEY_SET})
    if invalid:
        raise ValueError(f"Invalid feature keys: {', '.join(invalid)}")

    selected = set(candidates)
    return [key for key in FEATURE_KEYS if key in selected]


def with_master_admin_defaults(role: str | None, features: list[str]) -> list[str]:
    if (role or "").strip().upper() == "MASTER_ADMIN" and not features:
        return list(FEATURE_KEYS)
    return features
