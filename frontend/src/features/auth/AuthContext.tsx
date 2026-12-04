/* oxlint-disable react/only-export-components -- provider and its hook form one public boundary */
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { clearWebClientDiagnostics, configureWebClientDiagnostics } from "../../shared/clientDiagnostics";

import * as api from "./api";
import type { Credentials, User } from "./types";

type AuthContextValue = {
  user: User | null;
  loading: boolean;
  startupError: unknown;
  retryStartup: () => void;
  register: (credentials: Credentials) => Promise<void>;
  login: (credentials: Credentials) => Promise<void>;
  loginWithPhone: (phoneNumber: string, code: string) => Promise<void>;
  loginWithGoogle: (credential: string) => Promise<void>;
  refreshCurrentUser?: () => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [startupError, setStartupError] = useState<unknown>(null);
  const [startupAttempt, setStartupAttempt] = useState(0);
  const requestGeneration = useRef(0);

  useEffect(() => {
    const generation = ++requestGeneration.current;
    let active = true;
    setLoading(true);
    setStartupError(null);
    api
      .getCurrentUser()
      .then((currentUser) => {
        if (active && generation === requestGeneration.current) {
          setUser(currentUser);
        }
      })
      .catch((error: unknown) => {
        if (active && generation === requestGeneration.current) {
          setStartupError(error);
        }
      })
      .finally(() => {
        if (active && generation === requestGeneration.current) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [startupAttempt]);

  const diagnosticsAuthenticated = user !== null;
  useEffect(() => {
    configureWebClientDiagnostics(diagnosticsAuthenticated);
    return () => configureWebClientDiagnostics(false);
  }, [user?.id, diagnosticsAuthenticated]);

  const cancelStartupRequest = () => {
    clearWebClientDiagnostics();
    requestGeneration.current += 1;
    setLoading(false);
    setStartupError(null);
  };

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      startupError,
      retryStartup: () => setStartupAttempt((attempt) => attempt + 1),
      register: async (credentials) => {
        cancelStartupRequest();
        setUser(await api.register(credentials));
      },
      login: async (credentials) => {
        cancelStartupRequest();
        setUser(await api.login(credentials));
      },
      loginWithPhone: async (phoneNumber, code) => {
        cancelStartupRequest();
        setUser(await api.verifyPhoneOtp(phoneNumber, code));
      },
      loginWithGoogle: async (credential) => {
        cancelStartupRequest();
        setUser(await api.loginWithGoogle(credential));
      },
      refreshCurrentUser: async () => {
        const generation = requestGeneration.current;
        const currentUser = await api.getCurrentUser();
        if (generation === requestGeneration.current) setUser(currentUser);
      },
      logout: async () => {
        cancelStartupRequest();
        await api.logout();
        setUser(null);
      },
    }),
    [loading, startupError, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (context === null) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return context;
}

export function useAuthIdentity(): string | null {
  return useContext(AuthContext)?.user?.id ?? null;
}


export function useAuthIsAdmin(): boolean {
  return useContext(AuthContext)?.user?.is_admin === true;
}
