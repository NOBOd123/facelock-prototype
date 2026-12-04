'use strict';

const MAIN_TRIALS_PER_BLOCK = 3;
const BLOCKS = 2;
const BREAK_MS = 120000;
const TRIAL_TIMEOUT_MS = 90000;
const FACE_PRACTICE_TRIALS = 1;
const MAX_EXTRA_FACE_PRACTICE = 2;
const MAIN_PIN_POOL_SIZE = 100;
const STORE_KEY = 'facetap_final_sessions_v1';
const LEGACY_STORE_KEY = 'facetap_sessions_v2';
const MOUTH_OPEN = 0.45;
const MOUTH_CLOSE = 0.30;
const MOUTH_HOLD_MS = 300;
const SHAKE_WIN_MS = 1000;
const SHAKE_RANGE = 0.22;
const SHAKE_TURNS = 1;
const SHAKE_COOLDOWN_MS = 800;
const FACE_BOX = { x0: 0.30, x1: 0.70, y0: 0.25, y1: 0.75 };
const DEBUG_SIMULATION = new URLSearchParams(window.location.search).get('debug') === '1';
const CONDITION = {
  A: { technique: 'touch', pinLength: 4, label: 'Touch · 4 digits' },
  B: { technique: 'touch', pinLength: 6, label: 'Touch · 6 digits' },
  C: { technique: 'face', pinLength: 4, label: 'Face · 4 digits' },
  D: { technique: 'face', pinLength: 6, label: 'Face · 6 digits' },
};
const ORDER_GROUPS = [
  ['A', 'B', 'D', 'C'],
  ['B', 'C', 'A', 'D'],
  ['C', 'D', 'B', 'A'],
  ['D', 'A', 'C', 'B'],
];
const TRIAL_COLUMNS = [
  'participant_id', 'order_group', 'session_id', 'condition', 'technique', 'pin_length',
  'block', 'trial_in_set', 'trial_index', 'is_practice', 'extra_practice', 'target_pin',
  'entered_pin', 'correct', 'timeout', 'completion_time_ms', 'delete_count', 'invalid',
  'invalid_reason', 'input_source', 'pilot', 'synthetic', 'device', 'timestamp_iso',
];
const RATING_COLUMNS = [
  'participant_id', 'condition', 'block', 'rating', 'timestamp_iso',
];
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
const INVALID_REASONS = [
  'disconnected webcam',
  'tracking lost by system',
  'researcher error',
  'other',
];

const $ = id => document.getElementById(id);
const el = {
  pid: $('pid'),
  setupError: $('setup-error'),
  setupContinue: $('btn-setup-continue'),
  agreement: $('agreement'),
  agreementStart: $('btn-agreement-start'),
  instrStep: $('instr-step'),
  instrTitle: $('instr-title'),
  instrBody: $('instr-body'),
  instrError: $('instruction-error'),
  beginSet: $('btn-begin-set'),
  extraControls: $('extra-practice-controls'),
  addPractice: $('btn-add-practice'),
  extraCount: $('extra-practice-count'),
  target: $('target'),
  conditionLabel: $('cond-label'),
  trialLabel: $('trial-label'),
  cameraStatus: $('camera-status'),
  clock: $('clock'),
  lockStatus: $('lock-status'),
  dots: $('pin-dots'),
  pad: $('pad'),
  countdown: $('countdown'),
  panelFace: $('panel-face'),
  panelTouch: $('panel-touch'),
  mouthMeter: $('m-mouth'),
  trackingMeter: $('m-shake'),
  taskError: $('task-error'),
  startTrial: $('btn-trial-start'),
  nextTrial: $('btn-next'),
  invalid: $('btn-invalid'),
  feedback: $('feedback'),
  video: $('video'),
  videoWrap: $('camera-preview'),
  trackerCanvas: $('camera-tracker'),
  cameraGrid: $('camera-grid'),
  statusLine: $('status-line'),
  breakClock: $('break-clock'),
  summary: $('summary'),
  csvFallback: $('csv-fallback-wrap'),
  csvFallbackLabel: $('csv-fallback-label'),
  csvFallbackText: $('csv-fallback-text'),
  savedInfo: $('saved-info'),
};

const S = {
  session: null,
  flow: 'setup',
  instructionKind: '',
  stage: '',
  block: 1,
  conditionPosition: 0,
  practiceOrder: [],
  practicePosition: 0,
  walkthroughShown: false,
  conditionCode: '',
  technique: 'touch',
  pinLength: 4,
  trials: [],
  trialIndex: 0,
  pendingRepeats: [],
  repeatCursor: {},
  usedPins: { touch: new Set(), face: new Set() },
  extraPracticeByCondition: { C: 0, D: 0 },
  phase: 'waiting',
  pin: [],
  deleteCount: 0,
  trialStartedAtMs: 0,
  countdownEndsAtMs: 0,
  currentOutcome: '',
  currentRowIndex: null,
  invalidCurrent: false,
  invalidReason: '',
  pendingInterventionIndex: null,
  breakEndsAtMs: 0,
  resumePending: false,
  faceSrc: DEBUG_SIMULATION ? 'sim' : 'camera',
  faceReady: false,
  head: { cell: null, nx: null, ny: null, yaw: null, mouth: 0 },
  mouthSince: null,
  mouthLatched: false,
  lockCell: null,
  shakeHistory: [],
  lastShakeAt: -Infinity,
  cameraError: '',
};

let storageError = '';
let cameraStream = null;
let cameraInitPromise = null;
let modelLoadPromise = null;
let modelsLoaded = false;
let faceLoopOn = false;
let simTimer = null;
let countdownTimer = null;
let trialTimer = null;
let breakTimer = null;

function show(screenId) {
  document.querySelectorAll('.screen').forEach(screen => {
    screen.classList.toggle('active', screen.id === screenId);
  });
}

