-- Run as a PostgreSQL superuser (e.g. postgres)
-- Creates isolated role + database for this application only.

DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'tally_stock_app') THEN
        CREATE ROLE tally_stock_app LOGIN PASSWORD 'Sai2.0';
    ELSE
        ALTER ROLE tally_stock_app WITH LOGIN PASSWORD 'Sai2.0';
    END IF;
END
$$;

SELECT 'CREATE DATABASE tally_stock_valuation_20260425 OWNER tally_stock_app'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'tally_stock_valuation_20260425')\gexec

GRANT ALL PRIVILEGES ON DATABASE tally_stock_valuation_20260425 TO tally_stock_app;
