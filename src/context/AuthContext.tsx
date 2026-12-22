import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AuthSession, EnvironmentMode, ServiceResult, UserRole } from '../types/booking';
import {
  getActiveEnvironment,
  getActiveSession,
  isAuthorizedActiveSession,
  isDeploymentLockedOnClient,
  signOut as serviceSignOut,
  switchSimulationEnvironment,
  syncAuthenticatedAdminSession,
  syncAuthenticatedSupabaseTenantProfile,
} from '../services/platformService';
import { disconnectGoogleWorkspaceAccount } from '../services/googleWorkspaceService';
import {
  adminLoginViaServer,
  bootstrapSuperAdminOnServer,
  changeAdminPasswordOnServer,
  changeTenantPasswordOnServer,
  fetchBookingsBootstrap,
  getInMemoryApiToken,
  setInMemoryApiToken,
  tenantLoginViaServer,
  validateSessionOnServer,
} from '../services/emailClientService';

export interface LoginResult extends ServiceResult<AuthSession> {
  needsEmailVerification?: boolean;
  verificationEmail?: string;
  setupRequired?: boolean;
  designatedEmail?: string;
  requiresPasswordChange?: boolean;
}

interface AuthContextValue {
  session: AuthSession | null;
  environment: EnvironmentMode;
  deploymentLocked: boolean;
  isValidatingSession: boolean;
  login: (role: UserRole, identifier: string, password: string) => Promise<LoginResult>;
  claimInitialSuperAdmin: (email: string, newPassword: string) => Promise<LoginResult>;
  completeAdminPasswordChange: (
    currentPassword: string,
    newPassword: string
  ) => Promise<LoginResult>;
  completeTenantPasswordChange: (
    currentPassword: string,
    newPassword: string
  ) => Promise<LoginResult>;
  logout: () => void;
  setEnvironmentMode: (targetEnv: EnvironmentMode) => ServiceResult<EnvironmentMode>;
  refreshWorkspace: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => {
    const active = getActiveSession();
    const token = getInMemoryApiToken();
    // Never trust localStorage alone across a page reload without an in-memory signed Bearer token.
    if (active && token && isAuthorizedActiveSession(active)) {
      return active;
    }
    if (active) {
      serviceSignOut();
    }
    return null;
  });
  const [environment, setEnvironment] = useState<EnvironmentMode>(() => getActiveEnvironment());
  const [deploymentLocked, setDeploymentLocked] = useState<boolean>(() => isDeploymentLockedOnClient());
  const [isValidatingSession, setIsValidatingSession] = useState<boolean>(false);

  const refreshWorkspace = useCallback(async () => {
    const token = getInMemoryApiToken();
    if (!token) return;
    await fetchBookingsBootstrap(getActiveEnvironment());
  }, []);

  useEffect(() => {
    let mounted = true;
    const token = getInMemoryApiToken();
    const active = getActiveSession();

    if (!active || !token) {
      if (active) {
        serviceSignOut();
      }
      setInMemoryApiToken(null);
      setSession(null);
      return;
    }

    setIsValidatingSession(true);
    void validateSessionOnServer()
      .then(async (res) => {
        if (!mounted) return;
        if (!res.ok || !res.session) {
          // Only clear session on explicit auth rejections (401/403).
          // Keep the stored session during aborted fetches (rapid reloads) or transient 5xx/network errors.
          const isExplicitAuthRejection = res.statusCode === 401 || res.statusCode === 403;
          if (isExplicitAuthRejection) {
            serviceSignOut();
            setInMemoryApiToken(null);
            setSession(null);
          }
          return;
        }
        if (res.deploymentLocked) {
          setDeploymentLocked(true);
        }
        if (res.session.role === 'admin' && res.adminProfile) {
          syncAuthenticatedAdminSession(res.adminProfile, res.session);
        } else if (res.session.role === 'tenant' && res.tenantProfile) {
          const synced = syncAuthenticatedSupabaseTenantProfile(res.tenantProfile, res.session);
          if (!synced.ok) {
            serviceSignOut();
            setInMemoryApiToken(null);
            setSession(null);
            return;
          }
        }
        setSession(res.session);
        setEnvironment(res.session.environment);
        await fetchBookingsBootstrap(res.session.environment);
      })
      .finally(() => {
        if (mounted) {
          setIsValidatingSession(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const syncAuth = () => {
      const active = getActiveSession();
      const token = getInMemoryApiToken();
      if (active && (!token || !isAuthorizedActiveSession(active))) {
        serviceSignOut();
        setInMemoryApiToken(null);
        setSession(null);
      }
    };
    window.addEventListener('aic-raise-db-updated', syncAuth);
    window.addEventListener('storage', syncAuth);
    return () => {
      window.removeEventListener('aic-raise-db-updated', syncAuth);
      window.removeEventListener('storage', syncAuth);
    };
  }, []);

  const login = useCallback(
    async (role: UserRole, identifier: string, password: string): Promise<LoginResult> => {
      if (!identifier.trim() || !password) {
        return {
          ok: false,
          error:
            role === 'admin'
              ? 'Enter your Super Admin email and password.'
              : 'Enter both your company email (or username) and password.',
        };
      }

      const currentEnv = getActiveEnvironment();
      const isDeploymentLocked = isDeploymentLockedOnClient() || currentEnv === 'DEPLOYMENT';

      if (role === 'admin') {
        const adminRes = await adminLoginViaServer({
          identifier,
          password,
          environment: currentEnv,
        });

        if (!adminRes.ok || !adminRes.session || !adminRes.adminProfile) {
          return {
            ok: false,
            error: adminRes.error ?? 'Invalid administrator credentials.',
            setupRequired: adminRes.setupRequired,
            designatedEmail: adminRes.designatedEmail,
          };
        }

        const synced = syncAuthenticatedAdminSession(
          adminRes.adminProfile,
          adminRes.session,
          'AUTH_SIGN_IN'
        );
        if (synced.ok && synced.data) {
          setSession(synced.data);
          setEnvironment(synced.data.environment);
          void fetchBookingsBootstrap(synced.data.environment);
          return {
            ...synced,
            requiresPasswordChange: Boolean(adminRes.requiresPasswordChange),
          };
        }
        return synced;
      }

      const remoteRes = await tenantLoginViaServer({
        identifier,
        password,
        environment: currentEnv,
      });

      if (remoteRes.ok && remoteRes.session && remoteRes.tenantProfile) {
        const synced = syncAuthenticatedSupabaseTenantProfile(
          remoteRes.tenantProfile,
          remoteRes.session
        );
        if (synced.ok && synced.data) {
          setSession(synced.data);
          setEnvironment(synced.data.environment);
          if (!remoteRes.requiresPasswordChange && !synced.data.mustChangePassword) {
            void fetchBookingsBootstrap(synced.data.environment);
          }
          return {
            ...synced,
            requiresPasswordChange: Boolean(
              remoteRes.requiresPasswordChange ?? synced.data.mustChangePassword
            ),
          };
        }
        return synced;
      }

      return {
        ok: false,
        error:
          remoteRes.error ??
          (isDeploymentLocked
            ? 'Invalid startup credentials or unauthorized account.'
            : 'Unable to sign in.'),
      };
    },
    []
  );

  const claimInitialSuperAdmin = useCallback(
    async (email: string, newPassword: string): Promise<LoginResult> => {
      const currentEnv = getActiveEnvironment();
      const res = await bootstrapSuperAdminOnServer({
        email,
        newPassword,
        environment: currentEnv,
      });
      if (!res.ok || !res.session || !res.adminProfile) {
        return { ok: false, error: res.error ?? 'Unable to initialize Super Admin account.' };
      }
      const synced = syncAuthenticatedAdminSession(res.adminProfile, res.session, 'AUTH_SIGN_IN');
      if (synced.ok && synced.data) {
        setSession(synced.data);
        setEnvironment(synced.data.environment);
        void fetchBookingsBootstrap(synced.data.environment);
      }
      return synced;
    },
    []
  );

  const completeAdminPasswordChange = useCallback(
    async (currentPassword: string, newPassword: string): Promise<LoginResult> => {
      const currentEnv = getActiveEnvironment();
      const res = await changeAdminPasswordOnServer({
        currentPassword,
        newPassword,
        environment: currentEnv,
      });
      if (!res.ok || !res.session || !res.adminProfile) {
        return { ok: false, error: res.error ?? 'Unable to change Super Admin password.' };
      }
      const synced = syncAuthenticatedAdminSession(
        res.adminProfile,
        res.session,
        'ADMIN_PASSWORD_CHANGED'
      );
      if (synced.ok && synced.data) {
        setSession(synced.data);
        setEnvironment(synced.data.environment);
        void fetchBookingsBootstrap(synced.data.environment);
      }
      return synced;
    },
    []
  );

  const completeTenantPasswordChange = useCallback(
    async (currentPassword: string, newPassword: string): Promise<LoginResult> => {
      const currentEnv = getActiveEnvironment();
      const res = await changeTenantPasswordOnServer({
        currentPassword,
        newPassword,
        confirmPassword: newPassword,
        environment: currentEnv,
      });
      if (!res.ok || !res.session || !res.tenantProfile) {
        return { ok: false, error: res.error ?? 'Unable to update startup password.' };
      }
      const synced = syncAuthenticatedSupabaseTenantProfile(res.tenantProfile, res.session);
      if (synced.ok && synced.data) {
        setSession(synced.data);
        setEnvironment(synced.data.environment);
        void fetchBookingsBootstrap(synced.data.environment);
      }
      return synced;
    },
    []
  );

  const logout = useCallback(() => {
    setInMemoryApiToken(null);
    serviceSignOut();
    void disconnectGoogleWorkspaceAccount();
    setSession(null);
  }, []);

  const setEnvironmentMode = useCallback(
    (targetEnv: EnvironmentMode): ServiceResult<EnvironmentMode> => {
      if (!session) {
        return { ok: false, error: 'Authentication required.' };
      }
      if (deploymentLocked || isDeploymentLockedOnClient()) {
        return { ok: false, error: 'Environment switching is disabled in DEPLOYMENT mode.' };
      }
      const res = switchSimulationEnvironment(session, targetEnv);
      if (res.ok && res.data) {
        setEnvironment(res.data);
        setSession(getActiveSession());
        void fetchBookingsBootstrap(res.data);
      }
      return res;
    },
    [deploymentLocked, session]
  );

  return (
    <AuthContext.Provider
      value={{
        session,
        environment,
        deploymentLocked,
        isValidatingSession,
        login,
        claimInitialSuperAdmin,
        completeAdminPasswordChange,
        completeTenantPasswordChange,
        logout,
        setEnvironmentMode,
        refreshWorkspace,
      }}
    >
      {children}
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