function seedOf(text) {
  let hash = 2166136261;
  for (const character of text) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = seed + 0x6D2B79F5 | 0;
    let value = Math.imul(seed ^ seed >>> 15, 1 | seed);
    value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function shuffle(items, random) {
  const result = items.slice();
  for (let index = result.length - 1; index > 0; index--) {
    const swapIndex = Math.floor(random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function isValidPin(pin) {
  if (new Set(pin).size !== pin.length) return false;
  for (let index = 1; index < pin.length; index++) {
    if (pin[index] === pin[index - 1]) return false;
    if (index > 1) {
      const first = Number(pin[index - 2]);
      const second = Number(pin[index - 1]);
      const third = Number(pin[index]);
      if ((second - first === 1 && third - second === 1) ||
          (second - first === -1 && third - second === -1)) return false;
    }
  }
  return true;
}

function randomPin(random, length) {
  for (let attempt = 0; attempt < 1000; attempt++) {
    let pin = '';
    for (let digit = 0; digit < length; digit++) pin += Math.floor(random() * 10);
    if (isValidPin(pin)) return pin;
  }
  throw new Error(`Unable to generate a valid ${length}-digit PIN.`);
}

function makePinPool(length, count, seed, used) {
  const random = mulberry32(seed);
  const frequencies = Array(10).fill(0);
  const pins = [];
  while (pins.length < count) {
    let bestPin = null;
    let bestScore = Infinity;
    for (let attempt = 0; attempt < 600; attempt++) {
      const candidate = randomPin(random, length);
      if (used.has(candidate)) continue;
      const nextFrequencies = frequencies.slice();
      for (const digit of candidate) nextFrequencies[Number(digit)]++;
      const mean = nextFrequencies.reduce((sum, value) => sum + value, 0) / nextFrequencies.length;
      const score = nextFrequencies.reduce((sum, value) => sum + (value - mean) ** 2, 0);
      if (score < bestScore) {
        bestPin = candidate;
        bestScore = score;
      }
    }
    if (!bestPin) throw new Error(`Unable to build the ${length}-digit PIN list.`);
    pins.push(bestPin);
    used.add(bestPin);
    for (const digit of bestPin) frequencies[Number(digit)]++;
  }
  return pins;
}

function buildPinLists() {
  const usedFourDigitPins = new Set();
  const usedSixDigitPins = new Set();
  return {
    practice4: makePinPool(4, 20, seedOf('facetap-practice-4'), usedFourDigitPins),
    practice6: makePinPool(6, 20, seedOf('facetap-practice-6'), usedSixDigitPins),
    'list1-4': makePinPool(4, MAIN_PIN_POOL_SIZE, seedOf('facetap-main-4-list1'), usedFourDigitPins),
    'list2-4': makePinPool(4, MAIN_PIN_POOL_SIZE, seedOf('facetap-main-4-list2'), usedFourDigitPins),
    'list1-6': makePinPool(6, MAIN_PIN_POOL_SIZE, seedOf('facetap-main-6-list1'), usedSixDigitPins),
    'list2-6': makePinPool(6, MAIN_PIN_POOL_SIZE, seedOf('facetap-main-6-list2'), usedSixDigitPins),
  };
}

const PIN_LISTS = buildPinLists();

function participantConfig(pid) {
  if (/^PILOT[12]$/i.test(pid)) {
    const number = Number(pid.match(/\d+$/)[0]);
    return {
      group: 1,
      order: ORDER_GROUPS[0].slice(),
      pilot: 1,
      listAssignment: number % 2 === 0
        ? { touch: 'list1', face: 'list2' }
        : { touch: 'list2', face: 'list1' },
    };
  }
  const match = /^P(0[1-8])$/i.exec(pid);
  if (!match) return null;
  const number = Number(match[1]);
  const group = ((number - 1) % ORDER_GROUPS.length) + 1;
  return {
    group,
    order: ORDER_GROUPS[group - 1].slice(),
    pilot: 0,
    listAssignment: number % 2 === 0
      ? { touch: 'list1', face: 'list2' }
      : { touch: 'list2', face: 'list1' },
  };
}

function updateParticipantPreview() {
  const pid = el.pid.value;
  const config = participantConfig(pid);
  const preview = $('participant-preview');
  el.setupError.textContent = '';
  el.setupContinue.disabled = !config;
  if (!config) {
    preview.classList.add('hidden');
    return;
  }
  preview.classList.remove('hidden');
  const plannedOrder = config.order.map(code => {
    const condition = CONDITION[code];
    const technique = condition.technique === 'touch' ? 'Touch' : 'Face';
    return `${code} (${technique} ${condition.pinLength})`;
  }).join(' → ');
  $('planned-order').textContent =
    `Group ${config.group} · Main order after Face practice: ${plannedOrder}${config.pilot ? ' · PILOT' : ''}`;
  $('pin-assignment').textContent =
    `PIN lists · Touch: ${config.listAssignment.touch}; Face: ${config.listAssignment.face}`;
}

function readSessions() {
  const raw = localStorage.getItem(STORE_KEY);
  if (!raw) return [];
  const sessions = JSON.parse(raw);
  if (!Array.isArray(sessions)) throw new Error('Saved data is not a session list.');
  return sessions;
}

function setStorageError(error) {
  storageError = `Saved data problem: ${error.message}`;
  console.error(storageError);
  if (el.savedInfo) el.savedInfo.textContent = storageError;
  if (el.taskError && S.flow === 'task') el.taskError.textContent = storageError;
}

function captureProgress() {
  return {
    flow: S.flow,
    instructionKind: S.instructionKind,
    stage: S.stage,
    block: S.block,
    conditionPosition: S.conditionPosition,
    practiceOrder: S.practiceOrder.slice(),
    practicePosition: S.practicePosition,
    walkthroughShown: S.walkthroughShown,
    conditionCode: S.conditionCode,
    technique: S.technique,
    pinLength: S.pinLength,
    trials: S.trials,
    trialIndex: S.trialIndex,
    pendingRepeats: S.pendingRepeats,
    repeatCursor: S.repeatCursor,
    usedPins: {
      touch: [...S.usedPins.touch],
      face: [...S.usedPins.face],
    },
    extraPracticeByCondition: { ...S.extraPracticeByCondition },
    phase: S.phase,
    pin: S.pin.slice(),
    deleteCount: S.deleteCount,
    trialStartedAtMs: S.trialStartedAtMs,
    countdownEndsAtMs: S.countdownEndsAtMs,
    currentOutcome: S.currentOutcome,
    currentRowIndex: S.currentRowIndex,
    invalidCurrent: S.invalidCurrent,
    invalidReason: S.invalidReason,
    pendingInterventionIndex: S.pendingInterventionIndex,
    breakEndsAtMs: S.breakEndsAtMs,
    resumePending: S.resumePending,
  };
}

function refreshSavedInfo() {
  if (!el.savedInfo) return;
  try {
    const sessions = readSessions();
    storageError = '';
    const rows = sessions.reduce((sum, session) => sum + (session.rows || []).length, 0);
    el.savedInfo.textContent = sessions.length
      ? `${sessions.length} saved session(s) · ${rows} trial rows in this browser.`
      : 'No saved data in this browser yet.';
  } catch (error) {
    setStorageError(error);
  }
}

function saveSession() {
  if (!S.session) return false;
  try {
    S.session.progress = captureProgress();
    const sessions = readSessions();
    const index = sessions.findIndex(session => session.session_id === S.session.session_id);
    if (index >= 0) sessions[index] = S.session;
    else sessions.push(S.session);
    localStorage.setItem(STORE_KEY, JSON.stringify(sessions));
    storageError = '';
    refreshSavedInfo();
    return true;
  } catch (error) {
    setStorageError(error);
    return false;
  }
}

function pauseOtherActiveSessions() {
  try {
    const sessions = readSessions();
    let changed = false;
    for (const session of sessions) {
      if (session.status === 'active') {
        session.status = 'paused';
        changed = true;
      }
    }
    if (changed) localStorage.setItem(STORE_KEY, JSON.stringify(sessions));
  } catch (error) {
    setStorageError(error);
  }
}

function refreshSavedSessions() {
  try {
    const sessions = readSessions();
    const active = sessions
      .filter(session => session.status === 'active' && session.progress)
      .sort((left, right) => String(right.started_at).localeCompare(String(left.started_at)))[0];
    if (!active) return;
    const progress = active.progress;
    const location = progress.flow === 'post-questionnaire'
      ? 'post-questionnaire'
      : progress.conditionCode
        ? `${progress.stage === 'face-practice' ? 'face practice' : `Block ${progress.block}`} · ${progress.conditionCode}`
        : 'instructions';
    if (!window.confirm(`Resume ${active.participant_id} (${location}) at the same trial?`)) return;
    restoreSession(active);
  } catch (error) {
    setStorageError(error);
  }
}

function restoreSession(session) {
  const progress = session.progress;
  S.session = session;
  Object.assign(S, progress);
  S.session = session;
  S.usedPins = {
    touch: new Set(progress.usedPins.touch),
    face: new Set(progress.usedPins.face),
  };
  S.faceSrc = DEBUG_SIMULATION ? 'sim' : 'camera';
  S.faceReady = false;
  S.head = { cell: null, nx: null, ny: null, yaw: null, mouth: 0 };
  S.mouthSince = null;
  S.mouthLatched = false;
  S.lockCell = null;
  S.shakeHistory = [];
  S.lastShakeAt = -Infinity;
  stopTimers();
  el.statusLine.textContent = `${session.participant_id} · resumed`;
  switch (S.flow) {
    case 'instructions':
      renderInstructions();
      break;
    case 'walkthrough':
      show('screen-walkthrough');
      break;
    case 'task':
      restoreTask();
      break;
    case 'rating':
      renderRating();
      break;
    case 'break':
      show('screen-break');
      startBreak();
      break;
    case 'post-questionnaire':
      renderPostQuestionnaire();
      break;
    case 'finish':
      renderFinish();
      break;
    default:
      show('screen-setup');
  }
}

function stopTimers() {
  clearInterval(countdownTimer);
  clearInterval(trialTimer);
  clearInterval(breakTimer);
  clearInterval(simTimer);
  countdownTimer = null;
  trialTimer = null;
  breakTimer = null;
  simTimer = null;
}

function createSession(pid, config) {
  const now = new Date();
  return {
    session_id: `${pid}_${now.getTime()}`,
    participant_id: pid,
    order_group: config.group,
    order: config.order.slice(),
    list_assignment: { ...config.listAssignment },
    pilot: config.pilot,
    synthetic: 0,
    agreement: 1,
    agreement_timestamp_iso: now.toISOString(),
    started_at: now.toISOString(),
    status: 'active',
    rows: [],
    ratings: [],
    researcher_interventions: [],
    progress: null,
  };
}

function setCameraStatus(message, state) {
  const status = el.cameraStatus;
  if (!status) return;
  status.className = `camera-status ${state || ''}`.trim();
  status.querySelector('span').textContent = message;
}

function setStatus(kind, text) {
  el.lockStatus.className = `lock-status ${kind}`;
  el.lockStatus.textContent = text;
}

function setMeter(meter, value) {
  if (!meter) return;
  meter.style.width = `${Math.max(0, Math.min(1, value)) * 100}%`;
}

function renderDots() {
  [...el.dots.children].forEach((dot, index) => {
    dot.classList.toggle('on', index < S.pin.length);
    dot.classList.toggle('hidden', index >= S.pinLength);
  });
}

function setHover(index) {
  [...el.pad.children].forEach((cell, cellIndex) => {
    cell.classList.toggle('hover', index === cellIndex);
  });
}

function flashCell(key) {
  const cell = [...el.pad.children].find(button => button.dataset.key === key);
  if (!cell) return;
  cell.classList.add('pressed');
  setTimeout(() => cell.classList.remove('pressed'), 150);
}

function createKeypad() {
  KEYS.forEach((key, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `cell${key === '' ? ' blank' : ''}${key === '⌫' ? ' fn' : ''}`;
    button.textContent = key;
    button.dataset.key = key;
    button.dataset.index = String(index);
    button.setAttribute('aria-label', key === '⌫' ? 'Delete last digit' : key || 'Blank');
    button.disabled = key === '';
    el.pad.appendChild(button);
  });
  for (let index = 0; index < 6; index++) el.dots.appendChild(document.createElement('span'));
}

function isIOSDevice() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function showCsvFallback(filename, text) {
  el.csvFallback.classList.remove('hidden');
  el.csvFallbackLabel.textContent = `${filename} · select and copy`;
  el.csvFallbackText.value = text;
  el.csvFallbackText.focus();
  el.csvFallbackText.select();
}

function downloadCsv(filename, text) {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return true;
  } catch (error) {
    console.error(`CSV download failed: ${error.message}`);
    $('finish-prompt').textContent = `Download unavailable (${error.message}). Use the CSV text controls below to copy the files.`;
    return false;
  }
}

function csvEscape(value) {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCSV(rows, columns) {
  return [columns.join(',')]
    .concat(rows.map(row => columns.map(column => csvEscape(row[column])).join(',')))
    .join('\r\n');
}

function trialCSV() {
  return toCSV(S.session ? S.session.rows : [], TRIAL_COLUMNS);
}

function ratingCSV() {
  return toCSV(S.session ? S.session.ratings : [], RATING_COLUMNS);
}

function downloadCurrentCSVs() {
  if (!S.session) return;
  const trialsFilename = `${S.session.participant_id}_trials.csv`;
  const ratingsFilename = `${S.session.participant_id}_ratings.csv`;
  const trials = trialCSV();
  const ratings = ratingCSV();
  const trialsDownloaded = downloadCsv(trialsFilename, trials);
  const ratingsDownloaded = downloadCsv(ratingsFilename, ratings);

  if (isIOSDevice() || !trialsDownloaded || !ratingsDownloaded) {
    showCsvFallback(trialsFilename, trials);
  }
}

function beginAgreement() {
  const pid = el.pid.value;
  if (!participantConfig(pid)) {
    el.setupError.textContent = 'Select a participant ID before continuing.';
    return;
  }
  el.agreement.checked = false;
  el.agreementStart.disabled = true;
  $('agreement-error').textContent = '';
  show('screen-consent');
}

function startNewSession() {
  if (!el.agreement.checked) {
    $('agreement-error').textContent = 'Agreement is required to continue.';
    return;
  }
  const pid = el.pid.value;
  const config = participantConfig(pid);
  if (!config) {
    show('screen-setup');
    el.setupError.textContent = 'Select a valid participant ID.';
    return;
  }
  pauseOtherActiveSessions();
  S.session = createSession(pid, config);
  S.flow = 'instructions';
  S.instructionKind = 'overview';
  S.stage = 'face-practice';
  S.block = 1;
  S.conditionPosition = 0;
  S.practiceOrder = config.order.filter(code => CONDITION[code].technique === 'face');
  S.practicePosition = 0;
  S.walkthroughShown = false;
  S.extraPracticeByCondition = { C: 0, D: 0 };
  S.usedPins = { touch: new Set(), face: new Set() };
  S.resumePending = false;
  el.statusLine.textContent = pid;
  saveSession();
  renderInstructions();
}

function buildPracticeTrials(code, extraCount, participantId) {
  const condition = CONDITION[code];
  const pool = PIN_LISTS[`practice${condition.pinLength}`];
  const trials = Array.from({ length: FACE_PRACTICE_TRIALS + extraCount }, (_, index) => ({
    pin: pool[index],
    pinListId: 'practice',
    practice: true,
    extraPractice: index >= FACE_PRACTICE_TRIALS,
    repeatQueued: false,
  }));
  return shuffle(trials, mulberry32(seedOf(`${participantId}|face-practice|${code}`)))
    .map((trial, index) => ({ ...trial, trialInSet: index + 1 }));
}

function buildMainTrials(code, block) {
  const condition = CONDITION[code];
  const listId = S.session.list_assignment[condition.technique];
  const pool = PIN_LISTS[`${listId}-${condition.pinLength}`];
  const first = (block - 1) * MAIN_TRIALS_PER_BLOCK;
  const trials = Array.from({ length: MAIN_TRIALS_PER_BLOCK }, (_, index) => {
    const pin = pool[first + index];
    if (!pin) throw new Error(`PIN list ${listId} has no trial ${first + index + 1}.`);
    S.usedPins[condition.technique].add(pin);
    return {
      pin,
      pinListId: listId,
      practice: false,
      extraPractice: false,
      trialInSet: index + 1,
      repeatQueued: false,
    };
  });
  return trials;
}

function setCondition(code) {
  S.conditionCode = code;
  S.technique = CONDITION[code].technique;
  S.pinLength = CONDITION[code].pinLength;
  el.conditionLabel.textContent = CONDITION[code].label;
  el.panelFace.classList.toggle('hidden', S.technique !== 'face');
  el.panelTouch.classList.toggle('hidden', S.technique !== 'touch');
  if (S.technique === 'touch') {
    setCameraStatus('Camera idle', '');
    setHover(null);
    setCameraGridCell(null);
    clearCameraTrackers();
  } else if (S.faceSrc === 'sim') {
    setCameraStatus('Debug simulation', 'searching');
  }
}

function updateCameraPreviewAspect() {
  if (!el.video.videoWidth || !el.video.videoHeight) return;
  el.videoWrap.style.aspectRatio = `${el.video.videoWidth} / ${el.video.videoHeight}`;
}

function clearCameraTrackers() {
  const canvas = el.trackerCanvas;
  if (!canvas) return;
  const context = canvas.getContext('2d');
  if (context) context.clearRect(0, 0, canvas.width, canvas.height);
}

function drawCameraTrackers(positions) {
  const canvas = el.trackerCanvas;
  const rect = el.videoWrap.getBoundingClientRect();
  const deviceScale = window.devicePixelRatio || 1;
  const width = Math.round(rect.width * deviceScale);
  const height = Math.round(rect.height * deviceScale);
  if (!width || !height) {
    clearCameraTrackers();
    return;
  }
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  const context = canvas.getContext('2d');
  if (!context) return;
  context.setTransform(deviceScale, 0, 0, deviceScale, 0, 0);
  context.clearRect(0, 0, rect.width, rect.height);
  if (!positions || !el.video.videoWidth || !el.video.videoHeight) return;

  const scale = Math.max(rect.width / el.video.videoWidth, rect.height / el.video.videoHeight);
  const offsetX = (rect.width - el.video.videoWidth * scale) / 2;
  const offsetY = (rect.height - el.video.videoHeight * scale) / 2;
  const drawDot = (position, color, radius) => {
    context.beginPath();
    context.arc(position.x * scale + offsetX, position.y * scale + offsetY, radius, 0, Math.PI * 2);
    context.fillStyle = color;
    context.fill();
    context.lineWidth = 2;
    context.strokeStyle = 'rgba(12, 21, 19, .9)';
    context.stroke();
  };

  drawDot(positions[30], '#fbbf24', 5);
  const mouthColor = S.head.mouth > MOUTH_OPEN ? '#f87171' : '#93c5fd';
  [60, 62, 64, 66].forEach(index => drawDot(positions[index], mouthColor, 3.5));
}

function setCameraGridCell(index) {
  if (!el.cameraGrid) return;
  [...el.cameraGrid.children].forEach((cell, cellIndex) => {
    cell.classList.toggle('selected', cellIndex === index);
  });
}

function positionCameraGrid() {
  el.cameraGrid.style.left = `${(1 - FACE_BOX.x1) * 100}%`;
  el.cameraGrid.style.top = `${FACE_BOX.y0 * 100}%`;
  el.cameraGrid.style.width = `${(FACE_BOX.x1 - FACE_BOX.x0) * 100}%`;
  el.cameraGrid.style.height = `${(FACE_BOX.y1 - FACE_BOX.y0) * 100}%`;
}

function resetTrialState() {
  S.phase = 'waiting';
  S.pin = [];
  S.deleteCount = 0;
  S.trialStartedAtMs = 0;
  S.countdownEndsAtMs = 0;
  S.currentOutcome = '';
  S.currentRowIndex = null;
  S.invalidCurrent = false;
  S.invalidReason = '';
  S.pendingInterventionIndex = null;
  S.mouthSince = null;
  S.mouthLatched = S.head.mouth > MOUTH_CLOSE;
  S.lockCell = null;
  S.shakeHistory = [];
  S.lastShakeAt = -Infinity;
}

function displayTask() {
  const trial = S.trials[S.trialIndex];
  if (!trial) throw new Error('The active condition has no current trial.');
  el.target.textContent = trial.pin;
  el.trialLabel.textContent = `${S.stage === 'face-practice' ? 'Face practice' : `Block ${S.block}`} · Trial ${trial.trialInSet}`;
  el.taskError.textContent = '';
  el.feedback.textContent = '';
  el.feedback.className = 'feedback';
  el.clock.textContent = '0.0 s';
  el.countdown.classList.add('hidden');
  setStatus('ready', 'Locked');
  renderDots();
  updateTaskActions();
}

function updateTaskActions() {
  const waiting = S.phase === 'waiting';
  const counting = S.phase === 'countdown';
  const active = S.phase === 'input';
  const done = S.phase === 'done';
  el.startTrial.classList.toggle('hidden', !waiting);
  el.startTrial.disabled = !waiting;
  el.nextTrial.classList.toggle('hidden', !done);
  const invalidAllowed = active || (done && S.currentOutcome === 'correct');
  el.invalid.disabled = !invalidAllowed || S.invalidCurrent;
  el.invalid.classList.toggle('flagged', S.invalidCurrent);
  el.countdown.classList.toggle('hidden', !counting);
  el.countdown.setAttribute('aria-hidden', String(!counting));
}

async function enterTask(resume) {
  if (!resume) resetTrialState();
  S.flow = 'task';
  show('screen-task');
  setCondition(S.conditionCode);
  displayTask();
  if (S.technique === 'face' && S.faceSrc === 'camera') {
    el.startTrial.disabled = true;
    const ready = await ensureCamera();
    if (!ready) {
      S.flow = 'instructions';
      show('screen-instructions');
      el.instrError.textContent = S.cameraError || 'Webcam face tracking is required. Allow camera access, then try again.';
      saveSession();
      return false;
    }
  }
  S.resumePending = false;
  if (S.technique === 'face') {
    if (S.faceSrc === 'sim') startSimulation();
    else startFaceLoop();
  }
  if (S.phase === 'countdown') runCountdown();
  else if (S.phase === 'input') runTrialTimer();
  else if (S.phase === 'done') renderCompletedTrial();
  updateTaskActions();
  saveSession();
  return true;
}

function renderInstructions() {
  show('screen-instructions');
  el.instrError.textContent = '';
  el.extraControls.classList.add('hidden');
  if (S.instructionKind === 'overview') {
    el.instrStep.textContent = 'SESSION INSTRUCTIONS';
    el.instrTitle.textContent = 'What to expect';
    el.instrBody.innerHTML =
      '<p>First, complete one face practice trial for each face condition in the participant’s order. Extra face practice can be added if needed.</p>' +
      '<p>Then complete two blocks in the assigned order. Each condition has three trials, followed by a 1–7 ease rating. A two-minute break separates the blocks.</p>' +
      '<p>Touch trials use the on-screen keypad. Face trials require the front camera. The target PIN remains visible during each trial.</p>';
    el.beginSet.textContent = 'Begin face practice';
    return;
  }
  if (S.instructionKind === 'practice') {
    const code = S.practiceOrder[S.practicePosition];
    const extraCount = S.extraPracticeByCondition[code];
    el.instrStep.textContent = `FACE PRACTICE · ${S.practicePosition + 1} OF ${S.practiceOrder.length}`;
    el.instrTitle.textContent = CONDITION[code].label;
    el.instrBody.innerHTML =
      '<p>This condition has one required practice trial. The practice PIN is separate from all main-trial PINs and will not be included in the ease rating.</p>' +
      '<p>Move your head to select a digit, open your mouth to confirm, and close it before the next digit. Shake your head or select ⌫ and confirm to delete.</p>';
    el.extraControls.classList.remove('hidden');
    el.addPractice.disabled = extraCount >= MAX_EXTRA_FACE_PRACTICE;
    el.addPractice.textContent = `Add extra practice trial (${extraCount}/${MAX_EXTRA_FACE_PRACTICE})`;
    el.extraCount.textContent = extraCount
      ? `${extraCount} extra practice trial(s) added for this condition.`
      : 'Optional; up to two per face condition.';
    el.beginSet.textContent = 'Begin face practice';
    return;
  }
  const code = S.session.order[S.conditionPosition];
  const condition = CONDITION[code];
  el.instrStep.textContent = `BLOCK ${S.block} · CONDITION ${S.conditionPosition + 1} OF 4`;
  el.instrTitle.textContent = condition.label;
  el.instrBody.innerHTML = condition.technique === 'touch'
    ? '<p>Tap the keypad digits to enter each visible PIN. Use ⌫ to delete before submission. The trial ends as soon as the required number of digits is entered.</p><p>After three trials, rate how easy the condition was.</p>'
    : '<p>Use head movement to select a digit. Open your mouth for about 0.3 seconds to confirm it, then close it before confirming another digit. Shake your head or select ⌫ to delete.</p><p>After three trials, rate how easy the condition was.</p>';
  el.beginSet.textContent = condition.technique === 'face' ? 'Check camera and begin' : 'Begin touch condition';
}

function beginFacePractice() {
  S.practicePosition = 0;
  presentPracticeCondition();
}

function presentPracticeCondition() {
  if (S.practicePosition >= S.practiceOrder.length) {
    beginBlockOne();
    return;
  }
  const code = S.practiceOrder[S.practicePosition];
  S.stage = 'face-practice';
  S.conditionCode = code;
  S.technique = 'face';
  S.pinLength = CONDITION[code].pinLength;
  S.trials = buildPracticeTrials(code, S.extraPracticeByCondition[code], S.session.participant_id);
  S.trialIndex = 0;
  S.pendingRepeats = [];
  S.repeatCursor = {};
  resetTrialState();
  S.instructionKind = 'practice';
  S.flow = 'instructions';
  saveSession();
  renderInstructions();
}

function beginBlockOne() {
  S.stage = 'main';
  S.block = 1;
  S.conditionPosition = 0;
  S.walkthroughShown = false;
  presentMainCondition();
}

function presentMainCondition() {
  if (S.conditionPosition >= S.session.order.length) {
    if (S.block === 1) {
      S.flow = 'break';
      S.breakEndsAtMs = Date.now() + BREAK_MS;
      saveSession();
      show('screen-break');
      startBreak();
    } else {
      completeSession();
    }
    return;
  }
  const code = S.session.order[S.conditionPosition];
  const condition = CONDITION[code];
  S.stage = 'main';
  S.conditionCode = code;
  S.technique = condition.technique;
  S.pinLength = condition.pinLength;
  S.trials = buildMainTrials(code, S.block);
  S.trialIndex = 0;
  S.pendingRepeats = [];
  S.repeatCursor = {};
  resetTrialState();
  if (S.block === 1 && condition.technique === 'touch' && !S.walkthroughShown) {
    S.flow = 'walkthrough';
    saveSession();
    show('screen-walkthrough');
    return;
  }
  S.flow = 'instructions';
  S.instructionKind = 'main';
  saveSession();
  renderInstructions();
}

function addExtraPractice() {
  if (S.instructionKind !== 'practice') return;
  const code = S.practiceOrder[S.practicePosition];
  const count = S.extraPracticeByCondition[code];
  if (count >= MAX_EXTRA_FACE_PRACTICE) return;
  S.extraPracticeByCondition[code]++;
  S.trials = buildPracticeTrials(code, S.extraPracticeByCondition[code], S.session.participant_id);
  saveSession();
  renderInstructions();
}

function continueInstructions() {
  if (S.instructionKind === 'overview') {
    beginFacePractice();
    return;
  }
  const resume = Boolean(S.resumePending);
  enterTask(resume).then(entered => {
    if (entered) S.resumePending = false;
  });
}

function continueWalkthrough() {
  S.walkthroughShown = true;
  S.flow = 'instructions';
  S.instructionKind = 'main';
  saveSession();
  renderInstructions();
}

function startTrial() {
  if (S.phase !== 'waiting') return;
  if (S.technique === 'face' && S.faceSrc === 'camera' && !S.faceReady) {
    el.taskError.textContent = 'Webcam unavailable. Return to the condition instructions and retry camera access; the trial has not started.';
    return;
  }
  S.phase = 'countdown';
  S.countdownEndsAtMs = Date.now() + 3000;
  S.currentOutcome = '';
  S.invalidCurrent = false;
  S.invalidReason = '';
  el.taskError.textContent = '';
  updateTaskActions();
  saveSession();
  runCountdown();
}

function runCountdown() {
  clearInterval(countdownTimer);
  if (S.phase !== 'countdown') return;
  const tick = () => {
    const remaining = S.countdownEndsAtMs - Date.now();
    if (remaining <= 0) {
      clearInterval(countdownTimer);
      countdownTimer = null;
      activateTrial();
      return;
    }
    el.countdown.textContent = String(Math.ceil(remaining / 1000));
  };
  tick();
  if (S.phase === 'countdown') countdownTimer = setInterval(tick, 100);
}

function activateTrial() {
  if (S.phase !== 'countdown') return;
  if (S.technique === 'face' && S.faceSrc === 'camera' && !S.faceReady) {
    S.phase = 'waiting';
    el.taskError.textContent = 'Webcam tracking is unavailable. The trial has not started.';
    updateTaskActions();
    saveSession();
    return;
  }
  S.phase = 'input';
  S.trialStartedAtMs = Date.now();
  S.countdownEndsAtMs = 0;
  S.mouthLatched = S.head.mouth > MOUTH_CLOSE;
  setStatus('input', 'Inputting');
  el.countdown.classList.add('hidden');
  updateTaskActions();
  saveSession();
  runTrialTimer();
}

function runTrialTimer() {
  clearInterval(trialTimer);
  if (S.phase !== 'input' || !S.trialStartedAtMs) return;
  const tick = () => {
    const elapsed = Date.now() - S.trialStartedAtMs;
    el.clock.textContent = `${(Math.min(elapsed, TRIAL_TIMEOUT_MS) / 1000).toFixed(1)} s`;
    if (elapsed >= TRIAL_TIMEOUT_MS) finishTrial('timeout');
  };
  tick();
  if (S.phase === 'input') trialTimer = setInterval(tick, 100);
}

function enterDigit(digit) {
  if (S.phase !== 'input') return;
  const position = S.pin.length;
  S.pin.push(String(digit));
  flashCell(String(digit));
  renderDots();
  saveSession();
  if (S.pin.length >= S.pinLength) {
    finishTrial(S.pin.join('') === S.trials[S.trialIndex].pin ? 'correct' : 'incorrect');
  } else if (String(digit) !== S.trials[S.trialIndex].pin[position]) {
    setStatus('input', 'Inputting');
  }
}

function deleteDigit() {
  if (S.phase !== 'input' || !S.pin.length) return;
  S.pin.pop();
  S.deleteCount++;
  flashCell('⌫');
  renderDots();
  saveSession();
}

function touchPress(key) {
  if (S.phase !== 'input' || key === '') return;
  if (S.technique !== 'touch') return;
  if (key === '⌫') deleteDigit();
  else enterDigit(key);
}

function headToCell(nx, ny) {
  if (nx == null || ny == null) return null;
  const column = (nx - FACE_BOX.x0) / (FACE_BOX.x1 - FACE_BOX.x0);
  const row = (ny - FACE_BOX.y0) / (FACE_BOX.y1 - FACE_BOX.y0);
  if (column < 0 || column >= 1 || row < 0 || row >= 1) return null;
  return Math.floor(row * 4) * 3 + Math.floor(column * 3);
}

function detectHeadShake(now, yaw) {
  if (yaw == null) return false;
  S.shakeHistory.push({ time: now, yaw });
  while (S.shakeHistory.length && now - S.shakeHistory[0].time > SHAKE_WIN_MS) S.shakeHistory.shift();
  if (now - S.lastShakeAt < SHAKE_COOLDOWN_MS || S.shakeHistory.length < 3) {
    setMeter(el.trackingMeter, 0);
    return false;
  }
  const yaws = S.shakeHistory.map(point => point.yaw);
  const range = Math.max(...yaws) - Math.min(...yaws);
  let turns = 0;
  let direction = 0;
  for (let index = 1; index < yaws.length; index++) {
    const delta = yaws[index] - yaws[index - 1];
    if (Math.abs(delta) < 0.03) continue;
    const nextDirection = Math.sign(delta);
    if (direction && nextDirection !== direction) turns++;
    direction = nextDirection;
  }
  setMeter(el.trackingMeter, Math.min(1, range / SHAKE_RANGE));
  if (range > SHAKE_RANGE && turns >= SHAKE_TURNS) {
    S.lastShakeAt = now;
    S.shakeHistory = [];
    return true;
  }
  return false;
}

function faceStep(now) {
  if (S.technique !== 'face') return;
  const cellIndex = S.faceSrc === 'sim' ? S.head.cell : headToCell(S.head.nx, S.head.ny);
  setCameraGridCell(cellIndex);
  setMeter(el.mouthMeter, Math.min(1, S.head.mouth / 0.9));
  const shaken = S.faceSrc === 'sim' ? false : detectHeadShake(now, S.head.yaw);
  if (S.phase !== 'input') {
    setHover(cellIndex);
    S.mouthSince = null;
    return;
  }
  if (shaken) {
    deleteDigit();
    S.mouthSince = null;
    setHover(cellIndex);
    return;
  }
  if (now - S.lastShakeAt < SHAKE_COOLDOWN_MS) {
    S.mouthSince = null;
    return;
  }
  if (S.head.mouth > MOUTH_OPEN && !S.mouthLatched) {
    if (S.mouthSince == null) {
      S.mouthSince = now;
      S.lockCell = cellIndex;
    }
    setHover(S.lockCell);
    const key = S.lockCell == null ? '' : KEYS[S.lockCell];
    if (!key) return;
    if (now - S.mouthSince >= MOUTH_HOLD_MS) {
      if (key === '⌫') deleteDigit();
      else if (S.technique === 'face') enterDigit(key);
      S.mouthLatched = true;
      S.mouthSince = null;
    }
    return;
  }
  if (S.head.mouth <= MOUTH_OPEN) S.mouthSince = null;
  if (S.head.mouth < MOUTH_CLOSE) S.mouthLatched = false;
  setHover(cellIndex);
}

function startSimulation() {
  if (!DEBUG_SIMULATION || S.faceSrc !== 'sim') return;
  setCameraStatus('Debug simulation', 'searching');
  clearInterval(simTimer);
  simTimer = setInterval(() => {
    if (S.flow === 'task' && S.technique === 'face' && S.faceSrc === 'sim') faceStep(performance.now());
  }, 50);
}

function updateSimulationPointer(event) {
  if (!DEBUG_SIMULATION || S.faceSrc !== 'sim') return;
  const cell = event.target.closest('.cell');
  S.head.cell = cell ? Number(cell.dataset.index) : null;
}

async function loadFaceModels() {
  if (modelsLoaded) return;
  if (!modelLoadPromise) {
    modelLoadPromise = Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri('models'),
      faceapi.nets.faceLandmark68Net.loadFromUri('models'),
    ]).then(() => {
      modelsLoaded = true;
    }).catch(error => {
      modelLoadPromise = null;
      throw error;
    });
  }
  await modelLoadPromise;
}

async function ensureCamera() {
  if (S.faceSrc === 'sim' && DEBUG_SIMULATION) {
    setCameraStatus('Debug simulation', 'searching');
    return true;
  }
  if (S.faceReady && cameraStream && cameraStream.getTracks().some(track => track.readyState === 'live')) return true;
  if (cameraInitPromise) return cameraInitPromise;
  cameraInitPromise = (async () => {
    let stream = null;
    setCameraStatus('Requesting camera', 'searching');
    S.cameraError = '';
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Camera access requires HTTPS and a browser with webcam support.');
      }
      if (window.__faceApiLoadError || typeof faceapi === 'undefined') {
        throw new Error('Local face-api.js did not load.');
      }
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      cameraStream = stream;
      el.video.srcObject = stream;
      el.video.muted = true;
      el.video.playsInline = true;
      updateCameraPreviewAspect();
      await el.video.play();
      await loadFaceModels();
      S.faceReady = true;
      for (const track of stream.getTracks()) {
        track.addEventListener('ended', () => {
          S.faceReady = false;
          clearCameraTrackers();
          setCameraStatus('Camera disconnected', 'error');
          if (S.flow === 'task') el.taskError.textContent = 'Webcam disconnected. Mark this trial invalid only if the interruption affected the measurement.';
        });
      }
      setCameraStatus('Camera ready', 'ready');
      return true;
    } catch (error) {
      if (stream) stream.getTracks().forEach(track => track.stop());
      cameraStream = null;
      S.faceReady = false;
      clearCameraTrackers();
      S.cameraError = `Webcam unavailable: ${error.message}. Allow front-camera access and retry.`;
      setCameraStatus('Camera unavailable', 'error');
      console.error(S.cameraError, error);
      return false;
    } finally {
      cameraInitPromise = null;
    }
  })();
  return cameraInitPromise;
}

