import React, { useState } from 'react';
import { CalendarRange, BookOpen } from 'lucide-react';
import AdminContestManager from '../components/AdminContestManager';
import AdminProblemManager from '../components/AdminProblemManager';

export default function AssessmentManagerPage() {
  const [tab, setTab] = useState('contests');

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Online Coding Assessments</h1>
          <p className="sc-subtitle">
            Create timed assessments, configure passing cutoffs, shortlist candidates, and launch technical interviews.
          </p>
        </div>
        <div className="proctor-tabs">
          <button type="button" className={`proctor-tab ${tab === 'contests' ? 'active active--rankings' : ''}`} onClick={() => setTab('contests')}>
            <CalendarRange size={14} /> Assessments &amp; Shortlisting
          </button>
          <button type="button" className={`proctor-tab ${tab === 'problems' ? 'active active--formula' : ''}`} onClick={() => setTab('problems')}>
            <BookOpen size={14} /> Problem Bank &amp; Cases
          </button>
        </div>
      </div>

      {tab === 'contests' && <AdminContestManager basePath="/assessments/manage" />}
      {tab === 'problems' && <AdminProblemManager />}
    </div>
  );
}
