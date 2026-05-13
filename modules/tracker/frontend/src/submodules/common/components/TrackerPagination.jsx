function pageWindow(currentPage, totalPages) {
  const pages = [];
  const start = Math.max(1, currentPage - 1);
  const end = Math.min(totalPages, start + 2);
  for (let page = start; page <= end; page += 1) pages.push(page);
  return pages;
}

export default function TrackerPagination({
  currentPage = 1,
  totalPages = 1,
  totalItems = 0,
  pageSize = 10,
  onPageChange
}) {
  const safeTotalPages = Math.max(1, Number(totalPages) || 1);
  const safeCurrentPage = Math.min(Math.max(1, Number(currentPage) || 1), safeTotalPages);
  const start = totalItems ? (safeCurrentPage - 1) * pageSize + 1 : 0;
  const end = totalItems ? Math.min(totalItems, safeCurrentPage * pageSize) : 0;
  const pages = pageWindow(safeCurrentPage, safeTotalPages);

  return (
    <div className="records-pagination">
      <span className="pagination-summary">
        Showing {start}-{end} of {totalItems}
      </span>
      <div className="pagination-controls">
        <button type="button" className="outline-btn page-number-btn" onClick={() => onPageChange?.(Math.max(1, safeCurrentPage - 1))} disabled={safeCurrentPage <= 1}>
          {"Previous"}
        </button>
        {pages.map((page) => (
          <button
            key={page}
            type="button"
            className={`outline-btn page-number-btn ${page === safeCurrentPage ? "is-active" : ""}`}
            onClick={() => onPageChange?.(page)}
          >
            {page}
          </button>
        ))}
        <button type="button" className="outline-btn page-number-btn" onClick={() => onPageChange?.(Math.min(safeTotalPages, safeCurrentPage + 1))} disabled={safeCurrentPage >= safeTotalPages}>
          {"Next"}
        </button>
      </div>
    </div>
  );
}