function startFaceLoop() {
  if (faceLoopOn || !S.faceReady) return;
  faceLoopOn = true;
  const loop = async () => {
    while (S.flow === 'task' && S.technique === 'face' && S.faceSrc === 'camera' && S.faceReady) {
      try {
        const detection = await faceapi.detectSingleFace(
          el.video,
          new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 }),
        ).withFaceLandmarks();
        if (detection) {
          const positions = detection.landmarks.positions;
          const nose = positions[30];
          const mouthHeight = Math.hypot(positions[62].x - positions[66].x, positions[62].y - positions[66].y);
          const mouthWidth = Math.hypot(positions[60].x - positions[64].x, positions[60].y - positions[64].y);
          const jawLeft = positions[0].x;
          const jawRight = positions[16].x;
          S.head.mouth = mouthHeight / Math.max(mouthWidth, 1);
          drawCameraTrackers(positions);
          S.head.nx = 1 - nose.x / el.video.videoWidth;
          S.head.ny = nose.y / el.video.videoHeight;
          S.head.yaw = (nose.x - (jawLeft + jawRight) / 2) / Math.max(Math.abs(jawRight - jawLeft), 1);
          setCameraStatus('Face detected', 'ready');
        } else {
          drawCameraTrackers(null);
          S.head.nx = null;
          S.head.ny = null;
          S.head.yaw = null;
          S.head.mouth = 0;
          setCameraStatus('Looking for face', 'searching');
        }
        faceStep(performance.now());
      } catch (error) {
        console.error('Face tracking failed.', error);
        drawCameraTrackers(null);
        S.head.nx = null;
        S.head.ny = null;
        S.head.yaw = null;
        S.head.mouth = 0;
        setCameraStatus('Tracking error', 'error');
        el.taskError.textContent = 'Face tracking encountered an error. Ask the researcher to check the camera.';
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    faceLoopOn = false;
  };
  loop();
}

