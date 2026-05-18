from datetime import datetime
from pydantic import BaseModel, Field, model_validator


class LoginRequest(BaseModel):
    identifier: str | None = Field(default=None, min_length=2, max_length=255)
    username: str | None = Field(default=None, min_length=2, max_length=255)
    email: str | None = Field(default=None, min_length=3, max_length=255)
    password: str = Field(min_length=8, max_length=128)

    @model_validator(mode="after")
    def ensure_identifier_present(self):
        if not (self.identifier or self.username or self.email):
            raise ValueError("identifier, username, or email is required")
        return self


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: datetime


class ForgotPasswordRequest(BaseModel):
    identifier: str = Field(min_length=2, max_length=255)


class VerifyOtpRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    otp: str = Field(min_length=4, max_length=10)


class ResetPasswordRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    otp: str = Field(min_length=4, max_length=10)
    new_password: str = Field(min_length=8, max_length=128)
