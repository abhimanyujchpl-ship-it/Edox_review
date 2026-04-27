import { useNavigate } from "react-router-dom";
import { FileQuestion } from "lucide-react";

export default function NotFoundPage() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex flex-col items-center justify-center text-center p-6 bg-slate-50">
      <FileQuestion className="w-16 h-16 text-slate-300 mb-4" />
      <h1 className="text-3xl font-bold text-slate-900 mb-2">404</h1>
      <p className="text-sm text-slate-500 mb-6">The page you are looking for does not exist.</p>
      <button
        onClick={() => navigate("/")}
        className="h-9 px-5 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition"
      >
        Go to Dashboard
      </button>
    </div>
  );
}
