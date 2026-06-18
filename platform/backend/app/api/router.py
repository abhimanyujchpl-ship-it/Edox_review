import importlib.util
from pathlib import Path

from fastapi import APIRouter, Depends

from app.api import admin, auth, automation_agent, books, companies, debtors_followup, external_connectors, kyc, master_admin, me, payroll, reports, sync_api, team
from app.core.permissions import require_route_permission
from app.modules.compliance.api import (
    form26as_native,
    form26as_proxy,
    gst_proxy as compliance_gst_proxy,
    tds_bridge,
    traces_session_proxy,
    whitebooks_gst_api,
)
from app.modules.connectors.api import zoho_books_api
from app.modules.gst_portal.api import gst_proxy as gst_portal_proxy
from app.modules.tracker.api import tracker_proxy
from app.modules.books_closure import api as books_closure_api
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


def _load_external_connectors_module_router() -> APIRouter:
    module_router_path = Path(__file__).resolve().parents[1] / "modules" / "external-connectors" / "api" / "router.py"
    spec = importlib.util.spec_from_file_location("app_modules_external_connectors_api_router", module_router_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load external connectors module router from {module_router_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    router = getattr(module, "router", None)
    if not isinstance(router, APIRouter):
        raise RuntimeError(f"External connectors module router missing APIRouter at {module_router_path}")
    return router


external_connectors_module_router = _load_external_connectors_module_router()

api_router.include_router(companies.router, dependencies=protected)
api_router.include_router(auth.router)
api_router.include_router(me.router, dependencies=protected)
api_router.include_router(admin.router, dependencies=protected)
api_router.include_router(master_admin.router, dependencies=protected)
api_router.include_router(external_connectors.router, dependencies=protected)
api_router.include_router(debtors_followup.router, dependencies=protected)
api_router.include_router(team.router, dependencies=protected)
api_router.include_router(team.public_router)
api_router.include_router(external_connectors_module_router, dependencies=protected)
api_router.include_router(payroll.router, dependencies=protected)
api_router.include_router(sync_api.router, dependencies=protected)
api_router.include_router(sync_api.legacy_router, dependencies=protected)
api_router.include_router(zoho_books_api.router, dependencies=protected)
api_router.include_router(automation_agent.router, dependencies=protected)
api_router.include_router(reports.router, dependencies=protected)
api_router.include_router(kyc.router, dependencies=protected)
api_router.include_router(books.router, dependencies=protected)
api_router.include_router(financials.router, dependencies=protected)
api_router.include_router(books_review.router, dependencies=protected)
api_router.include_router(books_closure_api.router, dependencies=protected)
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
# tds_bridge mounts the platform-served TDS module from modules/Compliance_TDS.
api_router.include_router(whitebooks_gst_api.router, dependencies=protected)
api_router.include_router(compliance_gst_proxy.router, dependencies=protected)
api_router.include_router(form26as_native.router, dependencies=protected)
api_router.include_router(form26as_proxy.router, dependencies=protected)
api_router.include_router(tds_bridge.router, dependencies=protected)
api_router.include_router(traces_session_proxy.router, dependencies=protected)
api_router.include_router(gst_portal_proxy.router, dependencies=protected)
api_router.include_router(tracker_proxy.router, dependencies=protected)
