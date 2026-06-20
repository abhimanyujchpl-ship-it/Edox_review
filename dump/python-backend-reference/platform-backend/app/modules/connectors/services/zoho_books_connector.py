"""
Zoho Books connector.

Handles OAuth refresh-token auth and paginated reads from the Zoho Books API.
The connector intentionally returns raw Zoho dictionaries; mapping to the
existing Tally-shaped persistence payload lives in zoho_books_parser.py.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any
import logging
import threading
import time

import httpx

from app.connectors.security import ConnectorEncryptionConfigError, decrypt_value
from app.core.config import get_settings

logger = logging.getLogger(__name__)
ZOHO_BOOKS_REQUEST_INTERVAL_SECONDS = 0.75
ZOHO_BOOKS_429_RETRY_DELAYS_SECONDS = (30.0, 60.0)


class ZohoBooksConfigError(RuntimeError):
    """Raised when required Zoho Books settings are missing."""


class ZohoBooksApiError(RuntimeError):
    """Raised when Zoho Books returns a non-success response."""


class _ZohoBooksRequestRateLimiter:
    def __init__(self, interval_seconds: float):
        self.interval_seconds = max(0.0, float(interval_seconds))
        self._lock = threading.Lock()
        self._next_allowed_by_key: dict[str, float] = {}

    def wait(self, key: str) -> None:
        if self.interval_seconds <= 0:
            return
        normalized_key = str(key or "default").strip() or "default"
        while True:
            with self._lock:
                now = time.monotonic()
                next_allowed = self._next_allowed_by_key.get(normalized_key, now)
                if now >= next_allowed:
                    self._next_allowed_by_key[normalized_key] = now + self.interval_seconds
                    return
                sleep_seconds = next_allowed - now
            time.sleep(min(sleep_seconds, self.interval_seconds))


_ZOHO_BOOKS_RATE_LIMITER = _ZohoBooksRequestRateLimiter(ZOHO_BOOKS_REQUEST_INTERVAL_SECONDS)


@dataclass(frozen=True)
class ZohoBooksEndpoint:
    key: str
    path: str
    list_key: str
    id_field: str
    detail_key: str | None = None
    date_field: str = "date"
    date_start_param: str = "date_start"
    date_end_param: str = "date_end"
    label: str = ""


ZOHO_BOOKS_MASTER_ENDPOINTS: dict[str, ZohoBooksEndpoint] = {
    "chartofaccounts": ZohoBooksEndpoint(
        key="chartofaccounts",
        path="/books/v3/chartofaccounts",
        list_key="chartofaccounts",
        id_field="account_id",
        label="Chart of Accounts",
    ),
    "contacts": ZohoBooksEndpoint(
        key="contacts",
        path="/books/v3/contacts",
        list_key="contacts",
        id_field="contact_id",
        detail_key="contact",
        label="Contacts",
    ),
    "items": ZohoBooksEndpoint(
        key="items",
        path="/books/v3/items",
        list_key="items",
        id_field="item_id",
        detail_key="item",
        label="Items",
    ),
    "projects": ZohoBooksEndpoint(
        key="projects",
        path="/books/v3/projects",
        list_key="projects",
        id_field="project_id",
        detail_key="project",
        label="Projects",
    ),
    "reporting_tags": ZohoBooksEndpoint(
        key="reporting_tags",
        path="/books/v3/settings/tags",
        list_key="reporting_tags",
        id_field="tag_id",
        label="Reporting Tags",
    ),
}


ZOHO_BOOKS_TRANSACTION_ENDPOINTS: dict[str, ZohoBooksEndpoint] = {
    "invoices": ZohoBooksEndpoint(
        key="invoices",
        path="/books/v3/invoices",
        list_key="invoices",
        id_field="invoice_id",
        detail_key="invoice",
        date_field="date",
        label="Sales Invoice",
    ),
    "creditnotes": ZohoBooksEndpoint(
        key="creditnotes",
        path="/books/v3/creditnotes",
        list_key="creditnotes",
        id_field="creditnote_id",
        detail_key="creditnote",
        date_field="date",
        label="Credit Note",
    ),
    "customerpayments": ZohoBooksEndpoint(
        key="customerpayments",
        path="/books/v3/customerpayments",
        list_key="customerpayments",
        id_field="payment_id",
        detail_key="payment",
        date_field="date",
        label="Customer Payment",
    ),
    "salesorders": ZohoBooksEndpoint(
        key="salesorders",
        path="/books/v3/salesorders",
        list_key="salesorders",
        id_field="salesorder_id",
        detail_key="salesorder",
        date_field="date",
        label="Sales Order",
    ),
    "bills": ZohoBooksEndpoint(
        key="bills",
        path="/books/v3/bills",
        list_key="bills",
        id_field="bill_id",
        detail_key="bill",
        date_field="date",
        label="Purchase Bill",
    ),
    "vendorpayments": ZohoBooksEndpoint(
        key="vendorpayments",
        path="/books/v3/vendorpayments",
        list_key="vendorpayments",
        id_field="payment_id",
        detail_key="payment",
        date_field="date",
        label="Vendor Payment",
    ),
    "purchaseorders": ZohoBooksEndpoint(
        key="purchaseorders",
        path="/books/v3/purchaseorders",
        list_key="purchaseorders",
        id_field="purchaseorder_id",
        detail_key="purchaseorder",
        date_field="date",
        label="Purchase Order",
    ),
    "expenses": ZohoBooksEndpoint(
        key="expenses",
        path="/books/v3/expenses",
        list_key="expenses",
        id_field="expense_id",
        detail_key="expense",
        date_field="date",
        label="Expense",
    ),
    "journals": ZohoBooksEndpoint(
        key="journals",
        path="/books/v3/journals",
        list_key="journals",
        id_field="journal_id",
        detail_key="journal",
        date_field="journal_date",
        label="Journal",
    ),
}


class ZohoBooksConnector:
    def __init__(
        self,
        client_id: str,
        client_secret: str,
        refresh_token: str,
        organization_id: str,
        *,
        api_domain: str = "https://www.zohoapis.in",
        accounts_domain: str = "https://accounts.zoho.in",
        timeout: float = 60.0,
    ):
        self.client_id = (client_id or "").strip()
        self.client_secret = (client_secret or "").strip()
        self.refresh_token = (refresh_token or "").strip()
        self.organization_id = (organization_id or "").strip()
        self.api_domain = (api_domain or "https://www.zohoapis.in").strip().rstrip("/")
        self.accounts_domain = (accounts_domain or "https://accounts.zoho.in").strip().rstrip("/")
        self.timeout = timeout
        self._access_token: str | None = None
        self._access_token_expires_at = 0.0
        self._client: httpx.Client | None = None
        self._client_lock = threading.Lock()
        self._token_lock = threading.Lock()
        self._validate_config()

    @classmethod
    def from_settings(cls) -> "ZohoBooksConnector":
        settings = get_settings()
        return cls(
            client_id=settings.ZOHO_BOOKS_CLIENT_ID,
            client_secret=settings.ZOHO_BOOKS_CLIENT_SECRET,
            refresh_token=settings.ZOHO_BOOKS_REFRESH_TOKEN,
            organization_id=settings.ZOHO_BOOKS_ORGANIZATION_ID,
            api_domain=settings.ZOHO_BOOKS_API_DOMAIN,
            accounts_domain=settings.ZOHO_BOOKS_ACCOUNTS_DOMAIN,
        )

    @classmethod
    def from_book(cls, book: Any | None) -> "ZohoBooksConnector":
        if book is None:
            return cls.from_settings()
        if str(getattr(book, "source_type", "tally") or "tally").strip().lower() != "zoho_books":
            raise ZohoBooksConfigError("Selected book is not configured for Zoho Books")
        try:
            client_secret = decrypt_value(getattr(book, "zoho_client_secret_encrypted", None))
            refresh_token = decrypt_value(getattr(book, "zoho_refresh_token_encrypted", None))
        except ConnectorEncryptionConfigError as exc:
            raise ZohoBooksConfigError(str(exc)) from exc
        return cls(
            client_id=str(getattr(book, "zoho_client_id", "") or ""),
            client_secret=client_secret,
            refresh_token=refresh_token,
            organization_id=str(getattr(book, "zoho_organization_id", "") or ""),
            api_domain=str(getattr(book, "zoho_api_domain", "") or "https://www.zohoapis.in"),
            accounts_domain=str(getattr(book, "zoho_accounts_domain", "") or "https://accounts.zoho.in"),
        )

    def _validate_config(self) -> None:
        missing = []
        if not self.client_id:
            missing.append("ZOHO_BOOKS_CLIENT_ID")
        if not self.client_secret:
            missing.append("ZOHO_BOOKS_CLIENT_SECRET")
        if not self.refresh_token:
            missing.append("ZOHO_BOOKS_REFRESH_TOKEN")
        if not self.organization_id:
            missing.append("ZOHO_BOOKS_ORGANIZATION_ID")
        if missing:
            raise ZohoBooksConfigError(f"Missing Zoho Books setting(s): {', '.join(missing)}")

    def _http_client(self) -> httpx.Client:
        with self._client_lock:
            if self._client is None:
                self._client = httpx.Client(
                    timeout=self.timeout,
                    limits=httpx.Limits(
                        max_connections=12,
                        max_keepalive_connections=8,
                        keepalive_expiry=60.0,
                    ),
                )
            return self._client

    def close(self) -> None:
        with self._client_lock:
            if self._client is not None:
                self._client.close()
                self._client = None

    def __enter__(self) -> "ZohoBooksConnector":
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.close()

    def refresh_access_token(self) -> str:
        url = f"{self.accounts_domain}/oauth/v2/token"
        data = {
            "refresh_token": self.refresh_token,
            "client_id": self.client_id,
            "client_secret": self.client_secret,
            "grant_type": "refresh_token",
        }
        response = self._http_client().post(url, data=data)
        payload = self._decode_response(response)
        access_token = payload.get("access_token")
        if not access_token:
            raise ZohoBooksApiError("Zoho token refresh response did not include access_token")
        self._access_token = str(access_token)
        expires_in = int(payload.get("expires_in") or 3600)
        self._access_token_expires_at = time.time() + max(60, expires_in - 120)
        api_domain = payload.get("api_domain")
        if api_domain:
            self.api_domain = str(api_domain).rstrip("/")
        return self._access_token

    def _token(self) -> str:
        if self._access_token and time.time() < self._access_token_expires_at:
            return self._access_token
        with self._token_lock:
            if self._access_token and time.time() < self._access_token_expires_at:
                return self._access_token
            return self.refresh_access_token()

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Zoho-oauthtoken {self._token()}"}

    @staticmethod
    def _decode_response(response: httpx.Response) -> dict[str, Any]:
        try:
            payload = response.json()
        except Exception as exc:
            raise ZohoBooksApiError(f"Zoho returned non-JSON response: HTTP {response.status_code}") from exc
        if response.status_code >= 400:
            message = payload.get("message") or payload.get("error") or response.text[:300]
            raise ZohoBooksApiError(f"Zoho API HTTP {response.status_code}: {message}")
        code = payload.get("code")
        if code not in (None, 0):
            message = payload.get("message") or payload.get("error") or f"code={code}"
            raise ZohoBooksApiError(f"Zoho API error: {message}")
        return payload

    @staticmethod
    def _retry_after_seconds(response: httpx.Response, fallback_seconds: float) -> float:
        raw_value = response.headers.get("Retry-After")
        if raw_value:
            try:
                return max(1.0, float(raw_value))
            except (TypeError, ValueError):
                pass
        return fallback_seconds

    @classmethod
    def exchange_generated_code(
        cls,
        *,
        client_id: str,
        client_secret: str,
        generated_code: str,
        accounts_domain: str = "https://accounts.zoho.in",
        timeout: float = 60.0,
    ) -> dict[str, Any]:
        clean_accounts_domain = (accounts_domain or "https://accounts.zoho.in").strip().rstrip("/")
        data = {
            "code": str(generated_code or "").strip(),
            "client_id": str(client_id or "").strip(),
            "client_secret": str(client_secret or "").strip(),
            "grant_type": "authorization_code",
        }
        if not data["code"] or not data["client_id"] or not data["client_secret"]:
            raise ZohoBooksConfigError("Client ID, client secret, and generated code are required")
        with httpx.Client(timeout=timeout) as client:
            token_response = client.post(f"{clean_accounts_domain}/oauth/v2/token", data=data)
            token_payload = cls._decode_response(token_response)
            access_token = str(token_payload.get("access_token") or "").strip()
            refresh_token = str(token_payload.get("refresh_token") or "").strip()
            api_domain = str(token_payload.get("api_domain") or "https://www.zohoapis.in").strip().rstrip("/")
            if not access_token:
                raise ZohoBooksApiError("Zoho token response did not include access_token")
            if not refresh_token:
                raise ZohoBooksApiError("Zoho token response did not include refresh_token. Generate a fresh Self Client code and retry.")
            org_response = client.get(
                f"{api_domain}/books/v3/organizations",
                headers={"Authorization": f"Zoho-oauthtoken {access_token}"},
            )
            org_payload = cls._decode_response(org_response)
        organizations = org_payload.get("organizations") if isinstance(org_payload, dict) else []
        selected_org = organizations[0] if isinstance(organizations, list) and organizations else {}
        if not isinstance(selected_org, dict):
            selected_org = {}
        organization_id = str(selected_org.get("organization_id") or "").strip()
        if not organization_id:
            raise ZohoBooksApiError("Zoho Books organization was not found for this token")
        return {
            "refresh_token": refresh_token,
            "api_domain": api_domain,
            "accounts_domain": clean_accounts_domain,
            "organization_id": organization_id,
            "organization_name": selected_org.get("name"),
            "organizations_found": len(organizations) if isinstance(organizations, list) else 0,
        }

    def get(self, path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        query = dict(params or {})
        query.setdefault("organization_id", self.organization_id)
        url = f"{self.api_domain}{path}"
        response: httpx.Response | None = None
        attempts = len(ZOHO_BOOKS_429_RETRY_DELAYS_SECONDS) + 1
        for attempt in range(attempts):
            _ZOHO_BOOKS_RATE_LIMITER.wait(self.organization_id)
            response = self._http_client().get(url, params=query, headers=self._headers())
            if response.status_code != 429:
                return self._decode_response(response)
            if attempt >= attempts - 1:
                break
            delay = self._retry_after_seconds(response, ZOHO_BOOKS_429_RETRY_DELAYS_SECONDS[attempt])
            logger.warning(
                "Zoho Books rate limit hit for organization_id=%s path=%s; retrying after %.1fs",
                self.organization_id,
                path,
                delay,
            )
            time.sleep(delay)
        assert response is not None
        return self._decode_response(response)

    def list_endpoint(
        self,
        endpoint: ZohoBooksEndpoint,
        *,
        params: dict[str, Any] | None = None,
        per_page: int = 200,
        max_pages: int | None = None,
    ) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        page = 1
        while True:
            query = dict(params or {})
            query["page"] = page
            query["per_page"] = per_page
            payload = self.get(endpoint.path, query)
            page_items = payload.get(endpoint.list_key)
            if page_items is None and endpoint.key == "reporting_tags":
                page_items = payload.get("tags")
            if page_items is None:
                page_items = []
            if isinstance(page_items, list):
                items.extend([item for item in page_items if isinstance(item, dict)])
            page_context = payload.get("page_context") or {}
            has_more = bool(page_context.get("has_more_page"))
            if not has_more:
                break
            page += 1
            if max_pages is not None and page > max_pages:
                break
        return items

    def list_endpoint_page(
        self,
        endpoint: ZohoBooksEndpoint,
        *,
        params: dict[str, Any] | None = None,
        page: int = 1,
        per_page: int = 200,
    ) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        query = dict(params or {})
        query["page"] = page
        query["per_page"] = per_page
        payload = self.get(endpoint.path, query)
        page_items = payload.get(endpoint.list_key)
        if page_items is None and endpoint.key == "reporting_tags":
            page_items = payload.get("tags")
        if not isinstance(page_items, list):
            page_items = []
        page_context = payload.get("page_context") or {}
        if not isinstance(page_context, dict):
            page_context = {}
        return [item for item in page_items if isinstance(item, dict)], page_context

    def count_endpoint(
        self,
        endpoint: ZohoBooksEndpoint,
        *,
        params: dict[str, Any] | None = None,
        per_page: int = 200,
        max_pages: int | None = 2,
    ) -> int | str:
        query = dict(params or {})
        query["page"] = 1
        query["per_page"] = per_page
        payload = self.get(endpoint.path, query)
        page_context = payload.get("page_context") or {}
        if isinstance(page_context, dict):
            for key in ("total", "total_count", "total_records"):
                raw_total = page_context.get(key)
                if raw_total is None:
                    continue
                try:
                    return int(raw_total)
                except (TypeError, ValueError):
                    continue

        page_items = payload.get(endpoint.list_key)
        if page_items is None and endpoint.key == "reporting_tags":
            page_items = payload.get("tags")
        count = len(page_items) if isinstance(page_items, list) else 0
        has_more = bool(page_context.get("has_more_page")) if isinstance(page_context, dict) else False
        page = 2

        while has_more and (max_pages is None or page <= max_pages):
            query = dict(params or {})
            query["page"] = page
            query["per_page"] = per_page
            payload = self.get(endpoint.path, query)
            page_items = payload.get(endpoint.list_key)
            if page_items is None and endpoint.key == "reporting_tags":
                page_items = payload.get("tags")
            count += len(page_items) if isinstance(page_items, list) else 0
            page_context = payload.get("page_context") or {}
            has_more = bool(page_context.get("has_more_page")) if isinstance(page_context, dict) else False
            page += 1

        return f"{count}+" if has_more and max_pages is not None else count

    def get_detail(self, endpoint: ZohoBooksEndpoint, item_id: str) -> dict[str, Any]:
        payload = self.get(f"{endpoint.path}/{item_id}")
        if endpoint.detail_key:
            detail = payload.get(endpoint.detail_key)
            if isinstance(detail, dict):
                return detail
        return payload

    def list_with_details(
        self,
        endpoint: ZohoBooksEndpoint,
        *,
        params: dict[str, Any] | None = None,
        per_page: int = 200,
        max_pages: int | None = None,
        include_details: bool = True,
    ) -> list[dict[str, Any]]:
        rows = self.list_endpoint(endpoint, params=params, per_page=per_page, max_pages=max_pages)
        if not include_details or not endpoint.detail_key:
            return rows

        detailed: list[dict[str, Any]] = []
        for row in rows:
            item_id = str(row.get(endpoint.id_field) or "").strip()
            if not item_id:
                detailed.append(row)
                continue
            try:
                detail = self.get_detail(endpoint, item_id)
                detailed.append({**row, **detail})
            except Exception as exc:
                logger.warning("Zoho detail fetch skipped endpoint=%s id=%s error=%s", endpoint.key, item_id, exc)
                detailed.append(row)
        return detailed

    def test_connection(self) -> dict[str, Any]:
        payload = self.get("/books/v3/organizations", params={})
        organizations = payload.get("organizations") or []
        selected = None
        for org in organizations:
            if str(org.get("organization_id")) == self.organization_id:
                selected = org
                break
        if selected is None and organizations:
            selected = organizations[0]
        return {
            "connected": True,
            "api_domain": self.api_domain,
            "organization_id": self.organization_id,
            "organization_name": selected.get("name") if isinstance(selected, dict) else None,
            "organizations_found": len(organizations) if isinstance(organizations, list) else 0,
        }

    def fetch_masters(
        self,
        *,
        include_details: bool = False,
        endpoint_keys: list[str] | None = None,
    ) -> dict[str, list[dict[str, Any]]]:
        keys = endpoint_keys or list(ZOHO_BOOKS_MASTER_ENDPOINTS.keys())
        data: dict[str, list[dict[str, Any]]] = {}
        for key in keys:
            endpoint = ZOHO_BOOKS_MASTER_ENDPOINTS[key]
            try:
                data[key] = self.list_with_details(endpoint, include_details=include_details)
            except ZohoBooksApiError as exc:
                logger.warning("Zoho master fetch skipped endpoint=%s error=%s", key, exc)
                data[key] = []
        return data

    def fetch_transactions(
        self,
        *,
        from_date: str | None = None,
        to_date: str | None = None,
        endpoint_keys: list[str] | None = None,
        include_details: bool = True,
    ) -> dict[str, list[dict[str, Any]]]:
        keys = endpoint_keys or list(ZOHO_BOOKS_TRANSACTION_ENDPOINTS.keys())
        data: dict[str, list[dict[str, Any]]] = {}
        for key in keys:
            endpoint = ZOHO_BOOKS_TRANSACTION_ENDPOINTS[key]
            params: dict[str, Any] = {}
            if from_date:
                params[endpoint.date_start_param] = from_date
            if to_date:
                params[endpoint.date_end_param] = to_date
            try:
                data[key] = self.list_with_details(endpoint, params=params, include_details=include_details)
            except ZohoBooksApiError as exc:
                logger.warning("Zoho transaction fetch skipped endpoint=%s error=%s", key, exc)
                data[key] = []
        return data
