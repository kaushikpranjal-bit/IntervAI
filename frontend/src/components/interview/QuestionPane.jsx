import React, { useState } from 'react';
import {
  FileText,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  PanelLeftClose,
  Code2,
  Cpu,
  Layers,
} from 'lucide-react';

export default function QuestionPane({
  interview,
  question,
  questionIndex = 0,
  totalQuestions = 1,
  onNextQuestion,
  onPrevQuestion,
  onCollapse,
}) {
  const [activeTab, setActiveTab] = useState('description');

  const title = question?.topic || interview?.title || 'Technical Problem';
  const type = question?.type || interview?.interviewType || 'CODING';
  const difficulty = (question?.difficulty || 'MEDIUM').toUpperCase();
  const description =
    question?.prompt ||
    interview?.description ||
    'No problem description has been provided for this assessment.';

  const testCases = question?.testCases || [];

  return (
    <aside style={{ height: '100%', display: 'flex', flexDirection: 'column', background: 'rgba(var(--panel), 0.9)', color: 'var(--text-primary)', userSelect: 'none', overflow: 'hidden' }}>
      {/* Pane Header: Problem navigation & collapse control */}
      <div style={{ height: '42px', padding: '0 14px', borderBottom: '1px solid var(--border-glass)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {totalQuestions > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <button
                type="button"
                disabled={questionIndex === 0}
                onClick={onPrevQuestion}
                className="btn btn-secondary btn-sm"
                style={{ padding: '4px', width: '24px', height: '24px' }}
                title="Previous problem"
              >
                <ChevronLeft size={13} />
              </button>
              <span style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)', fontWeight: 700, padding: '0 4px' }}>
                {questionIndex + 1} / {totalQuestions}
              </span>
              <button
                type="button"
                disabled={questionIndex === totalQuestions - 1}
                onClick={onNextQuestion}
                className="btn btn-secondary btn-sm"
                style={{ padding: '4px', width: '24px', height: '24px' }}
                title="Next problem"
              >
                <ChevronRight size={13} />
              </button>
            </div>
          )}
          <span style={{ fontSize: '0.78rem', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '140px' }}>
            {totalQuestions > 1 ? `Problem ${questionIndex + 1}` : 'Problem'}
          </span>
        </div>

        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px', display: 'inline-flex' }}
            title="Collapse problem sidebar"
          >
            <PanelLeftClose size={15} />
          </button>
        )}
      </div>

      {/* Problem Title & Meta Strip */}
      <div style={{ padding: '12px 16px', background: 'rgba(var(--ink), 0.02)', borderBottom: '1px solid var(--border-glass)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
          <span className={`badge ${difficulty === 'EASY' ? 'badge-easy' : difficulty === 'HARD' ? 'badge-hard' : 'badge-medium'}`} style={{ fontSize: '0.66rem' }}>
            {difficulty}
          </span>
          <span className="badge badge-info" style={{ fontSize: '0.66rem' }}>
            {type}
          </span>
        </div>

        <h2 style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.35, margin: 0 }}>
          {title}
        </h2>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', borderBottom: '1px solid var(--border-glass)', background: 'rgba(var(--panel), 0.7)' }}>
        <button
          type="button"
          onClick={() => setActiveTab('description')}
          style={{
            flex: 1,
            padding: '10px',
            fontSize: '0.76rem',
            fontWeight: 600,
            border: 'none',
            borderBottom: activeTab === 'description' ? '2px solid var(--accent-primary)' : '2px solid transparent',
            background: activeTab === 'description' ? 'rgba(99, 102, 241, 0.1)' : 'transparent',
            color: activeTab === 'description' ? 'var(--text-primary)' : 'var(--text-muted)',
            cursor: 'pointer',
          }}
        >
          Description
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('tests')}
          style={{
            flex: 1,
            padding: '10px',
            fontSize: '0.76rem',
            fontWeight: 600,
            border: 'none',
            borderBottom: activeTab === 'tests' ? '2px solid var(--accent-primary)' : '2px solid transparent',
            background: activeTab === 'tests' ? 'rgba(99, 102, 241, 0.1)' : 'transparent',
            color: activeTab === 'tests' ? 'var(--text-primary)' : 'var(--text-muted)',
            cursor: 'pointer',
          }}
        >
          Test Cases ({testCases.length})
        </button>
      </div>

      {/* Tab Content */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px', background: 'transparent', fontSize: '0.82rem', color: 'var(--text-secondary)', userSelect: 'text' }}>
        {activeTab === 'description' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <h3 style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '8px' }}>
                Problem Statement
              </h3>
              <div style={{ fontSize: '0.84rem', color: 'var(--text-primary)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                {description}
              </div>
            </div>

            {question?.examples && question.examples.length > 0 && (
              <div style={{ paddingTop: '12px', borderTop: '1px solid var(--border-glass)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <h3 style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', margin: 0 }}>
                  Examples
                </h3>
                {question.examples.map((ex, idx) => (
                  <div key={idx} style={{ padding: '12px', borderRadius: '8px', background: 'rgba(var(--ink), 0.03)', border: '1px solid var(--border-glass)', fontFamily: 'var(--font-mono)', fontSize: '0.76rem' }}>
                    <div><strong style={{ color: 'var(--text-muted)' }}>Input:</strong> <span style={{ color: 'var(--text-primary)' }}>{ex.input}</span></div>
                    <div><strong style={{ color: 'var(--text-muted)' }}>Output:</strong> <span style={{ color: 'var(--accent-emerald)', fontWeight: 700 }}>{ex.output}</span></div>
                    {ex.explanation && (
                      <div style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-sans)', fontSize: '0.75rem', paddingTop: '6px', fontStyle: 'italic' }}>
                        {ex.explanation}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {question?.constraints && (
              <div style={{ paddingTop: '12px', borderTop: '1px solid var(--border-glass)' }}>
                <h3 style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '6px' }}>
                  Constraints
                </h3>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)', whiteSpace: 'pre-wrap' }}>
                  {Array.isArray(question.constraints) ? question.constraints.join('\n') : question.constraints}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <h3 style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', margin: 0 }}>
              Validation Cases
            </h3>

            {testCases.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {testCases.map((tc, index) => {
                  const isHidden = tc.isHidden || tc.hidden;
                  return (
                    <div
                      key={index}
                      style={{ padding: '12px', borderRadius: '8px', background: 'rgba(var(--ink), 0.03)', border: '1px solid var(--border-glass)', fontFamily: 'var(--font-mono)', fontSize: '0.76rem', display: 'flex', flexDirection: 'column', gap: '6px' }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <strong style={{ color: 'var(--text-primary)' }}>Case #{index + 1}</strong>
                        <span className={`badge ${isHidden ? 'badge-medium' : 'badge-easy'}`}>
                          {isHidden ? 'Hidden' : 'Public'}
                        </span>
                      </div>
                      <div style={{ color: 'var(--text-muted)' }}>
                        Input: <span style={{ color: 'var(--text-primary)' }}>{tc.input || '(empty)'}</span>
                      </div>
                      {!isHidden ? (
                        <div style={{ color: 'var(--text-muted)' }}>
                          Expected: <span style={{ color: 'var(--accent-emerald)', fontWeight: 700 }}>{tc.expectedOutput || tc.expected || '(empty)'}</span>
                        </div>
                      ) : (
                        <div style={{ fontSize: '0.73rem', fontStyle: 'italic', color: 'var(--accent-amber)' }}>
                          Output evaluated by automated Judge0 runner
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div style={{ padding: '16px', borderRadius: '8px', background: 'rgba(var(--ink), 0.03)', border: '1px solid var(--border-glass)', fontSize: '0.78rem', color: 'var(--text-muted)', textAlign: 'center' }}>
                Standard problem sandbox active. Run code with sample inputs to test logic.
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
