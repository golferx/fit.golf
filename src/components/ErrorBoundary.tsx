'use client';
import React from 'react';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export default class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('ErrorBoundary caught:', error, info.componentStack);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
    window.location.href = '/';
  };

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ maxWidth: 600, margin: '80px auto', padding: '0 24px' }}>
          <div className="error-box" style={{ textAlign: 'center' }}>
            <p style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>
              Something went wrong
            </p>
            <p style={{ fontSize: 14, color: '#555', marginBottom: 16 }}>
              An unexpected error occurred. Please start over.
            </p>
            <button
              className="btn btn-primary"
              onClick={this.handleReset}
              style={{ margin: '0 auto' }}
            >
              Start Over
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
