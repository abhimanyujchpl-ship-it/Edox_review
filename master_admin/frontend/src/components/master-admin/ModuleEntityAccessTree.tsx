import { AccessModule, AllowedAccess, countSelectedEntities } from "../../lib/access";

type ModuleEntityAccessTreeProps = {
  modules: AccessModule[];
  value: AllowedAccess;
  onChange: (next: AllowedAccess) => void;
  title?: string;
  helperText?: string;
  readOnly?: boolean;
  isModuleDisabled?: (moduleKey: string) => boolean;
  isEntityDisabled?: (moduleKey: string, entityKey: string) => boolean;
  disabledHint?: string;
  className?: string;
  showGlobalActions?: boolean;
  globalSelectLabel?: string;
  globalClearLabel?: string;
};

const withOrderedEntities = (module: AccessModule, selected: string[]): string[] => {
  const selectedSet = new Set(selected);
  return module.entities.map((entity) => entity.key).filter((entityKey) => selectedSet.has(entityKey));
};

export function ModuleEntityAccessTree({
  modules,
  value,
  onChange,
  title = "Allowed Edox Modules & Entities",
  helperText,
  readOnly = false,
  isModuleDisabled,
  isEntityDisabled,
  disabledHint = "Not allowed by selected license",
  className = "",
  showGlobalActions = false,
  globalSelectLabel = "Select All Modules & Entities",
  globalClearLabel = "Clear All",
}: ModuleEntityAccessTreeProps) {
  const normalizedValue: AllowedAccess = {
    modules: Array.isArray(value?.modules) ? value.modules : [],
    entities: value?.entities && typeof value.entities === "object" ? value.entities : {},
  };
  const selectedModules = new Set(normalizedValue.modules);
  const selectedEntityCount = countSelectedEntities(normalizedValue);

  const updateModule = (module: AccessModule, enabled: boolean) => {
    const modulesNext = new Set(normalizedValue.modules);
    const entitiesNext: Record<string, string[]> = { ...normalizedValue.entities };
    if (enabled) {
      modulesNext.add(module.key);
      if (!(module.key in entitiesNext)) {
        entitiesNext[module.key] = [];
      }
    } else {
      modulesNext.delete(module.key);
      delete entitiesNext[module.key];
    }
    onChange({
      modules: modules.filter((item) => modulesNext.has(item.key)).map((item) => item.key),
      entities: entitiesNext,
    });
  };

  const updateEntity = (module: AccessModule, entityKey: string, enabled: boolean) => {
    const modulesNext = new Set(normalizedValue.modules);
    const entitiesNext: Record<string, string[]> = { ...normalizedValue.entities };
    const current = new Set(normalizedValue.entities[module.key] || []);
    if (enabled) {
      modulesNext.add(module.key);
      current.add(entityKey);
    } else {
      current.delete(entityKey);
    }
    entitiesNext[module.key] = withOrderedEntities(module, Array.from(current));
    onChange({
      modules: modules.filter((item) => modulesNext.has(item.key)).map((item) => item.key),
      entities: entitiesNext,
    });
  };

  const selectAllEntities = (module: AccessModule) => {
    const modulesNext = new Set(normalizedValue.modules);
    modulesNext.add(module.key);
    const entitiesNext: Record<string, string[]> = { ...normalizedValue.entities };
    const allowedKeys = module.entities
      .map((entity) => entity.key)
      .filter((entityKey) => !(isEntityDisabled && isEntityDisabled(module.key, entityKey)));
    entitiesNext[module.key] = allowedKeys;
    onChange({
      modules: modules.filter((item) => modulesNext.has(item.key)).map((item) => item.key),
      entities: entitiesNext,
    });
  };

  const clearAllEntities = (module: AccessModule) => {
    const modulesNext = new Set(normalizedValue.modules);
    modulesNext.add(module.key);
    const entitiesNext: Record<string, string[]> = { ...normalizedValue.entities };
    modulesNext.delete(module.key);
    delete entitiesNext[module.key];
    onChange({
      modules: modules.filter((item) => modulesNext.has(item.key)).map((item) => item.key),
      entities: entitiesNext,
    });
  };

  const selectAllModulesAndEntities = () => {
    const nextModules: string[] = [];
    const nextEntities: Record<string, string[]> = {};

    for (const module of modules) {
      if (readOnly || (isModuleDisabled && isModuleDisabled(module.key))) {
        continue;
      }
      nextModules.push(module.key);
      const allowedKeys = module.entities
        .map((entity) => entity.key)
        .filter((entityKey) => !(isEntityDisabled && isEntityDisabled(module.key, entityKey)));
      if (allowedKeys.length) {
        nextEntities[module.key] = allowedKeys;
      }
    }

    onChange({
      modules: nextModules,
      entities: nextEntities,
    });
  };

  const clearAllModulesAndEntities = () => {
    onChange({
      modules: [],
      entities: {},
    });
  };

  return (
    <div className={`access-tree-root ${className}`.trim()}>
      <div className="access-tree-header">
        <div className="access-tree-meta">
          <h3 className="section-title">{title}</h3>
          {helperText ? <p className="access-tree-helper">{helperText}</p> : null}
        </div>
        <span className="muted-text">
          {selectedModules.size} modules, {selectedEntityCount} entities
        </span>
      </div>
      {showGlobalActions ? (
        <div className="access-tree-global-actions">
          <button
            type="button"
            className="btn-secondary"
            disabled={readOnly}
            onClick={selectAllModulesAndEntities}
          >
            {globalSelectLabel}
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={readOnly}
            onClick={clearAllModulesAndEntities}
          >
            {globalClearLabel}
          </button>
        </div>
      ) : null}
      <div className="access-tree-grid">
        {modules.map((module) => {
          const moduleChecked = selectedModules.has(module.key);
          const moduleDisabled = readOnly || Boolean(isModuleDisabled && isModuleDisabled(module.key));
          const selectedEntities = normalizedValue.entities[module.key] || [];
          const selectedCount = selectedEntities.length;
          const totalCount = module.entities.length;
          return (
            <section key={module.key} className={`access-module-card ${moduleChecked ? "selected" : ""}`}>
              <div className="access-module-head">
                <label className="access-module-label">
                  <input
                    type="checkbox"
                    checked={moduleChecked}
                    disabled={moduleDisabled}
                    onChange={(event) => updateModule(module, event.target.checked)}
                  />
                  <span>{module.label}</span>
                  <small>{module.key}</small>
                </label>
                <span className="muted-text">
                  {selectedCount} of {totalCount} selected
                </span>
              </div>
              <p className="muted-text">{module.description}</p>
              <div className="access-module-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={moduleDisabled || readOnly}
                  onClick={() => selectAllEntities(module)}
                >
                  Select all
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={moduleDisabled || readOnly}
                  onClick={() => clearAllEntities(module)}
                >
                  Clear all
                </button>
              </div>
              <div className="access-entity-list">
                {module.entities.map((entity) => {
                  const checked = selectedEntities.includes(entity.key);
                  const lockedByLicense = Boolean(isEntityDisabled && isEntityDisabled(module.key, entity.key));
                  const entityDisabled = readOnly || moduleDisabled || lockedByLicense;
                  return (
                    <label key={entity.key} className={`access-entity-item ${entityDisabled ? "disabled" : ""}`} title={lockedByLicense ? disabledHint : entity.description}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={entityDisabled}
                        onChange={(event) => updateEntity(module, entity.key, event.target.checked)}
                      />
                      <div>
                        <span>{entity.label}</span>
                        <small>{entity.key}</small>
                      </div>
                    </label>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
