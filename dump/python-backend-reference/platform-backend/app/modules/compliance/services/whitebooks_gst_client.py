from __future__ import annotations

from dataclasses import dataclass
import json
from typing import Any

import httpx


class WhiteBooksGstConfigError(RuntimeError):
    pass


class WhiteBooksGstApiError(RuntimeError):
    def __init__(self, message: str, *, status_code: int | None = None, response: Any = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.response = response


@dataclass(frozen=True)
class WhiteBooksGstCredentials:
    base_url: str
    email: str
    client_id: str
    client_secret: str
    gst_username: str
    gstin: str
    state_cd: str
    ip_address: str


def _clean_text(value: Any) -> str:
    return str(value or "").strip()


def _clean_base_url(value: Any) -> str:
    raw = _clean_text(value).rstrip("/")
    if not raw:
        raise WhiteBooksGstConfigError("WhiteBooks sandbox/base URL is required.")
    if not raw.startswith(("http://", "https://")):
        raise WhiteBooksGstConfigError("WhiteBooks sandbox/base URL must start with http:// or https://.")
    return raw


def _safe_response_preview(value: Any, *, limit: int = 4000) -> Any:
    if value is None:
        return None
    if isinstance(value, (dict, list)):
        text = json.dumps(value, ensure_ascii=True, default=str)
    else:
        text = str(value)
    if len(text) <= limit:
        return value
    return f"{text[:limit]}... [truncated {len(text) - limit} chars]"


def _find_key(value: Any, wanted: set[str]) -> str | None:
    if isinstance(value, dict):
        for key, item in value.items():
            if str(key).strip().lower() in wanted:
                text = _clean_text(item)
                if text:
                    return text
        for item in value.values():
            found = _find_key(item, wanted)
            if found:
                return found
    elif isinstance(value, list):
        for item in value:
            found = _find_key(item, wanted)
            if found:
                return found
    return None


def extract_txn(value: Any) -> str | None:
    return _find_key(value, {"txn", "transaction", "transactionid", "transaction_id", "int_tran_id"})


def extract_int_tran_id(value: Any) -> str | None:
    return _find_key(value, {"int_tran_id", "inttranid", "internal_transaction_id", "reference_id", "refid"})


def extract_status(value: Any) -> tuple[str | None, str | None]:
    if not isinstance(value, dict):
        return None, None
    status_cd = _find_key(value, {"status_cd", "statuscode", "status_code", "status"})
    status_desc = _find_key(value, {"status_desc", "statusdesc", "message", "desc"})
    return status_cd, status_desc


class WhiteBooksGstClient:
    def __init__(self, credentials: WhiteBooksGstCredentials, *, timeout_seconds: float = 60.0) -> None:
        self.credentials = WhiteBooksGstCredentials(
            base_url=_clean_base_url(credentials.base_url),
            email=_clean_text(credentials.email),
            client_id=_clean_text(credentials.client_id),
            client_secret=_clean_text(credentials.client_secret),
            gst_username=_clean_text(credentials.gst_username),
            gstin=_clean_text(credentials.gstin).upper(),
            state_cd=_clean_text(credentials.state_cd),
            ip_address=_clean_text(credentials.ip_address),
        )
        missing = []
        if not self.credentials.email:
            missing.append("email")
        if not self.credentials.client_id:
            missing.append("client ID")
        if not self.credentials.client_secret:
            missing.append("client secret")
        if not self.credentials.gst_username:
            missing.append("GST username")
        if not self.credentials.gstin:
            missing.append("GSTIN")
        if not self.credentials.state_cd:
            missing.append("state code")
        if not self.credentials.ip_address:
            missing.append("IP address")
        if missing:
            raise WhiteBooksGstConfigError(f"Missing WhiteBooks credential field(s): {', '.join(missing)}.")
        self._client = httpx.Client(timeout=httpx.Timeout(timeout_seconds), follow_redirects=True)

    def close(self) -> None:
        self._client.close()

    def _headers(self, *, txn: str | None = None, include_gstin_period: tuple[str, str] | None = None) -> dict[str, str]:
        headers = {
            "client_id": self.credentials.client_id,
            "client_secret": self.credentials.client_secret,
            "gst_username": self.credentials.gst_username,
            "state_cd": self.credentials.state_cd,
            "ip_address": self.credentials.ip_address,
        }
        clean_txn = _clean_text(txn)
        if clean_txn:
            headers["txn"] = clean_txn
        if include_gstin_period:
            gstin, ret_period = include_gstin_period
            headers["gstin"] = gstin
            headers["ret_period"] = ret_period
            headers["Content-Type"] = "application/json"
        return headers

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
        json_body: Any = None,
    ) -> Any:
        url = f"{self.credentials.base_url}/{path.lstrip('/')}"
        try:
            response = self._client.request(
                method.upper(),
                url,
                params=params or {},
                headers=headers or {},
                json=json_body,
            )
        except httpx.TimeoutException as exc:
            raise WhiteBooksGstApiError(f"WhiteBooks API timeout while calling {path}.") from exc
        except httpx.HTTPError as exc:
            raise WhiteBooksGstApiError(f"WhiteBooks API request failed while calling {path}: {exc}") from exc

        parsed: Any
        try:
            parsed = response.json()
        except ValueError:
            parsed = response.text

        if response.status_code >= 400:
            preview = _safe_response_preview(parsed, limit=1000)
            raise WhiteBooksGstApiError(
                f"WhiteBooks API HTTP {response.status_code} for {path}: {preview}",
                status_code=response.status_code,
                response=parsed,
            )
        return parsed

    def request_otp(self) -> Any:
        return self._request(
            "GET",
            "/authentication/otprequest",
            params={"email": self.credentials.email},
            headers=self._headers(),
        )

    def auth_token(self, *, otp: str, txn: str) -> Any:
        clean_otp = _clean_text(otp)
        clean_txn = _clean_text(txn)
        if not clean_otp:
            raise WhiteBooksGstConfigError("OTP is required.")
        if not clean_txn:
            raise WhiteBooksGstConfigError("Transaction ID is required. Request OTP first.")
        return self._request(
            "GET",
            "/authentication/authtoken",
            params={"email": self.credentials.email, "otp": clean_otp},
            headers=self._headers(txn=clean_txn),
        )

    def refresh_token(self, *, txn: str) -> Any:
        clean_txn = _clean_text(txn)
        if not clean_txn:
            raise WhiteBooksGstConfigError("Transaction ID is required. Authenticate first.")
        return self._request(
            "GET",
            "/authentication/refreshtoken",
            params={"email": self.credentials.email},
            headers=self._headers(txn=clean_txn),
        )

    def get_gstr2b_all(self, *, return_period: str, txn: str, file_number: str | None = None) -> Any:
        clean_period = _clean_text(return_period)
        clean_txn = _clean_text(txn)
        if not clean_period:
            raise WhiteBooksGstConfigError("Return period is required.")
        if not clean_txn:
            raise WhiteBooksGstConfigError("Transaction ID is required. Authenticate first.")
        params = {
            "gstin": self.credentials.gstin,
            "rtnprd": clean_period,
            "email": self.credentials.email,
        }
        clean_file = _clean_text(file_number)
        if clean_file:
            params["filenum"] = clean_file
        return self._request(
            "GET",
            "/gstr2b/all",
            params=params,
            headers=self._headers(txn=clean_txn),
        )

    def generate_gstr2b_on_demand(self, *, return_period: str, txn: str) -> Any:
        clean_period = _clean_text(return_period)
        clean_txn = _clean_text(txn)
        if not clean_period:
            raise WhiteBooksGstConfigError("Return period is required.")
        if not clean_txn:
            raise WhiteBooksGstConfigError("Transaction ID is required. Authenticate first.")
        return self._request(
            "PUT",
            "/gstr2b/gen2b",
            params={"email": self.credentials.email},
            headers=self._headers(
                txn=clean_txn,
                include_gstin_period=(self.credentials.gstin, clean_period),
            ),
            json_body={
                "rtin": self.credentials.gstin,
                "itcprd": clean_period,
            },
        )

    def get_gstr2b_generate_status(self, *, int_tran_id: str, txn: str) -> Any:
        clean_request_id = _clean_text(int_tran_id)
        clean_txn = _clean_text(txn)
        if not clean_request_id:
            raise WhiteBooksGstConfigError("GSTR2B on-demand request ID is required.")
        if not clean_txn:
            raise WhiteBooksGstConfigError("Transaction ID is required. Authenticate first.")
        return self._request(
            "GET",
            "/gstr2b/get2b",
            params={
                "gstin": self.credentials.gstin,
                "int_tran_id": clean_request_id,
                "email": self.credentials.email,
            },
            headers=self._headers(txn=clean_txn),
        )
