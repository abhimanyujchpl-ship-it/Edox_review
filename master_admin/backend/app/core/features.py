from __future__ import annotations

from copy import deepcopy
import json
from typing import Any


KEY_ALIASES = {
    "gstn": "gst",
}


def _normalize_key(value: Any) -> str:
    key = str(value or "").strip().lower().replace("-", "_")
    return KEY_ALIASES.get(key, key)


FEATURE_CATALOG: list[dict[str, Any]] = [
    {
        "key": "admin",
        "label": "Admin",
        "description": "User, masters, and license administration",
        "entities": [
            {"key": "users", "label": "Users", "description": "User accounts and lifecycle"},
            {"key": "roles", "label": "Roles", "description": "Role assignments and scope"},
            {"key": "permissions", "label": "Permissions", "description": "Permission mappings and grants"},
            {"key": "masters", "label": "Masters", "description": "Master data setup"},
            {"key": "settings", "label": "Settings", "description": "Administrative settings"},
        ],
    },
    {
        "key": "external_connectors",
        "label": "External Connectors",
        "description": "TRACES and future external portal connectors",
        "entities": [
            {"key": "traces", "label": "TRACES", "description": "TRACES connector workflows"},
            {"key": "gst", "label": "GST", "description": "GST connector workflows"},
            {"key": "income_tax", "label": "Income Tax", "description": "Income tax connector workflows"},
            {"key": "bank_portal", "label": "Bank Portal", "description": "Bank portal connector workflows"},
            {"key": "custom_connector", "label": "Custom Connector", "description": "Custom external integrations"},
        ],
    },
    {
        "key": "connectors",
        "label": "Connectors",
        "description": "Integration connectors and extractors",
        "entities": [
            {"key": "tally", "label": "Tally", "description": "Tally integrations"},
            {"key": "zoho", "label": "Zoho", "description": "Zoho integrations"},
            {"key": "quickbooks", "label": "QuickBooks", "description": "QuickBooks integrations"},
            {"key": "excel_import", "label": "Excel Import", "description": "Excel data import"},
            {"key": "api_connector", "label": "API Connector", "description": "Direct API integrations"},
        ],
    },
    {
        "key": "compliance",
        "label": "Compliance",
        "description": "Compliance and statutory workflows",
        "entities": [
            {"key": "tds", "label": "TDS", "description": "TDS compliance, returns, and related workflows"},
            {"key": "26as", "label": "26AS", "description": "Form 26AS view, reconciliation, and related workflows"},
            {"key": "gst_returns", "label": "GST Returns", "description": "GST return workflows"},
            {"key": "notices", "label": "Notices", "description": "Notice handling workflows"},
            {"key": "reconciliations", "label": "Reconciliations", "description": "Compliance reconciliations"},
        ],
    },
    {
        "key": "gst_portal",
        "label": "GST Portal",
        "description": "Direct access to GST portal workflows",
        "entities": [
            {"key": "gstr1", "label": "GSTR1", "description": "GSTR1 workflows"},
            {"key": "gstr2a", "label": "GSTR2A", "description": "GSTR2A workflows"},
            {"key": "gstr2b", "label": "GSTR2B", "description": "GSTR2B workflows"},
            {"key": "gstr3b", "label": "GSTR3B", "description": "GSTR3B workflows"},
            {"key": "gstr9", "label": "GSTR9", "description": "GSTR9 workflows"},
            {"key": "ledgers", "label": "Ledgers", "description": "GST ledger workflows"},
            {"key": "notices", "label": "Notices", "description": "GST notice workflows"},
        ],
    },
    {
        "key": "finance_reporting",
        "label": "Finance Reporting",
        "description": "Financial statements and MIS",
        "entities": [
            {"key": "balance_sheet", "label": "Balance Sheet", "description": "Balance sheet reporting"},
            {"key": "profit_and_loss", "label": "Profit and Loss", "description": "Profit and loss reporting"},
            {"key": "cash_flow", "label": "Cash Flow", "description": "Cash flow reporting"},
            {"key": "mis_reports", "label": "MIS Reports", "description": "MIS and analytics reporting"},
            {"key": "trial_balance", "label": "Trial Balance", "description": "Trial balance workflows"},
        ],
    },
    {
        "key": "books_closure",
        "label": "Books Closure",
        "description": "Period close controls",
        "entities": [
            {"key": "period_close", "label": "Period Close", "description": "Period close workflows"},
            {"key": "journal_review", "label": "Journal Review", "description": "Journal review workflows"},
            {
                "key": "reconciliation_checklist",
                "label": "Reconciliation Checklist",
                "description": "Reconciliation checklists",
            },
            {"key": "provisions", "label": "Provisions", "description": "Provision workflows"},
            {"key": "approvals", "label": "Approvals", "description": "Close-cycle approvals"},
        ],
    },
    {
        "key": "tracker",
        "label": "Tracker",
        "description": "Masters and tracking workflows",
        "entities": [
            {"key": "task_tracker", "label": "Task Tracker", "description": "Task tracking workflows"},
            {"key": "compliance_tracker", "label": "Compliance Tracker", "description": "Compliance tracking"},
            {"key": "return_tracker", "label": "Return Tracker", "description": "Return filing trackers"},
            {"key": "notice_tracker", "label": "Notice Tracker", "description": "Notice tracking"},
            {"key": "document_tracker", "label": "Document Tracker", "description": "Document tracking"},
        ],
    },
    {
        "key": "team",
        "label": "TEAM",
        "description": "Team collaboration, execution, and client delivery workflows",
        "entities": [
            {"key": "dashboard", "label": "Dashboard", "description": "TEAM dashboard"},
            {"key": "projects", "label": "Projects", "description": "Project planning and tracking"},
            {"key": "tasks", "label": "Tasks", "description": "Task management workspace"},
            {"key": "task_calendar", "label": "Task Calendar", "description": "Calendar view for tasks"},
            {"key": "approvals", "label": "Approvals", "description": "Approval queue and decisions"},
            {"key": "clients", "label": "Clients", "description": "Client master and selection"},
            {"key": "client_checklist", "label": "Client Checklist", "description": "Client-level checklist tracking"},
            {"key": "recurring_tasks", "label": "Recurring Tasks", "description": "Recurring work templates and schedules"},
            {"key": "chat", "label": "Chat", "description": "Internal team chat and collaboration"},
            {"key": "attachments", "label": "Attachments", "description": "Files and supporting attachments"},
            {"key": "notifications", "label": "Notifications", "description": "Alerts and notification center"},
            {"key": "activity_log", "label": "Activity Log", "description": "User activity and audit log"},
            {"key": "admin_analytics", "label": "Admin Analytics", "description": "Administrative analytics and insights"},
            {"key": "share_links", "label": "Share Links", "description": "Shareable links for collaboration"},
            {"key": "team_settings", "label": "Team Settings", "description": "TEAM settings and configuration"},
            {"key": "saved_views", "label": "Saved Views", "description": "Saved filters and workspace views"},
            {"key": "global_search", "label": "Global Search", "description": "Search across TEAM records"},
        ],
    },
    {
        "key": "books",
        "label": "Books",
        "description": "General books module",
        "entities": [
            {"key": "ledgers", "label": "Ledgers", "description": "Ledger workflows"},
            {"key": "vouchers", "label": "Vouchers", "description": "Voucher workflows"},
            {"key": "invoices", "label": "Invoices", "description": "Invoice workflows"},
            {"key": "payments", "label": "Payments", "description": "Payment workflows"},
            {"key": "receipts", "label": "Receipts", "description": "Receipt workflows"},
            {"key": "journals", "label": "Journals", "description": "Journal workflows"},
        ],
    },
    {
        "key": "debtors_followup",
        "label": "Debtors Follow-up",
        "description": "Receivables aging, collection follow-ups, and debtor tracking",
        "entities": [
            {"key": "dashboard", "label": "Dashboard", "description": "Debtors follow-up dashboard"},
            {"key": "debtors_master", "label": "Debtor Master", "description": "Debtor/customer master management"},
            {"key": "sales_rep_mapping", "label": "Sales Rep Mapping", "description": "Sales representative mapping"},
            {"key": "data_upload", "label": "Receivables Upload", "description": "Receivables upload and review"},
            {"key": "followup_queue", "label": "Follow-up Queue", "description": "Prioritized follow-up queue"},
            {"key": "followup_execution", "label": "Follow-up Execution", "description": "Follow-up execution workspace"},
            {"key": "aging_report", "label": "Aging Report", "description": "Receivables aging reports"},
            {"key": "calendar_view", "label": "Calendar View", "description": "Follow-up scheduling calendar"},
            {"key": "exclusion_rules", "label": "Exclusion Rules", "description": "Queue exclusion criteria"},
            {"key": "manual_followups", "label": "Manual Follow-ups", "description": "Manual follow-up register"},
            {"key": "settings", "label": "Settings", "description": "Module settings and masters"},
        ],
    },
    {
        "key": "builder_to_portal",
        "label": "Builder to Portal",
        "description": "Low-code Playwright automation builder",
        "entities": [
            {"key": "playwright_builder", "label": "Playwright Builder", "description": "Builder canvas and actions"},
            {"key": "automation_flows", "label": "Automation Flows", "description": "Flow definitions and orchestration"},
            {"key": "selectors", "label": "Selectors", "description": "Selector library management"},
            {"key": "run_history", "label": "Run History", "description": "Execution history and logs"},
            {"key": "portal_scripts", "label": "Portal Scripts", "description": "Portal script management"},
        ],
    },
]

