from sqlalchemy import inspect, text


def ensure_workspace_schema(engine) -> None:
    """
    Lightweight schema patching for workspace support.
    Keeps existing databases working without Alembic.
    """
    insp = inspect(engine)
    if insp.has_table("workspaces") and insp.has_table("companies"):
        with engine.begin() as conn:
            company_cols = {c["name"] for c in inspect(conn).get_columns("companies")}
            if "workspace_id" not in company_cols:
                conn.execute(text("ALTER TABLE companies ADD COLUMN workspace_id INTEGER"))

            row = conn.execute(text("SELECT id FROM workspaces ORDER BY id LIMIT 1")).fetchone()
            if row is None:
                row = conn.execute(
                    text("INSERT INTO workspaces (name, is_active) VALUES (:name, true) RETURNING id"),
                    {"name": "Default Workspace"},
                ).fetchone()
            default_workspace_id = int(row[0])

            conn.execute(
                text("UPDATE companies SET workspace_id = :wid WHERE workspace_id IS NULL"),
                {"wid": default_workspace_id},
            )

    # Always run notes migration — independent of workspace tables
    _ensure_notes_enhanced_columns(engine)
    _ensure_financial_period_previous_link(engine)
    _ensure_cost_centre_enhancements(engine)
    _ensure_reporting_entity_grouping(engine)


def _ensure_notes_enhanced_columns(engine) -> None:
    """Add note_type, statement_balance, is_auto_populated, extra columns to financial_notes."""
    insp = inspect(engine)
    if not insp.has_table("financial_notes"):
        return
    with engine.begin() as conn:
        existing = {c["name"] for c in inspect(conn).get_columns("financial_notes")}
        if "note_type" not in existing:
            conn.execute(text("ALTER TABLE financial_notes ADD COLUMN note_type VARCHAR(50)"))
        if "statement_balance" not in existing:
            conn.execute(text("ALTER TABLE financial_notes ADD COLUMN statement_balance NUMERIC(18,2)"))
        if "is_auto_populated" not in existing:
            conn.execute(text("ALTER TABLE financial_notes ADD COLUMN is_auto_populated BOOLEAN DEFAULT FALSE"))
        if "extra" not in existing:
            conn.execute(text("ALTER TABLE financial_notes ADD COLUMN extra JSON"))


def _ensure_financial_period_previous_link(engine) -> None:
    """Add optional previous period linkage fields on financial_periods."""
    insp = inspect(engine)
    if not insp.has_table("financial_periods"):
        return
    with engine.begin() as conn:
        existing = {c["name"] for c in inspect(conn).get_columns("financial_periods")}
        if "previous_period_id" not in existing:
            conn.execute(text("ALTER TABLE financial_periods ADD COLUMN previous_period_id INTEGER"))
        if "previous_start_date" not in existing:
            conn.execute(text("ALTER TABLE financial_periods ADD COLUMN previous_start_date DATE"))
        if "previous_end_date" not in existing:
            conn.execute(text("ALTER TABLE financial_periods ADD COLUMN previous_end_date DATE"))
        conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_financial_periods_previous_period_id "
                "ON financial_periods (previous_period_id)"
            )
        )


