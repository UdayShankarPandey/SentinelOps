import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from './AuthContext';
import { useOrg } from './OrgContext';
import { useToast } from '../components/feedback/ToastContext';

interface SocketContextValue {
  status: 'disconnected' | 'connecting' | 'connected' | 'unauthorized';
  lastEventAt: string | null;
}

const SocketContext = createContext<SocketContextValue>({
  status: 'disconnected',
  lastEventAt: null,
});

const SOCKET_URL = (import.meta.env.VITE_SOCKET_URL as string | undefined) || undefined;

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { accessToken, refreshProfile } = useAuth();
  const { activeOrgId } = useOrg();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const socketRef = useRef<Socket | null>(null);
  const [status, setStatus] = useState<SocketContextValue['status']>('disconnected');
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken || !activeOrgId) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      setStatus('disconnected');
      return;
    }

    setStatus('connecting');
    const socket = io(SOCKET_URL || window.location.origin, {
      auth: { token: accessToken },
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 8,
    });
    socketRef.current = socket;

    const markEvent = () => setLastEventAt(new Date().toISOString());

    socket.on('connect', () => {
      socket.emit(
        'org:join',
        { organizationId: activeOrgId },
        (ack: { ok: boolean; error?: string }) => {
          if (ack?.ok) {
            setStatus('connected');
          } else {
            setStatus('unauthorized');
          }
        },
      );
    });

    socket.on('connect_error', () => {
      setStatus('disconnected');
    });

    socket.on('disconnect', () => {
      setStatus('disconnected');
    });

    socket.on('service:status', () => {
      markEvent();
      void queryClient.invalidateQueries({ queryKey: ['services'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['topology'] });
    });

    socket.on('metric:update', () => {
      markEvent();
      void queryClient.invalidateQueries({ queryKey: ['metrics'] });
    });

    socket.on('alert:created', (payload: { title?: string; severity?: string }) => {
      markEvent();
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      if (payload?.title) {
        pushToast({
          title: `New ${(payload.severity ?? 'alert').toUpperCase()} alert`,
          description: payload.title,
          variant: payload.severity === 'critical' ? 'error' : 'warning',
        });
      }
    });

    socket.on('alert:updated', () => {
      markEvent();
      void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
    });

    socket.on('incident:created', (payload: { incidentKey?: string; title?: string }) => {
      markEvent();
      void queryClient.invalidateQueries({ queryKey: ['incidents'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      if (payload?.incidentKey) {
        pushToast({
          title: `Incident opened: ${payload.incidentKey}`,
          description: payload.title,
          variant: 'warning',
        });
      }
    });

    socket.on('incident:updated', () => {
      markEvent();
      void queryClient.invalidateQueries({ queryKey: ['incidents'] });
      void queryClient.invalidateQueries({ queryKey: ['incident'] });
      void queryClient.invalidateQueries({ queryKey: ['overview'] });
      void queryClient.invalidateQueries({ queryKey: ['reliability'] });
    });

    socket.on('notification:new', (payload: { title?: string; summary?: string }) => {
      markEvent();
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      if (payload?.title) {
        pushToast({
          title: payload.title,
          description: payload.summary,
          variant: 'info',
        });
      }
    });

    socket.on('membership:updated', () => {
      void refreshProfile();
      pushToast({
        title: 'Permissions updated',
        description: 'Your organization role was updated by an administrator.',
        variant: 'info',
      });
    });

    socket.on('membership:revoked', () => {
      void refreshProfile();
      queryClient.clear();
      pushToast({
        title: 'Access revoked',
        description: 'You no longer have access to the active organization.',
        variant: 'error',
      });
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [accessToken, activeOrgId, queryClient, pushToast, refreshProfile]);

  return (
    <SocketContext.Provider value={{ status, lastEventAt }}>
      {children}
    </SocketContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSocketStatus() {
  return useContext(SocketContext);
}
