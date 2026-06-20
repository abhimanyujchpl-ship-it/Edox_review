from __future__ import annotations

from importlib import import_module
import sys
from pathlib import Path

from fastapi import APIRouter

ROOT = Path(__file__).resolve().parents[6]
if str(ROOT) not in sys.path:
    sys.path.append(str(ROOT))

router = APIRouter()


def _is_missing_requested_module(exc: ModuleNotFoundError, requested: str) -> bool:
    missing = (exc.name or "").lower()
    expected = requested.lower()
    return expected == missing or expected.startswith(f"{missing}.") or missing.startswith(f"{expected}.")


def _load_traces_router(package: str) -> bool:
    module_name = f"{package}.backend.routes.traces_routes"
    try:
        module = import_module(module_name)
    except ModuleNotFoundError as exc:
        if _is_missing_requested_module(exc, module_name):
            return False
        raise
    router.include_router(module.router)
    return True


for package_name in ("modules.compliance_tds", "modules.Compliance_TDS"):
    if _load_traces_router(package_name):
        break

__all__ = ["router"]

