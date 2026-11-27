import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Errore imprevisto.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Ritmo ErrorBoundary:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="auth-page">
          <div className="auth-card stack-md">
            <h2>Si è verificato un problema</h2>
            <p className="subtitle">
              L&apos;interfaccia ha riscontrato un errore inatteso. I dati già salvati non sono stati modificati.
            </p>
            <div className="callout callout-danger">{this.state.message}</div>
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => window.location.reload()}
            >
              Ricarica Ritmo
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
