"""
Initialize or update a single super admin user without loading demo data.

Usage:
  ADMIN_USERNAME=admin ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=strongpass123 python -m app.init_admin
"""

from __future__ import annotations

import os
import sys

from app.core.database import Base, SessionLocal, engine
from app.core.schema_patch import ensure_workspace_schema
from app.core.security import hash_password
from app.models.user import User


def _required_env(name: str) -> str:
    value = (os.getenv(name) or "").strip()
    if not value:
        print(f"[!] Missing required env var: {name}")
        sys.exit(1)
    return value


def main() -> None:
    username = (os.getenv("ADMIN_USERNAME") or "admin").strip()
    email = _required_env("ADMIN_EMAIL").lower()
    password = _required_env("ADMIN_PASSWORD")
    full_name = (os.getenv("ADMIN_FULL_NAME") or "System Administrator").strip()

    if len(password) < 8:
        print("[!] ADMIN_PASSWORD must be at least 8 characters.")
        sys.exit(1)
    if "@" not in email:
        print("[!] ADMIN_EMAIL must be a valid email address.")
        sys.exit(1)

    Base.metadata.create_all(bind=engine)
    ensure_workspace_schema(engine)

    db = SessionLocal()
    try:
        existing = (
            db.query(User)
            .filter((User.username == username) | (User.email == email))
            .first()
        )
        if existing:
            existing.username = username
            existing.email = email
            existing.full_name = full_name
            existing.hashed_password = hash_password(password)
            existing.role = "super_admin"
            existing.is_active = True
            existing.failed_login_count = 0
            existing.locked_until = None
            db.commit()
            print(f"[+] Updated existing super admin: {username}")
            return

        user = User(
            username=username,
            email=email,
            full_name=full_name,
            hashed_password=hash_password(password),
            role="super_admin",
            is_active=True,
        )
        db.add(user)
        db.commit()
        print(f"[+] Created super admin: {username}")
    except Exception as exc:
        db.rollback()
        print(f"[!] Failed to initialize admin user: {exc}")
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()
