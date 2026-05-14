from __future__ import annotations

from app.connectors.base.connector_interface import ConnectorAuthResult, ConnectorFetchResult, ConnectorInterface
from app.connectors.traces.traces_scraper import TracesScraper
from app.connectors.traces.traces_types import TracesFetchInput, TracesLoginInput


class TracesConnector(ConnectorInterface):
    slug = "traces"

    def __init__(self) -> None:
        self.scraper = TracesScraper()

    def authenticate(self, credentials: dict) -> ConnectorAuthResult:
        result = self.scraper.authenticate(
            TracesLoginInput(
                login_type=credentials.get("login_type", "PAN"),
                pan=credentials.get("pan"),
                username=credentials.get("username"),
                password=credentials.get("password", ""),
                tan=credentials.get("tan"),
            )
        )
        return ConnectorAuthResult(
            status=result.status,
            message=result.message,
            manual_action_required=result.manual_action_required,
        )

    def fetch(self, request_data: dict) -> ConnectorFetchResult:
        result = self.scraper.fetch_data(
            TracesFetchInput(
                login_type=request_data.get("login_type", "PAN"),
                pan=request_data.get("pan"),
                username=request_data.get("username"),
                password=request_data.get("password", ""),
                tan=request_data.get("tan"),
                data_type=request_data.get("data_type", ""),
                financial_year=request_data.get("financial_year"),
                quarter=request_data.get("quarter"),
            )
        )
        return ConnectorFetchResult(
            status=result.status,
            message=result.message,
            payload=result.payload,
            manual_action_required=result.manual_action_required,
        )
