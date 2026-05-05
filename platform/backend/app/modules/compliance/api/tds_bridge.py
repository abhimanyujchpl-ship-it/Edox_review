from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[6]
if str(ROOT) not in sys.path:
    sys.path.append(str(ROOT))

from modules.compliance_tds.backend.tds_module import TdsRecord, router  # noqa: E402,F401

__all__ = ["router", "TdsRecord"]
