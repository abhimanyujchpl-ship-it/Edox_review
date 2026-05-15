from fastapi import APIRouter

from app.api import auth, companies, external_connectors, master_admin, reports, sync_api
from app.modules.compliance.api import tds_bridge, tds_proxy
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
    schedules,
    search_api,
    trial_balance as trial_balance_api,
    validation_api,
)

api_router = APIRouter()

api_router.include_router(companies.router)
api_router.include_router(auth.router)
api_router.include_router(master_admin.router)
api_router.include_router(external_connectors.router)
api_router.include_router(sync_api.router)
api_router.include_router(reports.router)
api_router.include_router(financials.router)
api_router.include_router(books_review.router)
api_router.include_router(trial_balance_api.router)
api_router.include_router(adjustments.router)
api_router.include_router(mapping_api.router)
api_router.include_router(disclosures.router)
api_router.include_router(documents.router)
api_router.include_router(validation_api.router)
api_router.include_router(schedules.router)
api_router.include_router(analytics_api.router)
api_router.include_router(search_api.router)
api_router.include_router(export_api.router)
api_router.include_router(cost_centres.router)
api_router.include_router(tds_proxy.router)
api_router.include_router(tds_bridge.router)
api_router.include_router(gst_proxy.router)
