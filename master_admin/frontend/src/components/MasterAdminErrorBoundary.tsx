import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = {
  children: ReactNode;
};

type State = {
  hasError: boolean;
  message: string;
  details: string;
};

export class MasterAdminErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    message: "",
    details: "",
  };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || "Unexpected application error",
      details: "",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Master Admin frontend crashed", error, info);
    this.setState({
      details: info.componentStack || "",
    });
  }

  private handleReload = () => {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="ma-fatal-screen">
        <div className="ma-fatal-card">
          <p className="auth-badge">Master Admin UI Error</p>
          <h1 className="auth-title">Master Admin UI Error</h1>
          <p className="auth-subtitle">
            A runtime error occurred. The real error message is shown below so this does not fail as a blank white page.
          </p>
          <div className="ma-error-banner">
            {this.state.message}
          </div>
          {this.state.details ? (
            <pre className="ma-error-stack">
              {this.state.details}
            </pre>
          ) : null}
          <div className="ma-actions-row">
            <button type="button" className="btn-secondary" onClick={this.handleReload}>
              Reload
            </button>
            <a className="ma-link-btn" href="/master-admin/login">
              Go to Login
            </a>
            <a className="ma-link-btn" href="/master-admin/dashboard">
              Go to Dashboard
            </a>
          </div>
        </div>
      </div>
    );
  }
}
