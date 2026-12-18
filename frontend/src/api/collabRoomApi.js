import apiClient from './apiClient';

/** Collaborative Rooms (peer interviews and group coding). */
export const collabRoomApi = {
  listRooms: () => apiClient.get('/collab-rooms'),
  createRoom: (payload) => apiClient.post('/collab-rooms', payload),
  listProblems: (params) => apiClient.get('/collab-rooms/problems', { params }),
  getProblem: (problemId) => apiClient.get(`/collab-rooms/problems/${encodeURIComponent(problemId)}`),
  getMembers: (interviewId) => apiClient.get(`/collab-rooms/${interviewId}/members`),
  generateProblem: (payload) => apiClient.post('/collab-rooms/ai/problem', payload),
  generateTestCases: (payload) => apiClient.post('/collab-rooms/ai/test-cases', payload),
};

/** The API's message for a failed request, with a fallback. */
export const apiErrorMessage = (err, fallback = 'Something went wrong. Please try again.') =>
  err?.response?.data?.message || err?.message || fallback;

export const apiErrorCode = (err) => err?.response?.data?.code || null;

export default collabRoomApi;
