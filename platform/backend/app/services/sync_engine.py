"""Compatibility wrapper for connectors sync engine service."""

from app.modules.connectors.services.sync_engine import (  # noqa: F401
    _is_cost_centre_txn_enabled,
    _upsert_vouchers_from_parsed,
    execute_sync,
)
