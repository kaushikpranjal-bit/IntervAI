import apiClient from './apiClient';

const adminApi = {
  users: () => apiClient.get('/admin/users'),
  createUser: (payload) => apiClient.post('/admin/users', payload),
  updateUser: (id, payload) => apiClient.patch(`/admin/users/${id}`, payload),
  companies: () => apiClient.get('/admin/companies'),
  interviews: (params) => apiClient.get('/admin/interviews', { params }),
  questions: (params) => apiClient.get('/admin/questions', { params }),
  auditLogs: (params) => apiClient.get('/admin/audit-logs', { params }),
  violations: (params) => apiClient.get('/admin/violations', { params }),
  reports: () => apiClient.get('/admin/reports'),
};

export default adminApi;
