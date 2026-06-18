from __future__ import annotations

from fastapi import APIRouter

from app.modules.external_portals import gst_portal

router = APIRouter()
router.include_router(gst_portal.router, prefix="/api/gst-portal", tags=["GST Portal"])

GST_PORTAL_PROXY_BRIDGE_VERSION = "2026-06-18-platform-owned-source"
