const SUPPORTED_COMMANDS = new Set(['play-vod', 'play-live', 'play-episode', 'player-control', 'close-player', 'ping']);
const PLAYBACK_PAYLOAD_FIELDS = [
  'id',
  'name',
  'screenshot_uri',
  'logo',
  'year',
  'category_name',
  'tv_genre_id'
];
const EPISODE_PAYLOAD_FIELDS = [
  'seriesId',
  'seriesName',
  'seriesYear',
  'seasonId',
  'seasonName',
  'seasonNumber',
  'episodeId',
  'episodeName',
  'episodeNumber'
];
const PLAYER_CONTROL_ACTIONS = new Set([
  'play',
  'pause',
  'toggle-play',
  'stop',
  'seek',
  'seek-relative',
  'mute-toggle',
  'fullscreen-enter',
  'fullscreen-exit',
  'fullscreen-toggle'
]);
const MAX_COMMANDS = 100;

let nextSeq = 1;
let commands = [];
let playbackStatus = {
  state: 'idle',
  title: '',
  subtitle: '',
  type: '',
  currentTime: 0,
  duration: 0,
  muted: false,
  isFullscreen: false,
  updatedAt: 0
};

function sanitizePayload(type, payload = {}) {
  if (type === 'close-player' || type === 'ping') {
    return {};
  }

  if (type === 'player-control') {
    const action = String(payload.action || '');
    if (!PLAYER_CONTROL_ACTIONS.has(action)) {
      throw new Error(`Unsupported player control action: ${action}`);
    }

    const sanitized = { action };
    if (action === 'seek') {
      const time = Number(payload.time);
      if (!Number.isFinite(time) || time < 0) {
        throw new Error('Seek command requires a non-negative time');
      }
      sanitized.time = time;
    }

    if (action === 'seek-relative') {
      const delta = Number(payload.delta);
      if (!Number.isFinite(delta)) {
        throw new Error('Relative seek command requires a numeric delta');
      }
      sanitized.delta = delta;
    }

    return sanitized;
  }

  if (type === 'play-episode') {
    const sanitized = {};
    for (const field of EPISODE_PAYLOAD_FIELDS) {
      if (payload[field] !== undefined && payload[field] !== null) {
        sanitized[field] = String(payload[field]);
      }
    }

    if (!sanitized.seriesId || !sanitized.seasonId || !sanitized.episodeId) {
      throw new Error('Episode command payload requires seriesId, seasonId, and episodeId');
    }

    if (payload.startFromBeginning === true || payload.startFromBeginning === 'true') {
      sanitized.startFromBeginning = true;
    }

    return sanitized;
  }

  if (!payload || payload.id === undefined || payload.id === null) {
    throw new Error('Remote command payload requires an id');
  }

  const sanitized = {};
  for (const field of PLAYBACK_PAYLOAD_FIELDS) {
    if (payload[field] !== undefined && payload[field] !== null) {
      sanitized[field] = String(payload[field]);
    }
  }

  return sanitized;
}

function enqueueCommand(type, payload = {}) {
  if (!SUPPORTED_COMMANDS.has(type)) {
    throw new Error(`Unsupported remote command: ${type}`);
  }

  const command = {
    seq: nextSeq,
    type,
    payload: sanitizePayload(type, payload),
    createdAt: Date.now()
  };

  nextSeq += 1;
  commands.push(command);

  if (commands.length > MAX_COMMANDS) {
    commands = commands.slice(commands.length - MAX_COMMANDS);
  }

  return command;
}

function getEventsAfter(afterSeq = 0) {
  const seq = Number.parseInt(afterSeq, 10);
  const normalizedSeq = Number.isFinite(seq) && seq > 0 ? seq : 0;
  return commands.filter(command => command.seq > normalizedSeq);
}

function getLatestSeq() {
  return nextSeq - 1;
}

function updatePlaybackStatus(status = {}) {
  playbackStatus = {
    state: String(readStatusValue(status, 'state', playbackStatus.state || 'idle')),
    title: String(readStatusValue(status, 'title', playbackStatus.title || '')),
    subtitle: String(readStatusValue(status, 'subtitle', playbackStatus.subtitle || '')),
    type: String(readStatusValue(status, 'type', playbackStatus.type || '')),
    currentTime: normalizeTime(status.currentTime, playbackStatus.currentTime),
    duration: normalizeTime(status.duration, playbackStatus.duration),
    muted: normalizeBoolean(status.muted, playbackStatus.muted),
    isFullscreen: normalizeBoolean(status.isFullscreen, playbackStatus.isFullscreen),
    updatedAt: Date.now()
  };

  return playbackStatus;
}

function readStatusValue(status, key, fallback) {
  return Object.prototype.hasOwnProperty.call(status, key) ? status[key] : fallback;
}

function normalizeTime(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback || 0;
}

function normalizeBoolean(value, fallback = false) {
  if (value === undefined || value === null) return Boolean(fallback);
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value === 'true';
  return Boolean(value);
}

function getPlaybackStatus() {
  return playbackStatus;
}

function resetForTests() {
  nextSeq = 1;
  commands = [];
  playbackStatus = {
    state: 'idle',
    title: '',
    subtitle: '',
    type: '',
    currentTime: 0,
    duration: 0,
    muted: false,
    isFullscreen: false,
    updatedAt: 0
  };
}

module.exports = {
  enqueueCommand,
  getEventsAfter,
  getLatestSeq,
  updatePlaybackStatus,
  getPlaybackStatus,
  resetForTests
};
