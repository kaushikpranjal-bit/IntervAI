import React from 'react';
import ResumeUploadPanel from '../components/interview/ResumeUploadPanel';

export default function ResumeManagementPage() {
  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Resume Management</h1>
          <p className="sc-subtitle">
            Store your primary PDF or DOCX resume persistently, preview extracted AI insights, and attach it in one click when joining interviews.
          </p>
        </div>
      </div>
      <div style={{ maxWidth: '880px' }}>
        <ResumeUploadPanel mode="profile" isCompany={false} />
      </div>
    </div>
  );
}
