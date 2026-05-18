from __future__ import annotations

from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import sys
from types import ModuleType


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
router = _gst_proxy_module.router

# Touch marker to ensure dev reload picks this module when source automation changes.
GST_PORTAL_PROXY_BRIDGE_VERSION = "2026-05-15-credit-ledger-detailed-click-fix-30__gst-returns-fresh-session-retry-fix-33__gst-platform-context-local-fix-34__gst-view-filed-select-fix-35__gst-einvoice-quarterly-automation-36__app-month-exact-select-fix-37__gstr1-view-filed-json-fix-38__gstr1-exact-label-search-fix-39__gstr1-view-download-fix-40__gstr3b-summary-close-fix-41__gstr1-page-download-fix-42__gstr1-view-row-click-fix-43__einvoice-runtime-flow-45__gstr1-immediate-download-close-fix-46__gstr1-dashboard-json-zip-fix-47__gstr1-generate-poll-download-fix-48__gst-services-menu-click-fix-49__gst-dashboard-ready-wait-fix-50__gst-dashboard-gstr-page-false-positive-fix-51__gst-returns-dashboard-filter-fill-fix-52__gst-gstr1-card-download-click-fix-53__einvoice-view-filed-restore-fix-54__gstr2-json-excel-sequence-fix-55__gstr2-dashboard-card-flow-fix-56__gstr2-fast-offline-download-fix-57__gstr2a-long-generate-wait-fix-58__gstr2b-card-context-return-fix-59__returns-dashboard-final-filter-verify-fix-60__gstr2a-generate-reclick-fix-61__filesystem-history-fallback-fix-62__gstr2a-excel-after-json-click-fix-63__gstr2a-generate-both-before-poll-fix-64__gstr2a-click-generated-link-fix-65__gstr2a-strict-generate-click-fix-66__gstr2a-json-complete-before-excel-fix-67__gstr2a-generate-once-only-fix-68__gstr2a-gstr1-style-link-first-fix-69__gstr2a-excel-zip-classification-fix-70__gstr2a-ignore-json-zip-during-excel-fix-71__gstr2a-link-first-5sec-poll-fix-72__q4-period-verify-retry-fix-73"
