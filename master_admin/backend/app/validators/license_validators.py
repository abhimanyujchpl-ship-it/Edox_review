from pydantic import BaseModel, Field

class LicenseQueryValidator(BaseModel):
    q: str | None = Field(default=None, max_length=255)
    status: str | None = Field(default=None, max_length=40)