function stopCamera() {
  if (cameraStream) cameraStream.getTracks().forEach(track => track.stop());
  cameraStream = null;
  S.faceReady = false;
  if (el.video) el.video.srcObject = null;
  setCameraGridCell(null);
  clearCameraTrackers();
}

function currentTrial() {
  return S.trials[S.trialIndex] || null;
}

function scheduleRepeat(trial) {
  if (!trial || trial.repeatQueued) return;
  trial.repeatQueued = true;
  const code = S.conditionCode;
  const condition = CONDITION[code];
  const listId = trial.pinListId;
  const poolKey = `${condition.technique}-${condition.pinLength}-${listId}`;
  if (S.repeatCursor[poolKey] == null) {
    S.repeatCursor[poolKey] = trial.practice
      ? FACE_PRACTICE_TRIALS + S.extraPracticeByCondition[code]
      : BLOCKS * MAIN_TRIALS_PER_BLOCK;
  }
  const pool = trial.practice
    ? PIN_LISTS[`practice${condition.pinLength}`]
    : PIN_LISTS[`${listId}-${condition.pinLength}`];
  let pin = null;
  while (S.repeatCursor[poolKey] < pool.length) {
    const candidate = pool[S.repeatCursor[poolKey]++];
    if (!S.usedPins[condition.technique].has(candidate)) {
      S.usedPins[condition.technique].add(candidate);
      pin = candidate;
      break;
    }
  }
  if (!pin) throw new Error(`No unused repeat PIN remains for ${condition.label}.`);
  S.pendingRepeats.push({
    pin,
    pinListId: listId,
    practice: trial.practice,
    extraPractice: trial.extraPractice,
    trialInSet: S.trials.length + S.pendingRepeats.length + 1,
    repeatQueued: false,
  });
}

