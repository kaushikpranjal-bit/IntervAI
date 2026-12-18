import { describe, it, expect } from 'vitest';
import { seatSummary, onlineIdsFromPresence } from '../utils/collabRoom';

const member = (id) => ({ user: { _id: id, fullName: `User ${id}` }, role: 'STUDENT' });
const group = { sessionType: 'GROUP_CODING', maxParticipants: 6 };
const peer = { sessionType: 'PEER_INTERVIEW', maxParticipants: 2 };

describe('Collaborative Rooms seat count (regression: "7 of 6 places taken")', () => {
  it('group rooms count people connected now, not everyone who ever joined', () => {
    // Seven people have joined over time; one left, so six are connected
    const members = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(member);
    const online = ['a', 'b', 'c', 'd', 'f', 'g'];
    const seats = seatSummary(group, members, online);
    expect(seats.used).toBe(6);
    expect(seats.max).toBe(6);
    expect(seats.used).toBeLessThanOrEqual(seats.max);
    expect(seats.label).toBe('6 of 6 online now · 1 member offline');
  });

  it('a seat frees up when someone leaves', () => {
    const members = ['a', 'b', 'c'].map(member);
    expect(seatSummary(group, members, ['a', 'b']).label).toBe('2 of 6 online now · 1 member offline');
    expect(seatSummary(group, members, ['a', 'b', 'c']).label).toBe('3 of 6 online now');
  });

  it('several tabs of one person count once', () => {
    expect(seatSummary(group, [member('a')], ['a', 'a', 'a']).used).toBe(1);
  });

  it('peer interviews keep two fixed seats held by their members', () => {
    const members = ['a', 'b'].map(member);
    expect(seatSummary(peer, members, ['a']).label).toBe('2 of 2 places taken');
    expect(seatSummary(peer, [member('a')], ['a']).label).toBe('1 of 2 places taken');
  });

  it('is empty outside Collaborative Rooms', () => {
    expect(seatSummary(null, [member('a')], ['a'])).toBeNull();
  });

  it('reads user ids from presence events (room-state / user-joined / user-left)', () => {
    const presence = [
      { socketId: 's1', userId: 'a' },
      { socketId: 's2', userId: 'a' },
      { socketId: 's3', userId: 'b' },
      { socketId: 's4' },
    ];
    expect(onlineIdsFromPresence(presence)).toEqual(['a', 'b']);
    expect(onlineIdsFromPresence(undefined)).toEqual([]);
  });
});
