import apiClient from './apiClient';

/** Voice mock interviews: /api/mock-interviews */
const voiceMockApi = {
  getOptions: () => apiClient.get('/mock-interviews/options'),
  create: (payload) => apiClient.post('/mock-interviews', payload),
  getSession: (id) => apiClient.get(`/mock-interviews/${id}`),
  start: (id) => apiClient.post(`/mock-interviews/${id}/start`, {}),
  answer: (id, payload) => apiClient.post(`/mock-interviews/${id}/answer`, payload),
  skip: (id, turnId) => apiClient.post(`/mock-interviews/${id}/skip`, { turnId }),
  finish: (id, reason = 'ENDED_EARLY') => apiClient.post(`/mock-interviews/${id}/finish`, { reason })
};

export default voiceMockApi;