function addInterventionRecord(reason, notes) {
  const trialIndex = S.currentRowIndex == null ? S.session.rows.length + 1 : S.currentRowIndex;
  const record = {
    trial_index: trialIndex,
    condition: S.conditionCode,
    block: S.stage === 'main' ? S.block : 0,
    reason,
    notes: notes.trim(),
    timestamp_iso: new Date().toISOString(),
    invalid_applied: false,
  };
  S.session.researcher_interventions.push(record);
  S.pendingInterventionIndex = S.session.researcher_interventions.length - 1;
}

function applyInvalid(reason, notes) {
  if (!(S.phase === 'input' || (S.phase === 'done' && S.currentOutcome === 'correct'))) return;
  if (S.invalidCurrent) return;
  S.invalidCurrent = true;
  S.invalidReason = reason;
  addInterventionRecord(reason, notes);
  if (S.phase === 'done' && S.currentRowIndex != null) {
    const row = S.session.rows[S.currentRowIndex - 1];
    row.invalid = 1;
    row.invalid_reason = reason;
    const entry = S.session.researcher_interventions[S.pendingInterventionIndex];
    entry.invalid_applied = true;
    scheduleRepeat(currentTrial());
    el.feedback.textContent += ' · Invalid; repeat queued at the end of this condition set.';
  } else {
    el.feedback.textContent = 'Researcher intervention recorded; its validity will be applied when this trial ends.';
  }
  updateTaskActions();
  saveSession();
}

