from __future__ import annotations

from app.connectors.traces.traces_connector import TracesConnector


connector_registry = {
    "traces": TracesConnector(),
}
