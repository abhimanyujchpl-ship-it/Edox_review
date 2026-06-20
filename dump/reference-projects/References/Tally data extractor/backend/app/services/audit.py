"""Audit service — log user actions to the audit_log table."""
from sqlalchemy.orm import Session
from app.models.audit import AuditLog
import logging

logger = logging.getLogger(__name__)


def log_action(
    db: Session,
    action: str,
    user_id: int = None,
    username: str = None,
    resource: str = None,
    resource_id: str = None,
    details: dict = None,
    ip_address: str = None,
):
    try:
        entry = AuditLog(
            user_id=user_id,
            username=username,
            action=action,
            resource=resource,
            resource_id=str(resource_id) if resource_id else None,
            details=details,
            ip_address=ip_address,
        )
        db.add(entry)
        db.commit()
    except Exception as e:
        logger.warning(f"Failed to write audit log: {e}")
        db.rollback()
