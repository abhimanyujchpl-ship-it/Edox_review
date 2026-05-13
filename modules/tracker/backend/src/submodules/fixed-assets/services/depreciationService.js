import { addDays, differenceInCalendarDays } from "./dateUtils.js";
import { computeAssetAccounting, enrichAssetAccounting, parseDateLike } from "./assetAccountingService.js";

function round2(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function toFinancialYearLabel(startYear) {
  const end = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${end}`;
}

function getFyStartYear(dateValue) {
  const date = parseDateLike(dateValue) || new Date();
  const year = date.getFullYear();
  const month = date.getMonth();
  return month >= 3 ? year : year - 1;
}

export function generateDepreciationSchedule(asset) {
  const enriched = enrichAssetAccounting(asset);
  const capitalisationDate = parseDateLike(enriched.capitalisationDate);
  const endDate = parseDateLike(enriched.depreciationEndDate);
  if (!capitalisationDate || !endDate) return [];

  const base = Math.max(0, Number(enriched.depreciableValue || 0) - Number(enriched.residualValueAmount || 0));
  if (base <= 0) return [];

  const totalLifeDays = Math.max(1, differenceInCalendarDays(endDate, capitalisationDate) + 1);
  const dailyDep = base / totalLifeDays;
  const fyStartYear = getFyStartYear(capitalisationDate);

  let runningAccumulated = 0;
  let opening = Number(enriched.depreciableValue || 0);
  const rows = [];

  for (let yearOffset = 0; yearOffset <= Number(enriched.usefulLife || 0) + 1; yearOffset += 1) {
    const fyStart = new Date(fyStartYear + yearOffset, 3, 1);
    const fyEnd = addDays(new Date(fyStartYear + yearOffset + 1, 3, 1), -1);
    const sliceStart = capitalisationDate > fyStart ? capitalisationDate : fyStart;
    const sliceEnd = endDate < fyEnd ? endDate : fyEnd;
    if (sliceEnd < sliceStart) continue;

    const days = differenceInCalendarDays(sliceEnd, sliceStart) + 1;
    const yearlyDep = enriched.depreciationMethod === "SLM"
      ? Math.min(base - runningAccumulated, dailyDep * days)
      : Math.min(
        Math.max(0, opening - Number(enriched.residualValueAmount || 0)),
        opening * (Number(enriched.depreciationRate || 0) / 100) * (days / 365)
      );
    runningAccumulated += yearlyDep;
    const closing = Math.max(Number(enriched.residualValueAmount || 0), opening - yearlyDep);

    rows.push({
      assetNo: enriched.assetNo || "",
      assetCode: enriched.assetCode || "",
      description: enriched.description || "",
      category: enriched.category || "",
      subCategory: enriched.subCategory || "",
      financialYear: toFinancialYearLabel(fyStartYear + yearOffset),
      openingValue: round2(opening),
      depreciationAmount: round2(yearlyDep),
      accumulatedDepreciation: round2(runningAccumulated),
      closingValue: round2(closing),
      status: enriched.status || "Active",
      depreciationMethod: enriched.depreciationMethod
    });

    opening = closing;
    if (runningAccumulated >= base - 0.0001) break;
  }
  return rows;
}

export function generateAllDepreciationSchedules(assets) {
  if (!Array.isArray(assets)) return [];
  return assets.flatMap((asset) => generateDepreciationSchedule(asset));
}

export { computeAssetAccounting };
