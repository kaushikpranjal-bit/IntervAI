import apiClient from './apiClient';

export const monitoringApi = {
  getInterviewViolations: (interviewId) => apiClient.get(`/monitoring/violations/${interviewId}`),
  reviewViolation: (violationId, payload) => apiClient.patch(`/monitoring/violations/${violationId}/review`, payload),
  recordHeartbeat: (payload) => apiClient.post('/monitoring/session/heartbeat', payload),
  generateDualCamToken: (interviewId, { renew = false } = {}) => apiClient.post('/monitoring/dual-camera/token', { interviewId, renew }),
  revokeDualCamSessions: (interviewId) => apiClient.post('/monitoring/dual-camera/revoke', { interviewId }),
  getDualCamStatus: (interviewId) => apiClient.get(`/monitoring/dual-camera/status/${interviewId}`),
};

export default monitoringApi;