def _ensure_cost_centre_enhancements(engine) -> None:
    insp = inspect(engine)
    with engine.begin() as conn:
        if not insp.has_table("cost_category_master"):
            conn.execute(
                text(
                    "CREATE TABLE IF NOT EXISTS cost_category_master ("
                    "id SERIAL PRIMARY KEY, "
                    "company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE, "
                    "name VARCHAR(500) NOT NULL, "
                    "parent VARCHAR(500), "
                    "extra JSON, "
                    "last_synced_at TIMESTAMP WITH TIME ZONE)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_cost_category_company_name "
                    "ON cost_category_master (company_id, name)"
                )
            )

        if insp.has_table("companies"):
            company_cols = {c["name"] for c in inspect(conn).get_columns("companies")}
            if "enable_cost_centre_extraction" not in company_cols:
                conn.execute(text("ALTER TABLE companies ADD COLUMN enable_cost_centre_extraction BOOLEAN DEFAULT FALSE"))
                conn.execute(
                    text(
                        "UPDATE companies SET enable_cost_centre_extraction = FALSE "
                        "WHERE enable_cost_centre_extraction IS NULL"
                    )
                )
                # Pilot default: enable for BCIVPL - TG once at feature-column introduction.
                conn.execute(
                    text(
                        "UPDATE companies "
                        "SET enable_cost_centre_extraction = TRUE "
                        "WHERE LOWER(TRIM(COALESCE(display_name, ''))) = :name "
                        "   OR LOWER(TRIM(COALESCE(tally_company_name, ''))) = :name"
                    ),
                    {"name": "bcivpl - tg"},
                )

        if insp.has_table("voucher_ledger_lines"):
            vl_cols = {c["name"] for c in inspect(conn).get_columns("voucher_ledger_lines")}
            if "cost_centre_status" not in vl_cols:
                conn.execute(text("ALTER TABLE voucher_ledger_lines ADD COLUMN cost_centre_status VARCHAR(32)"))
            if "cost_centre_allocated_amount" not in vl_cols:
                conn.execute(text("ALTER TABLE voucher_ledger_lines ADD COLUMN cost_centre_allocated_amount NUMERIC(18,2)"))
            if "cost_centre_allocation_gap" not in vl_cols:
                conn.execute(text("ALTER TABLE voucher_ledger_lines ADD COLUMN cost_centre_allocation_gap NUMERIC(18,2)"))
            if "cost_centre_extraction_version" not in vl_cols:
                conn.execute(text("ALTER TABLE voucher_ledger_lines ADD COLUMN cost_centre_extraction_version VARCHAR(32)"))
            if "cost_centre_source_hash" not in vl_cols:
                conn.execute(text("ALTER TABLE voucher_ledger_lines ADD COLUMN cost_centre_source_hash VARCHAR(64)"))
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_voucher_ledger_lines_cost_centre_status "
                    "ON voucher_ledger_lines (cost_centre_status)"
                )
            )

        if insp.has_table("voucher_cost_allocations"):
            vca_cols = {c["name"] for c in inspect(conn).get_columns("voucher_cost_allocations")}
            if "extraction_version" not in vca_cols:
                conn.execute(text("ALTER TABLE voucher_cost_allocations ADD COLUMN extraction_version VARCHAR(32)"))
            if "source_hash" not in vca_cols:
                conn.execute(text("ALTER TABLE voucher_cost_allocations ADD COLUMN source_hash VARCHAR(64)"))
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_voucher_cost_allocations_source_hash "
                    "ON voucher_cost_allocations (source_hash)"
                )
            )


def _ensure_reporting_entity_grouping(engine) -> None:
    """Add reporting-entity grouping columns on companies and backfill safely."""
    insp = inspect(engine)
    if not insp.has_table("companies"):
        return

    with engine.begin() as conn:
        cols = {c["name"] for c in inspect(conn).get_columns("companies")}
        added_any = False

        if "reporting_entity_name" not in cols:
            conn.execute(text("ALTER TABLE companies ADD COLUMN reporting_entity_name VARCHAR(255)"))
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_companies_reporting_entity_name "
                    "ON companies (reporting_entity_name)"
                )
            )
            added_any = True

        if "branch_code" not in cols:
            conn.execute(text("ALTER TABLE companies ADD COLUMN branch_code VARCHAR(50)"))
            added_any = True

        if "is_primary_reporting_source" not in cols:
            conn.execute(text("ALTER TABLE companies ADD COLUMN is_primary_reporting_source BOOLEAN DEFAULT FALSE"))
            conn.execute(
                text(
                    "UPDATE companies SET is_primary_reporting_source = FALSE "
                    "WHERE is_primary_reporting_source IS NULL"
                )
            )
            added_any = True

        # One-time backfill when new columns are introduced.
        if added_any:
            conn.execute(
                text(
                    "UPDATE companies "
                    "SET reporting_entity_name = NULLIF(TRIM(COALESCE(reporting_entity_name, '')), '')"
                )
            )
            conn.execute(
                text(
                    "UPDATE companies "
                    "SET reporting_entity_name = COALESCE("
                    "  NULLIF(TRIM(display_name), ''), "
                    "  NULLIF(TRIM(tally_company_name), ''), "
                    "  CONCAT('Entity-', id::text)"
                    ") "
                    "WHERE reporting_entity_name IS NULL"
                )
            )
            conn.execute(
                text(
                    "WITH ranked AS ("
                    "  SELECT id, "
                    "         ROW_NUMBER() OVER ("
                    "           PARTITION BY COALESCE(workspace_id, 0), LOWER(TRIM(COALESCE(reporting_entity_name, '')))"
                    "           ORDER BY id"
                    "         ) AS rn "
                    "  FROM companies"
                    ") "
                    "UPDATE companies c "
                    "SET is_primary_reporting_source = CASE WHEN ranked.rn = 1 THEN TRUE ELSE FALSE END "
                    "FROM ranked WHERE ranked.id = c.id"
                )
            )
