import { useEffect, useState } from "react";
import { getYears, type IncomeTaxWorkflowType } from "../api/incomeTaxApi";

const DEFAULT_ASSESSMENT_YEARS = [
  "A.Y. 2025-26",
  "A.Y. 2024-25",
  "A.Y. 2023-24",
  "A.Y. 2022-23",
  "A.Y. 2021-22",
  "A.Y. 2020-21",
  "A.Y. 2019-20",
  "A.Y. 2018-19",
  "A.Y. 2017-18",
  "A.Y. 2016-17",
  "A.Y. 2015-16",
  "A.Y. 2014-15",
  "A.Y. 2013-14",
  "A.Y. 2012-13",
  "A.Y. 2011-12",
  "A.Y. 2010-11",
  "A.Y. 2009-10",
];

function normalizeAssessmentYear(value: string) {
  const text = String(value || "").trim().replace(/\s+/g, " ");
  const match = text.match(/(20\d{2})\s*-\s*(\d{2})/);
  if (!match) return text;
  return `A.Y. ${match[1]}-${match[2]}`;
}

function parseAssessmentYearStart(value: string) {
  const match = String(value || "").match(/(20\d{2})\s*-\s*(\d{2})/);
  if (!match) return Number.NEGATIVE_INFINITY;
  return Number(match[1]);
}

function normalizeAssessmentYears(rows: string[]) {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const row of rows) {
    const normalized = normalizeAssessmentYear(row);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    output.push(normalized);
  }
  output.sort((left, right) => parseAssessmentYearStart(right) - parseAssessmentYearStart(left));
  return output;
}

export function useIncomeTaxYears(companyId: string, workflowType: IncomeTaxWorkflowType) {
  const [years, setYears] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!companyId) {
      setYears([]);
      setLoading(false);
      setError("");
      return;
    }
    let active = true;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const data = await getYears(companyId, workflowType);
        if (!active) return;
        const resultYears = normalizeAssessmentYears(Array.isArray(data?.years) ? data.years : []);
        setYears(resultYears.length > 0 ? resultYears : [...DEFAULT_ASSESSMENT_YEARS]);
      } catch (loadError: any) {
        if (!active) return;
        setYears([...DEFAULT_ASSESSMENT_YEARS]);
        setError(loadError?.response?.data?.detail || loadError?.message || "Failed to load assessment years");
      } finally {
        if (!active) return;
        setLoading(false);
      }
    }

    const onSessionUpdated = (event: Event) => {
      const custom = event as CustomEvent<{ workflowType?: string }>;
      const targetWorkflow = String(custom?.detail?.workflowType || "").trim().toLowerCase();
      const currentWorkflow = String(workflowType || "").trim().toLowerCase();
      if (targetWorkflow && targetWorkflow !== currentWorkflow) return;
      void load();
    };

    window.addEventListener("income-tax-session-updated", onSessionUpdated as EventListener);
    void load();
    return () => {
      active = false;
      window.removeEventListener("income-tax-session-updated", onSessionUpdated as EventListener);
    };
  }, [companyId, workflowType]);

  return { years, loading, error };
}
