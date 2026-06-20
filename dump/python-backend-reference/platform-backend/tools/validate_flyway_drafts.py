"""Validate Tracker and Payroll Flyway drafts against PostgreSQL.

The script is intentionally read-only for the configured application database.
It only applies migrations to the scratch database URL passed on the command
line, then compares the migration-created schema to the current app database.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine, make_url


ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ROOT.parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

MIGRATIONS = [
    ROOT / "db" / "migration" / "V2__tracker_tables.sql",
    ROOT / "db" / "migration" / "V3__payroll_tables.sql",
]


def _sanitized_url(url: str) -> str:
    try:
        return make_url(url).render_as_string(hide_password=True)
    except Exception:
        return "<unparseable database url>"


def _make_engine(url: str) -> Engine:
    return create_engine(
        url,
        pool_pre_ping=True,
        connect_args={
            "connect_timeout": 5,
            "options": "-c statement_timeout=30000 -c lock_timeout=5000",
        },
    )


def _current_database_url() -> str:
    from app.core.config import get_settings

    return get_settings().DATABASE_URL


def _apply_migrations(engine: Engine, migrations: list[Path]) -> list[dict[str, str]]:
    applied: list[dict[str, str]] = []
    with engine.begin() as connection:
        for migration in migrations:
            sql = migration.read_text(encoding="utf-8")
            connection.exec_driver_sql(sql)
            applied.append({"file": migration.name, "status": "applied"})
    return applied


def _fetch_schema(engine: Engine) -> dict[str, Any]:
    domain_filter = """
        table_schema = 'public'
        AND (
            table_name LIKE 'tracker_%'
            OR table_name = 'fixed_assets'
            OR table_name LIKE 'fixed_asset_%'
            OR table_name LIKE 'payroll_%'
        )
    """
    with engine.connect() as connection:
        tables = [
            row._mapping["table_name"]
            for row in connection.execute(
                text(
                    f"""
                    SELECT table_name
                    FROM information_schema.tables
                    WHERE {domain_filter}
                      AND table_type = 'BASE TABLE'
                    ORDER BY table_name
                    """
                )
            )
        ]
        columns = [
            dict(row._mapping)
            for row in connection.execute(
                text(
                    f"""
                    SELECT
                        table_name,
                        column_name,
                        data_type,
                        udt_name,
                        is_nullable,
                        column_default,
                        character_maximum_length,
                        numeric_precision,
                        numeric_scale,
                        ordinal_position
                    FROM information_schema.columns
                    WHERE {domain_filter}
                    ORDER BY table_name, ordinal_position
                    """
                )
            )
        ]
        indexes = [
            dict(row._mapping)
            for row in connection.execute(
                text(
                    """
                    SELECT tablename AS table_name, indexname AS index_name, indexdef
                    FROM pg_indexes
                    WHERE schemaname = 'public'
                      AND (
                        tablename LIKE 'tracker_%'
                        OR tablename = 'fixed_assets'
                        OR tablename LIKE 'fixed_asset_%'
                        OR tablename LIKE 'payroll_%'
                      )
                    ORDER BY tablename, indexname
                    """
                )
            )
        ]
        constraints = [
            dict(row._mapping)
            for row in connection.execute(
                text(
                    """
                    SELECT
                        c.conname AS constraint_name,
                        c.contype AS constraint_type,
                        rel.relname AS table_name,
                        ref.relname AS references_table
                    FROM pg_constraint c
                    JOIN pg_class rel ON rel.oid = c.conrelid
                    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
                    LEFT JOIN pg_class ref ON ref.oid = c.confrelid
                    WHERE nsp.nspname = 'public'
                      AND (
                        rel.relname LIKE 'tracker_%'
                        OR rel.relname = 'fixed_assets'
                        OR rel.relname LIKE 'fixed_asset_%'
                        OR rel.relname LIKE 'payroll_%'
                      )
                    ORDER BY rel.relname, c.conname
                    """
                )
            )
        ]
    return {
        "tables": tables,
        "columns": columns,
        "indexes": indexes,
        "constraints": constraints,
    }


def _columns_by_table(schema: dict[str, Any]) -> dict[str, set[str]]:
    result: dict[str, set[str]] = {}
    for column in schema["columns"]:
        result.setdefault(column["table_name"], set()).add(column["column_name"])
    return result


def _compare_schemas(reference: dict[str, Any], current: dict[str, Any]) -> dict[str, Any]:
    reference_tables = set(reference["tables"])
    current_tables = set(current["tables"])
    reference_columns = _columns_by_table(reference)
    current_columns = _columns_by_table(current)

    shared_tables = sorted(reference_tables & current_tables)
    missing_in_current = sorted(reference_tables - current_tables)
    extra_in_current = sorted(current_tables - reference_tables)
    current_columns_not_in_migration: dict[str, list[str]] = {}
    migration_columns_not_in_current: dict[str, list[str]] = {}

    for table in shared_tables:
        reference_set = reference_columns.get(table, set())
        current_set = current_columns.get(table, set())
        current_extra = sorted(current_set - reference_set)
        migration_extra = sorted(reference_set - current_set)
        if current_extra:
            current_columns_not_in_migration[table] = current_extra
        if migration_extra:
            migration_columns_not_in_current[table] = migration_extra

    return {
        "shared_table_count": len(shared_tables),
        "missing_in_current": missing_in_current,
        "extra_in_current": extra_in_current,
        "current_columns_not_in_migration": current_columns_not_in_migration,
        "migration_columns_not_in_current": migration_columns_not_in_current,
    }


def _domain_counts(schema: dict[str, Any]) -> dict[str, int]:
    counts = {"tracker_tables": 0, "fixed_asset_tables": 0, "payroll_tables": 0}
    for table in schema["tables"]:
        if table.startswith("tracker_"):
            counts["tracker_tables"] += 1
        elif table == "fixed_assets" or table.startswith("fixed_asset_"):
            counts["fixed_asset_tables"] += 1
        elif table.startswith("payroll_"):
            counts["payroll_tables"] += 1
    return counts


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scratch-url", help="PostgreSQL URL for a disposable scratch database.")
    parser.add_argument("--current-url", help="Current app PostgreSQL URL. Defaults to app settings.")
    parser.add_argument(
        "--no-compare-current",
        action="store_true",
        help="Only apply migrations to scratch DB; skip current app DB comparison.",
    )
    args = parser.parse_args()

    if not args.scratch_url:
        print(json.dumps({"error": "--scratch-url is required"}, indent=2))
        return 2

    result: dict[str, Any] = {
        "scratch_database": _sanitized_url(args.scratch_url),
        "migrations": [path.name for path in MIGRATIONS],
    }

    scratch_engine = _make_engine(args.scratch_url)
    try:
        result["applied"] = _apply_migrations(scratch_engine, MIGRATIONS)
        scratch_schema = _fetch_schema(scratch_engine)
        result["scratch"] = {
            "counts": _domain_counts(scratch_schema),
            "table_count": len(scratch_schema["tables"]),
            "column_count": len(scratch_schema["columns"]),
            "index_count": len(scratch_schema["indexes"]),
            "constraint_count": len(scratch_schema["constraints"]),
            "tables": scratch_schema["tables"],
        }
    finally:
        scratch_engine.dispose()

    if not args.no_compare_current:
        current_url = args.current_url or _current_database_url()
        current_engine = _make_engine(current_url)
        try:
            current_schema = _fetch_schema(current_engine)
            result["current_database"] = _sanitized_url(current_url)
            result["current"] = {
                "counts": _domain_counts(current_schema),
                "table_count": len(current_schema["tables"]),
                "column_count": len(current_schema["columns"]),
                "index_count": len(current_schema["indexes"]),
                "constraint_count": len(current_schema["constraints"]),
            }
            result["comparison"] = _compare_schemas(scratch_schema, current_schema)
        finally:
            current_engine.dispose()

    print(json.dumps(result, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
