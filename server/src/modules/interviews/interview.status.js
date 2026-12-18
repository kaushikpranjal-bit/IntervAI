const CANONICAL = ['CREATED', 'SCHEDULED', 'WAITING', 'ACTIVE', 'COMPLETED', 'CANCELLED', 'EXPIRED'];

const LEGACY_TO_CANONICAL = {
  DRAFT: 'CREATED',
  LIVE: 'ACTIVE',
  IN_PROGRESS: 'ACTIVE'
};

const TRANSITIONS = {
  CREATED: ['SCHEDULED', 'WAITING', 'ACTIVE', 'CANCELLED', 'EXPIRED'],
  SCHEDULED: ['WAITING', 'ACTIVE', 'CANCELLED', 'EXPIRED'],
  WAITING: ['ACTIVE', 'CANCELLED', 'EXPIRED'],
  ACTIVE: ['COMPLETED', 'CANCELLED', 'EXPIRED'],
  COMPLETED: [],
  CANCELLED: [],
  EXPIRED: []
};

const normalizeStatus = (status) => LEGACY_TO_CANONICAL[status] || status;

const isActiveStatus = (status) => normalizeStatus(status) === 'ACTIVE';
const isTerminalStatus = (status) => ['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(normalizeStatus(status));
const canJoinInterview = (status) => ['CREATED', 'SCHEDULED', 'WAITING', 'ACTIVE'].includes(normalizeStatus(status));
const canEnterLiveRoom = (status) => isActiveStatus(status);

const assertTransition = (from, to) => {
  const current = normalizeStatus(from);
  const next = normalizeStatus(to);
  if (current === next) return next;
  if (!TRANSITIONS[current] || !TRANSITIONS[current].includes(next)) {
    const error = new Error(`Interview cannot move from ${from} to ${to}.`);
    error.statusCode = 400;
    throw error;
  }
  return next;
};

const displayStatus = (status) => {
  const normalized = normalizeStatus(status);
  if (normalized === 'ACTIVE') return 'Ongoing';
  if (normalized === 'CREATED' || normalized === 'SCHEDULED') return 'Scheduled';
  if (normalized === 'WAITING') return 'Waiting';
  if (normalized === 'COMPLETED') return 'Completed';
  if (normalized === 'CANCELLED') return 'Cancelled';
  if (normalized === 'EXPIRED') return 'Expired';
  return status;
};

module.exports = {
  CANONICAL,
  TRANSITIONS,
  normalizeStatus,
  isActiveStatus,
  isTerminalStatus,
  canJoinInterview,
  canEnterLiveRoom,
  assertTransition,
  displayStatus
};
