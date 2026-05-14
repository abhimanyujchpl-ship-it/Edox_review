import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export function ProtectedRoute() {
  const { token } = useAuth();
  if (!token) return <Navigate to="/master-admin/login" replace />;
  return <Outlet />;
}
