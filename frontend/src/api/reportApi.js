import apiClient from './apiClient';

const reportApi = {
  getReport: (id) => apiClient.get(`/interviews/${id}/report`),
  generateReport: (id, payload = {}) => apiClient.post(`/interviews/${id}/report/generate`, payload),
  adjustReport: (id, payload) => apiClient.patch(`/interviews/${id}/report/adjust`, payload),
  retryEvaluations: (id) => apiClient.post(`/interviews/${id}/evaluations/retry`),
  submitFeedback: (id, payload) => apiClient.post(`/interviews/${id}/feedback`, payload),
  saveNotes: (id, notes) => apiClient.put(`/interviews/${id}/notes`, { notes }),
  saveResume: (id, payload) => apiClient.put(`/interviews/${id}/resume`, payload),
  recordTurn: (id, payload) => apiClient.post(`/interviews/${id}/adaptive-turn`, payload),
};

export default reportApi;
