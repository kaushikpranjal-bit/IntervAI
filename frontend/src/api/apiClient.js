import axios from 'axios';

const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();
const resolveApiBaseUrl = () => {
  if (!configuredApiUrl) return '/api';
  try {
    const configured = new URL(configuredApiUrl, window.location.origin);
    const remoteDevice = !['localhost', '127.0.0.1'].includes(window.location.hostname);
    if (remoteDevice && ['localhost', '127.0.0.1'].includes(configured.hostname)) return '/api';
  } catch {
    return '/api';
  }
  const normalized = configuredApiUrl.replace(/\/$/, '');
  return normalized.endsWith('/api') ? normalized : `${normalized}/api`;
};

const apiBaseUrl = resolveApiBaseUrl();

// In-memory access & CSRF tokens ONLY (never persisted to localStorage)
let inMemoryAccessToken = null;
let inMemoryCsrfToken = null;
let refreshPromise = null;
const authListeners = new Set();

// Defensively scrub any legacy tokens from earlier builds
try {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem('auth_token');
    window.localStorage.removeItem('auth_refresh_token');
    window.localStorage.removeItem('auth_user');
  }
} catch {
  // Ignore storage restrictions
}

export function getCookieValue(name) {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : '';
}

export function setAccessToken(token) {
  inMemoryAccessToken = token || null;
}

export function getAccessToken() {
  return inMemoryAccessToken;
}

export function setCsrfToken(token) {
  inMemoryCsrfToken = token || null;
}

export function subscribeAuthChange(listener) {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

function notifyAuthChange(event) {
  for (const listener of authListeners) {
    try {
      listener(event);
    } catch {
      // Ignore listener errors
    }
  }
}

async function ensureCsrfToken() {
  const fromCookie = getCookieValue('intervai_csrf');
  if (fromCookie) {
    inMemoryCsrfToken = fromCookie;
    return fromCookie;
  }
  if (inMemoryCsrfToken) return inMemoryCsrfToken;
  try {
    const res = await axios.get(`${apiBaseUrl}/auth/csrf-token`, { withCredentials: true });
    const issued = res.data?.data?.csrfToken || res.data?.csrfToken || getCookieValue('intervai_csrf');
    if (issued) inMemoryCsrfToken = issued;
    return issued || '';
  } catch {
    return '';
  }
}

async function runLockedRefresh(taskFn) {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request('intervai_auth_refresh', taskFn);
  }
  return taskFn();
}

export async function refreshSessionToken() {
  if (refreshPromise) return refreshPromise;

  refreshPromise = runLockedRefresh(async () => {
    const csrf = await ensureCsrfToken();
    const res = await axios.post(
      `${apiBaseUrl}/auth/refresh`,
      {},
      {
        withCredentials: true,
        headers: csrf ? { 'X-CSRF-Token': csrf } : {},
      }
    );
    const payload = res.data?.data || res.data || {};
    if (!payload.token) {
      throw new Error('Refresh returned no access token');
    }
    inMemoryAccessToken = payload.token;
    if (payload.csrfToken) inMemoryCsrfToken = payload.csrfToken;
    notifyAuthChange({ type: 'REFRESHED', token: payload.token, user: payload.user || null });
    return payload;
  }).finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

const apiClient = axios.create({
  baseURL: apiBaseUrl,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use(
  (config) => {
    if (inMemoryAccessToken) {
      config.headers.Authorization = `Bearer ${inMemoryAccessToken}`;
    }
    const csrf = getCookieValue('intervai_csrf') || inMemoryCsrfToken;
    if (csrf) {
      config.headers['X-CSRF-Token'] = csrf;
    }
    if (config.data instanceof FormData) delete config.headers['Content-Type'];
    return config;
  },
  (error) => Promise.reject(error),
);

apiClient.interceptors.response.use(
  (response) => {
    if (
      response.data &&
      !(response.data instanceof Blob) &&
      !(response.data instanceof ArrayBuffer) &&
      typeof response.data === 'object' &&
      'data' in response.data
    ) {
      const unwrapped = response.data.data ?? {};
      if (unwrapped.csrfToken) inMemoryCsrfToken = unwrapped.csrfToken;
      response.data = unwrapped;
    }
    return response;
  },
  async (error) => {
    const originalRequest = error.config;
    const status = error.response?.status;
    const url = String(originalRequest?.url || '');
    const isAuthEndpoint =
      url.includes('/auth/login') ||
      url.includes('/auth/register') ||
      url.includes('/auth/refresh') ||
      url.includes('/auth/logout');

    if (status === 401 && originalRequest && !originalRequest._retry && !isAuthEndpoint) {
      originalRequest._retry = true;
      try {
        const refreshed = await refreshSessionToken();
        originalRequest.headers.Authorization = `Bearer ${refreshed.token}`;
        return apiClient(originalRequest);
      } catch {
        inMemoryAccessToken = null;
        notifyAuthChange({ type: 'CLEARED' });
      }
    }

    const message =
      error.response?.data?.message ||
      error.response?.data?.error ||
      error.message ||
      'An unexpected error occurred';

    error.message = message;
    return Promise.reject(error);
  },
);

export default apiClient;