function openInvalidDialog() {
  const eligible = S.phase === 'input' || (S.phase === 'done' && S.currentOutcome === 'correct');
  if (!eligible || S.invalidCurrent) return;
  $('invalid-error').textContent = '';
  $('invalid-reason').value = '';
  $('intervention-notes').value = '';
  $('invalid-dialog').classList.remove('hidden');
  $('invalid-reason').focus();
}

function closeInvalidDialog() {
  $('invalid-dialog').classList.add('hidden');
  el.invalid.focus();
}

function finishTrial(outcome) {
  if (S.phase !== 'input') return;
  clearInterval(trialTimer);
  trialTimer = null;
  const now = Date.now();
  const timedOut = outcome === 'timeout';
  const completionTime = timedOut
    ? TRIAL_TIMEOUT_MS
    : Math.min(TRIAL_TIMEOUT_MS, Math.max(0, now - S.trialStartedAtMs));
  const trial = currentTrial();
  const invalid = S.invalidCurrent && outcome === 'correct';
  const invalidReason = invalid ? S.invalidReason : '';
  const rowIndex = S.session.rows.length + 1;
  const row = {
    participant_id: S.session.participant_id,
    order_group: S.session.order_group,
    session_id: S.session.session_id,
    condition: S.conditionCode,
    technique: S.technique,
    pin_length: S.pinLength,
    block: S.stage === 'main' ? S.block : 0,
    trial_in_set: trial.trialInSet,
    trial_index: rowIndex,
    is_practice: trial.practice ? 1 : 0,
    extra_practice: trial.extraPractice ? 1 : 0,
    target_pin: trial.pin,
    entered_pin: S.pin.join(''),
    correct: outcome === 'correct' ? 1 : 0,
    timeout: timedOut ? 1 : 0,
    completion_time_ms: completionTime,
    delete_count: S.deleteCount,
    invalid: invalid ? 1 : 0,
    invalid_reason: invalidReason,
    input_source: S.technique === 'touch' ? 'touch' : (S.faceSrc === 'sim' ? 'simulated' : 'camera'),
    pilot: S.session.pilot,
    synthetic: 0,
    device: navigator.userAgent,
    timestamp_iso: new Date(now).toISOString(),
  };
  S.session.rows.push(row);
  S.currentRowIndex = rowIndex;
  S.currentOutcome = outcome;
  S.phase = 'done';
  if (S.pendingInterventionIndex != null) {
    S.session.researcher_interventions[S.pendingInterventionIndex].invalid_applied = invalid;
    if (!invalid) {
      S.invalidCurrent = false;
      S.invalidReason = '';
    }
  }
  if (invalid) scheduleRepeat(trial);
  setStatus(outcome === 'correct' ? 'ok' : 'error', outcome === 'correct' ? 'PIN accepted' : timedOut ? 'Timed out' : 'Incorrect PIN');
  el.feedback.className = `feedback ${outcome === 'correct' ? 'ok' : 'bad'}`;
  el.feedback.textContent = outcome === 'correct'
    ? `Completed in ${(completionTime / 1000).toFixed(1)} s`
    : timedOut
      ? 'Time limit reached. This trial is unsuccessful.'
      : 'Incorrect PIN. This trial is complete; there is no retry.';
  if (S.pendingInterventionIndex != null && !invalid) {
    el.feedback.textContent += ' The trial was not marked invalid because it was incorrect or timed out.';
  }
  updateTaskActions();
  saveSession();
}

