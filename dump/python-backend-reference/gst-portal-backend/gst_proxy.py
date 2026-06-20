from __future__ import annotations

# Compatibility shim: GST Portal backend source now lives in platform/backend.
from app.modules.external_portals.gst_portal import router

__all__ = ["router"]
