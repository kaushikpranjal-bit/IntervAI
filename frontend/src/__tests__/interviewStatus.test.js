import { describe, it, expect } from 'vitest';
import {
  normalizeInterviewStatus,
  isInterviewActive,
  isInterviewCompleted,
  isInterviewCancelled,
  isInterviewStartable,
} from '../utils/interviewStatus';

describe('interviewStatus helpers', () => {
  it('normalizes legacy DRAFT/SCHEDULED/LIVE/IN_PROGRESS statuses consistently', () => {
    expect(normalizeInterviewStatus('draft')).toBe('CREATED');
    expect(normalizeInterviewStatus('SCHEDULED')).toBe('CREATED');
    expect(normalizeInterviewStatus('live')).toBe('ACTIVE');
    expect(normalizeInterviewStatus('IN_PROGRESS')).toBe('ACTIVE');
    expect(isInterviewActive('IN_PROGRESS')).toBe(true);
    expect(isInterviewActive('ACTIVE')).toBe(true);
    expect(isInterviewCompleted('completed')).toBe(true);
    expect(isInterviewCancelled('CANCELLED')).toBe(true);
    expect(isInterviewStartable('CREATED')).toBe(true);
    expect(isInterviewStartable('WAITING')).toBe(true);
    expect(isInterviewStartable('ACTIVE')).toBe(false);
  });
});
