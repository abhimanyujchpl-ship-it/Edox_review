import { Navigate, Outlet, useRoutes, type RouteObject } from "react-router-dom";

import PayRollLayout from "./PayRollLayout";
import { usePayRollAccess } from "./context/PayRollAccessContext";
import { usePayRollEntity } from "./context/PayRollEntityContext";
import { canAccessPayrollPath } from "./payrollAccess";
import { PAYROLL_MODULE_BASE_PATH, PAYROLL_ROUTE_META } from "./payrollNavConfig";
import PayrollMainContent from "./components/PayrollMainContent";
import PayrollPlaceholderPage from "./components/PayrollPlaceholderPage";
import PayrollMasterSetupPage from "./components/master-setup/PayrollMasterSetupPage";
import PayrollOperationPage from "./components/operations/PayrollOperationPage";
import PayrollSalaryAdvicePage from "./components/operations/PayrollSalaryAdvicePage";
import PayrollNotificationsPage from "./components/output/PayrollNotificationsPage";
import PayrollPayoutControlPage from "./components/output/PayrollPayoutControlPage";
import PayrollReportPage from "./components/output/PayrollReportPage";
import PayrollTicketsPage from "./components/output/PayrollTicketsPage";
import { PAYROLL_MASTER_SETUP_PAGE_CONFIGS } from "./masterSetupConfig";
import { PAYROLL_OPERATION_PAGE_CONFIGS } from "./payrollOperationsConfig";
import Dashboard from "./pages/Dashboard";
import OnboardingAssistant from "./pages/OnboardingAssistant";
import CompanyDetails from "./pages/business-settings/CompanyDetails";
import PayoutDate from "./pages/business-settings/PayoutDate";
import SalaryStructure from "./pages/business-settings/SalaryStructure";

function toRelativePath(path: string): string {
  return path.replace(/^\/module\/payroll\/?/, "");
}

function PayrollMainContentOutlet() {
  return (
    <PayrollMainContent>
      <Outlet />
    </PayrollMainContent>
  );
}

function PayrollAccessDeniedPage() {
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
      <p className="text-sm font-semibold text-amber-900">You do not have access to this payroll section.</p>
      <p className="mt-1 text-xs text-amber-700">Please contact Payroll Admin if you need access to this Payroll page.</p>
    </section>
  );
}

function PayrollRouteGuard({ path, children }: { path: string; children: JSX.Element }) {
  const { selectedEntityId, loading: entityLoading } = usePayRollEntity();
  const { access, loading, error } = usePayRollAccess();

  if (entityLoading) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <p className="text-sm text-slate-600">Checking Payroll access...</p>
      </section>
    );
  }
  if (!selectedEntityId) return children;
  if (loading) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <p className="text-sm text-slate-600">Checking Payroll access...</p>
      </section>
    );
  }
  if (error || !canAccessPayrollPath(path, access)) return <PayrollAccessDeniedPage />;
  return children;
}

function guarded(path: string, element: JSX.Element) {
  return <PayrollRouteGuard path={path}>{element}</PayrollRouteGuard>;
}

const dedicatedPaths = new Set<string>([
  "/module/payroll/dashboard",
  "/module/payroll/onboarding-assistant",
  "/module/payroll/business-settings/company-details",
  "/module/payroll/business-settings/payout-date",
  "/module/payroll/business-settings/salary-structure",
  "/module/payroll/business-settings/generate-salary-advice",
  "/module/payroll/attendance-management/generate-salary-advice",
  "/module/payroll/payouts/payouts",
  "/module/payroll/broadcast/notification",
  "/module/payroll/help-support/tickets",
  ...PAYROLL_MASTER_SETUP_PAGE_CONFIGS.map((config) => config.routePath),
  ...PAYROLL_OPERATION_PAGE_CONFIGS.map((config) => config.routePath),
  ...PAYROLL_ROUTE_META.filter((item) => item.primaryId === "reports").map((item) => item.path),
]);

const masterSetupRoutes: RouteObject[] = PAYROLL_MASTER_SETUP_PAGE_CONFIGS.map((config) => ({
  path: toRelativePath(config.routePath),
  element: guarded(config.routePath, <PayrollMasterSetupPage config={config} />),
}));

