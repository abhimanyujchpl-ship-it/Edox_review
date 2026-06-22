import { addDays, differenceInCalendarDays } from "./dateUtils.js";

function round2(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function toNumber(value, fallback = 0) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

export function parseDateLike(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    const date = new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const dmy = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (dmy) {
    const date = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toYmd(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function computeDepreciationEndDate(capitalisationDate, usefulLifeYears) {
  const start = parseDateLike(capitalisationDate);
  const usefulLife = toNumber(usefulLifeYears, 0);
  if (!start || usefulLife <= 0) return "";
  const end = new Date(start);
  end.setFullYear(end.getFullYear() + usefulLife);
  return toYmd(addDays(end, -1));
}

function capBetween(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function computeAssetAccounting(asset, options = {}) {
  const asOfDate = parseDateLike(options.asOfDate) || new Date();
  const cost = toNumber(asset.cost, 0);
  const gst = toNumber(asset.gst, 0);
  const totalInvoiceValue = toNumber(asset.totalValue ?? asset.totalInvoiceValue, cost + gst);
  const gstClaimed = Boolean(asset.gstClaimed ?? asset.gst_claimed ?? false);

  const usefulLife = toNumber(asset.usefulLife, 0);
  const residualRatePercent = capBetween(toNumber(asset.residualRatePercent ?? asset.residual_rate_percent, 5), 0, 100);
  const depreciationMethod = String(
    options.methodOverride || asset.depreciationMethod || asset.depreciation_method || "SLM"
  ).toUpperCase() === "WDV" ? "WDV" : "SLM";

  const depreciableValue = gstClaimed ? cost : totalInvoiceValue;
  const residualValueAmount = round2((depreciableValue * residualRatePercent) / 100);
  const baseForDepreciation = Math.max(0, depreciableValue - residualValueAmount);
  const depreciationRate = usefulLife > 0 ? round2((100 - residualRatePercent) / usefulLife) : 0;

  const capitalisation = parseDateLike(asset.capitalisationDate);
  const depreciationEndDate = computeDepreciationEndDate(capitalisation, usefulLife);
  const depreciationEnd = parseDateLike(depreciationEndDate);

  const isDisposed = String(asset.status || "").toLowerCase() === "disposed";
  const disposalDate = parseDateLike(asset.disposalDate || asset.disposal_date);
  const saleValue = toNumber(asset.saleValue ?? asset.sale_value, 0);

  let effectiveEnd = asOfDate;
  if (depreciationEnd && depreciationEnd < effectiveEnd) effectiveEnd = depreciationEnd;
  if (isDisposed && disposalDate && disposalDate < effectiveEnd) effectiveEnd = disposalDate;

  let accumulatedDepreciation = 0;
  let annualDepreciation = 0;
  if (depreciationMethod === "SLM" && usefulLife > 0 && capitalisation && capitalisation <= effectiveEnd) {
    annualDepreciation = baseForDepreciation / usefulLife;
    const totalLifeDays = Math.max(1, differenceInCalendarDays(addDays(new Date(capitalisation.getFullYear() + usefulLife, capitalisation.getMonth(), capitalisation.getDate()), -1), capitalisation) + 1);
    const elapsedDays = Math.max(0, differenceInCalendarDays(effectiveEnd, capitalisation) + 1);
    accumulatedDepreciation = (baseForDepreciation * Math.min(elapsedDays, totalLifeDays)) / totalLifeDays;
  } else if (depreciationMethod === "WDV") {
    if (capitalisation && capitalisation <= effectiveEnd) {
      const yearlyRate = capBetween(toNumber(asset.depreciationRate ?? depreciationRate, depreciationRate), 0, 100) / 100;
      const lifeEnd = depreciationEnd || effectiveEnd;
      let periodStart = new Date(capitalisation);
      let currentValue = depreciableValue;
      let runningAccumulated = 0;

      while (periodStart <= effectiveEnd && periodStart <= lifeEnd) {
        const periodEndCandidate = addDays(new Date(periodStart.getFullYear() + 1, periodStart.getMonth(), periodStart.getDate()), -1);
        const periodEnd = periodEndCandidate < effectiveEnd ? periodEndCandidate : effectiveEnd;
        const boundedEnd = periodEnd < lifeEnd ? periodEnd : lifeEnd;
        if (boundedEnd < periodStart) break;

        const periodDays = Math.max(1, differenceInCalendarDays(periodEndCandidate, periodStart) + 1);
        const elapsedDays = Math.max(0, differenceInCalendarDays(boundedEnd, periodStart) + 1);
        const fullYearDep = currentValue * yearlyRate;
        const periodDep = round2(fullYearDep * (elapsedDays / periodDays));
        const maxDepForPeriod = Math.max(0, currentValue - residualValueAmount);
        const appliedDep = Math.min(maxDepForPeriod, periodDep);

        runningAccumulated += appliedDep;
        currentValue = Math.max(residualValueAmount, currentValue - appliedDep);
        annualDepreciation = round2(fullYearDep);

        if (currentValue <= residualValueAmount + 0.0001) break;
        periodStart = addDays(boundedEnd, 1);
      }

      accumulatedDepreciation = runningAccumulated;
    }
  }

  const maxAccumulated = Math.max(0, baseForDepreciation);
  accumulatedDepreciation = capBetween(round2(accumulatedDepreciation), 0, maxAccumulated);
  const netValue = round2(Math.max(residualValueAmount, depreciableValue - accumulatedDepreciation));

  let profitOrLossOnSale = 0;
  let disposalResult = "No gain/loss";
  if (isDisposed && disposalDate) {
    profitOrLossOnSale = round2(saleValue - netValue);
    if (profitOrLossOnSale > 0) disposalResult = "Profit";
    else if (profitOrLossOnSale < 0) disposalResult = "Loss";
  }

  return {
    gstClaimed,
    depreciableValue: round2(depreciableValue),
    residualRatePercent: round2(residualRatePercent),
    residualValueAmount: round2(residualValueAmount),
    depreciationMethod,
    depreciationRate,
    annualDepreciation: round2(annualDepreciation),
    accumulatedDepreciation,
    netValue,
    depreciationEndDate,
    disposalDate: disposalDate ? toYmd(disposalDate) : "",
    saleValue: round2(saleValue),
    profitOrLossOnSale: round2(profitOrLossOnSale),
    disposalResult
  };
}

export function enrichAssetAccounting(asset, options = {}) {
  const base = asset && typeof asset === "object" ? asset : {};
  return { ...base, ...computeAssetAccounting(base, options) };
}
