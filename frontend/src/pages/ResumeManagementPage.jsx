import React from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, Video, ShieldCheck, ArrowRight } from 'lucide-react';
import ResumeUploadPanel from '../components/interview/ResumeUploadPanel';

const USES = [
  {
    icon: Sparkles,
    title: 'AI mock interviews',
    text: 'Questions and follow-ups are tailored to your skills and projects.',
    to: '/practice',
    cta: 'Start a mock interview',
  },
  {
    icon: Video,
    title: 'Live interviews',
    text: 'Attach it in one click from the waiting room so interviewers can prepare.',
    to: '/join',
    cta: 'Join an interview',
  },
  {
    icon: ShieldCheck,
    title: 'Your control',
    text: 'AI extraction only runs with your consent. Uploading a new file replaces the one on your profile.',
  },
];

export default function ResumeManagementPage() {
  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Resume</h1>
          <p className="sc-subtitle">
            Keep one resume on your profile and reuse it across interviews and AI practice.
          </p>
        </div>
      </div>

      <div className="resume-layout">
        <ResumeUploadPanel mode="profile" isCompany={false} />

        <aside className="glass-card resume-uses" aria-label="Where your resume is used">
          <h2 className="resume-uses__title">Where it&apos;s used</h2>
          <ul className="resume-uses__list">
            {USES.map(({ icon: Icon, title, text, to, cta }) => (
              <li key={title} className="resume-uses__item">
                <span className="resume-uses__icon" aria-hidden="true">
                  <Icon size={16} />
                </span>
                <div>
                  <div className="resume-uses__item-title">{title}</div>
                  <p className="resume-uses__text">{text}</p>
                  {to && (
                    <Link to={to} className="resume-uses__link">
                      {cta} <ArrowRight size={13} />
                    </Link>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
