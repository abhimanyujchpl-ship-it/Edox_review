import { useEffect, useMemo, useState } from "react";

import "../../rent/tracker-rent.css";
import FarMethodSelector from "../components/FarMethodSelector.jsx";
import {
  getSelectedTrackerEntityId,
  subscribeTrackerEntityChange
} from "../../common/trackerEntity.js";
import { getFarMethod, subscribeFarMethodChange } from "../services/farMethodState.js";

const API_BASE = import.meta.env.VITE_TRACKER_API_BASE_URL || "http://127.0.0.1:5101/api";
const ENTITY_REQUIRED_MESSAGE = "Please select an entity to continue";

function authHeaders() {
  const token = localStorage.getItem("token") || localStorage.getItem("platform_auth_token") || "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function fetchJson(path) {
  const response = await fetch(`${API_BASE}${path}`, { headers: { ...authHeaders() } });
  if (!response.ok) {
    const raw = await response.text();
    throw new Error(raw || `Request failed: ${response.status}`);
  }
  return response.json();
}

function addEntityToPath(path, entityId) {
  const joiner = String(path).includes("?") ? "&" : "?";
  return `${path}${joiner}entity_id=${encodeURIComponent(entityId)}`;
}

function formatMoney(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2
  }).format(Number(value || 0));
}

function normalizeText(value) {
  return String(value || "").trim().toLowerCase();
}

export default function DepreciationSchedule() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const [farMethod, setFarMethod] = useState(() => getFarMethod());

  const [search, setSearch] = useState("");
  const [financialYearFilter, setFinancialYearFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");

  useEffect(() => subscribeTrackerEntityChange((id) => setSelectedEntityId(id)), []);
  useEffect(() => subscribeFarMethodChange((method) => setFarMethod(method)), []);

  useEffect(() => {
    if (!selectedEntityId) {
      setRows([]);
      setError(ENTITY_REQUIRED_MESSAGE);
      return undefined;
    }
    let cancelled = false;
    async function loadSchedule() {
      setLoading(true);
      setError("");
      try {
        const response = await fetchJson(addEntityToPath(`/fixed-assets/depreciation-schedule?method=${encodeURIComponent(farMethod)}`, selectedEntityId));
        const scheduleRows = Array.isArray(response?.data)
          ? response.data
          : Array.isArray(response)
            ? response
            : [];
        if (!cancelled) {
          setRows(scheduleRows);
        }
      } catch (requestError) {
        if (!cancelled) {
          setError(requestError instanceof Error ? requestError.message : "Failed to load depreciation schedule.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadSchedule();
    return () => {
      cancelled = true;
    };
  }, [selectedEntityId, farMethod]);

  const financialYears = useMemo(() => {
    const unique = [...new Set(rows.map((row) => row.financialYear).filter(Boolean))];
    return unique.sort((a, b) => String(a).localeCompare(String(b)));
  }, [rows]);

  const categories = useMemo(() => {
    const unique = [...new Set(rows.map((row) => row.category).filter(Boolean))];
    return unique.sort((a, b) => String(a).localeCompare(String(b)));
  }, [rows]);

  const filteredRows = useMemo(() => {
    const searchText = normalizeText(search);
    return rows.filter((row) => {
      const searchMatch = !searchText
        || normalizeText(row.assetCode).includes(searchText)
        || normalizeText(row.description).includes(searchText);
      const yearMatch = !financialYearFilter || String(row.financialYear || "") === financialYearFilter;
      const categoryMatch = !categoryFilter || String(row.category || "") === categoryFilter;
      return searchMatch && yearMatch && categoryMatch;
    });
  }, [categoryFilter, financialYearFilter, rows, search]);

  return (
    <main className="content-area">
      <section className="panel-card records-panel">
        <div className="section-head records-head-row">
          <div>
            <h1>Depreciation Schedule</h1>
            <p className="muted">{filteredRows.length} of {rows.length} rows</p>
          </div>
        </div>

        <div className="records-filter-row">
          <FarMethodSelector value={farMethod} onChange={setFarMethod} />
          <label className="records-filter-label">
            <span className="label-title">Search</span>
            <input
              className="records-filter-input"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Asset Code / Description"
            />
          </label>
          <label className="records-filter-label">
            <span className="label-title">Financial Year</span>
            <select
              className="records-filter-input"
              value={financialYearFilter}
              onChange={(event) => setFinancialYearFilter(event.target.value)}
            >
              <option value="">All</option>
              {financialYears.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </select>
          </label>
          <label className="records-filter-label">
            <span className="label-title">Category</span>
            <select
              className="records-filter-input"
              value={categoryFilter}
              onChange={(event) => setCategoryFilter(event.target.value)}
            >
              <option value="">All</option>
              {categories.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </label>
        </div>

        {loading ? <p className="status info">Loading depreciation schedule...</p> : null}
        {error ? <p className="status error">{error}</p> : null}

        <div className="table-wrap">
          <table className="module-table">
            <thead>
              <tr>
                <th>Asset No</th>
                <th>Asset Code</th>
                <th>Description</th>
                <th>Category</th>
                <th>Sub Category</th>
                <th>Financial Year</th>
                <th>Opening Value</th>
                <th>Depreciation Amount</th>
                <th>Accumulated Depreciation</th>
                <th>Closing Value</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row, index) => (
                <tr key={`${row.assetCode || "asset"}-${row.financialYear || "fy"}-${index}`}>
                  <td>{row.assetNo || "-"}</td>
                  <td>{row.assetCode || "-"}</td>
                  <td>{row.description || "-"}</td>
                  <td>{row.category || "-"}</td>
                  <td>{row.subCategory || "-"}</td>
                  <td>{row.financialYear || "-"}</td>
                  <td>{formatMoney(row.openingValue)}</td>
                  <td>{formatMoney(row.depreciationAmount)}</td>
                  <td>{formatMoney(row.accumulatedDepreciation)}</td>
                  <td>{formatMoney(row.closingValue)}</td>
                  <td>{row.status || "-"}</td>
                </tr>
              ))}
              {!loading && !filteredRows.length ? (
                <tr>
                  <td colSpan={11} className="empty-row muted">No depreciation rows found.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
