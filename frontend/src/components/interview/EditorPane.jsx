import React, { useState, useEffect, useRef, useCallback } from 'react';
import Editor from '@monaco-editor/react';
import { useSocket } from '../../context/SocketContext';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../utils/theme';
import codingApi from '../../api/codingApi';
import { DEFAULT_CODE, getDefaultCode } from '../../data/defaultProblem';
import {
  Play,
  Send,
  RotateCcw,
  Terminal,
  Clock,
  Cpu,
  CheckCircle2,
  XCircle,
  Lock,
  Unlock,
  ChevronUp,
  ChevronDown,
  Sun,
  Moon,
} from 'lucide-react';

const LANGUAGE_IDS = {
  python: 71,
  javascript: 63,
  typescript: 74,
  cpp: 54,
  java: 62,
  c: 50,
};

const MONACO_LANGUAGE_MAP = {
  python: 'python',
  javascript: 'javascript',
  typescript: 'typescript',
  cpp: 'cpp',
  java: 'java',
  c: 'c',
};

const getStarterCodeForQuestion = (languageKey, question) => {
  // Saved starters are written in JavaScript; other languages get their own template
  const starter = question?.starterCode || question?.driverCode || question?.initialCode || question?.codeTemplate || '';
  if (languageKey === 'javascript' && typeof starter === 'string' && starter.trim()) return starter;
  return getDefaultCode(languageKey, question);
};

const describeTestRun = (cases) =>
  cases
    .map((tc, i) =>
      [
        `Case ${i + 1}: ${tc.passed ? 'PASSED' : 'FAILED'}`,
        `Input:\n${tc.input}`,
        tc.printed ? `Printed:\n${tc.printed}` : '',
        tc.error ? `Error:\n${tc.error}` : `Your answer: ${tc.actualOutput || '(nothing was returned or printed)'}`,
        `Expected: ${tc.expectedOutput}`,
      ]
        .filter(Boolean)
        .join('\n')
    )
    .join('\n\n');

