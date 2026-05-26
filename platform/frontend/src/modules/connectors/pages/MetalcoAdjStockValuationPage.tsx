import StockValuationAdjustedPage from "./StockValuationAdjustedPage";

export default function MetalcoAdjStockValuationPage() {
  return (
    <StockValuationAdjustedPage
      title="Metalco Adj. Stock Valuation"
      apiBasePath="/reports/metalco-adj-stock-valuation"
      exportPrefix="metalco_adj_stock_valuation"
      taggingTitle="Tagging Window - Metalco Adj. Stock Valuation"
      preferredCompanyName="metalco"
      defaultDateFrom="2025-04-01"
      defaultDateTo="2026-03-31"
      preferDefaultDateRange
      enableClosingValuationExclusions
      enableGodownValuationScope
      enableDetailDownload
      taggingMode="adj_tally"
      requestTimeoutMs={180000}
      baseMethodColumns={[
        "fifo",
        "weighted_rolling_1m",
        "weighted_rolling_2m",
        "weighted_rolling_3m",
        "weighted_rolling_annual"
      ]}
      adjustedMethodColumns={["fifo"]}
      closingScoreCards={[
        { label: "Closing (Base FIFO Periodic)", method: "fifo" },
        { label: "Closing (Adj FIFO Periodic)", method: "fifo", adjusted: true },
        { label: "Closing (Base WAC Annual)", method: "weighted_rolling_annual" }
      ]}
    />
  );
}
