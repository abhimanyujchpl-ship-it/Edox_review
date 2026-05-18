from __future__ import annotations

import sys
from pathlib import Path

from fastapi import APIRouter

ROOT = Path(__file__).resolve().parents[6]
if str(ROOT) not in sys.path:
    sys.path.append(str(ROOT))

router = APIRouter()

try:
    from modules.Compliance_TDS.backend.tds_module import TdsRecord, router as tds_router  # noqa: E402,F401
    from modules.Compliance_TDS.backend.filing import router as filing_router  # noqa: E402
    from modules.Compliance_TDS.backend.form3cd import router as form3cd_router  # noqa: E402

    router.include_router(tds_router)
    router.include_router(filing_router)
    router.include_router(form3cd_router)
except ModuleNotFoundError:
    try:
        from modules.compliance_tds.backend.tds_module import TdsRecord, router as tds_router  # type: ignore[import-not-found] # noqa: E402,F401

        router.include_router(tds_router)
    except ModuleNotFoundError:
        # Local fallback when the optional compliance_tds package is not checked out.
        from app.modules.compliance.api.tds_proxy import router as proxy_router  # noqa: E402

        router.include_router(proxy_router)

        class TdsRecord:  # noqa: D401
            """Placeholder record type for local proxy mode."""

            pass

__all__ = ["router", "TdsRecord"]
