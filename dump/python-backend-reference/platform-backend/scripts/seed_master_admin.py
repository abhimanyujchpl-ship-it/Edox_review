from __future__ import annotations

import logging
import os
import sys
from pathlib import Path

from sqlalchemy import func

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.core.auth_utils import hash_password
from app.core.database import SessionLocal
from app.models.user import GlobalUser, ROLE_MASTER_ADMIN


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s: %(message)s")
    email = (os.getenv("MASTER_ADMIN_EMAIL") or "").strip().lower()
    password = os.getenv("MASTER_ADMIN_PASSWORD") or ""

    if not email or not password:
        logging.error("MASTER_ADMIN_EMAIL and MASTER_ADMIN_PASSWORD must be set.")
        return 1
    if len(password) < 8:
        logging.error("MASTER_ADMIN_PASSWORD must be at least 8 characters.")
        return 1

    username = email.split("@", 1)[0] or "masteradmin"
    db = SessionLocal()
    try:
        existing = db.query(GlobalUser).filter(func.lower(GlobalUser.email) == email).first()
        if existing:
            if (existing.role or "").strip().upper() != ROLE_MASTER_ADMIN:
                existing.role = ROLE_MASTER_ADMIN
                db.add(existing)
                db.commit()
                logging.info("Existing user promoted to MASTER_ADMIN: %s", email)
            else:
                logging.info("MASTER_ADMIN already exists: %s", email)
            return 0

        db.add(
            GlobalUser(
                username=username,
                email=email,
                phone=None,
                full_name="Master Admin",
                role=ROLE_MASTER_ADMIN,
                is_active=True,
                password_hash=hash_password(password),
            )
        )
        db.commit()
        logging.info("Created MASTER_ADMIN user: %s", email)
        return 0
    except Exception as exc:
        db.rollback()
        logging.error("Failed to seed MASTER_ADMIN: %s", exc)
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
