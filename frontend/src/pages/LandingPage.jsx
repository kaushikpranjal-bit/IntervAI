import React from 'react';
import { Link } from 'react-router-dom';
import { Trophy, Video, Code2, Sparkles, ShieldCheck, Users, ArrowRight } from 'lucide-react';
import { motion } from 'framer-motion';

export default function LandingPage() {
  const features = [
    { icon: Trophy, title: 'Online Coding Assessments', desc: 'Timed contests, hidden test cases, Judge0 execution, durable BullMQ grading, and live leaderboards.' },
    { icon: Video, title: 'Live Technical Interviews', desc: 'WebRTC video/audio, screen sharing, collaborative Monaco editor with exclusive token transfer, and chat.' },
    { icon: Sparkles, title: 'AI Interview Assistant', desc: 'Gemini-powered resume question generation, code quality & complexity analysis, and structured mock tracks.' },
    { icon: Users, title: 'Collaborative Rooms', desc: 'Peer mock interviews and group coding rooms with a shared editor, whiteboard, chat and video. Bring your own problem or generate one with AI.' },
    { icon: ShieldCheck, title: 'Dual-Camera & Browser Telemetry', desc: 'Short-lived QR mobile secondary camera pairing and transparent, human-reviewed monitoring signals.' },
    { icon: Code2, title: 'Curated Practice Bank', desc: 'Multi-language sandbox (C, C++, Java, Python, JS) with instant execution and submission history.' },
  ];

  return (
    <div className="sc-page">
      <motion.section
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="glass-card"
        style={{
          padding: '3rem 2.5rem',
          marginBottom: '2rem',
          textAlign: 'center',
          background: 'linear-gradient(155deg, rgba(var(--panel), 0.94) 0%, rgba(var(--panel-deep), 0.9) 100%)',
        }}
      >
        <span className="badge badge-cyan" style={{ marginBottom: '1rem' }}>Unified Assessment &amp; Interview Platform</span>
        <h1 className="sc-title" style={{ fontSize: '2.75rem', marginBottom: '0.85rem' }}>
          IntervAI — Collaborative Coding &amp; AI-Assisted Interviews
        </h1>
        <p style={{ color: 'var(--text-secondary)', maxWidth: '720px', margin: '0 auto 2rem', fontSize: '1.02rem', lineHeight: 1.6 }}>
          One unified platform combining timed coding assessments, live multi-user collaborative coding, WebRTC video interviews, dual-camera proctoring, and Gemini AI evaluation.
        </p>
        <div style={{ display: 'flex', justifyContent: 'center', gap: '1rem', flexWrap: 'wrap' }}>
          <Link to="/login" className="btn btn-primary" style={{ textDecoration: 'none' }}>
            Sign In <ArrowRight size={16} />
          </Link>
          <Link to="/register" className="btn btn-secondary" style={{ textDecoration: 'none' }}>
            Create Candidate Account
          </Link>
        </div>
      </motion.section>

      <div className="sc-grid-3">
        {features.map((f) => {
          const Icon = f.icon;
          return (
            <div key={f.title} className="glass-card">
              <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(99, 102, 241, 0.14)', color: 'var(--color-cyan)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '1rem' }}>
                <Icon size={20} />
              </div>
              <h3 style={{ fontSize: '1.1rem', marginBottom: '0.45rem' }}>{f.title}</h3>
              <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>{f.desc}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
