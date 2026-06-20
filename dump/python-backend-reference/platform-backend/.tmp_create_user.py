from sqlalchemy import func
from app.core.database import SessionLocal
from app.core.auth_utils import hash_password
from app.models.user import GlobalUser

email = "ranju@gmail.com"
password = "Ranju123"
username = "ranju@gmail.com"
full_name = "Ranju"

session = SessionLocal()
try:
    user = session.query(GlobalUser).filter(func.lower(GlobalUser.email) == email.lower()).first()
    if user is None:
        user = session.query(GlobalUser).filter(func.lower(GlobalUser.username) == username.lower()).first()

    if user is None:
        user = GlobalUser(
            username=username,
            email=email,
            full_name=full_name,
            role="admin",
            is_active=True,
            password_hash=hash_password(password),
        )
        session.add(user)
        session.commit()
        print("CREATED")
    else:
        user.username = username
        user.email = email
        user.full_name = user.full_name or full_name
        user.is_active = True
        user.password_hash = hash_password(password)
        session.add(user)
        session.commit()
        print("UPDATED")
finally:
    session.close()
