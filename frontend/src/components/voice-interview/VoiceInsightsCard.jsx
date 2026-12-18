import React from 'react';
import { Link } from 'react-router-dom';
import { Mic, ThumbsUp, AlertCircle, Lightbulb } from 'lucide-react';

/** Voice interview section of the standard report page. */
export default function VoiceInsightsCard({ insights, interviewId }) {
  if (!insights || insights.status === 'GENERATING') return null;
  const s = insights.scores || {};
  const tile = (label, value) => (
    <div className="vi-score" key={label}>
      <div className="vi-score-value">{value ?? '—'}{value != null && <small>/100</small>}</div>
      <div className="vi-score-label">{label}</div>
    </div>
  );
  const list = (Icon, title, items) => (
    <div className="vi-list">
      <h4><Icon size={15} /> {title}</h4>
      {items?.length ? <ul>{items.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="vi-muted">None recorded.</p>}
    </div>
  );
  return (
    <div className="glass-card vi-insights-card" style={{ marginBottom: '1.25rem' }}>
      <h3 className="sc-section-title" style={{ marginBottom: '1rem' }}>
        <Mic size={18} style={{ color: 'var(--color-primary)' }} /> Voice interview feedback
      </h3>
      <div className="vi-scores">
        {tile('Technical accuracy', s.technical)}
        {tile('Answer relevance', s.relevance)}
        {tile('Communication', s.communication)}
      </div>
      {insights.status === 'COMPLETED' && <p className="vi-summary">{insights.summary}</p>}
      {insights.status === 'UNAVAILABLE' && <p className="vi-muted">Written AI feedback could not be generated for this interview.</p>}
      {insights.status !== 'NO_ANSWERS' && (
        <div className="vi-report-lists">
          {list(ThumbsUp, 'Strengths', insights.strengths)}
          {list(AlertCircle, 'Weaknesses', insights.weaknesses)}
          {list(Lightbulb, 'How to improve', insights.suggestions)}
        </div>
      )}
      <Link className="btn btn-secondary sc-btn-sm" to={`/practice/interview/${interviewId}`}>Open transcript</Link>
    </div>
  );
}
