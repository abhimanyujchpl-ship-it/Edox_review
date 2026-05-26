export const MASTER_ADMIN_PAGE_SIZE = 200;

type ListFallbackKey = "data" | "licenses" | "users" | "workspaces";

type PagedList<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
};

const readPositiveNumber = (value: unknown, fallback: number) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
};

export const normalizeList = <T,>(data: unknown, fallbackKeys: ListFallbackKey[] = []): T[] => {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object") {
    const payload = data as Record<string, unknown>;
    if (Array.isArray(payload.items)) return payload.items as T[];
    for (const key of fallbackKeys) {
      if (Array.isArray(payload[key])) return payload[key] as T[];
    }
  }
  return [];
};

export const normalizePagedList = <T,>(data: unknown, fallbackKeys: ListFallbackKey[] = []): PagedList<T> => {
  const items = normalizeList<T>(data, fallbackKeys);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { items, total: items.length, page: 1, pageSize: items.length || MASTER_ADMIN_PAGE_SIZE };
  }

  const payload = data as Record<string, unknown>;
  const pageSize = readPositiveNumber(payload.page_size, items.length || MASTER_ADMIN_PAGE_SIZE);
  return {
    items,
    total: readPositiveNumber(payload.total, items.length),
    page: readPositiveNumber(payload.page, 1),
    pageSize,
  };
};

export const fetchAllPaged = async <T,>(
  loadPage: (page: number, pageSize: number) => Promise<unknown>,
  fallbackKeys: ListFallbackKey[] = [],
  pageSize = MASTER_ADMIN_PAGE_SIZE,
): Promise<T[]> => {
  const firstPage = normalizePagedList<T>(await loadPage(1, pageSize), fallbackKeys);
  const items = [...firstPage.items];
  const totalPages = Math.ceil(firstPage.total / firstPage.pageSize);

  for (let page = 2; page <= totalPages; page += 1) {
    const nextPage = normalizePagedList<T>(await loadPage(page, pageSize), fallbackKeys);
    if (!nextPage.items.length) break;
    items.push(...nextPage.items);
  }

  return items;
};
