from __future__ import annotations

import sys
from pathlib import Path

from fastapi import APIRouter

ROOT = Path(__file__).resolve().parents[6]
if str(ROOT) not in sys.path:
    sys.path.append(str(ROOT))

from modules.Compliance_TDS.backend.filing import router as filing_router  # noqa: E402
from modules.Compliance_TDS.backend.form3cd import router as form3cd_router  # noqa: E402
from modules.Compliance_TDS.backend.tds_module import TdsRecord, router as tds_router  # noqa: E402,F401

router = APIRouter()
router.include_router(tds_router)
router.include_router(filing_router)
router.include_router(form3cd_router)

__all__ = ["router", "TdsRecord"]