FEATURE_KEYS: tuple[str, ...] = tuple(item["key"] for item in FEATURE_CATALOG)
FEATURE_KEY_SET: set[str] = set(FEATURE_KEYS)
ENTITY_KEYS_BY_FEATURE: dict[str, tuple[str, ...]] = {
    item["key"]: tuple(entity["key"] for entity in item["entities"]) for item in FEATURE_CATALOG
}
ENTITY_KEY_SET_BY_FEATURE: dict[str, set[str]] = {key: set(values) for key, values in ENTITY_KEYS_BY_FEATURE.items()}


def empty_access() -> dict[str, Any]:
    return {"modules": [], "entities": {}}


def full_entity_access_for_features(raw_features: Any) -> dict[str, Any]:
    modules = normalize_feature_keys(raw_features)
    entities: dict[str, list[str]] = {}
    for module_key in modules:
        entity_keys = list(ENTITY_KEYS_BY_FEATURE.get(module_key, ()))
        if entity_keys:
            entities[module_key] = entity_keys
    return {"modules": modules, "entities": entities}


def get_feature_catalog() -> list[dict[str, Any]]:
    return deepcopy(FEATURE_CATALOG)


def _parse_json_string(raw: Any) -> Any:
    if not isinstance(raw, str):
        return raw
    value = raw.strip()
    if not value:
        return None
    if not (value.startswith("{") or value.startswith("[")):
        return raw
    try:
        return json.loads(value)
    except json.JSONDecodeError as exc:
        raise ValueError("Invalid JSON access payload") from exc


