import { useEffect, useMemo, useState } from "react";

import { MaCard, MaChip, MaInfoGrid, MaInfoItem } from "../components/master-admin/MaUi";
import { useMasterAdminData } from "../context/MasterAdminDataContext";
import { api } from "../lib/api";
import { MASTER_ADMIN_API_BASE } from "../lib/api";

const getStoredIdentifier = () => {
  try {
    return localStorage.getItem("master_admin_identifier") || "Master Admin";
  } catch {
    return "Master Admin";
  }
};

export function Settings() {
  const { features, backendOnline, refreshHealth } = useMasterAdminData();
  const [smtpLoading, setSmtpLoading] = useState(false);
  const [smtpStatusError, setSmtpStatusError] = useState("");
  const [smtpStatus, setSmtpStatus] = useState<{
    configured: boolean;
    host: string | null;
    port: number;
    from_email: string | null;
    from_name: string;
    use_tls: boolean;
    use_ssl: boolean;
  } | null>(null);
  const [testEmail, setTestEmail] = useState("");
  const [testLoading, setTestLoading] = useState(false);
  const [testMessage, setTestMessage] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);

  const smtpBadge = useMemo(() => {
    if (!smtpStatus) return <span className="badge inactive">Checking</span>;
    return smtpStatus.configured ? <span className="badge active">Configured</span> : <span className="badge inactive">Not configured</span>;
  }, [smtpStatus]);

  const loadSmtpStatus = async () => {
    setSmtpLoading(true);
    setSmtpStatusError("");
    try {
      const response = await api.get("/master-admin/settings/smtp-status");
      const payload = response.data || {};
      setSmtpStatus({
        configured: Boolean(payload.configured),
        host: typeof payload.host === "string" && payload.host ? payload.host : null,
        port: Number(payload.port) || 0,
        from_email: typeof payload.from_email === "string" && payload.from_email ? payload.from_email : null,
        from_name: typeof payload.from_name === "string" && payload.from_name ? payload.from_name : "EDOX",
        use_tls: Boolean(payload.use_tls),
        use_ssl: Boolean(payload.use_ssl),
      });
    } catch (error: any) {
      setSmtpStatus(null);
      setSmtpStatusError(error?.message || "Unable to load SMTP status.");
    } finally {
      setSmtpLoading(false);
    }
  };

  useEffect(() => {
    void loadSmtpStatus();
  }, []);

  const runSmtpTest = async () => {
    const email = testEmail.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setTestMessage({ type: "error", text: "Enter a valid test email address." });
      return;
    }
    setTestLoading(true);
    setTestMessage(null);
    try {
      const response = await api.post("/master-admin/settings/test-smtp", { to_email: email });
      const payload = response.data || {};
      if (payload.sent) {
        setTestMessage({ type: "success", text: "Notification email sent." });
      } else if (payload.status === "skipped") {
        setTestMessage({ type: "info", text: payload.error || "SMTP is not configured. Email was skipped." });
      } else {
        setTestMessage({ type: "error", text: payload.error || "Email could not be sent. Please check SMTP settings." });
      }
    } catch (error: any) {
      setTestMessage({ type: "error", text: error?.message || "Email could not be sent. Please check SMTP settings." });
    } finally {
      setTestLoading(false);
    }
  };

  return (
    <section className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">Operational profile, backend connectivity, and platform reference data for Master Admin.</p>
        </div>
        <div className="ma-actions-row">
          <button
            className="btn-secondary"
            type="button"
            onClick={() => {
              refreshHealth();
              void loadSmtpStatus();
            }}
          >
            Refresh Health
          </button>
        </div>
      </div>

      <MaCard title="Admin Profile">
        <MaInfoGrid>
          <MaInfoItem label="Display Name" value={getStoredIdentifier()} />
          <MaInfoItem label="Role" value="MASTER_ADMIN" />
          <MaInfoItem label="Session Status" value={backendOnline ? "Connected" : backendOnline === false ? "Backend unavailable" : "Checking"} />
        </MaInfoGrid>
      </MaCard>

      <MaCard title="Environment Status">
        <MaInfoGrid>
          <MaInfoItem label="Backend API URL" value={MASTER_ADMIN_API_BASE} />
          <MaInfoItem label="Backend Port" value="8017" />
          <MaInfoItem label="Frontend Port" value="5014" />
          <MaInfoItem
            label="Backend Health"
            value={backendOnline ? <span className="badge active">Online</span> : backendOnline === false ? <span className="badge revoked">Offline</span> : <span className="badge inactive">Checking</span>}
          />
        </MaInfoGrid>
      </MaCard>

      <MaCard title="Feature Registry" subtitle="Current feature catalog cached in the frontend.">
        <div className="ma-chip-row">
          {features.map((feature) => (
            <MaChip key={feature.key} tone="brand">
              {feature.label}
            </MaChip>
          ))}
        </div>
      </MaCard>

      <MaCard title="SMTP Status" subtitle="Backend email delivery health for Master Admin notifications.">
        <div className="ma-actions-row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <div className="ma-chip-row">{smtpBadge}</div>
          <button className="btn-secondary" type="button" onClick={() => void loadSmtpStatus()} disabled={smtpLoading}>
            {smtpLoading ? "Refreshing..." : "Refresh SMTP"}
          </button>
        </div>
        {smtpStatusError ? <div className="ma-error-banner">{smtpStatusError}</div> : null}
        <MaInfoGrid>
          <MaInfoItem label="Configured" value={smtpStatus?.configured ? "Yes" : "No"} />
          <MaInfoItem label="Host" value={smtpStatus?.host || "-"} />
          <MaInfoItem label="Port" value={String(smtpStatus?.port || "-")} />
          <MaInfoItem label="From Email" value={smtpStatus?.from_email || "-"} />
          <MaInfoItem label="From Name" value={smtpStatus?.from_name || "EDOX"} />
          <MaInfoItem label="TLS" value={smtpStatus?.use_tls ? "Enabled" : "Disabled"} />
          <MaInfoItem label="SSL" value={smtpStatus?.use_ssl ? "Enabled" : "Disabled"} />
        </MaInfoGrid>

        <div className="form-field" style={{ marginTop: 14 }}>
          <label className="field-label">Test Recipient Email</label>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input
              value={testEmail}
              onChange={(event) => setTestEmail(event.target.value)}
              placeholder="test@example.com"
              style={{ minWidth: 260 }}
            />
            <button className="btn-primary" type="button" onClick={runSmtpTest} disabled={testLoading}>
              {testLoading ? "Sending..." : "Test SMTP"}
            </button>
          </div>
        </div>
        {testMessage ? (
          <div
            className={[
              "ma-inline-feedback",
              testMessage.type === "success"
                ? "ma-inline-feedback-success"
                : testMessage.type === "info"
                ? "ma-inline-feedback-info"
                : "ma-inline-feedback-error",
            ].join(" ")}
            style={{ marginTop: 10 }}
          >
            {testMessage.text}
          </div>
        ) : null}
      </MaCard>
    </section>
  );
}
