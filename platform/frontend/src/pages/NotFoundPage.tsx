import { Link, useNavigate } from "react-router-dom";
import { Compass, FileQuestion } from "lucide-react";

import AuthShell from "../components/auth/AuthShell";

export default function NotFoundPage() {
  const navigate = useNavigate();

  return (
    <AuthShell
      badge="404"
      title="Page not found"
      description="The requested page does not exist or was moved."
      footer={
        <p className="text-xs text-slate-500 text-center">
          Need to sign in?{" "}
          <Link to="/login" className="font-semibold text-teal-700 hover:text-teal-800">
            Go to login
          </Link>
        </p>
      }
    >
      <div className="rounded-2xl border border-slate-200 bg-slate-50 px-5 py-5 flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-500">
          <FileQuestion className="w-5 h-5" />
        </div>
        <div className="text-sm text-slate-600">
          The route you entered is not available in Edox right now.
        </div>
      </div>

      <button
        onClick={() => navigate("/")}
        className="mt-5 h-10 px-4 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 inline-flex items-center gap-1.5"
      >
        <Compass className="w-4 h-4" />
        Go to Home
      </button>
    </AuthShell>
  );
}

