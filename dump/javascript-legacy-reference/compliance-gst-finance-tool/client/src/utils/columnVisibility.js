export const buildColumnVisibilityStyles = (columns = [], visibleColumns = []) => {
  if (!columns.length) return {};
  const hiddenIndexes = columns
    .map((col, idx) => (visibleColumns.includes(col.id) ? null : idx + 1))
    .filter((v) => v != null);

  const styles = {};
  hiddenIndexes.forEach((pos) => {
    styles[`& th:nth-of-type(${pos}), & td:nth-of-type(${pos})`] = { display: 'none' };
  });
  return styles;
};

export const getVisibleColumns = (columns = [], visibleColumns = []) =>
  columns.filter((col) => visibleColumns.includes(col.id));

export default buildColumnVisibilityStyles;
