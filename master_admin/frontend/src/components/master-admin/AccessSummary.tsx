import { useMemo, useState } from "react";

import { AccessModule, AllowedAccess, countSelectedEntities, describeAccessGroups } from "../../lib/access";
import { MaChip } from "./MaUi";

type AccessSummaryProps = {
  access: AllowedAccess;
  modules: AccessModule[];
  emptyLabel?: string;
  title?: string;
};

export function AccessSummary({
  access,
  modules,
  emptyLabel = "No access assigned.",
  title,
}: AccessSummaryProps) {
  const [expanded, setExpanded] = useState(false);
  const groups = useMemo(() => describeAccessGroups(access, modules), [access, modules]);
  const selectedEntityCount = countSelectedEntities(access);
  const isFullAccess = useMemo(() => {
    if (!modules.length || groups.length !== modules.length) return false;
    return modules.every((moduleItem) => {
      const selectedEntities = new Set(access.entities?.[moduleItem.key] || []);
      return moduleItem.entities.every((entity) => selectedEntities.has(entity.key));
    });
  }, [access.entities, groups.length, modules]);

  if (!groups.length) {
    return <div className="ma-empty-inline">{emptyLabel}</div>;
  }

  const visibleGroups = expanded ? groups : groups.slice(0, 4);

  return (
    <div className="access-summary-stack">
      <div className="access-summary-topbar">
        <div>
          {title ? <h3 className="ma-detail-title">{title}</h3> : null}
          <div className="ma-chip-row">
            <MaChip tone="brand">{groups.length} modules</MaChip>
            <MaChip tone="muted">{selectedEntityCount} entities</MaChip>
            {isFullAccess ? <MaChip tone="success">Full Access</MaChip> : null}
          </div>
        </div>
        {groups.length > 4 ? (
          <button className="btn-secondary" type="button" onClick={() => setExpanded((value) => !value)}>
            {expanded ? "Show Less" : `Show ${groups.length - 4} More`}
          </button>
        ) : null}
      </div>

      <div className="access-summary-grid">
        {visibleGroups.map((group) => (
          <section key={group.moduleKey} className="access-summary-card">
            <div className="access-summary-card-head">
              <h4>{group.moduleLabel}</h4>
              <MaChip tone="muted">{group.entities.length} entities</MaChip>
            </div>
            <div className="ma-chip-row">
              {group.entities.length ? (
                group.entities.map((entity) => (
                  <MaChip key={`${group.moduleKey}:${entity.key}`}>{entity.label}</MaChip>
                ))
              ) : (
                <MaChip tone="muted">Module only</MaChip>
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
