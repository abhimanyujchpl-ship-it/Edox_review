from __future__ import annotations

from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import sys
from types import ModuleType

from fastapi import APIRouter


def _load_gst_proxy_module() -> ModuleType:
    repo_root = Path(__file__).resolve().parents[6]
    source_path = repo_root / "modules" / "gst portal" / "backend" / "gst_proxy.py"
    if not source_path.exists():
        raise RuntimeError(f"GST portal backend source not found: {source_path}")

    spec = spec_from_file_location("gst_portal_backend_proxy", source_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Failed to load module spec from: {source_path}")

    module = module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


_gst_proxy_module = _load_gst_proxy_module()
router = APIRouter()
router.include_router(_gst_proxy_module.router, prefix="/api/compliance/gst", tags=["Compatibility - GST Portal"])
router.include_router(_gst_proxy_module.router, prefix="/api/gst-portal", tags=["GST Portal"])

# Touch marker to ensure dev reload picks this module when source automation changes.
GST_PORTAL_PROXY_BRIDGE_VERSION = "2026-05-21-gst-liability-balance-columns-fix-120"
