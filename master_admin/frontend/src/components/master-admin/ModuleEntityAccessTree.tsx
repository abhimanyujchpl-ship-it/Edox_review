import { useEffect, useMemo, useState } from "react";

import { AccessEntity, AccessModule, AllowedAccess, countSelectedEntities } from "../../lib/access";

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
  showSearch?: boolean;
  searchPlaceholder?: string;
  layout?: "grid" | "navigator";
  showSelectedOnlyToggle?: boolean;
};

type ModuleView = {
  module: AccessModule;
  moduleMatched: boolean;
  visibleEntities: AccessEntity[];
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
  showSearch = false,
  searchPlaceholder = "Search modules or features...",
  layout = "grid",
  showSelectedOnlyToggle,
}: ModuleEntityAccessTreeProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [activeModuleKey, setActiveModuleKey] = useState("");
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);

  const normalizedValue: AllowedAccess = {
    modules: Array.isArray(value?.modules) ? value.modules : [],
    entities: value?.entities && typeof value.entities === "object" ? value.entities : {},
  };
  const selectedModules = new Set(normalizedValue.modules);
  const selectedEntityCount = countSelectedEntities(normalizedValue);
  const normalizedSearch = searchTerm.trim().toLowerCase();
  const selectedOnlyToggleEnabled = showSelectedOnlyToggle ?? layout === "navigator";

  const moduleHasSelection = (moduleKey: string) =>
    selectedModules.has(moduleKey) || (normalizedValue.entities[moduleKey] || []).length > 0;

  const selectedModuleLabels = useMemo(
    () =>
      modules
        .filter((module) => moduleHasSelection(module.key))
        .map((module) => module.label),
    [modules, normalizedValue.entities, normalizedValue.modules],
  );

  const moduleViews = useMemo<ModuleView[]>(() => {
    const matches = (text: string) => text.toLowerCase().includes(normalizedSearch);

    return modules.flatMap((module) => {
      if (!normalizedSearch) {
        return [{ module, moduleMatched: false, visibleEntities: module.entities }];
      }

      const moduleMatched = matches(module.label) || matches(module.key) || matches(module.description);
      const matchingEntities = module.entities.filter((entity) =>
        matches(entity.label) || matches(entity.key) || matches(entity.description),
      );

      if (!moduleMatched && matchingEntities.length === 0) return [];

      return [{
        module,
        moduleMatched,
        visibleEntities: moduleMatched ? module.entities : matchingEntities,
      }];
    });
  }, [modules, normalizedSearch]);

  const filteredViews = useMemo(() => {
    if (selectedOnlyToggleEnabled && showSelectedOnly) {
      return moduleViews.filter((view) => moduleHasSelection(view.module.key));
    }
    return moduleViews;
  }, [moduleViews, normalizedValue.entities, normalizedValue.modules, selectedOnlyToggleEnabled, showSelectedOnly]);

  useEffect(() => {
    if (layout !== "navigator") return;
    if (!modules.length) {
      setActiveModuleKey("");
      return;
    }

    if (!activeModuleKey || !modules.some((module) => module.key === activeModuleKey)) {
      const firstSelected = modules.find((module) => moduleHasSelection(module.key));
      setActiveModuleKey(firstSelected?.key || modules[0].key);
    }
  }, [activeModuleKey, layout, modules, normalizedValue.entities, normalizedValue.modules]);

  useEffect(() => {
    if (layout !== "navigator") return;
    if (!filteredViews.length) return;

    if (filteredViews.length === 1 && filteredViews[0].module.key !== activeModuleKey) {
      setActiveModuleKey(filteredViews[0].module.key);
      return;
    }

    if (!filteredViews.some((view) => view.module.key === activeModuleKey)) {
      setActiveModuleKey(filteredViews[0].module.key);
    }
  }, [activeModuleKey, filteredViews, layout]);

  const activeView =
    filteredViews.find((view) => view.module.key === activeModuleKey)
    || filteredViews[0]
    || null;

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
          {selectedModules.size} modules | {selectedEntityCount} entities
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
          {selectedOnlyToggleEnabled ? (
            <button
              type="button"
              className={`btn-secondary ${showSelectedOnly ? "active" : ""}`.trim()}
              onClick={() => setShowSelectedOnly((prev) => !prev)}
            >
              {showSelectedOnly ? "Show all modules" : "View selected only"}
            </button>
          ) : null}
        </div>
      ) : null}

      {showSearch ? (
        <div className="access-tree-search">
          <input
            type="search"
            value={searchTerm}
            placeholder={searchPlaceholder}
            onChange={(event) => setSearchTerm(event.target.value)}
            aria-label="Search modules or features"
          />
        </div>
      ) : null}

      {layout === "navigator" ? (
        <div className="access-nav-layout">
          <div className="access-module-mobile-select">
            <label className="field-label">Module</label>
            <select
              value={activeView?.module.key || ""}
              onChange={(event) => setActiveModuleKey(event.target.value)}
            >
              {filteredViews.map((view) => {
                const selectedCount = (normalizedValue.entities[view.module.key] || []).length;
                return (
                  <option key={view.module.key} value={view.module.key}>
                    {view.module.label} ({selectedCount}/{view.module.entities.length})
                  </option>
                );
              })}
            </select>
          </div>

          <aside className="access-module-nav" aria-label="Module navigation">
            {filteredViews.map((view) => {
              const isActive = view.module.key === activeView?.module.key;
              const selectedCount = (normalizedValue.entities[view.module.key] || []).length;
              const totalCount = view.module.entities.length;
              const hasSelection = moduleHasSelection(view.module.key);
              return (
                <button
                  key={view.module.key}
                  type="button"
                  className={`access-module-nav-item ${isActive ? "active" : ""} ${hasSelection ? "selected" : ""}`.trim()}
                  onClick={() => setActiveModuleKey(view.module.key)}
                >
                  <span className="access-module-nav-label">{view.module.label}</span>
                  <span className="access-module-nav-count">{selectedCount}/{totalCount}</span>
                </button>
              );
            })}
            {filteredViews.length === 0 ? (
              <div className="ma-empty-inline">
                No modules match your current filters.
              </div>
            ) : null}
          </aside>

          <section className="access-module-panel">
            {selectedModuleLabels.length ? (
              <div className="access-selected-summary">
                <span className="muted-text">Selected modules</span>
                <div className="access-selected-chips">
                  {selectedModuleLabels.map((label) => (
                    <span key={label} className="ma-chip muted">{label}</span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="access-selected-summary">
                <span className="muted-text">Selected modules</span>
                <span className="muted-text">None</span>
              </div>
            )}

            {activeView ? (
              <>
                <div className="access-module-head access-module-panel-head">
                  <label className="access-module-label">
                    <input
                      type="checkbox"
                      checked={selectedModules.has(activeView.module.key)}
                      disabled={readOnly || Boolean(isModuleDisabled && isModuleDisabled(activeView.module.key))}
                      onChange={(event) => updateModule(activeView.module, event.target.checked)}
                    />
                    <span>{activeView.module.label}</span>
                    <small>{activeView.module.key}</small>
                  </label>
                  <span className="muted-text">
                    {(normalizedValue.entities[activeView.module.key] || []).length} of {activeView.module.entities.length} selected
                  </span>
                </div>
                <p className="muted-text">{activeView.module.description}</p>
                <div className="access-module-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={readOnly || Boolean(isModuleDisabled && isModuleDisabled(activeView.module.key))}
                    onClick={() => selectAllEntities(activeView.module)}
                  >
                    Select all entities
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={readOnly || Boolean(isModuleDisabled && isModuleDisabled(activeView.module.key))}
                    onClick={() => clearAllEntities(activeView.module)}
                  >
                    Clear module
                  </button>
                </div>

                {normalizedSearch && !activeView.moduleMatched ? (
                  <p className="muted-text">Showing matched features for your search.</p>
                ) : null}

                <div className="access-entity-list access-entity-list-panel">
                  {activeView.visibleEntities.map((entity) => {
                    const checked = (normalizedValue.entities[activeView.module.key] || []).includes(entity.key);
                    const lockedByLicense = Boolean(isEntityDisabled && isEntityDisabled(activeView.module.key, entity.key));
                    const entityDisabled = readOnly
                      || Boolean(isModuleDisabled && isModuleDisabled(activeView.module.key))
                      || lockedByLicense;
                    return (
                      <label
                        key={entity.key}
                        className={`access-entity-item ${entityDisabled ? "disabled" : ""}`}
                        title={lockedByLicense ? disabledHint : entity.description}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={entityDisabled}
                          onChange={(event) => updateEntity(activeView.module, entity.key, event.target.checked)}
                        />
                        <div>
                          <span>{entity.label}</span>
                          <small>{entity.key}</small>
                        </div>
                      </label>
                    );
                  })}
                  {activeView.visibleEntities.length === 0 ? (
                    <div className="ma-empty-inline">
                      No features match this search in the active module.
                    </div>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="ma-empty-inline">
                Select a module to manage internal features.
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="access-tree-grid">
          {filteredViews.map((view) => {
            const moduleChecked = selectedModules.has(view.module.key);
            const moduleDisabled = readOnly || Boolean(isModuleDisabled && isModuleDisabled(view.module.key));
            const selectedEntities = normalizedValue.entities[view.module.key] || [];
            const selectedCount = selectedEntities.length;
            const totalCount = view.module.entities.length;
            return (
              <section key={view.module.key} className={`access-module-card ${moduleChecked ? "selected" : ""}`}>
                <div className="access-module-head">
                  <label className="access-module-label">
                    <input
                      type="checkbox"
                      checked={moduleChecked}
                      disabled={moduleDisabled}
                      onChange={(event) => updateModule(view.module, event.target.checked)}
                    />
                    <span>{view.module.label}</span>
                    <small>{view.module.key}</small>
                  </label>
                  <span className="muted-text">
                    {selectedCount} of {totalCount} selected
                  </span>
                </div>
                <p className="muted-text">{view.module.description}</p>
                <div className="access-module-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={moduleDisabled || readOnly}
                    onClick={() => selectAllEntities(view.module)}
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={moduleDisabled || readOnly}
                    onClick={() => clearAllEntities(view.module)}
                  >
                    Clear all
                  </button>
                </div>
                <div className="access-entity-list">
                  {view.visibleEntities.map((entity) => {
                    const checked = selectedEntities.includes(entity.key);
                    const lockedByLicense = Boolean(isEntityDisabled && isEntityDisabled(view.module.key, entity.key));
                    const entityDisabled = readOnly || moduleDisabled || lockedByLicense;
                    return (
                      <label key={entity.key} className={`access-entity-item ${entityDisabled ? "disabled" : ""}`} title={lockedByLicense ? disabledHint : entity.description}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={entityDisabled}
                          onChange={(event) => updateEntity(view.module, entity.key, event.target.checked)}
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
          {filteredViews.length === 0 ? (
            <div className="ma-empty-inline access-tree-empty">
              No modules or features match your search.
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
