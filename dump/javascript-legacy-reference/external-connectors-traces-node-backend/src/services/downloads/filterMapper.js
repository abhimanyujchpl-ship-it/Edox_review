// Placeholder service boundary for future queue/background orchestration.
export function mapDownloadsFilters(payload = {}) {
  return {
    mode: payload.mode || "viewAll",
    requestNumber: payload.request_number || undefined,
    fromDate: payload.from_date || undefined,
    toDate: payload.to_date || undefined,
  };
}
