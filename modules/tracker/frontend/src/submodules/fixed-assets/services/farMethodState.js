export const FAR_METHOD_KEY = "far_global_depreciation_method";
export const FAR_METHOD_EVENT = "far-method-changed";

export function normalizeFarMethod(value) {
  return String(value || "SLM").toUpperCase() === "WDV" ? "WDV" : "SLM";
}

export function getFarMethod() {
  return normalizeFarMethod(localStorage.getItem(FAR_METHOD_KEY) || "SLM");
}

export function setFarMethod(method) {
  const next = normalizeFarMethod(method);
  localStorage.setItem(FAR_METHOD_KEY, next);
  window.dispatchEvent(new CustomEvent(FAR_METHOD_EVENT, { detail: next }));
  return next;
}

export function subscribeFarMethodChange(callback) {
  const handler = (event) => {
    callback(normalizeFarMethod(event?.detail || getFarMethod()));
  };
  const storageHandler = (event) => {
    if (event.key === FAR_METHOD_KEY) {
      callback(normalizeFarMethod(event.newValue || "SLM"));
    }
  };
  window.addEventListener(FAR_METHOD_EVENT, handler);
  window.addEventListener("storage", storageHandler);
  return () => {
    window.removeEventListener(FAR_METHOD_EVENT, handler);
    window.removeEventListener("storage", storageHandler);
  };
}
