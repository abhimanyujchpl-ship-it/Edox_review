from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.connectors.traces.router import get_or_create_traces_connector, router as traces_router
from app.core.database import get_db
from app.core.security import LocalAuthUser, get_current_user
from app.models.external_connectors import ExternalConnector
from app.schemas.external_connectors import ExternalConnectorOut

router = APIRouter(prefix="/api/external-connectors", tags=["External Connectors"])


@router.get("", response_model=list[ExternalConnectorOut])
def list_external_connectors(
    _: LocalAuthUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _get_or_create_traces_connector(db)
    items = db.query(ExternalConnector).order_by(ExternalConnector.name.asc()).all()
    return [ExternalConnectorOut(id=i.id, name=i.name, slug=i.slug, status=i.status) for i in items]


router.include_router(traces_router)
