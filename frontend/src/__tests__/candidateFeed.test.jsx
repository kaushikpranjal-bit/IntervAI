import React from 'react';
import { render, fireEvent, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import MonitorPanel from '../components/interview/MonitorPanel';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isStudent: false, isCompany: true, user: { _id: 'interviewer' } }),
}));
vi.mock('../context/SocketContext', () => ({ useSocket: () => ({ socket: null }) }));
vi.mock('../components/interview/CvProctoringPanel', () => ({ default: () => null }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('keeps candidate and phone feeds separate through tab switches, reconnect and disconnect', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const phone = {}, face = {}, replacement = {}, interviewer = {};
  const panel = stream => <MonitorPanel interview={{}} localStream={interviewer} candidateStream={stream} secondaryStream={phone} />;
  const {container, rerender} = render(panel(null));
  const videos = () => Array.from(container.querySelectorAll('video'));
  expect(screen.getByText('Waiting for candidate camera')).toBeTruthy();
  rerender(panel(face));
  expect(videos()[0].srcObject).toBe(face);
  expect(videos()[0].muted).toBe(true);
  expect(videos()[1].srcObject).toBe(phone);
  fireEvent.click(screen.getByText(/Chat \(/));
  fireEvent.click(screen.getByText(/Dual-Cam/));
  expect(videos()[0].srcObject).toBe(face);
  rerender(panel(replacement));
  expect(videos()[0].srcObject).toBe(replacement);
  rerender(panel(null));
  expect(videos()[0].srcObject).toBeNull();
  expect(videos()[1].srcObject).toBe(phone);
});
