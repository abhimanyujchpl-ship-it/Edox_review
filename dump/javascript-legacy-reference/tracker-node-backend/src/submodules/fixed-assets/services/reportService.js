import { enrichAssetAccounting, parseDateLike } from "./assetAccountingService.js";

function round2(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function matchesMonthYear(dateValue, month, year) {
  const date = parseDateLike(dateValue);
  if (!date) return false;
  return date.getMonth() + 1 === month && date.getFullYear() === year;
}

export function generateMonthlyFAR(month, year, assets) {
  if (!Array.isArray(assets)) return [];
  const asOfDate = new Date(year, month - 1, 1);
  const lastDate = new Date(year, month, 0);

  return assets.map((asset) => {
    const enriched = enrichAssetAccounting(asset, { asOfDate: lastDate });
    const additionsDuringMonth = matchesMonthYear(enriched.capitalisationDate, month, year)
      ? round2(enriched.depreciableValue)
      : 0;
    const deductionsDuringMonth = matchesMonthYear(enriched.disposalDate, month, year)
      ? round2(enriched.saleValue)
      : 0;
    const openingGrossBlock = round2(enriched.depreciableValue);
    const closingGrossBlock = round2(openingGrossBlock + additionsDuringMonth - deductionsDuringMonth);
    const closingAccumulatedDepreciation = round2(enriched.accumulatedDepreciation);
    const openingAccumulatedDepreciation = round2(
      Math.max(0, closingAccumulatedDepreciation - (enriched.annualDepreciation / 12))
    );
    const depreciationDuringMonth = round2(closingAccumulatedDepreciation - openingAccumulatedDepreciation);

    return {
      assetNo: enriched.assetNo || "",
      assetCode: enriched.assetCode || "",
      description: enriched.description || "",
      category: enriched.category || "",
      subCategory: enriched.subCategory || "",
      location: enriched.location || "",
      openingGrossBlock,
      additionsDuringMonth,
      deductionsDuringMonth,
      closingGrossBlock,
      openingAccumulatedDepreciation,
      depreciationDuringMonth,
      closingAccumulatedDepreciation,
      netCarryingValue: round2(enriched.netValue),
      status: enriched.status || "Active"
    };
  });
}

export function generateScheduleIIIReport(assets) {
  if (!Array.isArray(assets)) return [];
  const grouped = new Map();
  assets.forEach((asset) => {
    const enriched = enrichAssetAccounting(asset);
    const scheduleIIIName = String(enriched.scheduleIIIName || enriched.category || "Uncategorized").trim() || "Uncategorized";
    const category = String(enriched.category || "Uncategorized").trim() || "Uncategorized";
    const key = `${scheduleIIIName}::${category}`;
    const existing = grouped.get(key) || {
      scheduleIIIName,
      category,
      openingGrossBlock: 0,
      additions: 0,
      deductions: 0,
      closingGrossBlock: 0,
      openingAccumulatedDepreciation: 0,
      depreciation: 0,
      closingAccumulatedDepreciation: 0,
      netCarryingValue: 0
    };
    const gross = round2(enriched.depreciableValue);
    existing.openingGrossBlock = round2(existing.openingGrossBlock + gross);
    existing.additions = round2(existing.additions + 0);
    existing.deductions = round2(existing.deductions + (enriched.status === "Disposed" ? enriched.saleValue : 0));
    existing.closingGrossBlock = round2(existing.closingGrossBlock + gross);
    existing.openingAccumulatedDepreciation = round2(existing.openingAccumulatedDepreciation + enriched.accumulatedDepreciation);
    existing.depreciation = round2(existing.depreciation + (enriched.annualDepreciation / 12));
    existing.closingAccumulatedDepreciation = round2(existing.closingAccumulatedDepreciation + enriched.accumulatedDepreciation);
    existing.netCarryingValue = round2(existing.netCarryingValue + enriched.netValue);
    grouped.set(key, existing);
  });
  return Array.from(grouped.values()).sort((a, b) => a.scheduleIIIName.localeCompare(b.scheduleIIIName) || a.category.localeCompare(b.category));
}