const describePlainRun = (data, status) =>
  [
    data.stdout,
    data.needsInput ? 'Your code compiled. Type a test input under "Custom Input" to run your function.' : '',
    data.compileOutput ? `Compile output:\n${data.compileOutput}` : '',
    data.stderr ? `Error:\n${data.stderr}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
    .trim() || `Execution finished with status: ${status}`;

export default function EditorPane({
  roomCode,
  interviewId,
  interview,
  question,
  onCodeRun,
  // Collaborative Rooms: Submit only where the room grades solutions (and, in peer interviews, for the candidate)
  canSubmit = true,
  evaluationDisabled = false,
}) {
  const [language, setLanguage] = useState(
    interview?.aiMockConfiguration?.language || interview?.workspaceSnapshot?.language || 'javascript'
  );
  const [code, setCode] = useState(() => {
    if (interview?.workspaceSnapshot?.code) return interview.workspaceSnapshot.code;
    return DEFAULT_CODE[language] || DEFAULT_CODE.javascript;
  });
  const [codeVersion, setCodeVersion] = useState(interview?.workspaceSnapshot?.version || 0);
  const { theme: appTheme } = useTheme();
  const [editorTheme, setEditorTheme] = useState(appTheme === 'light' ? 'light' : 'vs-dark');
  useEffect(() => {
    setEditorTheme(appTheme === 'light' ? 'light' : 'vs-dark');
  }, [appTheme]);
  const [customStdin, setCustomStdin] = useState('');
  const [output, setOutput] = useState('');
  const [testResults, setTestResults] = useState([]);
  const [isRunning, setIsRunning] = useState(false);
  const [executionMetrics, setExecutionMetrics] = useState(null);
  const [activeConsoleTab, setActiveConsoleTab] = useState('output'); // 'output' | 'stdin' | 'tests'
  const [consoleHeight, setConsoleHeight] = useState('h-44');

  // Token access state
  const [, setCurrentToken] = useState(null);
  const [hasEditAccess, setHasEditAccess] = useState(!roomCode); // in a room, the server decides
  const [accessRequested, setAccessRequested] = useState(false);
  const [pendingRequests, setPendingRequests] = useState([]);

  const { socket } = useSocket();
  const { user, isStudent } = useAuth();
  const myUserId = String(user?.id || user?._id || '');
  const MAX_SOURCE_CODE_BYTES = 64 * 1024;
  const codeRef = useRef(code);
  codeRef.current = code;
  const versionRef = useRef(codeVersion);
  versionRef.current = codeVersion;
  const roomStateLoadedRef = useRef(false);
  const inFlightSyncRef = useRef(false);
  const pendingSyncRef = useRef(null);
  const inFlightPayloadRef = useRef(null);
  const languageDraftsRef = useRef({});
  const applyRoomStateRef = useRef(null);

  const autosaveKey = interviewId ? `intervai:code:${interviewId}:${question?._id || 'default'}` : null;

  useEffect(() => {
    if (roomStateLoadedRef.current) {
      setOutput('');
      setTestResults([]);
      return;
    }
    const savedLocal = autosaveKey ? localStorage.getItem(autosaveKey) : null;
    if (savedLocal) {
      setCode(savedLocal);
    } else if (interview?.workspaceSnapshot?.code && !question?._id) {
      setCode(interview.workspaceSnapshot.code);
    } else {
      setCode(getStarterCodeForQuestion(language, question));
    }
    setOutput('');
    setTestResults([]);
    // Language changes are handled by handleLanguageChange; reloading here would bring back the old code
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question?._id, autosaveKey]);

  const flushPendingCodeSync = useCallback(() => {
    if (!socket || !roomCode || inFlightSyncRef.current || !pendingSyncRef.current) return;
    const nextPayload = pendingSyncRef.current;
    pendingSyncRef.current = null;
    inFlightSyncRef.current = true;
    inFlightPayloadRef.current = nextPayload;

    socket.emit(
      'code-change',
      {
        roomId: roomCode,
        code: nextPayload.code,
        language: nextPayload.language,
        version: versionRef.current,
      },
      (ack) => {
        inFlightSyncRef.current = false;
        inFlightPayloadRef.current = null;
        if (ack?.ok && typeof ack.version === 'number') {
          versionRef.current = ack.version;
          setCodeVersion(ack.version);
          if (pendingSyncRef.current) {
            flushPendingCodeSync();
          }
          return;
        }
        if (ack?.stale && typeof ack.version === 'number') {
          versionRef.current = ack.version;
          setCodeVersion(ack.version);
          if (nextPayload.replacesDocument && !nextPayload.retried) {
            // A language switch replaces the whole document, so send it again on top of the latest version
            pendingSyncRef.current = pendingSyncRef.current || { ...nextPayload, retried: true };
            flushPendingCodeSync();
            return;
          }
          pendingSyncRef.current = null;
          if (typeof ack.authoritativeCode === 'string') {
            setCode(ack.authoritativeCode);
            if (autosaveKey) localStorage.setItem(autosaveKey, ack.authoritativeCode);
          }
        } else if (ack?.code === 'TOKEN_REQUIRED' || ack?.code === 'TOKEN_READ_ONLY') {
          pendingSyncRef.current = null;
          setHasEditAccess(false);
        }
      }
    );
  }, [socket, roomCode, autosaveKey]);

  // Socket Code & Token Synchronisation
  useEffect(() => {
    if (!socket) return;

    const handleCodeAck = (data) => {
      if (typeof data?.version === 'number' && data.version > versionRef.current) {
        versionRef.current = data.version;
        setCodeVersion(data.version);
      }
    };

    const handleCodeUpdate = (data) => {
      // The acknowledgement handler resends a rejected language switch
      if (data?.staleRejected && inFlightPayloadRef.current?.replacesDocument && !inFlightPayloadRef.current.retried) return;
      if (typeof data?.version === 'number') {
        versionRef.current = data.version;
        setCodeVersion(data.version);
      }
      if (data?.language && data.language !== language) {
        setLanguage(data.language);
      }
      if (data?.code !== undefined && (data?.staleRejected || data.code !== codeRef.current)) {
        if (data?.staleRejected) {
          pendingSyncRef.current = null;
          inFlightSyncRef.current = false;
        }
        setCode(data.code);
        if (autosaveKey) localStorage.setItem(autosaveKey, data.code);
      }
    };

    const handleRoomState = (data) => {
      roomStateLoadedRef.current = true;
      pendingSyncRef.current = null;
      inFlightSyncRef.current = false;
      if (typeof data?.codeVersion === 'number') {
        versionRef.current = data.codeVersion;
        setCodeVersion(data.codeVersion);
      }
      if (data?.language) {
        setLanguage(data.language);
      }
      if (data?.code !== undefined && data.code !== null) {
        setCode(data.code);
        if (autosaveKey) localStorage.setItem(autosaveKey, data.code);
      }
      if (data?.token) {
        setCurrentToken(data.token);
        const holdsOnThisSocket =
          data.token.holderUserId === myUserId &&
          (!data.token.holderSocketId || data.token.holderSocketId === socket.id);
        setHasEditAccess(holdsOnThisSocket);
      } else {
        setCurrentToken(null);
        setHasEditAccess(false);
      }
    };

    applyRoomStateRef.current = handleRoomState;

    const handleTokenUpdate = (data) => {
      const token = data?.token || null;
      setCurrentToken(token);
      if (token) {
        const holdsOnThisSocket =
          token.holderUserId === myUserId &&
          (!token.holderSocketId || token.holderSocketId === socket.id);
        setHasEditAccess(holdsOnThisSocket);
        if (holdsOnThisSocket) setAccessRequested(false);
      } else {
        setHasEditAccess(false);
      }
    };

    const handleTokenRequested = ({ requester }) => {
      if (requester?.userId !== myUserId) {
        setPendingRequests((prev) => {
          if (prev.some((r) => r.userId === requester.userId)) return prev;
          return [...prev, requester];
        });
      }
    };

    const handleTokenRejected = ({ message }) => {
      setHasEditAccess(false);
      setOutput(message || 'You currently have read-only access.');
    };

    socket.on('code-update', handleCodeUpdate);
    socket.on('code:ack', handleCodeAck);
    socket.on('code:change', handleCodeUpdate);
    socket.on('code:sync', handleCodeUpdate);
    socket.on('room-state', handleRoomState);
    socket.on('coding:token:update', handleTokenUpdate);
    socket.on('coding:token:requested', handleTokenRequested);
    socket.on('coding:token:rejected', handleTokenRejected);

    return () => {
      socket.off('code-update', handleCodeUpdate);
      socket.off('code:ack', handleCodeAck);
      socket.off('code:change', handleCodeUpdate);
      socket.off('code:sync', handleCodeUpdate);
      socket.off('room-state', handleRoomState);
      socket.off('coding:token:update', handleTokenUpdate);
      socket.off('coding:token:requested', handleTokenRequested);
      socket.off('coding:token:rejected', handleTokenRejected);
    };
  }, [socket, myUserId, language, autosaveKey]);

  // The join message may have arrived before this editor was on screen
  useEffect(() => {
    if (!socket || !roomCode) return;
    socket.emit('workspace:sync', { roomId: roomCode }, (state) => {
      if (state?.ok) applyRoomStateRef.current?.(state);
    });
  }, [socket, roomCode]);

  const requestCodingToken = () => {
    if (!socket || !roomCode) return;
    setAccessRequested(true);
    socket.emit('coding:token:recover', { roomId: roomCode }, (ack) => {
      if (!ack?.ok) {
        socket.emit('coding:token:request', { roomId: roomCode });
      }
    });
  };

  const grantCodingToken = (requester) => {
    if (!socket || !roomCode) return;
    socket.emit('coding:token:grant', {
      roomId: roomCode,
      targetUserId: requester.userId,
      targetUserName: requester.userName,
      targetSocketId: requester.socketId,
    });
    setPendingRequests((prev) => prev.filter((r) => r.userId !== requester.userId));
  };

  const releaseCodingToken = () => {
    if (!socket || !roomCode) return;
    socket.emit('coding:token:release', { roomId: roomCode });
  };

  const handleCodeChange = (newCode) => {
    const val = newCode ?? '';
    if (new TextEncoder().encode(val).length > MAX_SOURCE_CODE_BYTES) {
      setOutput(`Code exceeds maximum synchronized limit of ${MAX_SOURCE_CODE_BYTES} bytes (64 KB).`);
      return;
    }
    setCode(val);
    if (autosaveKey) localStorage.setItem(autosaveKey, val);
    if (socket && roomCode && hasEditAccess) {
      pendingSyncRef.current = { code: val, language };
      flushPendingCodeSync();
    }
  };

  const handleLanguageChange = (e) => {
    const selected = e.target.value;
    const draftKey = (lang) => `${question?._id || 'default'}:${lang}`;
    languageDraftsRef.current[draftKey(language)] = codeRef.current;
    const nextCode = languageDraftsRef.current[draftKey(selected)] ?? getStarterCodeForQuestion(selected, question);
    setLanguage(selected);
    setCode(nextCode);
    if (autosaveKey) localStorage.setItem(autosaveKey, nextCode);
    if (socket && roomCode && hasEditAccess) {
      pendingSyncRef.current = { code: nextCode, language: selected, replacesDocument: true };
      flushPendingCodeSync();
    }
  };

  const handleRunCode = useCallback(async () => {
    if (isRunning) return;
    setIsRunning(true);
    setActiveConsoleTab('output');
    setOutput('Running your code...');
    setTestResults([]);

    try {
      const response = await codingApi.runCode({
        sourceCode: codeRef.current,
        languageId: LANGUAGE_IDS[language] || 63,
        stdin: customStdin,
        questionId: question?._id || null,
      });

      const data = response?.data || {};
      const stdout = data.stdout || '';
      const stderr = data.stderr || '';
      const status = data.status?.description || 'Unknown';
      const cases = data.testResults || [];
      const passedCount = cases.filter((tc) => tc.passed).length;

      setTestResults(cases);
      setOutput(cases.length ? describeTestRun(cases) : describePlainRun(data, status));
      setExecutionMetrics({
        status: cases.length && data.status?.id === 3 ? (passedCount === cases.length ? 'Passed' : 'Wrong answer') : status,
        runtime: data.time ? `${data.time}s` : '-',
        memory: data.memory ? `${data.memory} KB` : '-',
        casesPassed: cases.length ? `${passedCount} / ${cases.length}` : '-',
      });

      if (onCodeRun) {
        onCodeRun({
          language,
          code: codeRef.current,
          runtime: data.time,
          memory: data.memory,
          status,
          stdout,
          stderr,
        });
      }
    } catch (error) {
      setOutput(`Could not run the code: ${error?.response?.data?.message || error.message}`);
      setExecutionMetrics({ status: 'ERROR', runtime: '-', memory: '-', casesPassed: '-' });
    } finally {
      setIsRunning(false);
    }
  }, [isRunning, language, customStdin, question?._id, onCodeRun]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleRunCode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRunCode]);

  const handleSubmitSolution = async () => {
    if (isRunning) return;
    if (!interviewId) {
      setOutput('Cannot submit: interview ID is missing.');
      return;
    }

    setIsRunning(true);
    setActiveConsoleTab('output');
    setOutput('Running final submission against authoritative test suite...');

    try {
      const idempotencyKey = `${interviewId}:${question?._id || 'none'}:${Date.now()}`;
      const submitResponse = await codingApi.submitCode({
        interviewId,
        questionId: question?._id || null,
        question: question?.prompt || '',
        sourceCode: codeRef.current,
        languageId: LANGUAGE_IDS[language] || 63,
        languageName: language,
        idempotencyKey,
      });

      const data = submitResponse?.data || {};
      const submission = data.submission || data;

      const results = submission.testResults || [];
      setTestResults(results);
      if (results.length > 0) setActiveConsoleTab('tests');

      setOutput(
        [
          'Submission saved successfully.',
          '',
          `Status: ${submission.status || 'UNKNOWN'}`,
          `Score: ${submission.score ?? 0}`,
          `Submission ID: ${submission.submissionId || submission._id || '—'}`,
        ].join('\n')
      );

      const passedCount = results.filter((t) => t.passed).length;
      const totalCount = results.length || 1;

      setExecutionMetrics({
        status: submission.status || 'UNKNOWN',
        runtime: results[0]?.executionTime ? `${results[0].executionTime}s` : '-',
        memory: results[0]?.memory ? `${results[0].memory} KB` : '-',
        casesPassed: `${passedCount} / ${totalCount}`,
      });
    } catch (error) {
      setOutput(`Submission failed: ${error?.response?.data?.message || error?.message || 'Unknown error'}`);
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--bg-primary)', color: 'var(--text-primary)', overflow: 'hidden' }}>
      {pendingRequests.length > 0 && hasEditAccess && (
        <div style={{ background: 'rgba(245,158,11,0.12)', borderBottom: '1px solid rgba(245,158,11,0.3)', padding: '6px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.78rem', color: 'var(--accent-amber)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Clock size={14} />
            <span>
              <strong>{pendingRequests[0].userName}</strong> requested coding access.
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button type="button" onClick={() => grantCodingToken(pendingRequests[0])} className="btn btn-success btn-sm" style={{ padding: '3px 10px', fontSize: '0.72rem' }}>
              Grant
            </button>
            <button type="button" onClick={() => setPendingRequests((prev) => prev.slice(1))} className="btn btn-secondary btn-sm" style={{ padding: '3px 10px', fontSize: '0.72rem' }}>
              Reject
            </button>
          </div>
        </div>
      )}

      {/* Editor Sub-Header */}
      <div style={{ height: '44px', background: 'rgba(var(--panel), 0.9)', borderBottom: '1px solid var(--border-glass)', padding: '0 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0, gap: '8px', overflowX: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          <select
            aria-label="Programming language"
            value={language}
            onChange={handleLanguageChange}
            disabled={!hasEditAccess}
            className="language-select"
            style={{ fontSize: '0.76rem', padding: '4px 8px', height: '30px' }}
          >
            <option value="javascript">JavaScript (Node)</option>
            <option value="python">Python 3</option>
            <option value="cpp">C++ (GCC)</option>
            <option value="typescript">TypeScript</option>
            <option value="java">Java</option>
            <option value="c">C</option>
          </select>

          <button
            type="button"
            onClick={() => setEditorTheme((t) => (t === 'light' ? 'vs-dark' : 'light'))}
            className="btn btn-secondary sc-btn-sm"
            style={{ padding: '4px 8px', height: '30px' }}
            title="Toggle editor theme"
          >
            {editorTheme === 'vs-dark' ? <Sun size={13} color="var(--accent-amber)" /> : <Moon size={13} />}
          </button>

          <button
            type="button"
            disabled={!hasEditAccess}
            onClick={() => {
              const template = getStarterCodeForQuestion(language, question);
              handleCodeChange(template);
              setOutput('');
            }}
            className="btn btn-secondary sc-btn-sm"
            style={{ padding: '4px 8px', height: '30px' }}
            title="Reset code template"
          >
            <RotateCcw size={13} />
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            {hasEditAccess ? (
              <button
                type="button"
                onClick={releaseCodingToken}
                className="btn sc-btn-sm"
                style={{ padding: '4px 10px', height: '30px', fontSize: '0.72rem', whiteSpace: 'nowrap', background: 'rgba(16,185,129,0.12)', color: 'var(--accent-emerald)', border: '1px solid rgba(16,185,129,0.3)' }}
                title="Click to release editing token"
              >
                <Unlock size={11} />
                <span>Edit Access</span>
              </button>
            ) : accessRequested ? (
              <span className="badge badge-medium" style={{ fontSize: '0.7rem', display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}>
                <Clock size={11} />
                <span>Access requested...</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={requestCodingToken}
                className="btn sc-btn-sm"
                style={{ padding: '4px 10px', height: '30px', fontSize: '0.72rem', whiteSpace: 'nowrap', background: 'rgba(245,158,11,0.12)', color: 'var(--accent-amber)', border: '1px solid rgba(245,158,11,0.3)' }}
              >
                <Lock size={11} />
                <span>Request Access</span>
              </button>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          <button type="button" onClick={handleRunCode} disabled={isRunning} className="btn btn-success sc-btn-sm" style={{ height: '30px', whiteSpace: 'nowrap' }} title="Run code (Ctrl+Enter)">
            <Play size={12} />
            <span>{isRunning ? 'Running...' : 'Run Code'}</span>
          </button>

          {isStudent && canSubmit && !evaluationDisabled && (
            <button type="button" onClick={handleSubmitSolution} disabled={isRunning} className="btn btn-primary sc-btn-sm" style={{ height: '30px', whiteSpace: 'nowrap' }} title="Submit solution">
              <Send size={12} />
              <span>Submit</span>
            </button>
          )}
        </div>
      </div>

      {/* Monaco Editor Workspace */}
      <div style={{ flex: 1, minHeight: 0, position: 'relative', background: editorTheme === 'light' ? '#ffffff' : '#1e1e1e' }}>
        <Editor
          height="100%"
          width="100%"
          language={MONACO_LANGUAGE_MAP[language] || 'javascript'}
          value={code}
          theme={editorTheme === 'light' ? 'light' : 'vs-dark'}
          onChange={handleCodeChange}
          loading={
            <div style={{ height: '100%', width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: '0.82rem' }}>
              Loading Monaco Editor...
            </div>
          }
          options={{
            readOnly: !hasEditAccess,
            fontSize: 13,
            fontFamily: "'JetBrains Mono', 'Fira Code', 'Menlo', monospace",
            minimap: { enabled: false },
            automaticLayout: true,
            scrollBeyondLastLine: false,
            lineNumbers: 'on',
            tabSize: 2,
            smoothScrolling: true,
            bracketPairColorization: { enabled: true },
            padding: { top: 10, bottom: 10 },
          }}
        />
        {!hasEditAccess && (
          <div style={{ position: 'absolute', top: '12px', right: '20px', zIndex: 10, background: 'rgba(245,158,11,0.16)', border: '1px solid rgba(245,158,11,0.4)', padding: '4px 10px', borderRadius: '6px', fontSize: '0.72rem', color: 'var(--accent-amber)', fontWeight: 600, pointerEvents: 'none' }}>
            Peer is editing • View-only mode
          </div>
        )}
      </div>

      {/* Execution Console, Custom Stdin & Test Case Results */}
      <div style={{ height: consoleHeight === 'h-64' ? '260px' : '180px', background: 'rgba(var(--panel), 0.95)', borderTop: '1px solid var(--border-glass)', display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
        <div style={{ height: '34px', background: 'rgba(var(--ink), 0.03)', borderBottom: '1px solid var(--border-glass)', padding: '0 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.75rem', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, color: 'var(--text-primary)' }}>
              <Terminal size={13} color="var(--accent-cyan)" />
              <span>Sandbox</span>
            </span>

            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              {[
                { id: 'output', label: 'Output' },
                { id: 'stdin', label: 'Custom Input' },
                ...(evaluationDisabled ? [] : [{ id: 'tests', label: `Test Cases (${testResults.length})` }]),
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveConsoleTab(t.id)}
                  style={{
                    padding: '3px 9px',
                    borderRadius: '5px',
                    fontSize: '0.72rem',
                    fontWeight: 600,
                    border: 'none',
                    cursor: 'pointer',
                    background: activeConsoleTab === t.id ? 'rgba(99,102,241,0.22)' : 'transparent',
                    color: activeConsoleTab === t.id ? 'var(--text-primary)' : 'var(--text-muted)',
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {executionMetrics && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.72rem', fontFamily: 'var(--font-mono)', marginLeft: '6px' }}>
                <span style={{ color: 'var(--accent-emerald)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <CheckCircle2 size={12} />
                  {executionMetrics.status} ({executionMetrics.casesPassed})
                </span>
                <span style={{ color: 'var(--border-glass)' }}>|</span>
                <span style={{ color: 'var(--text-muted)' }}>{executionMetrics.runtime}</span>
                <span style={{ color: 'var(--border-glass)' }}>|</span>
                <span style={{ color: 'var(--text-muted)' }}>{executionMetrics.memory}</span>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => setConsoleHeight(consoleHeight === 'h-44' ? 'h-64' : 'h-44')}
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '2px' }}
              title="Toggle console height"
            >
              {consoleHeight === 'h-44' ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            <button
              type="button"
              onClick={() => {
                setOutput('');
                setTestResults([]);
                setExecutionMetrics(null);
              }}
              style={{ background: 'none', border: 'none', fontSize: '0.72rem', fontWeight: 600, color: 'var(--text-muted)', cursor: 'pointer' }}
            >
              Clear
            </button>
          </div>
        </div>

        <div style={{ flex: 1, padding: '10px 12px', overflowY: 'auto', fontFamily: 'var(--font-mono)', fontSize: '0.78rem', color: 'var(--text-primary)', lineHeight: 1.5, userSelect: 'text' }}>
          {activeConsoleTab === 'stdin' ? (
            <textarea
              value={customStdin}
              onChange={(e) => setCustomStdin(e.target.value)}
              placeholder="Enter custom stdin input for Run Code..."
              className="form-input"
              style={{ width: '100%', height: '100%', fontFamily: 'var(--font-mono)', fontSize: '0.78rem', padding: '8px' }}
            />
          ) : activeConsoleTab === 'tests' ? (
            testResults.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>No test case results yet. Click &quot;Run Code&quot; to check your answer.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {testResults.map((tc, idx) => (
                  <div
                    key={tc.testCaseId || idx}
                    style={{
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: `1px solid ${tc.passed ? 'rgba(16,185,129,0.35)' : 'rgba(244,63,94,0.35)'}`,
                      background: tc.passed ? 'rgba(16,185,129,0.1)' : 'rgba(244,63,94,0.1)',
                      color: tc.passed ? 'var(--accent-emerald)' : 'var(--accent-rose)',
                      fontSize: '0.75rem',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      {tc.passed ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                      <strong>Case {idx + 1} {tc.hidden ? '(Hidden)' : ''}</strong>
                      {!tc.hidden && (
                        <span style={{ color: 'var(--text-secondary)' }}>
                          Input: {String(tc.input).slice(0, 40)} • Expected: {String(tc.expectedOutput).slice(0, 40)} • Got: {String(tc.actualOutput || tc.error || '').slice(0, 40)}
                        </span>
                      )}
                    </div>
                    <strong>{tc.passed ? 'PASSED' : 'FAILED'}</strong>
                  </div>
                ))}
              </div>
            )
          ) : output ? (
            <pre style={{ whiteSpace: 'pre-wrap', color: 'var(--accent-emerald)', fontFamily: 'var(--font-mono)', margin: 0 }}>{output}</pre>
          ) : (
            <div style={{ color: 'var(--text-muted)', fontSize: '0.76rem', fontStyle: 'italic' }}>
              {evaluationDisabled
                ? 'Ready. Click "Run Code" (or Ctrl+Enter) to execute. This room has no test cases, so nothing is graded; use "Custom Input" to pass stdin.'
                : `Ready. Click "Run Code" (or Ctrl+Enter) to execute${isStudent && canSubmit ? ', or "Submit" for authoritative evaluation' : ''}.`}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