function nextTrial() {
  if (S.phase !== 'done') return;
  if (S.trialIndex + 1 < S.trials.length) {
    S.trialIndex++;
  } else if (S.pendingRepeats.length) {
    S.trials.push(...S.pendingRepeats);
    S.pendingRepeats = [];
    S.trialIndex++;
  } else {
    if (S.stage === 'face-practice') {
      S.practicePosition++;
      presentPracticeCondition();
    } else showRating();
    return;
  }
  resetTrialState();
  S.flow = 'task';
  displayTask();
  saveSession();
}

function showRating() {
  S.flow = 'rating';
  S.phase = 'waiting';
  $('rating-context').textContent = `BLOCK ${S.block} · CONDITION ${S.conditionCode} · ${CONDITION[S.conditionCode].label.toUpperCase()}`;
  show('screen-rating');
  saveSession();
}

function renderRating() {
  $('rating-context').textContent = `BLOCK ${S.block} · CONDITION ${S.conditionCode} · ${CONDITION[S.conditionCode].label.toUpperCase()}`;
  show('screen-rating');
}

function saveRating(value) {
  if (!Number.isInteger(value) || value < 1 || value > 7 || S.flow !== 'rating') return;
  S.session.ratings.push({
    participant_id: S.session.participant_id,
    condition: S.conditionCode,
    block: S.block,
    rating: value,
    timestamp_iso: new Date().toISOString(),
  });
  S.conditionPosition++;
  presentMainCondition();
}