const operationRoutes: RouteObject[] = PAYROLL_OPERATION_PAGE_CONFIGS.map((config) => ({
  path: toRelativePath(config.routePath),
  element: guarded(config.routePath, <PayrollOperationPage config={config} />),
}));

const reportRoutes: RouteObject[] = PAYROLL_ROUTE_META
  .filter((item) => item.primaryId === "reports")
  .map((item) => ({
    path: toRelativePath(item.path),
    element: guarded(item.path, <PayrollReportPage meta={item} />),
  }));

const placeholderRoutes: RouteObject[] = PAYROLL_ROUTE_META
  .filter((item) => !dedicatedPaths.has(item.path))
  .map((item) => ({
    path: toRelativePath(item.path),
    element: guarded(item.path, (
      <PayrollPlaceholderPage
        title={item.title}
        groupLabel={item.groupLabel}
        description={item.description}
        breadcrumb={item.breadcrumb}
      />
    )),
  }));

const payrollRoutes: RouteObject[] = [
  {
    element: <PayRollLayout />,
    children: [
      {
        element: <PayrollMainContentOutlet />,
        children: [
          { index: true, element: <Navigate to="dashboard" replace /> },
          { path: toRelativePath(`${PAYROLL_MODULE_BASE_PATH}/dashboard`), element: guarded(`${PAYROLL_MODULE_BASE_PATH}/dashboard`, <Dashboard />) },
          { path: toRelativePath(`${PAYROLL_MODULE_BASE_PATH}/onboarding-assistant`), element: guarded(`${PAYROLL_MODULE_BASE_PATH}/onboarding-assistant`, <OnboardingAssistant />) },
          { path: toRelativePath(`${PAYROLL_MODULE_BASE_PATH}/business-settings/company-details`), element: guarded(`${PAYROLL_MODULE_BASE_PATH}/business-settings/company-details`, <CompanyDetails />) },
          { path: toRelativePath(`${PAYROLL_MODULE_BASE_PATH}/business-settings/payout-date`), element: guarded(`${PAYROLL_MODULE_BASE_PATH}/business-settings/payout-date`, <PayoutDate />) },
          { path: toRelativePath(`${PAYROLL_MODULE_BASE_PATH}/business-settings/salary-structure`), element: guarded(`${PAYROLL_MODULE_BASE_PATH}/business-settings/salary-structure`, <SalaryStructure />) },
          { path: toRelativePath(`${PAYROLL_MODULE_BASE_PATH}/business-settings/generate-salary-advice`), element: guarded(`${PAYROLL_MODULE_BASE_PATH}/business-settings/generate-salary-advice`, <PayrollSalaryAdvicePage />) },
          { path: toRelativePath(`${PAYROLL_MODULE_BASE_PATH}/attendance-management/generate-salary-advice`), element: <Navigate to={`${PAYROLL_MODULE_BASE_PATH}/business-settings/generate-salary-advice`} replace /> },
          { path: toRelativePath(`${PAYROLL_MODULE_BASE_PATH}/payouts/payouts`), element: guarded(`${PAYROLL_MODULE_BASE_PATH}/payouts/payouts`, <PayrollPayoutControlPage />) },
          { path: toRelativePath(`${PAYROLL_MODULE_BASE_PATH}/broadcast/notification`), element: guarded(`${PAYROLL_MODULE_BASE_PATH}/broadcast/notification`, <PayrollNotificationsPage />) },
          { path: toRelativePath(`${PAYROLL_MODULE_BASE_PATH}/help-support/tickets`), element: guarded(`${PAYROLL_MODULE_BASE_PATH}/help-support/tickets`, <PayrollTicketsPage />) },
          ...masterSetupRoutes,
          ...operationRoutes,
          ...reportRoutes,
          ...placeholderRoutes,
          { path: "*", element: <Navigate to="dashboard" replace /> },
        ],
      },
    ],
  },
];

export default function PayrollRoutes() {
  return useRoutes(payrollRoutes);
}
