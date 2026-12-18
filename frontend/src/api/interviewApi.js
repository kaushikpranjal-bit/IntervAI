import apiClient from './apiClient';

export const interviewApi = {
  createInterview: (payload) => apiClient.post('/interviews', payload),
  createMockInterview: (payload) => apiClient.post('/interviews/mock', payload),
  createP2PInterview: (payload) => apiClient.post('/interviews/p2p', payload),
  getInterviews: (params) => apiClient.get('/interviews', { params }),
  getTemplates: () => apiClient.get('/interviews/templates'),
  getIceServers: () => apiClient.get('/interviews/ice-servers'),
  getInterviewById: (id) => apiClient.get(`/interviews/${id}`),
  previewInterview: (roomCode) => apiClient.get(`/interviews/room/${encodeURIComponent(roomCode)}?_t=${Date.now()}`),
  joinInterview: (roomCode) => apiClient.post('/interviews/join', { roomCode }),
  inviteCandidate: (id, email) => apiClient.post(`/interviews/${id}/invite`, { email }),
  remindCandidate: (id) => apiClient.post(`/interviews/${id}/remind`),
  rescheduleInterview: (id, payload) => apiClient.patch(`/interviews/${id}/reschedule`, payload),
  admitCandidate: (id) => apiClient.post(`/interviews/${id}/admit`),
  startInterview: (id) => apiClient.post(`/interviews/${id}/start`),
  completeInterview: (id) => apiClient.post(`/interviews/${id}/complete`),
  cancelInterview: (id, payload = {}) => apiClient.post(`/interviews/${id}/cancel`, payload),
  getDashboardSummary: () => apiClient.get('/interviews/dashboard-summary'),
  getStudents: () => apiClient.get('/interviews/students'),
  getAnalytics: () => apiClient.get('/interviews/analytics'),
  uploadResumeFile: (id, formData) => apiClient.post(`/interviews/${id}/resume/upload`, formData),
  attachProfileResume: (id) => apiClient.post(`/interviews/${id}/resume/attach-profile`),
  getResumeProfile: (id) => apiClient.get(`/interviews/${id}/resume`),
  downloadResumeFile: (id, inline = false) =>
    apiClient.get(`/interviews/${id}/resume/download${inline ? '?inline=true' : ''}`, { responseType: 'blob' }),
  generateResumeQuestions: (id) => apiClient.post(`/interviews/${id}/resume/generate-questions`),
  removeRoomParticipant: (id, targetUserId) => apiClient.post(`/interviews/${id}/room/kick`, { targetUserId }),
  saveSystemDesignState: (id, payload) => apiClient.post(`/interviews/${id}/system-design/state`, payload),
  getSystemDesignState: (id) => apiClient.get(`/interviews/${id}/system-design/state`),
  submitSystemDesign: (id, payload) => apiClient.post(`/interviews/${id}/system-design/submit`, payload),
  getSystemDesignEvaluation: (id) => apiClient.get(`/interviews/${id}/system-design/evaluation`),
  getAnswers: (id) => apiClient.get(`/interviews/${id}/answers`),
  updateProgress: (id, payload) => apiClient.post(`/interviews/${id}/progress`, payload),
  getChatHistory: (id) => apiClient.get(`/interviews/${id}/chat`),
};

export default interviewApi;
