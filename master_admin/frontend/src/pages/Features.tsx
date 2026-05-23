import { MaCard, MaChip, MaEmpty, MaSkeletonTable } from "../components/master-admin/MaUi";
import { useMasterAdminData } from "../context/MasterAdminDataContext";

export function Features() {
  const { features, featuresLoading, refreshFeatures } = useMasterAdminData();

  return (
    <section className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Features</h1>
          <p className="page-subtitle">The exact module and entity keys Master Admin can assign to licenses and users.</p>
        </div>
        <div className="ma-actions-row">
          <button className="btn-secondary" type="button" onClick={() => refreshFeatures()}>
            Refresh
          </button>
        </div>
      </div>

      <MaCard title="Available Modules" subtitle="Top-level modules are stored in allowed_features. Child entities are stored in allowed_access.entities.">
        {featuresLoading ? (
          <MaSkeletonTable />
        ) : !features.length ? (
          <MaEmpty title="Features unavailable" description="No modules were returned by the backend." />
        ) : (
          <div className="feature-card-grid">
            {features.map((feature) => (
              <article key={feature.key} className="feature-card">
                <div className="feature-card-head">
                  <div>
                    <h3>{feature.label}</h3>
                    <p>{feature.description}</p>
                  </div>
                  <span className="feature-key">{feature.key}</span>
                </div>
                <div className="feature-meta">
                  <span>{feature.entities.length} entities</span>
                  <span>License + user assignable</span>
                </div>
                <div className="ma-chip-row">
                  {feature.entities.map((entity) => (
                    <MaChip key={`${feature.key}:${entity.key}`}>{entity.label}</MaChip>
                  ))}
                </div>
                <div className="feature-entity-chips">
                  {feature.entities.map((entity) => (
                    <span key={`${feature.key}:${entity.key}:key`} className="feature-key" title={entity.description}>
                      {entity.key}
                    </span>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )}
      </MaCard>
    </section>
  );
}
