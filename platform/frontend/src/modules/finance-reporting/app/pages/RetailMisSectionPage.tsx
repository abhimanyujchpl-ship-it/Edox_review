import { BarChart3, Building2, Link2, Store, Warehouse } from "lucide-react";

type RetailMisSection = "Masters" | "MIS Structure" | "Mapping" | "Reports";

type RetailMisSectionPageProps = {
  section: RetailMisSection;
};

const SECTION_DESCRIPTION: Record<RetailMisSection, string> = {
  Masters: "Maintain base masters for stores, branches, and categories before MIS processing.",
  "MIS Structure": "Define how store, branch, and consolidated views roll up in Retail MIS.",
  Mapping: "Map Tally cost center data to MIS dimensions and reporting buckets.",
  Reports: "Consume final Retail MIS outputs across store, branch, and consolidated levels.",
};

const SECTION_FOCUS: Record<RetailMisSection, string[]> = {
  Masters: [
    "Store and branch master setup",
    "GSTN-level branch reference data",
    "Category and hierarchy masters",
  ],
  "MIS Structure": [
    "Store -> branch -> consolidated reporting hierarchy",
    "Category-wise and segment-wise report structure",
    "Stock ageing structure and drill-down design",
  ],
  Mapping: [
    "Cost center to store/branch mapping",
    "Ledger/group mapping into MIS categories",
    "Mapping validations and exception handling",
  ],
  Reports: [
    "Store-level reporting",
    "Consolidated reporting",
    "Branch-level (GSTN) and category-level reporting",
  ],
};

const REPORTING_SCOPE = [
  "Store level reports",
  "Consolidated reports",
  "Branch level reports (GSTN)",
  "Category level reporting",
  "Stock ageing and related reports",
];

export default function RetailMisSectionPage({ section }: RetailMisSectionPageProps) {
  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Retail MIS - {section}</h1>
          <p className="text-xs text-slate-500 mt-1">{SECTION_DESCRIPTION[section]}</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <h2 className="text-sm font-semibold text-slate-800 mb-2">Reference Context</h2>
        <p className="text-xs text-slate-600 leading-5">
          This module is intended for MIS reporting using cost center level data from Tally pulled through connectors.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <div className="flex items-center gap-2 text-slate-700 mb-1.5">
            <Store className="w-4 h-4" />
            <span className="text-xs font-semibold">Store Reporting</span>
          </div>
          <p className="text-xs text-slate-500">Track location-level performance and exceptions.</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <div className="flex items-center gap-2 text-slate-700 mb-1.5">
            <Warehouse className="w-4 h-4" />
            <span className="text-xs font-semibold">Branch and GSTN</span>
          </div>
          <p className="text-xs text-slate-500">Review branch-level books and GSTN-linked views.</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <div className="flex items-center gap-2 text-slate-700 mb-1.5">
            <BarChart3 className="w-4 h-4" />
            <span className="text-xs font-semibold">Consolidated MIS</span>
          </div>
          <p className="text-xs text-slate-500">Roll up store and branch data into consolidated dashboards.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center gap-2 mb-2">
            <Building2 className="w-4 h-4 text-slate-700" />
            <h2 className="text-sm font-semibold text-slate-800">Reporting Scope</h2>
          </div>
          <div className="space-y-1.5">
            {REPORTING_SCOPE.map((item) => (
              <p key={item} className="text-xs text-slate-600">
                - {item}
              </p>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center gap-2 mb-2">
            <Link2 className="w-4 h-4 text-slate-700" />
            <h2 className="text-sm font-semibold text-slate-800">Current Section Focus</h2>
          </div>
          <div className="space-y-1.5">
            {SECTION_FOCUS[section].map((item) => (
              <p key={item} className="text-xs text-slate-600">
                - {item}
              </p>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
