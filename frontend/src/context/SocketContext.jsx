import React, { createContext, useContext, useEffect, useState, useRef } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from './AuthContext';
import { refreshSessionToken } from '../api/apiClient';

const SocketContext = createContext(null);

const configuredSocketUrl = import.meta.env.VITE_SOCKET_URL?.trim();
const getSocketUrl = () => {
  if (!configuredSocketUrl) return window.location.origin;
  try {
    const configured = new URL(configuredSocketUrl, window.location.origin);
    const pageHost = window.location.hostname;
    const isRemoteDevice = pageHost !== 'localhost' && pageHost !== '127.0.0.1';
    if (isRemoteDevice && ['localhost', '127.0.0.1'].includes(configured.hostname)) {
      return window.location.origin;
    }
  } catch (_) {}
  return configuredSocketUrl;
};

export const SocketProvider = ({ children }) => {
  const { token, loading: authLoading, logout } = useAuth();
  const [socket, setSocket] = useState(null);
  const [isConnected, setIsConnected] = useState(false);
  const refreshAttemptedRef = useRef(false);

  useEffect(() => {
    if (authLoading) return undefined;

    if (window.location.pathname.startsWith('/dual-camera')) {
      return undefined;
    }

    if (!token) {
      setSocket(null);
      setIsConnected(false);
      return undefined;
    }

    refreshAttemptedRef.current = false;
    const newSocket = io(getSocketUrl(), {
      path: '/socket.io',
      transports: ['polling', 'websocket'],
      upgrade: true,
      autoConnect: true,
      auth: { token },
    });

    const handleConnect = () => {
      refreshAttemptedRef.current = false;
      setIsConnected(true);
    };
    const handleDisconnect = () => {
      setIsConnected(false);
    };
    const handleConnectError = async (err) => {
      setIsConnected(false);
      const msg = err?.message || '';
      if (/expired|jwt expired/i.test(msg) && !refreshAttemptedRef.current) {
        refreshAttemptedRef.current = true;
        try {
          await refreshSessionToken();
          return;
        } catch {
          // Fall through to logout
        }
      }
      if (/authentication|token|unauthorized|revoked/i.test(msg)) {
        logout?.();
      }
    };
    const handleAuthError = async (payload) => {
      if (payload?.code === 'TOKEN_EXPIRED' && !refreshAttemptedRef.current) {
        refreshAttemptedRef.current = true;
        try {
          await refreshSessionToken();
          return;
        } catch {
          // Fall through to logout
        }
      }
      logout?.();
    };

    newSocket.on('connect', handleConnect);
    newSocket.on('disconnect', handleDisconnect);
    newSocket.on('connect_error', handleConnectError);
    newSocket.on('auth-error', handleAuthError);
    setSocket(newSocket);

    return () => {
      newSocket.off('connect', handleConnect);
      newSocket.off('disconnect', handleDisconnect);
      newSocket.off('connect_error', handleConnectError);
      newSocket.off('auth-error', handleAuthError);
      newSocket.disconnect();
    };
  }, [token, authLoading, logout]);

  return <SocketContext.Provider value={{ socket, isConnected }}>{children}</SocketContext.Provider>;
};

export const useSocket = () => {
  const context = useContext(SocketContext);
  if (!context) throw new Error('useSocket must be used within a SocketProvider');
  return context;
};

export default SocketContext;
