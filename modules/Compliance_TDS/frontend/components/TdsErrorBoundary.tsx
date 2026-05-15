import { Component, type ReactNode } from "react";

type Props = {
  children: ReactNode;
};

type State = {
  hasError: boolean;
  error: Error | null;
};

export default class TdsErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: unknown) {
    console.error("TDS module render crash", { error, errorInfo });
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
        <p className="font-semibold">TDS module encountered an error.</p>
        <p className="mt-1">{this.state.error?.message || "Unexpected UI crash."}</p>
        <button
          onClick={() => {
            this.setState({ hasError: false, error: null });
            window.location.reload();
          }}
          className="mt-3 rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs hover:bg-rose-100"
        >
          Reload Module
        </button>
      </div>
    );
  }
}
