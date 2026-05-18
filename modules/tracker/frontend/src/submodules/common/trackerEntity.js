export const TRACKER_SELECTED_ENTITY_KEY = "tracker_selected_entity_id";
export const TRACKER_SELECTED_ENTITY_EVENT = "tracker-selected-entity-change";

export function getSelectedTrackerEntityId() {
  return String(localStorage.getItem(TRACKER_SELECTED_ENTITY_KEY) || "").trim();
}

export function setSelectedTrackerEntityId(entityId) {
  const normalized = String(entityId || "").trim();
  if (normalized) {
    localStorage.setItem(TRACKER_SELECTED_ENTITY_KEY, normalized);
  } else {
    localStorage.removeItem(TRACKER_SELECTED_ENTITY_KEY);
  }
  window.dispatchEvent(
    new CustomEvent(TRACKER_SELECTED_ENTITY_EVENT, { detail: { entityId: normalized || null } })
  );
}

export function subscribeTrackerEntityChange(callback) {
  const handler = (event) => {
    const detailId = String(event?.detail?.entityId || "").trim();
    callback(detailId || getSelectedTrackerEntityId());
  };
  window.addEventListener(TRACKER_SELECTED_ENTITY_EVENT, handler);
  return () => window.removeEventListener(TRACKER_SELECTED_ENTITY_EVENT, handler);
}