function startBreak() {
  clearInterval(breakTimer);
  show('screen-break');
  const tick = () => {
    const remaining = Math.max(0, S.breakEndsAtMs - Date.now());
    const seconds = Math.ceil(remaining / 1000);
    el.breakClock.textContent =
      `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    if (remaining <= 0) {
      clearInterval(breakTimer);
      breakTimer = null;
      S.block = 2;
      S.conditionPosition = 0;
      S.flow = 'instructions';
      saveSession();
      presentMainCondition();
    }
  };
  tick();
  if (S.flow === 'break') breakTimer = setInterval(tick, 500);
}

function renderCompletedTrial() {
  const row = S.currentRowIndex == null ? null : S.session.rows[S.currentRowIndex - 1];
  if (!row) {
    S.phase = 'waiting';
    displayTask();
    return;
  }
  const outcome = S.currentOutcome;
  setStatus(outcome === 'correct' ? 'ok' : 'error', outcome === 'correct' ? 'PIN accepted' : outcome === 'timeout' ? 'Timed out' : 'Incorrect PIN');
  el.feedback.className = `feedback ${outcome === 'correct' ? 'ok' : 'bad'}`;
  el.feedback.textContent = outcome === 'correct'
    ? `Completed in ${(row.completion_time_ms / 1000).toFixed(1)} s`
    : outcome === 'timeout'
      ? 'Time limit reached. This trial is unsuccessful.'
      : 'Incorrect PIN. This trial is complete; there is no retry.';
  updateTaskActions();
}

function restoreTask() {
  (async () => {
    if (S.technique === 'face' && S.faceSrc === 'camera') {
      const ready = await ensureCamera();
      if (!ready) {
        if (S.phase === 'input' || S.phase === 'countdown') {
          S.phase = 'waiting';
          S.trialStartedAtMs = 0;
          S.countdownEndsAtMs = 0;
          S.resumePending = true;
        }
        S.flow = 'instructions';
        S.instructionKind = S.stage === 'face-practice' ? 'practice' : 'main';
        renderInstructions();
        el.instrError.textContent = `${S.cameraError} Your current trial and entered digits are preserved.`;
        saveSession();
        return;
      }
    }
    show('screen-task');
    setCondition(S.conditionCode);
    displayTask();
    if (S.technique === 'face') {
      if (S.faceSrc === 'sim') startSimulation();
      else startFaceLoop();
    }
    if (S.phase === 'countdown') runCountdown();
    else if (S.phase === 'input') runTrialTimer();
    else if (S.phase === 'done') renderCompletedTrial();
  })();
}

function showFinishSummary() {
  let rows = '<thead><tr><th>Condition</th><th>Main trials</th><th>Correct</th></tr></thead><tbody>';
  for (const code of S.session.order) {
    const conditionRows = S.session.rows.filter(row =>
      row.condition === code && row.is_practice === 0 && row.invalid === 0);
    const correct = conditionRows.filter(row => row.correct === 1).length;
    rows += `<tr><td>${code} · ${CONDITION[code].label}</td><td>${conditionRows.length}</td><td>${correct} / ${conditionRows.length}</td></tr>`;
  }
  rows += '</tbody>';
  el.summary.innerHTML = rows;
  $('finish-prompt').textContent =
    `Session complete: ${S.session.rows.length} trial rows and ${S.session.ratings.length} ratings. Please download both participant files.`;
}

function renderFinish() {
  showFinishSummary();
  el.csvFallback.classList.add('hidden');
  show('screen-finish');
}

function completeSession() {
  clearInterval(trialTimer);
  clearInterval(countdownTimer);
  clearInterval(breakTimer);
  clearInterval(simTimer);
  S.flow = 'post-questionnaire';
  el.statusLine.textContent = '';
  stopCamera();
  saveSession();
  renderPostQuestionnaire();
}

function renderPostQuestionnaire() {
  $('post-agreement').checked = false;
  $('btn-post-complete').disabled = true;
  $('post-questionnaire-error').textContent = '';
  show('screen-post-questionnaire');
}

function completePostQuestionnaire() {
  if (S.flow !== 'post-questionnaire') return;
  if (!$('post-agreement').checked) {
    $('post-questionnaire-error').textContent = 'Confirm that the post-questionnaire was submitted before continuing.';
    return;
  }
  S.flow = 'finish';
  S.session.status = 'complete';
  S.session.completed_at = new Date().toISOString();
  saveSession();
  renderFinish();
}

function handleKeypadPointer(event) {
  const button = event.target.closest('button[data-key]');
  if (!button || button.disabled) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  event.preventDefault();
  touchPress(button.dataset.key);
}

function renderResumeState() {
  const trial = currentTrial();
  if (trial) {
    el.target.textContent = trial.pin;
    el.trialLabel.textContent = `${S.stage === 'face-practice' ? 'Face practice' : `Block ${S.block}`} · Trial ${trial.trialInSet}`;
    renderDots();
  }
}

function updateVisibilityState() {
  if (document.visibilityState === 'visible' && S.flow === 'task' && S.phase === 'input') {
    if (Date.now() - S.trialStartedAtMs >= TRIAL_TIMEOUT_MS) finishTrial('timeout');
  }
}

function registerOfflineCache() {
  const startup = $('face-startup');
  if (!('serviceWorker' in navigator) ||
      (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' &&
       window.location.hostname !== '127.0.0.1')) {
    startup.textContent += ' Offline caching is unavailable in this browser context.';
    return;
  }
  navigator.serviceWorker.register('./service-worker.js')
    .then(registration => {
      const worker = registration.installing || registration.waiting || registration.active;
      if (!worker || worker.state === 'activated') {
        startup.textContent += ' Offline app and model caching is ready.';
        return;
      }
      worker.addEventListener('statechange', () => {
        if (worker.state === 'activated') {
          startup.textContent += ' Offline app and model caching is ready.';
        } else if (worker.state === 'redundant') {
          startup.textContent += ' Offline caching could not be installed; keep this page online.';
        }
      });
    })
    .catch(error => {
      console.error('Offline cache registration failed.', error);
      startup.textContent += ` Offline caching failed: ${error.message}`;
    });
}

function handleInvalidSubmit(event) {
  event.preventDefault();
  const reason = $('invalid-reason').value;
  if (!INVALID_REASONS.includes(reason)) {
    $('invalid-error').textContent = 'Select a reason before confirming.';
    return;
  }
  applyInvalid(reason, $('intervention-notes').value);
  closeInvalidDialog();
}

function clearSavedData() {
  if (!window.confirm('Delete all saved FaceTap sessions from this browser? This cannot be undone.')) return;
  try {
    localStorage.removeItem(STORE_KEY);
    localStorage.removeItem(LEGACY_STORE_KEY);
    storageError = '';
    refreshSavedInfo();
  } catch (error) {
    setStorageError(error);
  }
}

function selfTest() {
  const expectedOrders = [
    'A,B,D,C', 'B,C,A,D', 'C,D,B,A', 'D,A,C,B',
    'A,B,D,C', 'B,C,A,D', 'C,D,B,A', 'D,A,C,B',
  ];
  const failures = [];
  for (let number = 1; number <= 8; number++) {
    const config = participantConfig(`P${String(number).padStart(2, '0')}`);
    if (config.order.join(',') !== expectedOrders[number - 1]) failures.push(`P${number}: order`);
    if (config.group !== ((number - 1) % 4) + 1) failures.push(`P${number}: group`);
  }
  for (const pid of ['PILOT1', 'PILOT2']) {
    const config = participantConfig(pid);
    if (config.group !== 1 || config.pilot !== 1 || config.order.join(',') !== expectedOrders[0]) {
      failures.push(`${pid}: pilot setup`);
    }
  }
  const practiceC = buildPracticeTrials('C', 0, 'P01');
  const practiceD = buildPracticeTrials('D', 0, 'P01');
  if (practiceC.length !== 1 || practiceD.length !== 1) failures.push('base face practice count');
  if (buildPracticeTrials('C', MAX_EXTRA_FACE_PRACTICE, 'P01').length !== 3) failures.push('extra practice limit');
  if (participantConfig('P01').order.join(',') !== 'A,B,D,C') failures.push('P01 order');
  if (participantConfig('P01').order.filter(code => CONDITION[code].technique === 'face').join(',') !== 'D,C') {
    failures.push('P01 face practice order');
  }
  for (const [name, pins] of Object.entries(PIN_LISTS)) {
    if (pins.some(pin => !isValidPin(pin))) failures.push(`${name}: invalid PIN`);
  }
  const previousSession = S.session;
  const previousUsedPins = S.usedPins;
  let mainTrialsFollowPinLists = true;
  try {
    const config = participantConfig('P01');
    S.session = { participant_id: 'P01', list_assignment: config.listAssignment };
    for (const code of ['A', 'B', 'C', 'D']) {
      const condition = CONDITION[code];
      const listId = config.listAssignment[condition.technique];
      const pool = PIN_LISTS[`${listId}-${condition.pinLength}`];
      for (let block = 1; block <= BLOCKS; block++) {
        S.usedPins = { touch: new Set(), face: new Set() };
        const actual = buildMainTrials(code, block).map(trial => trial.pin);
        const first = (block - 1) * MAIN_TRIALS_PER_BLOCK;
        if (actual.join(',') !== pool.slice(first, first + MAIN_TRIALS_PER_BLOCK).join(',')) {
          mainTrialsFollowPinLists = false;
        }
      }
    }
    if (!mainTrialsFollowPinLists) failures.push('main PIN-list order');
  } finally {
    S.session = previousSession;
    S.usedPins = previousUsedPins;
  }
  if (MAIN_TRIALS_PER_BLOCK * BLOCKS * 4 !== 24) failures.push('main trial total');
  if (TRIAL_TIMEOUT_MS !== 90000) failures.push('timeout setting');
  const result = {
    passed: failures.length === 0,
    participants: 8,
    baseFacePracticeRows: 2,
    mainRows: MAIN_TRIALS_PER_BLOCK * BLOCKS * 4,
    mainTrialsFollowPinLists,
    ratings: BLOCKS * 4,
    trialColumns: TRIAL_COLUMNS.slice(),
    ratingColumns: RATING_COLUMNS.slice(),
    failures,
  };
  (result.passed ? console.info : console.error)(`FaceTap selfTest ${result.passed ? 'PASS' : 'FAIL'}`, result);
  return result;
}

function initialize() {
  createKeypad();
  positionCameraGrid();
  el.video.addEventListener('loadedmetadata', updateCameraPreviewAspect);
  el.pid.addEventListener('change', updateParticipantPreview);
  el.setupContinue.addEventListener('click', beginAgreement);
  el.agreement.addEventListener('change', () => {
    el.agreementStart.disabled = !el.agreement.checked;
    $('agreement-error').textContent = '';
  });
  $('btn-agreement-back').addEventListener('click', () => show('screen-setup'));
  el.agreementStart.addEventListener('click', startNewSession);
  $('post-agreement').addEventListener('change', () => {
    $('btn-post-complete').disabled = !$('post-agreement').checked;
    $('post-questionnaire-error').textContent = '';
  });
  $('btn-post-complete').addEventListener('click', completePostQuestionnaire);
  el.beginSet.addEventListener('click', continueInstructions);
  el.addPractice.addEventListener('click', addExtraPractice);
  $('btn-walkthrough-next').addEventListener('click', continueWalkthrough);
  el.pad.addEventListener('pointerdown', handleKeypadPointer);
  el.pad.addEventListener('click', event => {
    if (event.detail !== 0) return;
    const button = event.target.closest('button[data-key]');
    if (button && !button.disabled) touchPress(button.dataset.key);
  });
  if (DEBUG_SIMULATION) {
    el.pad.addEventListener('pointermove', updateSimulationPointer);
    el.pad.addEventListener('pointerleave', () => { S.head.cell = null; });
  }
  el.startTrial.addEventListener('click', startTrial);
  el.nextTrial.addEventListener('click', nextTrial);
  el.invalid.addEventListener('click', openInvalidDialog);
  $('invalid-form').addEventListener('submit', handleInvalidSubmit);
  $('btn-invalid-cancel').addEventListener('click', closeInvalidDialog);
  $('invalid-dialog').addEventListener('click', event => {
    if (event.target === $('invalid-dialog')) closeInvalidDialog();
  });
  document.querySelectorAll('[data-rating]').forEach(button => {
    button.addEventListener('click', () => saveRating(Number(button.dataset.rating)));
  });
  $('btn-download-data').addEventListener('click', downloadCurrentCSVs);
  $('btn-show-trials').addEventListener('click', () => {
    showCsvFallback(`${S.session.participant_id}_trials.csv`, trialCSV());
  });
  $('btn-show-ratings').addEventListener('click', () => {
    showCsvFallback(`${S.session.participant_id}_ratings.csv`, ratingCSV());
  });
  $('btn-home').addEventListener('click', () => {
    S.session = null;
    S.flow = 'setup';
    el.statusLine.textContent = '';
    show('screen-setup');
    refreshSavedInfo();
  });
  $('btn-clear').addEventListener('click', clearSavedData);
  document.addEventListener('visibilitychange', updateVisibilityState);
  window.addEventListener('pagehide', () => {
    if (S.session && S.session.status === 'active') saveSession();
  });
  document.addEventListener('keydown', event => {
    if (S.flow !== 'task') return;
    if (event.key === 'Enter') {
      if (S.phase === 'waiting') {
        event.preventDefault();
        startTrial();
      } else if (S.phase === 'done') {
        event.preventDefault();
        nextTrial();
      }
    }
    if (event.code === 'KeyI') {
      event.preventDefault();
      openInvalidDialog();
    }
    if (DEBUG_SIMULATION && S.technique === 'face' && S.faceSrc === 'sim') {
      if (event.code === 'KeyM') S.head.mouth = 0.7;
      if (event.code === 'KeyX' && !event.repeat && Date.now() - S.lastShakeAt >= SHAKE_COOLDOWN_MS) {
        S.lastShakeAt = Date.now();
        deleteDigit();
      }
    }
  });
  document.addEventListener('keyup', event => {
    if (event.code === 'KeyM') S.head.mouth = 0.1;
  });

  updateParticipantPreview();
  refreshSavedInfo();
  if (DEBUG_SIMULATION) {
    $('face-startup').textContent = 'Debug mode enabled: face input is simulated; no camera is started.';
  } else {
    $('face-startup').textContent = 'Face trials require front-camera permission. Camera starts only when a face condition begins.';
  }
  registerOfflineCache();
  window.__facetap = {
    get state() {
      return {
        flow: S.flow,
        stage: S.stage,
        block: S.block,
        condition: S.conditionCode,
        conditionPosition: S.conditionPosition,
        trialIndex: S.trialIndex,
        phase: S.phase,
        faceSrc: S.faceSrc,
        participantId: S.session ? S.session.participant_id : '',
        trialRows: S.session ? S.session.rows.length : 0,
        ratingRows: S.session ? S.session.ratings.length : 0,
      };
    },
    selfTest,
    trialColumns: TRIAL_COLUMNS.slice(),
    ratingColumns: RATING_COLUMNS.slice(),
  };
  refreshSavedSessions();
}

initialize();
