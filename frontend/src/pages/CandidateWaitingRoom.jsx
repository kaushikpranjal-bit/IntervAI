import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Clock3, Maximize2, Mic, ShieldCheck, Smartphone, Wifi, XCircle, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import interviewApi from '../api/interviewApi';
import monitoringApi from '../api/monitoringApi';
import QRCodeView from '../components/ui/QRCodeView';
import ResumeUploadPanel from '../components/interview/ResumeUploadPanel';
import { isInterviewActive } from '../utils/interviewStatus';
import LoadingSpinner from '../components/common/LoadingSpinner';

export default function CandidateWaitingRoom() {
  const { roomCode } = useParams();
  const navigate = useNavigate();
  const { isStudent } = useAuth();
  const { socket } = useSocket();
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [interview, setInterview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [checks, setChecks] = useState({ camera: 'checking', microphone: 'checking', browser: 'pass', fullscreen: 'ready', dualCamera: 'waiting' });
  const [micLevel, setMicLevel] = useState(0);
  const [entering, setEntering] = useState(false);
  const [pairingUrl, setPairingUrl] = useState('');
  const [pairingMeta, setPairingMeta] = useState({ tunnelUrl: '', lanUrl: '' });
  const [pairingLoading, setPairingLoading] = useState(false);
  const [pairingError, setPairingError] = useState('');
  const [isDualCamConnected, setIsDualCamConnected] = useState(false);
  const [monitoringConsent, setMonitoringConsent] = useState(false);

  const normalizedRoom = useMemo(() => String(roomCode || '').toUpperCase(), [roomCode]);

  const isCompanySession = !interview?.mockMode && (
    interview?.createdBy?.accountRole === 'COMPANY' ||
    interview?.participants?.some((p) => p.role === 'COMPANY')
  );
  const requiresDualCamera = Boolean(
    isCompanySession && (interview?.settings?.enableSecondaryCamera || interview?.settings?.enableCameraPrototype)
  );
  const requiresFullscreen = Boolean(interview?.settings?.requireFullscreen);

  useEffect(() => {
    if (!isStudent) return;
    let cancelled = false;
    const load = async () => {
      try {
        setLoading(true);
        try {
          const joinRes = await interviewApi.joinInterview(normalizedRoom);
          if (!cancelled && joinRes?.data?.interview) {
            setInterview(joinRes.data.interview);
            return;
          }
        } catch {}
        const response = await interviewApi.previewInterview(normalizedRoom);
        if (!cancelled) setInterview(response?.data?.interview || null);
      } catch (err) {
        if (!cancelled) setError(err?.response?.data?.message || err?.message || 'Unable to load this interview.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [normalizedRoom, isStudent]);

  useEffect(() => {
    if (!isStudent || !normalizedRoom) return;
    let active = true;
    const poll = async () => {
      try {
        const response = await interviewApi.previewInterview(normalizedRoom);
        const next = response?.data?.interview;
        if (active && next) setInterview(next);
      } catch {}
    };
    const timer = setInterval(poll, 3500);

    if (socket && interview?._id) {
      socket.emit('join-room', { roomId: normalizedRoom, interviewId: interview._id });
      const onStatus = ({ status }) => {
        if (!status) return;
        setInterview((prev) => (prev ? { ...prev, status } : prev));
        poll();
      };
      socket.on('interview:status', onStatus);
      return () => {
        active = false;
        clearInterval(timer);
        socket.off('interview:status', onStatus);
      };
    }

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isStudent, normalizedRoom, socket, interview?._id]);

  // Camera & Microphone Preflight Check
  useEffect(() => {
    let cancelled = false;
    let rafId = null;
    let audioCtx = null;

    async function runMediaChecks() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        setChecks((c) => ({ ...c, camera: 'pass', microphone: 'pass' }));

        try {
          audioCtx = new (window.AudioContext || window.webkitAudioContext)();
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (cancelled) return;
            analyser.getByteFrequencyData(data);
            const avg = data.reduce((a, b) => a + b, 0) / data.length;
            setMicLevel(Math.min(100, Math.round(avg * 1.8)));
            rafId = requestAnimationFrame(tick);
          };
          tick();
        } catch {}
      } catch {
        if (!cancelled) {
          setChecks((c) => ({ ...c, camera: 'fail', microphone: 'fail' }));
        }
      }
    }

    if (navigator.mediaDevices?.getUserMedia) {
      runMediaChecks();
    } else {
      setChecks((c) => ({ ...c, camera: 'fail', microphone: 'fail', browser: 'fail' }));
    }

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (audioCtx) audioCtx.close().catch(() => {});
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const pairingRequest = useRef(0);
  const fetchPairingToken = useCallback((options) => {
    if (!isStudent || !interview?._id) return;
    if (interview.mockMode || interview.settings?.enableSecondaryCamera === false) {
      setChecks((c) => ({ ...c, dualCamera: 'pass' }));
      return;
    }

    const request = ++pairingRequest.current;
    setPairingLoading(true);
    setPairingError('');
    monitoringApi
      .generateDualCamToken(interview._id, options)
      .then((res) => {
        if (request !== pairingRequest.current) return;
        if (res.data?.pairingToken) {
          const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
          const returnedUrl = res.data.pairingUrl || '';
          const tunnelUrl = res.data.tunnelUrl || '';
          const lanUrl = res.data.lanUrl || '';
          const roomParam = interview.roomCode ? `&room=${encodeURIComponent(interview.roomCode)}` : '';

          let finalUrl = returnedUrl;
          if (currentOrigin && !currentOrigin.includes('localhost') && !currentOrigin.includes('127.0.0.1')) {
            finalUrl = `${currentOrigin.replace(/\/$/, '')}/dual-camera?token=${encodeURIComponent(res.data.pairingToken)}&interview=${encodeURIComponent(interview._id)}${roomParam}`;
          } else if (tunnelUrl) {
            finalUrl = tunnelUrl;
          } else if (returnedUrl && !returnedUrl.includes('localhost') && !returnedUrl.includes('127.0.0.1')) {
            finalUrl = returnedUrl;
          } else if (lanUrl) {
            finalUrl = lanUrl;
          }

          setPairingUrl(finalUrl);
          setPairingMeta({ tunnelUrl, lanUrl });
        }
      })
      .catch((err) => {
        if (request !== pairingRequest.current) return;
        if (err?.response?.status === 403) {
          setChecks((c) => ({ ...c, dualCamera: 'pass' }));
        } else {
          setPairingError(err?.response?.data?.message || err?.message || 'Could not generate pairing link');
        }
      })
      .finally(() => { if (request === pairingRequest.current) setPairingLoading(false); });
  }, [isStudent, interview?._id, interview?.mockMode, interview?.roomCode, interview?.settings?.enableSecondaryCamera]);

  useEffect(() => {
    fetchPairingToken();
  }, [fetchPairingToken]);

  useEffect(() => {
    if (!socket || !interview?._id) return undefined;
    socket.emit('dual-camera:query', { interviewId: interview._id, roomCode: normalizedRoom });
    const handleJoined = () => {
      setIsDualCamConnected(true);
      setChecks((c) => ({ ...c, dualCamera: 'pass' }));
    };
    const handleStatus = ({ connected }) => {
      setIsDualCamConnected(Boolean(connected));
      setChecks((c) => ({ ...c, dualCamera: connected ? 'pass' : 'waiting' }));
    };
    socket.on('dual-camera:joined', handleJoined);
    socket.on('dual-camera:status', handleStatus);
    return () => {
      socket.off('dual-camera:joined', handleJoined);
      socket.off('dual-camera:status', handleStatus);
    };
  }, [socket, interview?._id, normalizedRoom]);

  const handleEnterRoom = async () => {
    setEntering(true);
    try {
      if (requiresFullscreen && document.documentElement.requestFullscreen && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen().catch(() => {});
      }
      sessionStorage.setItem(`intervai:preflight:${normalizedRoom}`, 'complete');
      navigate(`/room/${normalizedRoom}`);
    } finally {
      setEntering(false);
    }
  };

  if (loading) return <LoadingSpinner fullScreen label="Preparing waiting room..." />;
  if (error) {
    return (
      <div className="sc-page" style={{ textAlign: 'center', marginTop: '3rem' }}>
        <div className="sc-error-banner" style={{ justifyContent: 'center', marginBottom: '1.5rem' }}>{error}</div>
        <button className="btn btn-secondary" onClick={() => navigate('/dashboard')}>Return to Dashboard</button>
      </div>
    );
  }

  const liveReady = isInterviewActive(interview?.status) || interview?.status === 'ACTIVE';

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <span className="badge badge-upcoming" style={{ marginBottom: '0.5rem' }}>Pre-Interview Waiting Room</span>
          <h1 className="sc-title">{interview?.title || `Room ${normalizedRoom}`}</h1>
          <p className="sc-subtitle">
            Room Code: <strong style={{ color: 'var(--tint-cyan)', fontFamily: 'JetBrains Mono, monospace' }}>{normalizedRoom}</strong> • Status: <strong>{interview?.status}</strong>
          </p>
        </div>
        <div className="sc-row">
          {liveReady ? (
            <button
              className="btn btn-primary"
              disabled={!monitoringConsent || entering}
              onClick={handleEnterRoom}
            >
              {entering ? 'Entering...' : 'Enter Live Interview Room'} <ArrowRight size={16} />
            </button>
          ) : (
            <div className="sc-chip" style={{ padding: '0.5rem 1rem' }}>
              <Clock3 size={15} /> Waiting for interviewer to start session...
            </div>
          )}
        </div>
      </div>

      <div className="sc-grid-2" style={{ alignItems: 'start' }}>
        {/* Left: Device Check + Consent + Dual Camera QR */}
        <div className="sc-stack">
          <div className="glass-card">
            <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}>
              <Wifi size={18} style={{ color: 'var(--color-cyan)' }} /> Camera, Microphone &amp; Browser Check
            </h3>
            <div className="sc-video-tile" style={{ marginBottom: '1rem' }}>
              <video ref={videoRef} autoPlay playsInline muted />
              <div className="sc-video-label">Local Camera Preview</div>
            </div>

            <div style={{ marginBottom: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '5px' }}><Mic size={13} /> Microphone Input Level</span>
                <span>{micLevel}%</span>
              </div>
              <div className="quota-bar">
                <div className="quota-bar__fill" style={{ width: `${micLevel}%`, background: 'linear-gradient(90deg, #06b6d4, #10b981)' }} />
              </div>
            </div>

            <div className="sc-grid-2" style={{ gap: '0.75rem' }}>
              {[
                ['Camera', checks.camera],
                ['Microphone', checks.microphone],
                ['Browser Context', checks.browser],
                ['Secondary Cam', requiresDualCamera ? (isDualCamConnected ? 'pass' : 'waiting') : 'optional'],
              ].map(([label, st]) => (
                <div key={label} className="stat-block" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.82rem' }}>{label}</span>
                  {st === 'pass' ? (
                    <span className="status-chip status-chip--success"><CheckCircle2 size={12} /> Ready</span>
                  ) : st === 'fail' ? (
                    <span className="status-chip status-chip--danger"><XCircle size={12} /> Check Permission</span>
                  ) : (
                    <span className="status-chip status-chip--muted">{st}</span>
                  )}
                </div>
              ))}
            </div>

            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', marginTop: '1.25rem', padding: '0.85rem', borderRadius: '8px', background: 'rgba(99, 102, 241, 0.08)', border: '1px solid rgba(99, 102, 241, 0.25)', cursor: 'pointer' }}>
              <input type="checkbox" checked={monitoringConsent} onChange={(e) => setMonitoringConsent(e.target.checked)} style={{ marginTop: '3px' }} />
              <span style={{ fontSize: '0.84rem', color: 'var(--text-primary)', lineHeight: 1.45 }}>
                <ShieldCheck size={14} style={{ display: 'inline', verticalAlign: 'middle', color: 'var(--color-cyan)', marginRight: '4px' }} />
                I consent to audio/video streaming, collaborative coding logs, and transparent session monitoring signals (tab switches/fullscreen) for human interviewer review.
              </span>
            </label>

            {liveReady && !monitoringConsent && (
              <div style={{ fontSize: '0.78rem', color: 'var(--tint-amber)', marginTop: '0.5rem' }}>
                Please confirm consent above to unlock the Enter Live Interview button.
              </div>
            )}
          </div>

          {requiresDualCamera && (
            <div className="glass-card">
              <div className="sc-between" style={{ marginBottom: '0.75rem' }}>
                <h3 className="sc-section-title"><Smartphone size={18} style={{ color: 'var(--color-accent)' }} /> Secondary Mobile Camera (QR)</h3>
                <button type="button" className="btn btn-secondary sc-btn-sm" onClick={() => fetchPairingToken({ renew: true })} disabled={pairingLoading}>
                  <RefreshCw size={12} /> New QR
                </button>
              </div>
              <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
                Scan this QR code with your phone to stream a secondary desk angle directly to the interviewer via WebRTC.
              </p>
              {pairingError && <div className="sc-error-banner" style={{ marginBottom: '0.75rem' }}>{pairingError}</div>}
              <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', flexWrap: 'wrap' }}>
                {pairingUrl && !isDualCamConnected && !pairingLoading && <QRCodeView value={pairingUrl} />}
                <div style={{ flex: 1, minWidth: '200px' }}>
                  <div className={`status-chip ${isDualCamConnected ? 'status-chip--success' : 'status-chip--warning'}`} style={{ marginBottom: '0.5rem' }}>
                    {isDualCamConnected ? 'Mobile Camera Connected' : 'Waiting for phone scan'}
                  </div>
                  {pairingUrl && !isDualCamConnected && !pairingLoading && (
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', wordBreak: 'break-all' }}>
                      {pairingUrl}
                    </div>
                  )}
                  {!isDualCamConnected && !pairingLoading && window.location.protocol !== 'https:' && pairingMeta.lanUrl && pairingUrl !== pairingMeta.lanUrl && (
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', marginTop: '0.4rem' }}>
                      LAN fallback: {pairingMeta.lanUrl}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right: Resume Upload / Preview in Waiting Room */}
        <div>
          {interview?._id && (
            <ResumeUploadPanel interviewId={interview._id} mode="interview" isCompany={false} />
          )}
        </div>
      </div>
    </div>
  );
}
