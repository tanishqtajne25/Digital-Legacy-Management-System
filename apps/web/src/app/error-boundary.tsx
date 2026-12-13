import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactElement, type ReactNode } from 'react';
import { Button } from '../components/ui/button.js';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/primitives.js';

interface ErrorBoundaryState {
  readonly hasError: boolean;
}

export class ErrorBoundary extends Component<{ readonly children: ReactNode }, ErrorBoundaryState> {
  public override state: ErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  public override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Deliberately avoid printing sensitive application state to console
  }

  public override render(): ReactNode {
    if (this.state.hasError) {
      return <ErrorFallback onReset={() => this.setState({ hasError: false })} />;
    }
    return this.props.children;
  }
}

function ErrorFallback({ onReset }: { readonly onReset: () => void }): ReactElement {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f6f8fc] p-6">
      <Card className="w-full max-w-md border-red-200">
        <CardHeader>
          <div className="mb-2 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-red-50 text-red-600">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
          <CardTitle>Something went wrong</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-slate-600">
            An unexpected rendering error occurred. Your session remains protected. Reload or return
            to the dashboard.
          </p>
          <div className="flex gap-2">
            <Button onClick={onReset} variant="outline">
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Try Again
            </Button>
            <Button onClick={() => window.location.assign('/dashboard')}>Go to Dashboard</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
