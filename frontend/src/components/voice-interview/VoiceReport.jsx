import React from 'react';
import { Target, Crosshair, MessageCircle, ThumbsUp, AlertCircle, Lightbulb, Mic, Keyboard, CornerDownRight, Loader2 } from 'lucide-react';

const scoreClass = (v) => (v == null ? '' : v >= 75 ? 'good' : v >= 50 ? 'mid' : 'low');

function ScoreTile({ icon: Icon, label, value, hint }) {
  return (
    <div className={`vi-score ${scoreClass(value)}`}>
      <Icon size={18} />
      <div className="vi-score-value">{value == null ? '—' : value}<small>{value == null ? '' : '/100'}</small></div>
      <div className="vi-score-label">{label}</div>
      {hint && <div className="vi-fine">{hint}</div>}
    </div>
  );
}

function List({ icon: Icon, title, items, empty }) {
  return (
    <div className="vi-list">
      <h4><Icon size={16} /> {title}</h4>
      {items?.length ? <ul>{items.map((s, i) => <li key={i}>{s}</li>)}</ul> : <p className="vi-muted">{empty}</p>}
    </div>
  );
}

const FINISH_LABEL = { COMPLETED: 'All questions answered', TIME_UP: 'Time ran out', ENDED_EARLY: 'Ended early' };

/** Final report: measured scores, AI feedback and the full transcript with per-answer feedback. */
export default function VoiceReport({ session }) {
  const ins = session.insights;
  if (!ins || ins.status === 'GENERATING') {
    return <div className="glass-card vi-center"><Loader2 size={22} className="spin" /> <p>Preparing your report…</p></div>;
  }
  const s = ins.scores || {};
  return (
    <div className="vi-report">
      <div className="glass-card">
        <div className="vi-report-head">
          <h2>Interview report</h2>
          <span className="vi-muted">{FINISH_LABEL[session.finishReason] || ''} · {s.answered || 0} answered · {s.skipped || 0} skipped · {s.followUps || 0} follow-ups</span>
        </div>
        <div className="vi-scores">
          <ScoreTile icon={Target} label="Technical accuracy" value={s.technical} />
          <ScoreTile icon={Crosshair} label="Answer relevance" value={s.relevance} />
          <ScoreTile icon={MessageCircle} label="Communication" value={s.communication} />
        </div>
        {s.notEvaluated > 0 && <p className="vi-fine">{s.notEvaluated} answer(s) could not be evaluated and are left out of these averages.</p>}
        {ins.status === 'COMPLETED' && <p className="vi-summary">{ins.summary}</p>}
        {ins.status === 'UNAVAILABLE' && (
          <div className="vi-banner vi-banner-warn"><AlertCircle size={16} /><span>The written AI feedback could not be generated ({ins.reason || 'AI unavailable'}). Scores above are from the answers that were evaluated; the points below come from those individual evaluations.</span></div>
        )}
        {ins.status === 'NO_ANSWERS' && <p className="vi-muted">{ins.summary}</p>}
      </div>

      {ins.status !== 'NO_ANSWERS' && (
        <div className="vi-report-lists">
          <List icon={ThumbsUp} title="Strengths" items={ins.strengths} empty="No clear strengths were identified." />
          <List icon={AlertCircle} title="Weaknesses" items={ins.weaknesses} empty="No specific weaknesses were identified." />
          <List icon={Lightbulb} title="How to improve" items={ins.suggestions} empty="Suggestions are unavailable for this interview." />
        </div>
      )}

      <div className="glass-card">
        <h3 className="vi-card-title">Transcript</h3>
        <ol className="vi-transcript">
          {session.turns.filter((t) => t.status !== 'ASKED').map((t) => (
            <li key={t.turnId} className={t.kind === 'FOLLOW_UP' ? 'vi-followup' : ''}>
              <div className="vi-q">{t.kind === 'FOLLOW_UP' && <CornerDownRight size={14} />} {t.prompt}</div>
              {t.status === 'SKIPPED' ? (
                <div className="vi-muted">Skipped</div>
              ) : (
                <>
                  <div className="vi-a">
                    {t.inputMode === 'TEXT' ? <Keyboard size={13} /> : <Mic size={13} />} {t.answer || (t.code ? '(code only)' : '')}
                  </div>
                  {t.code && <pre className="vi-code">{t.code}</pre>}
                  {t.codeResult && <div className="vi-fine">Judge: {t.codeResult}</div>}
                  {t.evaluationStatus === 'COMPLETED' ? (
                    <div className="vi-feedback">
                      <span className={`vi-pill ${scoreClass(t.technicalScore)}`}>Technical {t.technicalScore}</span>
                      <span className={`vi-pill ${scoreClass(t.relevanceScore)}`}>Relevance {t.relevanceScore}</span>
                      <span className={`vi-pill ${scoreClass(t.communicationScore)}`}>Communication {t.communicationScore}</span>
                      <p>{t.summary}</p>
                    </div>
                  ) : (
                    <div className="vi-fine">Not evaluated{t.evaluationError ? `: ${t.evaluationError}` : ''}</div>
                  )}
                </>
              )}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
