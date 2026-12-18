import apiClient from './apiClient';

export const authApi = {
  register: (data) => apiClient.post('/auth/register', data),
  login: (data) => apiClient.post('/auth/login', data),
  refresh: () => apiClient.post('/auth/refresh', {}),
  logout: () => apiClient.post('/auth/logout', {}),
  logoutAll: () => apiClient.post('/auth/logout-all'),
  forgotPassword: (email) => apiClient.post('/auth/forgot-password', { email }),
  resendVerification: (email) => apiClient.post('/auth/resend-verification', { email }),
  resetPassword: (payload) => apiClient.post('/auth/reset-password', payload),
  verifyEmail: (token) => apiClient.post('/auth/verify-email', { token }),
  getMe: () => apiClient.get('/auth/me'),
  updateProfile: (payload) => apiClient.patch('/auth/profile', payload),
  changePassword: (payload) => apiClient.post('/auth/change-password', payload),
  uploadProfileResume: (formData) => apiClient.post('/auth/resume/upload', formData),
  getProfileResume: () => apiClient.get('/auth/resume'),
  downloadProfileResume: (inline = false) =>
    apiClient.get(`/auth/resume/download${inline ? '?inline=true' : ''}`, { responseType: 'blob' }),
  deleteProfileResume: () => apiClient.delete('/auth/resume'),
};

export default authApi;
