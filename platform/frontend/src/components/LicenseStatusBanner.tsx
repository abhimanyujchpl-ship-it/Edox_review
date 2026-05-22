import { useMemo } from "react";

import { useAuth } from "../contexts/AuthContext";
import { daysUntilLicenseExpiry, isLicenseReadOnly } from "../lib/permissions";

const reminderDays = new Set([30, 14, 7, 1]);

export default function LicenseStatusBanner() {
  const { user } = useAuth();
  const readOnly = isLicenseReadOnly(user);
  const daysLeft = daysUntilLicenseExpiry(user);

  const reminder = useMemo(() => {
    if (readOnly) return null;
    if (daysLeft === null) return null;
    if (!reminderDays.has(daysLeft)) return null;
    return daysLeft;
  }, [daysLeft, readOnly]);

  if (readOnly) {
    return (
      <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        <strong>License expired. Workspace is read-only.</strong> Contact Master Admin to renew license.
      </div>
    );
  }

  if (reminder !== null) {
    return (
      <div className="mb-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
        License expires in {reminder} day{reminder === 1 ? "" : "s"}. Contact Master Admin to renew on time.
      </div>
    );
  }

  return null;
}
