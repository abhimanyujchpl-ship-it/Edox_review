"""Audit Payroll entity_id references against platform companies."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from sqlalchemy import create_engine, text


ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def _current_database_url() -> str:
    from app.core.config import get_settings

    return get_settings().DATABASE_URL


def _engine():
    return create_engine(
        _current_database_url(),
        pool_pre_ping=True,
        connect_args={
            "connect_timeout": 5,
            "options": "-c statement_timeout=30000 -c lock_timeout=5000",
        },
    )


def _payroll_entity_tables(connection) -> list[str]:
    rows = connection.execute(
        text(
            """
            SELECT table_name
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name LIKE 'payroll_%'
              AND column_name = 'entity_id'
            ORDER BY table_name
            """
        )
    )
    return [row._mapping["table_name"] for row in rows]


def _table_audit(connection, table_name: str) -> dict[str, Any]:
    counts = connection.execute(
        text(
            f"""
            SELECT
              COUNT(*) AS row_count,
              COUNT(entity_id) AS entity_row_count,
              COUNT(DISTINCT entity_id) AS distinct_entity_id_count
            FROM {table_name}
            """
        )
    ).mappings().one()
    missing = connection.execute(
        text(
            f"""
            SELECT COUNT(*) AS missing_count
            FROM (
              SELECT DISTINCT entity_id
              FROM {table_name}
              WHERE entity_id IS NOT NULL
              EXCEPT
              SELECT id
              FROM companies
            ) missing_refs
            """
        )
    ).scalar()
    result = {
        "table": table_name,
        "rows": int(counts["row_count"] or 0),
        "entity_rows": int(counts["entity_row_count"] or 0),
        "distinct_entity_ids": int(counts["distinct_entity_id_count"] or 0),
        "missing_company_ids": int(missing or 0),
    }
    if result["missing_company_ids"]:
        result["missing_refs"] = [
            dict(row._mapping)
            for row in connection.execute(
                text(
                    f"""
                    SELECT entity_id, COUNT(*) AS rows
                    FROM {table_name}
                    WHERE entity_id IS NOT NULL
                      AND entity_id NOT IN (SELECT id FROM companies)
                    GROUP BY entity_id
                    ORDER BY entity_id
                    """
                )
            )
        ]
        if table_name == "payroll_master_records":
            result["missing_master_types"] = [
                dict(row._mapping)
                for row in connection.execute(
                    text(
                        """
                        SELECT
                          entity_id,
                          master_type,
                          COUNT(*) AS rows,
                          COUNT(*) FILTER (WHERE deleted_at IS NULL) AS active_rows
                        FROM payroll_master_records
                        WHERE entity_id IS NOT NULL
                          AND entity_id NOT IN (SELECT id FROM companies)
                        GROUP BY entity_id, master_type
                        ORDER BY entity_id, master_type
                        """
                    )
                )
            ]
    return result


def main() -> int:
    engine = _engine()
    try:
        with engine.connect() as connection:
            company_count = int(connection.execute(text("SELECT COUNT(*) FROM companies")).scalar() or 0)
            tables = _payroll_entity_tables(connection)
            table_results = [_table_audit(connection, table_name) for table_name in tables]
    finally:
        engine.dispose()

    result = {
        "company_count": company_count,
        "payroll_entity_table_count": len(tables),
        "total_payroll_entity_rows": sum(row["entity_rows"] for row in table_results),
        "tables_with_missing_company_ids": [
            row for row in table_results if row["missing_company_ids"] > 0
        ],
        "tables": table_results,
    }
    print(json.dumps(result, indent=2, sort_keys=True))
    return 1 if result["tables_with_missing_company_ids"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
