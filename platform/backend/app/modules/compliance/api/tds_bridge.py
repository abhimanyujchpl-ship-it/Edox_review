from __future__ import annotations

from importlib import import_module
import sys
from pathlib import Path

from fastapi import APIRouter

ROOT = Path(__file__).resolve().parents[6]
if str(ROOT) not in sys.path:
    sys.path.append(str(ROOT))

router = APIRouter()
TdsRecord = None


def _is_missing_requested_module(exc: ModuleNotFoundError, requested: str) -> bool:
    missing = (exc.name or "").lower()
    expected = requested.lower()
    return expected == missing or expected.startswith(f"{missing}.") or missing.startswith(f"{expected}.")


def _load_local_tds_package(package: str):
    tds_module_name = f"{package}.backend.tds_module"
    try:
        tds_module = import_module(tds_module_name)
    except ModuleNotFoundError as exc:
        if _is_missing_requested_module(exc, tds_module_name):
            return None
        raise

    router.include_router(tds_module.router)
    for submodule in ("filing", "form3cd"):
        module_name = f"{package}.backend.{submodule}"
        try:
            module = import_module(module_name)
        except ModuleNotFoundError as exc:
            if _is_missing_requested_module(exc, module_name):
                continue
            raise
        router.include_router(module.router)
    return tds_module.TdsRecord


for package_name in ("modules.compliance_tds", "modules.Compliance_TDS"):
    TdsRecord = _load_local_tds_package(package_name)
    if TdsRecord is not None:
        break

if TdsRecord is None:
    # Local fallback when the optional compliance_tds package is not checked out.
    from app.modules.compliance.api.tds_proxy import router as proxy_router  # noqa: E402

    router.include_router(proxy_router)

    class TdsRecord:  # noqa: D401
        """Placeholder record type for local proxy mode."""

        pass

__all__ = ["router", "TdsRecord"]
