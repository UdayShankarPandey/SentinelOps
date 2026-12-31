import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { setActiveOrgHeader } from '../lib/apiClient';
import { useAuth } from './AuthContext';
import type { Role, UserOrganization } from '../types/api';

const STORAGE_KEY = 'sentinelops_active_org_id';

interface OrgContextValue {
  activeOrg: UserOrganization | null;
  activeOrgId: string | null;
  role: Role | null;
  canViewAudit: boolean;
  switchOrg: (orgId: string) => void;
}

const OrgContext = createContext<OrgContextValue | null>(null);

export function OrgProvider({ children }: { children: React.ReactNode }) {
  const { organizations, user } = useAuth();
  const queryClient = useQueryClient();
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  });

  const activeOrg = useMemo(() => {
    if (!organizations.length) return null;
    if (selectedOrgId) {
      const found = organizations.find((o) => o.organizationId === selectedOrgId);
      if (found) return found;
    }
    return organizations[0];
  }, [organizations, selectedOrgId]);

  useEffect(() => {
    if (!user || !activeOrg) {
      setActiveOrgHeader(null);
      return;
    }
    setActiveOrgHeader(activeOrg.organizationId);
    try {
      sessionStorage.setItem(STORAGE_KEY, activeOrg.organizationId);
    } catch {
      // Ignore storage error
    }
  }, [user, activeOrg]);

  const switchOrg = useCallback(
    (orgId: string) => {
      if (!organizations.some((o) => o.organizationId === orgId)) return;
      setSelectedOrgId(orgId);
      setActiveOrgHeader(orgId);
      try {
        sessionStorage.setItem(STORAGE_KEY, orgId);
      } catch {
        // ignore
      }
      queryClient.clear();
    },
    [organizations, queryClient],
  );

  return (
    <OrgContext.Provider
      value={{
        activeOrg,
        activeOrgId: activeOrg?.organizationId ?? null,
        role: activeOrg?.role ?? null,
        canViewAudit: Boolean(activeOrg?.role === 'admin' || activeOrg?.canViewAudit),
        switchOrg,
      }}
    >
      {children}
    </OrgContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useOrg() {
  const ctx = useContext(OrgContext);
  if (!ctx) throw new Error('useOrg must be used inside OrgProvider');
  return ctx;
}
