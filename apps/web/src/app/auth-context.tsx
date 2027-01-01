import { useQueryClient } from '@tanstack/react-query';
import {
  type ReactElement,
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import {
  type CurrentUserProfile,
  decodeJwtAmr,
  fetchCurrentUser,
  getAccessToken,
  logoutSession,
  setAccessToken,
  setOnUnauthorizedHandler,
  silentRefresh,
} from '../api/client.js';
import { Button } from '../components/ui/button.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog.js';
import { useIdleTimer } from '../lib/use-idle-timer.js';

export interface AuthContextValue {
  readonly user: CurrentUserProfile | null;
  readonly isBootstrapping: boolean;
  readonly isAuthenticated: boolean;
  readonly mfaCompleted: boolean;
  readonly wasLoggedOut: boolean;
  readonly establishSession: (accessToken: string) => Promise<void>;
  readonly refreshProfile: () => Promise<void>;
  readonly logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { readonly children: ReactNode }): ReactElement {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<CurrentUserProfile | null>(null);
  const [hasToken, setHasToken] = useState<boolean>(() => getAccessToken() !== null);
  const [mfaCompleted, setMfaCompleted] = useState(false);
  const [wasLoggedOut, setWasLoggedOut] = useState(false);
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const authGenerationRef = useRef(0);

  const clearClientSession = useCallback((): void => {
    authGenerationRef.current += 1;
    setAccessToken(null);
    setHasToken(false);
    setUser(null);
    setMfaCompleted(false);
    queryClient.clear();
  }, [queryClient]);

  const loadUserFromToken = useCallback(async (token: string): Promise<void> => {
    const gen = authGenerationRef.current + 1;
    authGenerationRef.current = gen;
    setHasToken(true);
    const amr = decodeJwtAmr(token);
    if (!amr.includes('mfa')) {
      setMfaCompleted(false);
      setUser(null);
      return;
    }
    const profile = await fetchCurrentUser();
    if (gen !== authGenerationRef.current || getAccessToken() !== token) {
      return;
    }
    setUser(profile);
    setMfaCompleted(profile.mfaEnabled);
  }, []);

  useEffect(() => {
    setOnUnauthorizedHandler(clearClientSession);
    return () => setOnUnauthorizedHandler(null);
  }, [clearClientSession]);

  useEffect(() => {
    let active = true;
    const bootstrap = async (): Promise<void> => {
      try {
        const token = getAccessToken() ?? (await silentRefresh());
        if (token && active) {
          await loadUserFromToken(token);
        }
      } catch {
        if (active) {
          clearClientSession();
        }
      } finally {
        if (active) {
          setIsBootstrapping(false);
        }
      }
    };
    void bootstrap();
    return () => {
      active = false;
    };
  }, [clearClientSession, loadUserFromToken]);

  const establishSession = useCallback(
    async (token: string): Promise<void> => {
      setWasLoggedOut(false);
      setAccessToken(token);
      await loadUserFromToken(token);
    },
    [loadUserFromToken],
  );

  const refreshProfile = useCallback(async (): Promise<void> => {
    const token = getAccessToken();
    if (token) {
      await loadUserFromToken(token);
    }
  }, [loadUserFromToken]);

  const logout = useCallback(async (): Promise<void> => {
    authGenerationRef.current += 1;
    setWasLoggedOut(true);
    await logoutSession();
    clearClientSession();
  }, [clearClientSession]);

  const isAuthenticated = user !== null || hasToken;

  const idle = useIdleTimer({
    enabled: isAuthenticated && !isBootstrapping,
    onIdle: () => {
      void logout().then(() => {
        toast.info('You were signed out after 15 minutes of inactivity.');
      });
    },
  });

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isBootstrapping,
      isAuthenticated,
      mfaCompleted,
      wasLoggedOut,
      establishSession,
      refreshProfile,
      logout,
    }),
    [
      user,
      isBootstrapping,
      isAuthenticated,
      mfaCompleted,
      wasLoggedOut,
      establishSession,
      refreshProfile,
      logout,
    ],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      <Dialog open={idle.isWarningVisible}>
        <DialogContent aria-describedby="idle-warning-desc">
          <DialogHeader>
            <DialogTitle>Session Expiring Soon</DialogTitle>
            <DialogDescription id="idle-warning-desc">
              For your security, you will be signed out in {idle.secondsRemaining} seconds due to
              inactivity.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => void logout()}>
              Sign Out Now
            </Button>
            <Button onClick={idle.resetTimer}>Stay Signed In</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
