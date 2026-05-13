from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[6]
if str(ROOT) not in sys.path:
    sys.path.append(str(ROOT))

try:
    from modules.compliance_tds.backend.tds_module import TdsRecord, router  # type: ignore[import-not-found] # noqa: E402,F401
except ModuleNotFoundError:
    # Local fallback when the optional compliance_tds package is not checked out.
    from app.modules.compliance.api.tds_proxy import router  # noqa: E402

    class TdsRecord:  # noqa: D401
        """Placeholder record type for local proxy mode."""
        pass

__all__ = ["router", "TdsRecord"]
