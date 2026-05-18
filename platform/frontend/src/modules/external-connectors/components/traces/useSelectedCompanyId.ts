import { useEffect, useState } from "react";

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";

function readSelectedCompanyId() {
  return String(window.localStorage.getItem(SELECTED_COMPANY_KEY) || "").trim();
}

export function useSelectedCompanyId() {
  const [entityId, setEntityId] = useState<string>(() => readSelectedCompanyId());

  useEffect(() => {
    const sync = () => setEntityId(readSelectedCompanyId());
    const onSelectedCompanyChange = () => sync();
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key === SELECTED_COMPANY_KEY) {
        sync();
      }
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChange as EventListener);
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChange as EventListener);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", sync);
    };
  }, []);

  return entityId;
}
