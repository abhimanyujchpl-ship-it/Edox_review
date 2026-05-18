export const TRACKER_SELECTED_ENTITY_KEY: string;
export const TRACKER_SELECTED_ENTITY_EVENT: string;

export function getSelectedTrackerEntityId(): string;
export function setSelectedTrackerEntityId(entityId: string): void;
export function subscribeTrackerEntityChange(callback: (entityId: string) => void): () => void;
