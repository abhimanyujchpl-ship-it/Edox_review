from fastapi import APIRouter, Depends

from app.api.deps import AdminIdentity, require_admin
from app.core.features import get_feature_catalog

router = APIRouter(prefix="/master-admin", tags=["Master Admin Features"])


@router.get("/features")
def list_features(_: AdminIdentity = Depends(require_admin)):
    return get_feature_catalog()


@router.get("/modules")
def list_modules(_: AdminIdentity = Depends(require_admin)):
    return get_feature_catalog()