def normalize_feature_keys(raw: Any) -> list[str]:
    raw = _parse_json_string(raw)
    if raw is None:
        return []

    candidates: list[str]
    if isinstance(raw, list):
        candidates = [_normalize_key(item) for item in raw if _normalize_key(item)]
    elif isinstance(raw, dict):
        candidates = [_normalize_key(key) for key, value in raw.items() if value and _normalize_key(key)]
    elif isinstance(raw, str):
        candidates = [_normalize_key(item) for item in raw.split(",") if _normalize_key(item)]
    else:
        raise ValueError("allowed_features must be a list or object")

    invalid = sorted({key for key in candidates if key not in FEATURE_KEY_SET})
    if invalid:
        raise ValueError(f"Invalid feature keys: {', '.join(invalid)}")

    selected = set(candidates)
    return [key for key in FEATURE_KEYS if key in selected]


def safe_normalize_feature_keys(raw: Any) -> list[str]:
    try:
        raw = _parse_json_string(raw)
    except ValueError:
        return []
    if raw is None:
        return []
    try:
        return normalize_feature_keys(raw)
    except ValueError:
        if isinstance(raw, list):
            selected = {_normalize_key(item) for item in raw if _normalize_key(item) in FEATURE_KEY_SET}
        elif isinstance(raw, dict):
            selected = {_normalize_key(key) for key, value in raw.items() if value and _normalize_key(key) in FEATURE_KEY_SET}
        else:
            selected = set()
        return [key for key in FEATURE_KEYS if key in selected]


