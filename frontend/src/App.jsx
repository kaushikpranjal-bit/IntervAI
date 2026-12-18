import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { ToastProvider } from './context/ToastContext';
import ErrorBoundary from './components/common/ErrorBoundary';
import ProtectedRoute from './components/common/ProtectedRoute';
import Navbar from './components/Navbar';

const LandingPage = lazy(() => import('./pages/LandingPage'));
const Login = lazy(() => import('./components/Login'));
const Register = lazy(() => import('./components/Register'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
const VerifyEmailPage = lazy(() => import('./pages/VerifyEmailPage'));
const AccessDeniedPage = lazy(() => import('./pages/AccessDeniedPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const ResumeManagementPage = lazy(() => import('./pages/ResumeManagementPage'));

const ContestList = lazy(() => import('./components/ContestList'));
const ContestDetail = lazy(() => import('./components/ContestDetail'));
const Leaderboard = lazy(() => import('./components/Leaderboard'));
const AdminDashboard = lazy(() => import('./components/AdminDashboard'));

const CandidateDashboard = lazy(() => import('./pages/CandidateDashboard'));
const InterviewerDashboard = lazy(() => import('./pages/InterviewerDashboard'));
const CandidateJoinPage = lazy(() => import('./pages/CandidateJoinPage'));
const CandidateWaitingRoom = lazy(() => import('./pages/CandidateWaitingRoom'));
const InterviewRoomPage = lazy(() => import('./pages/InterviewRoomPage'));
const InterviewRoomByIdRoute = lazy(() => import('./pages/InterviewRoomByIdRoute'));
const DualCameraPairPage = lazy(() => import('./pages/DualCameraPairPage'));

const MockInterviewsPage = lazy(() => import('./pages/MockInterviewsPage'));
const VoiceInterviewPage = lazy(() => import('./pages/VoiceInterviewPage'));
const CollaborativeRoomsPage = lazy(() => import('./pages/CollaborativeRoomsPage'));
const QuestionBankPage = lazy(() => import('./pages/QuestionBankPage'));
const CodingPlaygroundPage = lazy(() => import('./pages/CodingPlaygroundPage'));
const SubmissionHistoryPage = lazy(() => import('./pages/SubmissionHistoryPage'));

const CreateInterviewPage = lazy(() => import('./pages/CreateInterviewPage'));
const InterviewsPage = lazy(() => import('./pages/InterviewsPage'));
const InterviewDetailsPage = lazy(() => import('./pages/InterviewDetailsPage'));
const AssessmentManagerPage = lazy(() => import('./pages/AssessmentManagerPage'));
const CandidatesPage = lazy(() => import('./pages/CandidatesPage'));
const LiveMonitoringPage = lazy(() => import('./pages/LiveMonitoringPage'));
const ReportsPage = lazy(() => import('./pages/ReportsPage'));
const InterviewReportPage = lazy(() => import('./pages/InterviewReportPage'));

function PageFallback() {
  return (
    <div className="loading-screen" style={{ minHeight: '60vh' }}>
      <div className="spinner" />
      <span>Loading...</span>
    </div>
  );
}

function AuthRedirect({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <PageFallback />;
  if (user) return <Navigate to="/dashboard" replace />;
  return children;
}

function HomeRoute() {
  const { user, loading } = useAuth();
  if (loading) return <PageFallback />;
  if (user) return <Navigate to="/dashboard" replace />;
  return <LandingPage />;
}

function DashboardRouter() {
  const { isAdmin, isCompany } = useAuth();
  if (isAdmin) return <Navigate to="/admin" replace />;
  if (isCompany) return <InterviewerDashboard />;
  return <CandidateDashboard />;
}

function LayoutShell() {
  const location = useLocation();
  const hideChrome =
    location.pathname.startsWith('/room/') ||
    location.pathname.startsWith('/dual-camera');

  return (
    <div className="app-container">
      {!hideChrome && <Navbar />}
      <main className={hideChrome ? '' : 'main-content'}>
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/" element={<HomeRoute />} />
            <Route path="/login" element={<AuthRedirect><Login /></AuthRedirect>} />
            <Route path="/register" element={<AuthRedirect><Register /></AuthRedirect>} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />
            <Route path="/access-denied" element={<AccessDeniedPage />} />
            <Route path="/dual-camera" element={<DualCameraPairPage />} />

            <Route path="/dashboard" element={<ProtectedRoute><DashboardRouter /></ProtectedRoute>} />
            <Route path="/settings" element={<ProtectedRoute><SettingsPage /></ProtectedRoute>} />
            <Route path="/resume" element={<ProtectedRoute allowedRoles={['STUDENT']}><ResumeManagementPage /></ProtectedRoute>} />

            {/* SmartContest Integrated Online Assessments */}
            <Route path="/contests" element={<ProtectedRoute><ContestList /></ProtectedRoute>} />
            <Route path="/contests/:contestId" element={<ProtectedRoute><ContestDetail /></ProtectedRoute>} />
            <Route path="/contests/:contestId/leaderboard" element={<ProtectedRoute><Leaderboard /></ProtectedRoute>} />

            {/* Candidate Collaborative & Practice Flows */}
            <Route path="/join" element={<ProtectedRoute allowedRoles={['STUDENT']}><CandidateJoinPage /></ProtectedRoute>} />
            <Route path="/waiting/:roomCode" element={<ProtectedRoute><CandidateWaitingRoom /></ProtectedRoute>} />
            <Route path="/room/:roomCode" element={<ProtectedRoute><InterviewRoomPage /></ProtectedRoute>} />
            <Route path="/practice" element={<ProtectedRoute allowedRoles={['STUDENT']}><MockInterviewsPage /></ProtectedRoute>} />
            <Route path="/practice/interview/:id" element={<ProtectedRoute allowedRoles={['STUDENT']}><VoiceInterviewPage /></ProtectedRoute>} />
            <Route path="/rooms" element={<ProtectedRoute allowedRoles={['STUDENT']}><CollaborativeRoomsPage /></ProtectedRoute>} />
            {/* Former separate pages; kept so old links and bookmarks still work */}
            <Route path="/peer-interviews" element={<Navigate to="/rooms" replace />} />
            <Route path="/collaborative-rooms" element={<Navigate to="/rooms" replace />} />
            <Route path="/questions" element={<ProtectedRoute allowedRoles={['STUDENT', 'COMPANY', 'ADMIN']}><QuestionBankPage /></ProtectedRoute>} />
            <Route path="/practice/solve/:id" element={<ProtectedRoute allowedRoles={['STUDENT', 'COMPANY', 'ADMIN']}><CodingPlaygroundPage /></ProtectedRoute>} />
            <Route path="/questions/:id/practice" element={<ProtectedRoute allowedRoles={['STUDENT', 'COMPANY', 'ADMIN']}><CodingPlaygroundPage /></ProtectedRoute>} />
            <Route path="/submissions" element={<ProtectedRoute><SubmissionHistoryPage /></ProtectedRoute>} />

            {/* Interviewer / Company Flows */}
            <Route path="/interviews" element={<ProtectedRoute><InterviewsPage /></ProtectedRoute>} />
            <Route path="/interviews/create" element={<ProtectedRoute allowedRoles={['COMPANY', 'ADMIN']}><CreateInterviewPage /></ProtectedRoute>} />
            <Route path="/interviews/:id" element={<ProtectedRoute><InterviewDetailsPage /></ProtectedRoute>} />
            <Route path="/interviews/:id/room" element={<ProtectedRoute><InterviewRoomByIdRoute /></ProtectedRoute>} />
            <Route path="/assessments/manage/*" element={<ProtectedRoute allowedRoles={['COMPANY', 'ADMIN']}><AssessmentManagerPage /></ProtectedRoute>} />
            <Route path="/candidates" element={<ProtectedRoute allowedRoles={['COMPANY', 'ADMIN']}><CandidatesPage /></ProtectedRoute>} />
            <Route path="/students" element={<Navigate to="/candidates" replace />} />
            <Route path="/monitoring" element={<ProtectedRoute allowedRoles={['COMPANY', 'ADMIN']}><LiveMonitoringPage /></ProtectedRoute>} />
            <Route path="/reports" element={<ProtectedRoute><ReportsPage /></ProtectedRoute>} />
            <Route path="/reports/:id" element={<ProtectedRoute><InterviewReportPage /></ProtectedRoute>} />

            {/* Admin Portal (Preserved SmartContest Collapsible Sidebar + Extended Modules) */}
            <Route path="/admin/*" element={<ProtectedRoute allowedRoles={['ADMIN']}><AdminDashboard /></ProtectedRoute>} />

            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <BrowserRouter>
          <AuthProvider>
            <SocketProvider>
              <LayoutShell />
            </SocketProvider>
          </AuthProvider>
        </BrowserRouter>
      </ToastProvider>
    </ErrorBoundary>
  );
}
