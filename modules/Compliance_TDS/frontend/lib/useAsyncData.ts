import { useEffect, useState } from "react";

export function useAsyncData<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState<T | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    loader()
      .then((res) => {
        if (alive) setData(res);
      })
      .catch((err: any) => {
        if (alive) setError(err?.response?.data?.detail || "Failed to load data");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, deps);

  return { loading, error, data, setData };
}
