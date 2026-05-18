import { useEffect, useState } from "react";

export const SELECTED_COMPANY_KEY = "selected_company_id";
export const SELECTED_BOOK_KEY = "selected_book_id";
export const SELECTED_COMPANY_EVENT = "selected-company-id-change";
export const SELECTED_BOOK_EVENT = "selected-book-id-change";

function parsePositiveInt(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function getStoredCompanyId(): number | null {
  return parsePositiveInt(localStorage.getItem(SELECTED_COMPANY_KEY));
}

export function getStoredBookId(): number | null {
  return parsePositiveInt(localStorage.getItem(SELECTED_BOOK_KEY));
}

export function useSelectedCompanyId(): number | null {
  const [companyId, setCompanyId] = useState<number | null>(() => getStoredCompanyId());

  useEffect(() => {
    const syncFromStorage = () => setCompanyId(getStoredCompanyId());
    const onSelectedCompanyChange = (event: Event) => {
      const payload = (event as CustomEvent<{ companyId?: number | null }>).detail;
      if (payload && typeof payload.companyId === "number") {
        setCompanyId(payload.companyId);
        return;
      }
      if (payload && payload.companyId === null) {
        setCompanyId(null);
        return;
      }
      syncFromStorage();
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChange as EventListener);
    window.addEventListener("storage", syncFromStorage);
    window.addEventListener("focus", syncFromStorage);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChange as EventListener);
      window.removeEventListener("storage", syncFromStorage);
      window.removeEventListener("focus", syncFromStorage);
    };
  }, []);

  return companyId;
}

export function useSelectedBookId(): number | null {
  const [bookId, setBookId] = useState<number | null>(() => getStoredBookId());

  useEffect(() => {
    const syncFromStorage = () => setBookId(getStoredBookId());
    const onSelectedBookChange = (event: Event) => {
      const payload = (event as CustomEvent<{ bookId?: number | null }>).detail;
      if (payload && typeof payload.bookId === "number") {
        setBookId(payload.bookId);
        return;
      }
      if (payload && payload.bookId === null) {
        setBookId(null);
        return;
      }
      syncFromStorage();
    };
    window.addEventListener(SELECTED_BOOK_EVENT, onSelectedBookChange as EventListener);
    window.addEventListener("storage", syncFromStorage);
    window.addEventListener("focus", syncFromStorage);
    return () => {
      window.removeEventListener(SELECTED_BOOK_EVENT, onSelectedBookChange as EventListener);
      window.removeEventListener("storage", syncFromStorage);
      window.removeEventListener("focus", syncFromStorage);
    };
  }, []);

  return bookId;
}
