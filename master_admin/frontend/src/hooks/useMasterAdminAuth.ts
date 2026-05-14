import { useState } from "react";
import { authService } from "../services/authService";

export function useMasterAdminAuth() {
  const [loading, setLoading] = useState(false);
  const login = async (identifier: string, password: string) => {
    setLoading(true);
    try {
      const { data } = await authService.login(identifier, password);
      return data;
    } finally {
      setLoading(false);
    }
  };
  return { login, loading };
}
