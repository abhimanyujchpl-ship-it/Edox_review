import { MaCard, MaChip, MaInfoGrid, MaInfoItem } from "../components/master-admin/MaUi";
import { useMasterAdminData } from "../context/MasterAdminDataContext";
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

  return (
    <section className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">Operational profile, backend connectivity, and platform reference data for Master Admin.</p>
        </div>
        <div className="ma-actions-row">
          <button className="btn-secondary" type="button" onClick={() => refreshHealth()}>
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
          <MaInfoItem label="Backend Port" value="8117" />
          <MaInfoItem label="Frontend Port" value="5514" />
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
    </section>
  );
}
