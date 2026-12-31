import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  apiRequest,
  refreshSessionSingleFlight,
  registerAuthCallbacks,
  setActiveOrgHeader,
  setAuthState,
} from '../lib/apiClient';
import type { SessionResponse, User, UserOrganization } from '../types/api';

interface AuthContextValue {
  user: User | null;
  organizations: UserOrganization[];
  accessToken: string | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<SessionResponse>;
  register: (displayName: string, email: string, password: string) => Promise<SessionResponse>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [organizations, setOrganizations] = useState<UserOrganization[]>([]);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const applySession = useCallback((session: SessionResponse) => {
    setAuthState(session.accessToken, session.csrfToken);
    setAccessToken(session.accessToken);
    setUser(session.user);
    setOrganizations(session.organizations);
  }, []);

  const clearSession = useCallback(() => {
    setAuthState(null, null);
    setActiveOrgHeader(null);
    setAccessToken(null);
    setUser(null);
    setOrganizations([]);
  }, []);

  useEffect(() => {
    registerAuthCallbacks({
      onRefreshed: applySession,
      onExpired: clearSession,
    });

    let mounted = true;
    (async () => {
      const session = await refreshSessionSingleFlight();
      if (mounted) {
        if (session) applySession(session);
        setIsLoading(false);
      }
    })();

    return () => {
      mounted = false;
    };
  }, [applySession, clearSession]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await apiRequest<SessionResponse>('/auth/login', {
        method: 'POST',
        body: { email, password },
        skipOrgHeader: true,
        skipAuthRetry: true,
      });
      applySession(res.data);
      return res.data;
    },
    [applySession],
  );

  const register = useCallback(
    async (displayName: string, email: string, password: string) => {
      const res = await apiRequest<SessionResponse>('/auth/register', {
        method: 'POST',
        body: { displayName, email, password },
        skipOrgHeader: true,
        skipAuthRetry: true,
      });
      applySession(res.data);
      return res.data;
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST', skipOrgHeader: true, skipAuthRetry: true });
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const refreshProfile = useCallback(async () => {
    const res = await apiRequest<{ user: User | null; organizations: UserOrganization[] }>(
      '/auth/me',
      { skipOrgHeader: true },
    );
    if (res.data.user) setUser(res.data.user);
    setOrganizations(res.data.organizations);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        organizations,
        accessToken,
        isLoading,
        login,
        register,
        logout,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
