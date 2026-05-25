from fastapi import APIRouter, Depends

from app.api import admin, auth, companies, external_connectors, master_admin, me, reports, sync_api
from app.core.permissions import require_route_permission
from app.modules.compliance.api import tds_bridge, traces_session_proxy
from app.modules.gst_portal.api import gst_proxy
from app.modules.finance_reporting.api import (
    adjustments,
    analytics_api,
    books_review,
    cost_centres,
    disclosures,
    documents,
    export_api,
    financials,
    mapping_api,
    metalco_mis,
    retail_mis,
    schedules,
    search_api,
    trial_balance as trial_balance_api,
    validation_api,
)

api_router = APIRouter()

protected = [Depends(require_route_permission)]

api_router.include_router(companies.router, dependencies=protected)
api_router.include_router(auth.router)
api_router.include_router(me.router, dependencies=protected)
api_router.include_router(admin.router, dependencies=protected)
api_router.include_router(master_admin.router, dependencies=protected)
api_router.include_router(external_connectors.router, dependencies=protected)
api_router.include_router(sync_api.router, dependencies=protected)
api_router.include_router(reports.router, dependencies=protected)
api_router.include_router(financials.router, dependencies=protected)
api_router.include_router(books_review.router, dependencies=protected)
api_router.include_router(trial_balance_api.router, dependencies=protected)
api_router.include_router(adjustments.router, dependencies=protected)
api_router.include_router(mapping_api.router, dependencies=protected)
api_router.include_router(disclosures.router, dependencies=protected)
api_router.include_router(documents.router, dependencies=protected)
api_router.include_router(validation_api.router, dependencies=protected)
api_router.include_router(schedules.router, dependencies=protected)
api_router.include_router(analytics_api.router, dependencies=protected)
api_router.include_router(search_api.router, dependencies=protected)
api_router.include_router(export_api.router, dependencies=protected)
api_router.include_router(cost_centres.router, dependencies=protected)
api_router.include_router(retail_mis.router, dependencies=protected)
api_router.include_router(metalco_mis.router, dependencies=protected)
# tds_bridge falls back to the sidecar proxy when the Python TDS module is not available.
api_router.include_router(tds_bridge.router, dependencies=protected)
api_router.include_router(traces_session_proxy.router, dependencies=protected)
api_router.include_router(gst_proxy.router, dependencies=protected)
