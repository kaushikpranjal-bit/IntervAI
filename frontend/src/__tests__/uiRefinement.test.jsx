import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { uniqueItems } from '../utils/uniqueItems';

const auth = vi.hoisted(() => ({
  current: {
    user: { _id: 'stu1', fullName: 'Alex Candidate', accountRole: 'STUDENT' },
    isStudent: true,
    isCompany: false,
    isAdmin: false,
    logout: vi.fn(),
  },
}));
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('../context/ToastContext', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('../context/SocketContext', () => ({ useSocket: () => ({ socket: null }) }));

const authApi = vi.hoisted(() => ({
  getProfileResume: vi.fn(),
  uploadProfileResume: vi.fn(),
  downloadProfileResume: vi.fn(),
}));
vi.mock('../api/authApi', () => ({ default: authApi }));
vi.mock('../api/interviewApi', () => ({ default: {} }));

import Navbar from '../components/Navbar';
import ResumeUploadPanel from '../components/interview/ResumeUploadPanel';

const STORED = {
  fileId: 'f1',
  fileName: 'Alex_Resume.pdf',
  fileType: 'PDF',
  fileSize: 52_000,
  uploadedAt: '2026-12-01T10:00:00.000Z',
  aiParsingStatus: 'COMPLETED',
  name: 'Alex Candidate',
  skills: ['JavaScript', 'React', 'Node.js'],
  technologies: ['javascript', ' React ', 'Docker'],
  projects: ['Realtime editor', 'Realtime editor'],
  experience: [],
  education: ['B.Tech CS'],
  text: 'Alex Candidate - Engineer',
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('uniqueItems', () => {
  it('trims, drops empties and removes case-insensitive duplicates in order', () => {
    expect(uniqueItems(['React', ' react ', 'Node.js', '', null, 'NODE.JS', 'Go'])).toEqual(['React', 'Node.js', 'Go']);
    expect(uniqueItems(undefined)).toEqual([]);
  });
});

describe('Navbar', () => {
  const renderNav = (path = '/dashboard') =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Navbar />
      </MemoryRouter>
    );

  it('keeps every student destination and marks the current page', () => {
    renderNav('/resume');
    const links = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    for (const href of ['/dashboard', '/contests', '/questions', '/resume', '/submissions', '/reports', '/settings']) {
      expect(links).toContain(href);
    }
    expect(screen.getByRole('link', { name: /Resume/ }).className).toContain('active');
  });

  it('opens the interviews menu with all its entries', () => {
    renderNav();
    const trigger = screen.getByRole('button', { name: /Interviews & Rooms/ });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    for (const name of ['Join Interview', 'My Interviews', 'AI Mock Interviews', 'Peer Mock Interviews', 'Group Coding Rooms']) {
      expect(screen.getByRole('link', { name: new RegExp(name) })).toBeTruthy();
    }
  });

  it('toggles the mobile menu and closes it with Escape', () => {
    renderNav();
    const toggle = screen.getByRole('button', { name: 'Open menu' });
    fireEvent.click(toggle);
    expect(document.getElementById('app-nav-links').className).toContain('is-open');
    expect(screen.getByRole('button', { name: 'Close menu' }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.getElementById('app-nav-links').className).not.toContain('is-open');
  });

  it('logs out through the auth context', async () => {
    renderNav();
    fireEvent.click(screen.getByRole('button', { name: /Log out/i }));
    await waitFor(() => expect(auth.current.logout).toHaveBeenCalledTimes(1));
  });
});

describe('ResumeUploadPanel (profile)', () => {
  beforeEach(() => {
    authApi.getProfileResume.mockReset();
    authApi.uploadProfileResume.mockReset();
  });

  it('shows the stored file once, with de-duplicated skills and no duplicate projects', async () => {
    authApi.getProfileResume.mockResolvedValue({ data: { resume: STORED } });
    render(<ResumeUploadPanel mode="profile" />);
    expect(await screen.findByText('Alex_Resume.pdf')).toBeTruthy();
    expect(screen.getByText(/PDF · 51 KB · Uploaded/)).toBeTruthy();
    expect(screen.getByText('AI parsed')).toBeTruthy();
    const chips = Array.from(document.querySelectorAll('.resume-chips .sc-chip')).map((c) => c.textContent);
    expect(chips).toEqual(['JavaScript', 'React', 'Node.js', 'Docker']);
    expect(screen.getAllByText('Realtime editor')).toHaveLength(1);
    // Upload area is tucked away until the user chooses to replace the file
    expect(screen.queryByText('Choose a new resume')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Replace/ }));
    expect(screen.getByText('Choose a new resume')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Choose a new resume')).toBeNull();
  });

  it('shows the upload area when there is no resume and rejects unsupported files', async () => {
    authApi.getProfileResume.mockResolvedValue({ data: { resume: null } });
    const { container } = render(<ResumeUploadPanel mode="profile" />);
    expect(await screen.findByText('Upload your resume')).toBeTruthy();
    const input = container.querySelector('input[type="file"]');
    fireEvent.change(input, { target: { files: [new File(['x'], 'photo.png', { type: 'image/png' })] } });
    expect(screen.getByRole('alert').textContent).toMatch(/Invalid file format/);
    expect(screen.queryByRole('button', { name: /Upload & Parse/ })).toBeNull();
  });

  it('uploads a dropped file with the consent flag and hides the uploader afterwards', async () => {
    authApi.getProfileResume.mockResolvedValue({ data: { resume: null } });
    authApi.uploadProfileResume.mockResolvedValue({ data: { resume: STORED, aiParsingStatus: 'COMPLETED' } });
    render(<ResumeUploadPanel mode="profile" />);
    const zone = (await screen.findByText('Upload your resume')).closest('label');
    const file = new File(['%PDF'], 'cv.pdf', { type: 'application/pdf' });
    fireEvent.drop(zone, { dataTransfer: { files: [file] } });
    const row = screen.getByText('cv.pdf').closest('.resume-upload__selected');
    fireEvent.click(within(row).getByRole('button', { name: /Upload & Parse/ }));
    await waitFor(() => expect(authApi.uploadProfileResume).toHaveBeenCalledTimes(1));
    const form = authApi.uploadProfileResume.mock.calls[0][0];
    expect(form.get('consent')).toBe('true');
    expect(form.get('resume').name).toBe('cv.pdf');
    expect(await screen.findByText('Alex_Resume.pdf')).toBeTruthy();
    expect(screen.queryByText('Choose a new resume')).toBeNull();
  });
});
