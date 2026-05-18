const WORKFLOW_DRAFT_KEY = "builder_to_portal_workflow_draft";

export function saveWorkflowDraft(payload: unknown) {
  localStorage.setItem(WORKFLOW_DRAFT_KEY, JSON.stringify(payload));
}

export function readWorkflowDraft<T>(): T | null {
  const raw = localStorage.getItem(WORKFLOW_DRAFT_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function clearWorkflowDraft() {
  localStorage.removeItem(WORKFLOW_DRAFT_KEY);
}

