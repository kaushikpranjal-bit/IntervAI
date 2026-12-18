/**
 * Collaborative Rooms: one room system with two session types.
 *
 * New rooms store their configuration in `interview.collabRoom`. Rooms created before
 * Collaborative Rooms existed have no `collabRoom.sessionType`; their configuration is
 * derived at read time (never written back), so legacy records and invite links keep working.
 */

const SESSION_TYPES = Object.freeze({
  PEER_INTERVIEW: 'PEER_INTERVIEW',
  GROUP_CODING: 'GROUP_CODING'
});

const PROBLEM_SOURCES = Object.freeze(['LIBRARY', 'AI', 'PROBLEM_ID', 'CUSTOM', 'DISCUSSION']);
const EVALUATION_MODES = Object.freeze({ TESTS: 'TESTS', NONE: 'NONE' });
// PROBLEM = the selected library problem's own test cases
const TEST_CASE_SOURCES = Object.freeze(['PROBLEM', 'AI', 'MANUAL', 'NONE']);

const PEER_MAX_PARTICIPANTS = 2;
const DEFAULT_GROUP_MAX_PARTICIPANTS = 6;
// Video is a full WebRTC mesh (every participant sends to every other one), so the cap is kept low.
const GROUP_MAX_PARTICIPANTS_CEILING = 8;

function getGroupMaxParticipants() {
  const configured = Number(process.env.COLLAB_GROUP_MAX_PARTICIPANTS);
  if (!Number.isInteger(configured) || configured < 2) return DEFAULT_GROUP_MAX_PARTICIPANTS;
  return Math.min(configured, GROUP_MAX_PARTICIPANTS_CEILING);
}

function maxParticipantsFor(sessionType) {
  return sessionType === SESSION_TYPES.PEER_INTERVIEW ? PEER_MAX_PARTICIPANTS : getGroupMaxParticipants();
}

const idOf = (value) => (value && value._id ? String(value._id) : value ? String(value) : null);

/**
 * True for company interviews (a COMPANY created it or sits in it as interviewer).
 * `createdBy` may or may not be populated; when it is not, the participant roles decide.
 */
function isCompanyInterview(interview) {
  if (!interview) return false;
  if (interview.createdBy && typeof interview.createdBy === 'object' && interview.createdBy.accountRole === 'COMPANY') {
    return true;
  }
  return (interview.participants || []).some((p) => p.role === 'COMPANY');
}

/**
 * True for Collaborative Rooms (peer interviews and group coding), old or new.
 * Same rule the room page, the join API and the socket join used separately before.
 */
function isCollabRoom(interview) {
  if (!interview || interview.mockMode || isCompanyInterview(interview)) return false;
  if (interview.collabRoom && interview.collabRoom.sessionType) return true;
  return Boolean(
    interview.isCodingRoom ||
      (interview.title || '').startsWith('P2P') ||
      (interview.description || '').includes('Peer-to-peer') ||
      /coding\s*room|collaboration\s*room/i.test(interview.title || '')
  );
}

/**
 * Legacy rule, checked against the production records that existed at migration time:
 * the old Peer Interviews page always titled rooms "P2P Mock: <topic>"; the old Group Coding
 * page used the user's own title. Nothing else created coding rooms.
 */
function detectLegacySessionType(interview) {
  return /^P2P Mock:/i.test(String(interview?.title || ''))
    ? SESSION_TYPES.PEER_INTERVIEW
    : SESSION_TYPES.GROUP_CODING;
}

/**
 * The effective configuration of a collaborative room, for new and legacy rooms alike.
 * Returns null for anything that is not a collaborative room.
 */
function resolveCollabConfig(interview) {
  if (!isCollabRoom(interview)) return null;
  const stored = interview.collabRoom || {};
  const legacy = !stored.sessionType;
  const sessionType = legacy ? detectLegacySessionType(interview) : stored.sessionType;
  const roles = interview.p2pRoles || {};
  const isPeer = sessionType === SESSION_TYPES.PEER_INTERVIEW;

  return {
    legacy,
    sessionType,
    problemSource: legacy ? 'LEGACY' : stored.problemSource,
    // Every legacy room was created with a problem that has test cases
    evaluationMode: legacy ? EVALUATION_MODES.TESTS : stored.evaluationMode || EVALUATION_MODES.TESTS,
    testCaseSource: legacy ? 'PROBLEM' : stored.testCaseSource || 'NONE',
    maxParticipants: legacy ? maxParticipantsFor(sessionType) : stored.maxParticipants || maxParticipantsFor(sessionType),
    discussionTopic: stored.discussionTopic || '',
    interviewerUserId: isPeer ? idOf(roles.interviewerUserId) : null,
    candidateUserId: isPeer ? idOf(roles.candidateUserId) : null,
    removedUserIds: (stored.removedUserIds || []).map(idOf),
    moderatorUserId: idOf(interview.createdBy)
  };
}

/**
 * How full a room is, by the same rule admission enforces:
 *  - Peer interview: two fixed seats, held by the two members (online or not).
 *  - Group coding: capacity counts people connected right now; members who left do not hold a seat.
 */
function describeSeats(config, { memberCount = 0, onlineCount = 0 } = {}) {
  if (!config) return null;
  const isPeer = config.sessionType === SESSION_TYPES.PEER_INTERVIEW;
  return {
    basis: isPeer ? 'MEMBERS' : 'ONLINE',
    used: isPeer ? Math.min(memberCount, config.maxParticipants) : onlineCount,
    max: config.maxParticipants
  };
}

/** Collab config in the shape the browser receives. */
function toClientConfig(config) {
  if (!config) return null;
  return {
    legacy: config.legacy,
    sessionType: config.sessionType,
    problemSource: config.problemSource,
    evaluationMode: config.evaluationMode,
    testCaseSource: config.testCaseSource,
    maxParticipants: config.maxParticipants,
    discussionTopic: config.discussionTopic,
    interviewerUserId: config.interviewerUserId,
    candidateUserId: config.candidateUserId,
    moderatorUserId: config.moderatorUserId
  };
}

module.exports = {
  SESSION_TYPES,
  PROBLEM_SOURCES,
  EVALUATION_MODES,
  TEST_CASE_SOURCES,
  PEER_MAX_PARTICIPANTS,
  DEFAULT_GROUP_MAX_PARTICIPANTS,
  getGroupMaxParticipants,
  maxParticipantsFor,
  isCompanyInterview,
  isCollabRoom,
  detectLegacySessionType,
  resolveCollabConfig,
  describeSeats,
  toClientConfig
};
