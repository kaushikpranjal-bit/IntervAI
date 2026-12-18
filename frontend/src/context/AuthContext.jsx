import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import authApi from '../api/authApi';
import {
  setAccessToken,
  setCsrfToken,
  refreshSessionToken,
  subscribeAuthChange,
} from '../api/apiClient';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);
  const channelRef = useRef(null);

  const clearSession = useCallback((broadcast = false) => {
    setAccessToken(null);
    setUser(null);
    setToken(null);
    try {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_refresh_token');
      localStorage.removeItem('auth_user');
    } catch {
      // Ignore storage errors
    }
    if (broadcast && channelRef.current) {
      try {
        channelRef.current.postMessage({ type: 'LOGOUT' });
      } catch {
        // Ignore broadcast errors
      }
    }
  }, []);

  // Multi-tab session coordination + silent refresh state propagation
  useEffect(() => {
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('intervai_auth');
      channelRef.current = channel;
      channel.onmessage = (event) => {
        if (event?.data?.type === 'LOGOUT') {
          clearSession(false);
        }
      };
    }

    const unsubscribe = subscribeAuthChange((event) => {
      if (event.type === 'REFRESHED') {
        setToken(event.token);
        if (event.user) setUser(event.user);
      } else if (event.type === 'CLEARED') {
        clearSession(false);
      }
    });

    return () => {
      unsubscribe();
      channelRef.current?.close();
      channelRef.current = null;
    };
  }, [clearSession]);

  // Restore session on page boot/refresh using HttpOnly refresh cookie
  useEffect(() => {
    let active = true;
    const restoreSession = async () => {
      try {
        const refreshed = await refreshSessionToken();
        if (!active) return;
        if (refreshed?.token && refreshed?.user) {
          setAccessToken(refreshed.token);
          if (refreshed.csrfToken) setCsrfToken(refreshed.csrfToken);
          setToken(refreshed.token);
          setUser(refreshed.user);
        } else {
          clearSession(false);
        }
      } catch {
        if (active) clearSession(false);
      } finally {
        if (active) setLoading(false);
      }
    };

    restoreSession();
    return () => {
      active = false;
    };
  }, [clearSession]);

  const persistAuthPayload = useCallback((payload) => {
    const { token: receivedToken, csrfToken, user: receivedUser } = payload || {};
    if (!receivedToken || !receivedUser) {
      throw new Error('Invalid authentication response from server');
    }
    setAccessToken(receivedToken);
    if (csrfToken) setCsrfToken(csrfToken);
    setToken(receivedToken);
    setUser(receivedUser);
    return receivedUser;
  }, []);

  const login = async (email, password) => {
    const res = await authApi.login({ email, password });
    const payload = res.data?.data || res.data || {};
    return persistAuthPayload(payload);
  };

  const register = async (fullName, email, password, accountRole = 'STUDENT') => {
    const res = await authApi.register({ fullName, email, password, accountRole });
    const payload = res.data?.data || res.data || {};
    return persistAuthPayload(payload);
  };

  const logout = async () => {
    try {
      await authApi.logout();
    } catch {
      // Ignore network errors during logout cleanup
    } finally {
      clearSession(true);
    }
  };

  const logoutAllDevices = async () => {
    try {
      await authApi.logoutAll();
    } finally {
      clearSession(true);
    }
  };

  const updateUserSession = useCallback((nextUser) => {
    setUser(nextUser);
  }, []);

  const isCompany = user?.accountRole === 'COMPANY';
  const isStudent = user?.accountRole === 'STUDENT';
  const isAdmin = user?.accountRole === 'ADMIN';

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        login,
        register,
        logout,
        logoutAllDevices,
        updateUserSession,
        persistAuthPayload,
        isCompany,
        isStudent,
        isAdmin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export default AuthContext;
