from __future__ import annotations

import logging
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.core.database import Base, engine
from app.models import (  # noqa: F401
    adjustment,
    audit,
    company,
    disclosure,
    document,
    external_connectors as external_connectors_models,
    financial,
    kyc,
    mapping,
    masters,
    permissions,
    raw_xml,
    stock_cache,
    sync,
    system_setting,
    tenancy,
    trial_balance,
    user,
    voucher,
)


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s: %(message)s")
    logger = logging.getLogger(__name__)
    try:
        logger.info("Initializing database schema via SQLAlchemy metadata.create_all...")
        Base.metadata.create_all(bind=engine)
        logger.info("Schema initialization completed successfully.")
        return 0
    except Exception as exc:
        logger.error("Schema initialization failed: %s", exc)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
