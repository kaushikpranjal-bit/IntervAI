/**
 * Client-side view of a room's Collaborative Rooms configuration. The server sends it as
 * `interview.collab`; this mirrors the server's legacy rule only as a fallback for rooms
 * loaded through older endpoints.
 */
export const SESSION_LABELS = {
  PEER_INTERVIEW: 'Peer Interview',
  GROUP_CODING: 'Group Coding',
};

export const SOURCE_LABELS = {
  LIBRARY: 'Library problem',
  PROBLEM_ID: 'Problem ID',
  AI: 'AI-generated problem',
  CUSTOM: 'Custom problem',
  DISCUSSION: 'Discussion',
  LEGACY: 'Problem',
};

const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : null);

export function isCompanyRoom(interview) {
  if (!interview || interview.mockMode) return false;
  return (
    interview.createdBy?.accountRole === 'COMPANY' || (interview.participants || []).some((p) => p.role === 'COMPANY')
  );
}

export function getCollabConfig(interview) {
  if (!interview || interview.mockMode || isCompanyRoom(interview)) return null;
  if (interview.collab) return interview.collab;
  const looksCollab =
    interview.isCodingRoom ||
    (interview.title || '').startsWith('P2P') ||
    (interview.description || '').includes('Peer-to-peer') ||
    /coding\s*room|collaboration\s*room/i.test(interview.title || '');
  if (!looksCollab) return null;
  const isPeer = /^P2P Mock:/i.test(interview.title || '');
  return {
    legacy: true,
    sessionType: isPeer ? 'PEER_INTERVIEW' : 'GROUP_CODING',
    problemSource: 'LEGACY',
    evaluationMode: 'TESTS',
    testCaseSource: 'PROBLEM',
    maxParticipants: isPeer ? 2 : 6,
    discussionTopic: '',
    interviewerUserId: isPeer ? idOf(interview.p2pRoles?.interviewerUserId) : null,
    candidateUserId: isPeer ? idOf(interview.p2pRoles?.candidateUserId) : null,
    moderatorUserId: idOf(interview.createdBy),
  };
}

/** 'INTERVIEWER' | 'CANDIDATE' | null for a user in a peer interview. */
export function peerRoleOf(config, userId) {
  if (!config || config.sessionType !== 'PEER_INTERVIEW' || !userId) return null;
  if (config.interviewerUserId === String(userId)) return 'INTERVIEWER';
  if (config.candidateUserId === String(userId)) return 'CANDIDATE';
  return null;
}

export const inviteLinkFor = (roomCode) => `${window.location.origin}/room/${encodeURIComponent(roomCode)}`;

/**
 * Seat usage, by the same rule the server enforces at admission:
 *  - Peer interview: two fixed seats held by its two members, online or not.
 *  - Group coding: capacity counts people connected right now; members who left hold no seat.
 */
export function seatSummary(config, participants = [], onlineUserIds = []) {
  if (!config) return null;
  const max = config.maxParticipants;
  if (config.sessionType === 'PEER_INTERVIEW') {
    const used = Math.min(participants.length, max);
    return { basis: 'MEMBERS', used, max, label: `${used} of ${max} places taken` };
  }
  const used = new Set(onlineUserIds.map(String).filter(Boolean)).size;
  const members = participants.length;
  const offline = Math.max(0, members - used);
  return {
    basis: 'ONLINE',
    used,
    max,
    label: `${used} of ${max} online now${offline > 0 ? ` · ${offline} member${offline === 1 ? '' : 's'} offline` : ''}`,
  };
}

/** Distinct user ids from a room presence list ({ userId } entries from room-state / user-joined / user-left). */
export const onlineIdsFromPresence = (presence = []) => [...new Set(presence.map((p) => String(p?.userId || '')).filter(Boolean))];
