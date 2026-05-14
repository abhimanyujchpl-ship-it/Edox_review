from datetime import datetime
from typing import Optional

from pydantic import BaseModel


class AuthUserOut(BaseModel):
    id: int
    username: str
    email: str
    phone: Optional[str] = None
    full_name: str
    role: str
    is_active: bool
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


class LoginRequest(BaseModel):
    username: str
    password: str


class MasterAdminLoginRequest(BaseModel):
    email: str
    password: str


class RegisterRequest(BaseModel):
    username: str
    email: str
    full_name: str
    password: str
    phone: Optional[str] = None


class ResetPasswordRequest(BaseModel):
    email: str
    new_password: str


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: datetime
    user: AuthUserOut


class MessageResponse(BaseModel):
    message: str
