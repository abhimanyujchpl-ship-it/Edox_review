import { useEffect, useState } from "react";

import "../../rent/tracker-rent.css";
import FarMethodSelector from "../components/FarMethodSelector.jsx";
import { getMonthlyFarReport } from "../services/fixedAssetApi";
import {
  getSelectedTrackerEntityId,
  subscribeTrackerEntityChange
} from "../../common/trackerEntity.js";
import { getFarMethod, subscribeFarMethodChange } from "../services/farMethodState.js";

const ENTITY_REQUIRED_MESSAGE = "Please select an entity to continue";

const MONTH_OPTIONS = [
  { value: "1", label: "January" },
  { value: "2", label: "February" },
  { value: "3", label: "March" },
  { value: "4", label: "April" },
  { value: "5", label: "May" },
  { value: "6", label: "June" },
  { value: "7", label: "July" },
  { value: "8", label: "August" },
  { value: "9", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" }
];

function formatMoney(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2
  }).format(Number(value || 0));
}

function getStatusClass(status) {
  const normalized = String(status || "").toLowerCase();
  if (normalized === "active") return "renewal-chip renewal-chip-active";
  if (normalized === "under repair") return "renewal-chip renewal-chip-upcoming";
  return "renewal-chip renewal-chip-pending";
}

export default function MonthlyFAR() {
  const today = new Date();
  const currentYear = today.getFullYear();
  const [month, setMonth] = useState(String(today.getMonth() + 1));
  const [year, setYear] = useState(String(currentYear));
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hasGenerated, setHasGenerated] = useState(false);
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const [farMethod, setFarMethod] = useState(() => getFarMethod());
  const isEntityMissing = !selectedEntityId;

  useEffect(() => subscribeTrackerEntityChange((id) => setSelectedEntityId(id)), []);
  useEffect(() => subscribeFarMethodChange((method) => setFarMethod(method)), []);

  const yearOptions = Array.from({ length: 8 }, (_, index) => String(currentYear - 4 + index));

  async function generateReport() {
    if (!selectedEntityId) {
      setError(ENTITY_REQUIRED_MESSAGE);
      setRows([]);
      setHasGenerated(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await getMonthlyFarReport(month, year, farMethod);
      const reportRows = Array.isArray(response?.data)
        ? response.data
        : Array.isArray(response)
          ? response
          : [];
      setRows(reportRows);
      setHasGenerated(true);
    } catch (requestError) {
      setRows([]);
      setHasGenerated(true);
      setError(requestError instanceof Error ? requestError.message : "Failed to load monthly FAR report.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (hasGenerated) {
      void generateReport();
    }
  }, [farMethod]);

  return (
    <main className="content-area">
      <section className="panel-card records-panel">
        <div className="section-head records-head-row">
          <div>
            <h1>Monthly FAR</h1>
            <p className="muted">{hasGenerated ? `${rows.length} rows` : "Select month and year to generate report."}</p>
          </div>
        </div>

        <div className="records-filter-row">
          <FarMethodSelector value={farMethod} onChange={setFarMethod} />
          <label className="records-filter-label">
            <span className="label-title">Month</span>
            <select
              className="records-filter-input"
              value={month}
              onChange={(event) => setMonth(event.target.value)}
            >
              {MONTH_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <label className="records-filter-label">
            <span className="label-title">Year</span>
            <select
              className="records-filter-input"
              value={year}
              onChange={(event) => setYear(event.target.value)}
            >
              {yearOptions.map((optionYear) => (
                <option key={optionYear} value={optionYear}>
                  {optionYear}
                </option>
              ))}
            </select>
          </label>

          <div style={{ display: "flex", alignItems: "flex-end" }}>
            <button type="button" className="primary-btn" onClick={generateReport} disabled={loading || isEntityMissing}>
              {loading ? "Generating..." : "Generate"}
            </button>
          </div>
        </div>

        {isEntityMissing ? <p className="status error">{ENTITY_REQUIRED_MESSAGE}</p> : null}
        {loading ? <p className="status info">Generating monthly FAR report...</p> : null}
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
                <th>Location</th>
                <th>Opening Gross Block</th>
                <th>Additions During Month</th>
                <th>Deductions During Month</th>
                <th>Closing Gross Block</th>
                <th>Opening Accumulated Depreciation</th>
                <th>Depreciation During Month</th>
                <th>Closing Accumulated Depreciation</th>
                <th>Net Carrying Value</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.id || `${row.assetCode || "asset"}-${row.assetNo || index}`}>
                  <td>{row.assetNo || "-"}</td>
                  <td>{row.assetCode || "-"}</td>
                  <td>{row.description || "-"}</td>
                  <td>{row.category || "-"}</td>
                  <td>{row.subCategory || "-"}</td>
                  <td>{row.location || "-"}</td>
                  <td>{formatMoney(row.openingGrossBlock)}</td>
                  <td>{formatMoney(row.additionsDuringMonth)}</td>
                  <td>{formatMoney(row.deductionsDuringMonth)}</td>
                  <td>{formatMoney(row.closingGrossBlock)}</td>
                  <td>{formatMoney(row.openingAccumulatedDepreciation)}</td>
                  <td>{formatMoney(row.depreciationDuringMonth)}</td>
                  <td>{formatMoney(row.closingAccumulatedDepreciation)}</td>
                  <td>{formatMoney(row.netCarryingValue)}</td>
                  <td>
                    <span className={getStatusClass(row.status)}>{row.status || "-"}</span>
                  </td>
                </tr>
              ))}
              {!loading && hasGenerated && !rows.length ? (
                <tr>
                  <td colSpan={15} className="empty-row muted">No monthly FAR rows found.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
