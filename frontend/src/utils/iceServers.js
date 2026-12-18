import interviewApi from '../api/interviewApi';

export const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export function getEnvFallbackIceServers() {
  const envTurnUrl = import.meta.env.VITE_TURN_SERVER_URL;
  const envTurnUsername = import.meta.env.VITE_TURN_USERNAME;
  const envTurnCredential = import.meta.env.VITE_TURN_CREDENTIAL;

  if (envTurnUrl) {
    const turnConfig = {
      urls: envTurnUrl.split(',').map((u) => u.trim()).filter(Boolean),
    };
    if (envTurnUsername) turnConfig.username = envTurnUsername;
    if (envTurnCredential) turnConfig.credential = envTurnCredential;
    return [...DEFAULT_ICE_SERVERS, turnConfig];
  }
  return DEFAULT_ICE_SERVERS;
}

export async function fetchDynamicIceServers() {
  try {
    const res = await interviewApi.getIceServers();
    const servers = res?.data?.iceServers;
    if (Array.isArray(servers) && servers.length > 0) {
      return servers;
    }
  } catch {
    // Fallback to static STUN/env TURN
  }
  return getEnvFallbackIceServers();
}
