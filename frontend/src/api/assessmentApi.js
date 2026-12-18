import apiClient from './apiClient';

export const assessmentApi = {
  listContests: () => apiClient.get('/assessments/contests'),
  getMyAssessments: () => apiClient.get('/assessments/my'),
  getContest: (id) => apiClient.get(`/assessments/contests/${id}`),
  getEnrollment: (id) => apiClient.get(`/assessments/contests/${id}/enrollment`),
  enroll: (id) => apiClient.post(`/assessments/contests/${id}/enroll`),
  start: (id) => apiClient.post(`/assessments/contests/${id}/start`),
  finish: (id) => apiClient.post(`/assessments/contests/${id}/finish`),
  getProblems: (id) => apiClient.get(`/assessments/contests/${id}/problems`),
  getLeaderboard: (id) => apiClient.get(`/assessments/contests/${id}/leaderboard`),
  getMySubmissions: (id) => apiClient.get(`/assessments/contests/${id}/submissions`),
  runCode: (payload) => apiClient.post('/assessments/run', payload),
  submitCode: (payload) => apiClient.post('/assessments/submissions', payload),
  getSubmission: (submissionId) => apiClient.get(`/assessments/submissions/${submissionId}`),

  // Admin & Interviewer Assessment Management
  adminListContests: () => apiClient.get('/assessments/admin/contests'),
  adminCreateContest: (payload) => apiClient.post('/assessments/admin/contests', payload),
  adminInviteCandidates: (id, emails) => apiClient.post(`/assessments/admin/contests/${id}/invite`, { emails }),
  adminPublishContest: (id) => apiClient.post(`/assessments/admin/contests/${id}/publish`),
  adminCancelContest: (id) => apiClient.post(`/assessments/admin/contests/${id}/cancel`),
  adminDeleteContest: (id) => apiClient.delete(`/assessments/admin/contests/${id}`),
  adminMapProblem: (id, payload) => apiClient.post(`/assessments/admin/contests/${id}/problems`, payload),
  adminListProblems: () => apiClient.get('/assessments/admin/problems'),
  adminCreateProblem: (payload) => apiClient.post('/assessments/admin/problems', payload),
  adminDeleteProblem: (id) => apiClient.delete(`/assessments/admin/problems/${id}`),
  adminGetTestCases: (problemId) => apiClient.get(`/assessments/admin/problems/${problemId}/test-cases`),
  adminUploadTestCases: (problemId, cases) => apiClient.post(`/assessments/admin/problems/${problemId}/test-cases/batch`, cases),
  adminGetContestCandidates: (id) => apiClient.get(`/assessments/admin/contests/${id}/candidates`),
  adminShortlistCandidate: (id, payload) => apiClient.post(`/assessments/admin/contests/${id}/shortlist`, payload),
  adminScheduleInterview: (id, payload) => apiClient.post(`/assessments/admin/contests/${id}/schedule-interview`, payload),
};

export default assessmentApi;