def normalize_allowed_access(raw: Any, fallback_features: Any = None) -> dict[str, Any]:
    raw = _parse_json_string(raw)
    fallback_features = _parse_json_string(fallback_features)
    if raw is None:
        return {"modules": normalize_feature_keys(fallback_features), "entities": {}}

    if isinstance(raw, list):
        return {"modules": normalize_feature_keys(raw), "entities": {}}

    if not isinstance(raw, dict):
        raise ValueError("allowed_access must be an object")

    raw_modules = raw.get("modules")
    raw_entities = raw.get("entities")

    if raw_modules is None:
        modules = normalize_feature_keys(fallback_features)
    else:
        modules = normalize_feature_keys(raw_modules)

    entities_payload = _parse_json_string(raw_entities) if raw_entities is not None else {}
    if not isinstance(entities_payload, dict):
        raise ValueError("allowed_access.entities must be an object")

    entities: dict[str, list[str]] = {}
    for module_key, module_entities in entities_payload.items():
        normalized_module = _normalize_key(module_key)
        if normalized_module not in FEATURE_KEY_SET:
            raise ValueError(f"Invalid module {normalized_module}.")
        if isinstance(module_entities, list):
            candidates = [_normalize_key(item) for item in module_entities if _normalize_key(item)]
        elif isinstance(module_entities, dict):
            candidates = [_normalize_key(key) for key, value in module_entities.items() if value and _normalize_key(key)]
        else:
            raise ValueError(f"allowed_access.entities.{normalized_module} must be a list or object")

        valid_entities = ENTITY_KEY_SET_BY_FEATURE.get(normalized_module, set())
        invalid_entities = sorted({item for item in candidates if item not in valid_entities})
        if invalid_entities:
            raise ValueError(f"Invalid entity {invalid_entities[0]} under {normalized_module}.")

        selected = set(candidates)
        ordered = [key for key in ENTITY_KEYS_BY_FEATURE.get(normalized_module, ()) if key in selected]
        if ordered and normalized_module not in modules:
            modules.append(normalized_module)
        if ordered:
            entities[normalized_module] = ordered

    ordered_modules = [key for key in FEATURE_KEYS if key in set(modules)]
    return {"modules": ordered_modules, "entities": entities}


def safe_normalize_allowed_access(raw: Any, fallback_features: Any = None) -> dict[str, Any]:
    try:
        return normalize_allowed_access(raw, fallback_features=fallback_features)
    except ValueError:
        return {"modules": safe_normalize_feature_keys(fallback_features), "entities": {}}


def access_to_feature_keys(raw: Any, fallback_features: Any = None) -> list[str]:
    access = normalize_allowed_access(raw, fallback_features=fallback_features)
    return access["modules"]


def calculate_effective_access(user_allowed_access: Any, license_allowed_access: Any) -> dict[str, Any]:
    user_access = normalize_allowed_access(user_allowed_access)
    license_access = normalize_allowed_access(license_allowed_access)

    user_modules = set(user_access["modules"])
    license_modules = set(license_access["modules"])
    effective_modules = [module_key for module_key in FEATURE_KEYS if module_key in user_modules and module_key in license_modules]

    effective_entities: dict[str, list[str]] = {}
    for module_key in effective_modules:
        user_entities = set((user_access.get("entities") or {}).get(module_key, []))
        license_entities = set((license_access.get("entities") or {}).get(module_key, []))
        entity_keys = [entity_key for entity_key in ENTITY_KEYS_BY_FEATURE.get(module_key, ()) if entity_key in user_entities and entity_key in license_entities]
        if entity_keys:
            effective_entities[module_key] = entity_keys

    return {"modules": effective_modules, "entities": effective_entities}


def with_master_admin_defaults(role: str | None, features: list[str]) -> list[str]:
    return features
