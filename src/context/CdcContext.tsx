import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiBaseUrl, cdcApi, setAuthToken } from '../services/api';
import type {
  ActivityEntry,
  AuthContextState,
  DashboardOverview,
  RbacPermission,
  RbacRole,
  ReplicationStatusResponse,
} from '../types/cdc';

const DEFAULT_AUTH: AuthContextState = {
  authenticated: false,
  userId: null,
  email: 'viewer-guest@cdc.local',
  displayName: 'Read-Only Viewer',
  role: 'Viewer',
  permissions: ['telemetry:read', 'replica:read'],
};

interface CdcContextValue {
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  environment: string;
  setEnvironment: (env: string) => Promise<void>;
  overview: DashboardOverview | null;
  replication: ReplicationStatusResponse | null;
  activity: ActivityEntry[];
  sseConnected: boolean;
  loading: boolean;
  refreshAll: () => Promise<void>;
  auth: AuthContextState;
  bootstrapRequired: boolean;
  roleMatrix: Record<RbacRole, RbacPermission[]> | null;
  rbacModalOpen: boolean;
  setRbacModalOpen: (open: boolean) => void;
  hasPermission: (perm: RbacPermission) => boolean;
  bootstrapAdmin: (payload: { email: string; displayName: string; password: string }) => Promise<void>;
  login: (payload: { email: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
}

const CdcContext = createContext<CdcContextValue | undefined>(undefined);

export function CdcProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [environment, setEnvState] = useState<string>('local-dual-db');
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [replication, setReplication] = useState<ReplicationStatusResponse | null>(null);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [loading, setLoading] = useState(true);

  const [auth, setAuth] = useState<AuthContextState>(DEFAULT_AUTH);
  const [bootstrapRequired, setBootstrapRequired] = useState(false);
  const [roleMatrix, setRoleMatrix] = useState<Record<RbacRole, RbacPermission[]> | null>(null);
  const [rbacModalOpen, setRbacModalOpen] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const session = await cdcApi.rbac.getSession();
      setAuth(session.auth);
      setBootstrapRequired(session.bootstrapRequired);
      setRoleMatrix(session.roleMatrix);
    } catch {
      // ignore transient
    }
  }, []);

  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  const sseDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshAll = useCallback(async () => {
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }
    const run = (async () => {
      try {
        const [ov, rep, act, settings, session] = await Promise.all([
          cdcApi.getOverview(),
          cdcApi.getReplicationStatus(),
          cdcApi.getActivity(30),
          cdcApi.getSettings(),
          cdcApi.rbac.getSession(),
        ]);
        setOverview(ov);
        setReplication(rep);
        setActivity(act);
        setEnvState(settings.environment);
        setAuth(session.auth);
        setBootstrapRequired(session.bootstrapRequired);
        setRoleMatrix(session.roleMatrix);
      } catch {
        // Keep previous snapshot on transient polling failure
      } finally {
        setLoading(false);
        refreshInFlightRef.current = null;
      }
    })();
    refreshInFlightRef.current = run;
    return run;
  }, []);

  const setEnvironment = useCallback(
    async (env: string) => {
      await cdcApi.updateSettings({ environment: env });
      setEnvState(env);
      await refreshAll();
    },
    [refreshAll]
  );

  const bootstrapAdmin = useCallback(
    async (payload: { email: string; displayName: string; password: string }) => {
      const res = await cdcApi.rbac.bootstrap(payload);
      setAuthToken(res.token);
      setBootstrapRequired(false);
      setAuth({
        authenticated: true,
        userId: res.user.id,
        email: res.user.email,
        displayName: res.user.display_name,
        role: res.user.role,
        permissions: res.permissions,
      });
      setRbacModalOpen(false);
      await refreshAll();
    },
    [refreshAll]
  );

  const login = useCallback(
    async (payload: { email: string; password: string }) => {
      const res = await cdcApi.rbac.login(payload);
      setAuthToken(res.token);
      setAuth({
        authenticated: true,
        userId: res.user.id,
        email: res.user.email,
        displayName: res.user.display_name,
        role: res.user.role,
        permissions: res.permissions,
      });
      setRbacModalOpen(false);
      await refreshAll();
    },
    [refreshAll]
  );

  const logout = useCallback(async () => {
    try {
      await cdcApi.rbac.logout();
    } catch {
      // ignore
    }
    setAuthToken(null);
    setAuth(DEFAULT_AUTH);
    await refreshSession();
  }, [refreshSession]);

  const hasPermission = useCallback(
    (perm: RbacPermission) => auth.permissions.includes(perm),
    [auth.permissions]
  );

  useEffect(() => {
    void refreshAll();
    const timer = setInterval(() => {
      void refreshAll();
    }, 3000);

    let initialSseHandled = false;
    const es = new EventSource(`${apiBaseUrl}/stream`);
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.addEventListener('state', () => {
      setSseConnected(true);
      if (!initialSseHandled) {
        initialSseHandled = true;
        return;
      }
      if (sseDebounceRef.current) clearTimeout(sseDebounceRef.current);
      sseDebounceRef.current = setTimeout(() => {
        void refreshAll();
      }, 250);
    });
    es.addEventListener('activity', () => {
      void cdcApi.getActivity(30).then(setActivity).catch(() => {});
    });

    return () => {
      clearInterval(timer);
      if (sseDebounceRef.current) clearTimeout(sseDebounceRef.current);
      es.close();
    };
  }, [refreshAll]);

  return (
    <CdcContext.Provider
      value={{
        theme,
        toggleTheme,
        environment,
        setEnvironment,
        overview,
        replication,
        activity,
        sseConnected,
        loading,
        refreshAll,
        auth,
        bootstrapRequired,
        roleMatrix,
        rbacModalOpen,
        setRbacModalOpen,
        hasPermission,
        bootstrapAdmin,
        login,
        logout,
      }}
    >
      {children}
    </CdcContext.Provider>
  );
}

export function useCdc() {
  const ctx = useContext(CdcContext);
  if (!ctx) throw new Error('useCdc must be used within CdcProvider');
  return ctx;
}
