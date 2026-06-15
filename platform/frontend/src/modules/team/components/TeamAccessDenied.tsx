import { useNavigate } from "react-router-dom";

type TeamAccessDeniedProps = {
  title?: string;
  message?: string;
};

export default function TeamAccessDenied({
  title = "Access denied",
  message = "Your current license or access assignment does not include this TEAM feature.",
}: TeamAccessDeniedProps) {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-bold text-slate-900">{title}</h1>
        <p className="mt-2 text-sm text-slate-600">{message}</p>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button
            onClick={() => navigate("/team", { replace: true })}
            className="h-10 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Back to TEAM
          </button>
          <button
            onClick={() => navigate("/", { replace: true })}
            className="h-10 rounded-xl border border-slate-200 px-4 text-sm font-medium text-slate-600 hover:bg-slate-50"
          >
            Back to modules
          </button>
        </div>
      </div>
    </div>
  );
}
