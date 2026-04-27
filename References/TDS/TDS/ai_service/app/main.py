from __future__ import annotations

from fastapi import FastAPI, HTTPException

from .pipeline import decode_law_to_rules
from .schemas import DecodeRequest, DecodeResponse


app = FastAPI(title="TDS Legal Decoder AI Service", version="1.0.0")


@app.get("/health")
def health() -> dict:
    return {"ok": True, "service": "tds-legal-decoder", "version": "1.0.0"}


@app.post("/v1/tds/decode", response_model=DecodeResponse)
def decode(req: DecodeRequest) -> DecodeResponse:
    try:
        return decode_law_to_rules(req)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"AI decode failed: {exc}") from exc
