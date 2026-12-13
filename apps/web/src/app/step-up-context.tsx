import {
  type ReactElement,
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
} from 'react';
import { ApiError } from '../api/client.js';
import { StepUpDialog } from '../components/ui/dialog.js';

interface PendingStepUp {
  readonly actionSummary: string;
  readonly resolve: (verified: boolean) => void;
}

interface StepUpContextValue {
  readonly runWithStepUp: <T>(actionSummary: string, fn: () => Promise<T>) => Promise<T>;
}

const StepUpContext = createContext<StepUpContextValue | null>(null);

export function StepUpProvider({ children }: { readonly children: ReactNode }): ReactElement {
  const [pending, setPending] = useState<PendingStepUp | null>(null);
  const completedRef = useRef(false);

  const requestStepUp = useCallback((actionSummary: string): Promise<boolean> => {
    return new Promise((resolve) => {
      completedRef.current = false;
      setPending({ actionSummary, resolve });
    });
  }, []);

  const runWithStepUp = useCallback(
    async <T,>(actionSummary: string, fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err: unknown) {
        if (err instanceof ApiError && err.isStepUpRequired()) {
          const verified = await requestStepUp(actionSummary);
          if (!verified) {
            throw err;
          }
          return await fn();
        }
        throw err;
      }
    },
    [requestStepUp],
  );

  return (
    <StepUpContext.Provider value={{ runWithStepUp }}>
      {children}
      <StepUpDialog
        open={pending !== null}
        {...(pending ? { actionSummary: pending.actionSummary } : {})}
        onOpenChange={(open) => {
          if (!open && pending && !completedRef.current) {
            pending.resolve(false);
            setPending(null);
          }
        }}
        onVerified={() => {
          completedRef.current = true;
          pending?.resolve(true);
          setPending(null);
        }}
      />
    </StepUpContext.Provider>
  );
}

export function useStepUpAction(): StepUpContextValue {
  const ctx = useContext(StepUpContext);
  if (!ctx) {
    throw new Error('useStepUpAction must be used inside StepUpProvider');
  }
  return ctx;
}
