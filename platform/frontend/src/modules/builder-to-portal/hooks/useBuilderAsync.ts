import { useCallback, useState } from "react";

type AsyncState<T> = {
  loading: boolean;
  error: string | null;
  data: T | null;
};

export function useBuilderAsync<T>() {
  const [state, setState] = useState<AsyncState<T>>({
    loading: false,
    error: null,
    data: null,
  });

  const run = useCallback(async (job: () => Promise<T>) => {
    setState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const result = await job();
      setState({ loading: false, error: null, data: result });
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Request failed";
      setState((prev) => ({ ...prev, loading: false, error: message }));
      throw error;
    }
  }, []);

  return { ...state, run, setData: (data: T | null) => setState((prev) => ({ ...prev, data })) };
}

