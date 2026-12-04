/* FaceTap Lock — hands-free smart lock prototype (SM2291 Team Assignment)
 * Conditions: touch (baseline), face positioning.
 * Each IxDL mapping card from the report is one function, marked [Gx]/[Mx].
 */
'use strict';

// ------------------------------------------------------------ constants
const PRACTICE_PER_COND = 2;
const TRIALS_PER_COND_PER_BLOCK = 3;
const BLOCKS = 2;
const BREAK_MS = 120000;
const TRIAL_TIMEOUT = 90000;
const MAIN_PIN_POOL_SIZE = 100;
const MOUTH_OPEN     = 0.45;   // face: inner-mouth height / width ratio that counts as "open"
const MOUTH_CLOSE    = 0.30;   // face: ratio below this counts as "closed" again (hysteresis, re-arms confirm)
const MOUTH_HOLD_MS  = 300;    // face: mouth must stay open this long to confirm a digit (filters talking)
const SHAKE_WIN_MS   = 1000;   // face: window for head-shake detection (long enough for slow webcams, ~5 fps)
const SHAKE_RANGE    = 0.22;   // face: head-turn (yaw) range needed inside the window, in face widths
const SHAKE_TURNS    = 1;      // face: direction changes needed (left -> right -> back = 1 turn)
const SHAKE_COOLDOWN = 800;    // face: ms after a shake before dwell / another shake counts
const BOX = { x0: 0.30, x1: 0.70, y0: 0.25, y1: 0.75 }; // face: nose region (of camera frame) mapped onto the 3x4 keypad
const STORE_KEY      = 'facetap_sessions_v2';
const COND_NAME = { touch: 'Touch keypad', face: 'Face positioning' };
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
  'participant_id', 'technique', 'condition_1', 'condition_2', 'trial_no', 'block_no',
  'task_description', 'user_response', 'trial_start_time', 'trial_end_time',
  'trial_duration_ms', 'accuracy', 'session_id', 'condition_code', 'order_group',
  'is_practice', 'pin_list_id', 'target_pin', 'outcome', 'errors', 'deletions',
  'activation_ms', 'invalid', 'ease_rating', 'input_source', 'user_agent',
  'trial_global', 'synthetic',
];
const RATING_COLUMNS = [
  'participant_id', 'technique', 'pin_length', 'block_no', 'rating', 'timestamp',
  'session_id', 'condition_code', 'synthetic',
];
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];

const $ = id => document.getElementById(id);
const el = {
  pad: $('pad'), dots: $('pin-dots').children, status: $('lock-status'), target: $('target'),
  cond: $('cond-label'), trial: $('trial-label'), clock: $('clock'), feedback: $('feedback'),
  startBtn: $('btn-trial-start'), dwell: $('dwell'), dwellArc: $('dwell-arc'),
  video: $('video'), overlay: $('overlay'), camMsg: $('cam-msg'), mMouth: $('m-mouth'), mShake: $('m-shake'),
  statusLine: $('status-line'),
  countdown: $('countdown'), nextBtn: $('btn-next'), invalidBtn: $('btn-invalid'),
};

// ------------------------------------------------------------ state
const S = {
  mode: 'idle',          // idle | experiment | demo
  cond: 'touch',
  phase: 'waiting',      // waiting -> countdown -> armed -> input -> done
  pinLength: 4, conditionCode: '', stage: 'practice', blockNo: 0, orderIndex: 0,
  pin: [], target: '', errors: 0, deletions: 0,
  t0: 0, tActivate: null, startISO: '', invalidCurrent: false, currentRow: null,
  session: null, trialIdx: 0, trials: [], pendingRepeats: [], currentSetRows: [],
  repeatCursor: {},
  faceSrc: 'camera', faceReady: false, faceLoopOn: false,
  head: { cell: null, nx: null, ny: null, yaw: null, mouth: 0, faceW: 0.3 },
  mouthSince: null, mouthLatched: false, lockCell: null, dwellCell: null, dwellStart: 0, shakeHist: [], lastShake: -Infinity,
};

// ------------------------------------------------------------ helpers
function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id)); }
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function seedOf(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function shuffle(arr, rnd) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function randPin(rnd, length) {
  for (let attempt = 0; attempt < 1000; attempt++) {
    let pin = '';
    for (let i = 0; i < length; i++) pin += Math.floor(rnd() * 10);
    if (validPin(pin)) return pin;
  }
  throw new Error(`Unable to generate a valid ${length}-digit PIN`);
}
function validPin(pin) {
  if (/^(\d)\1+$/.test(pin)) return false;
  for (let i = 1; i < pin.length; i++) {
    if (pin[i] === pin[i - 1]) return false;
    if (i > 1) {
      const a = +pin[i - 2], b = +pin[i - 1], c = +pin[i];
      if ((b - a === 1 && c - b === 1) || (b - a === -1 && c - b === -1)) return false;
    }
  }
  return true;
}
function makePinPool(length, count, seed, used) {
  const rnd = mulberry32(seed), frequencies = Array(10).fill(0), pins = [];
  while (pins.length < count) {
    let best = null, bestScore = Infinity;
    for (let attempt = 0; attempt < 600; attempt++) {
      const candidate = randPin(rnd, length);
      if (used.has(candidate)) continue;
      const next = frequencies.slice();
      for (const digit of candidate) next[+digit]++;
      const mean = next.reduce((sum, value) => sum + value, 0) / next.length;
      const score = next.reduce((sum, value) => sum + (value - mean) ** 2, 0);
      if (score < bestScore) { best = candidate; bestScore = score; }
    }
    if (!best) throw new Error(`Unable to build the ${length}-digit PIN list`);
    pins.push(best);
    used.add(best);
    for (const digit of best) frequencies[+digit]++;
  }
  return pins;
}
function buildPinLists() {
  const used4 = new Set(), used6 = new Set();
  return {
    practice4: makePinPool(4, 16, seedOf('facetap-practice-4'), used4),
    practice6: makePinPool(6, 16, seedOf('facetap-practice-6'), used6),
    'list1-4': makePinPool(4, MAIN_PIN_POOL_SIZE, seedOf('facetap-main-4-list1'), used4),
    'list2-4': makePinPool(4, MAIN_PIN_POOL_SIZE, seedOf('facetap-main-4-list2'), used4),
    'list1-6': makePinPool(6, MAIN_PIN_POOL_SIZE, seedOf('facetap-main-6-list1'), used6),
    'list2-6': makePinPool(6, MAIN_PIN_POOL_SIZE, seedOf('facetap-main-6-list2'), used6),
  };
}
const PIN_LISTS = buildPinLists();

// ------------------------------------------------------------ keypad
KEYS.forEach((k, i) => {
  const c = document.createElement('div');
  c.className = 'cell' + (k === '' ? ' blank' : '') + (k === '⌫' ? ' fn' : '');
  c.textContent = k; c.dataset.key = k; c.dataset.idx = i;
  c.addEventListener('pointerdown', () => touchPress(k));          // [M-T] Finger.Press@Key -> PIN.Append
  el.pad.appendChild(c);
});
const cells = [...el.pad.children];
for (let i = 0; i < 6; i++) $('pin-dots').appendChild(document.createElement('span'));

function setStatus(kind, text) { el.status.className = 'lock-status ' + kind; el.status.textContent = text; }
function renderDots() {
  [...el.dots].forEach((d, i) => {
    d.classList.toggle('on', i < S.pin.length);
    d.classList.toggle('hidden', i >= S.pinLength);
  });
}
function flashCell(key) { const c = cells.find(c => c.dataset.key === key); if (!c) return; c.classList.add('pressed'); setTimeout(() => c.classList.remove('pressed'), 160); }
function setHover(idx) { cells.forEach((c, i) => c.classList.toggle('hover', i === idx)); }

// ------------------------------------------------------------ PIN logic (shared by all conditions)
function enterDigit(d) {
  if (S.phase !== 'input') return;
  const pos = S.pin.length;
  S.pin.push(String(d));
  if (String(d) !== S.target[pos]) S.errors++;
  flashCell(String(d)); renderDots();
  if (S.pin.length === S.pinLength) finishTrial(S.pin.join('') === S.target ? 'correct' : 'incorrect');
}
function deleteDigit() {
  if (S.phase !== 'input' || !S.pin.length) return;
  S.pin.pop(); S.deletions++; flashCell('⌫'); renderDots();
}
function activate() {                                                // shared result of gates G-F1 / G-O1
  if (S.phase !== 'armed') return;
  S.phase = 'input'; S.tActivate = performance.now() - S.t0;
  setStatus('input', 'Inputting');
}

// ------------------------------------------------------------ condition: TOUCH (baseline)
function touchPress(k) {
  if (S.phase !== 'input' || k === '') return;
  if (k === '⌫' && S.cond === 'face') { deleteDigit(); return; }      // face: on-screen ⌫ also works
  if (S.cond !== 'touch') return;
  if (k === '⌫') deleteDigit(); else enterDigit(k);
}

// ------------------------------------------------------------ condition: FACE
// Input is ON as soon as the trial starts (no start gate).
// [M-F1] Nose.Position@CameraBox -> Keypad.Highlight   (absolute, value-assigning, listed matchup 12 cells)
// [M-F2] Mouth.Open@Face -> PIN.Append(Highlight)      (step-wise, delay rune 300 ms, one digit per opening)
// [M-F3] Head.Shake -> PIN.DeleteLast         (relative, step-wise)
function headToCell(nx, ny) {                                        // M-F1
  if (nx == null) return null;
  const u = (nx - BOX.x0) / (BOX.x1 - BOX.x0), v = (ny - BOX.y0) / (BOX.y1 - BOX.y0);
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return null;
  return Math.floor(v * 4) * 3 + Math.floor(u * 3);
}
function detectShake(now, yaw) {                                     // M-F3
  // yaw = nose offset from the middle of the jaw line, in face widths (about -0.5 .. +0.5).
  // It changes when the head TURNS, not when the head moves sideways, so it works at any distance.
  if (yaw == null) return false;
  S.shakeHist.push({ t: now, x: yaw });
  while (S.shakeHist.length && now - S.shakeHist[0].t > SHAKE_WIN_MS) S.shakeHist.shift();
  if (now - S.lastShake < SHAKE_COOLDOWN || S.shakeHist.length < 3) { setMeter(el.mShake, 0); return false; }
  const xs = S.shakeHist.map(p => p.x), range = Math.max(...xs) - Math.min(...xs);
  let turns = 0, dir = 0;
  for (let i = 1; i < xs.length; i++) {
    const dx = xs[i] - xs[i - 1]; if (Math.abs(dx) < 0.03) continue;           // ignore jitter
    const sg = Math.sign(dx); if (dir && sg !== dir) turns++; dir = sg;
  }
  setMeter(el.mShake, Math.min(1, range / SHAKE_RANGE) * (turns >= SHAKE_TURNS ? 1 : 0.6));
  if (range > SHAKE_RANGE && turns >= SHAKE_TURNS) { S.lastShake = now; S.shakeHist = []; return true; }
  return false;
}
function faceStep(now) {
  if (S.cond !== 'face') return;
  const h = S.head;
  setMeter(el.mMouth, Math.min(1, h.mouth / 0.9));
  const cell = S.faceSrc === 'sim' ? h.cell : headToCell(h.nx, h.ny);       // M-F1
  const shaken = S.faceSrc === 'sim' ? false : detectShake(now, h.yaw);
  if (S.phase !== 'input') { setHover(cell); hideDwell(); S.mouthSince = null; return; }
  if (shaken) { deleteDigit(); S.mouthSince = null; hideDwell(); setHover(cell); return; }
  if (now - S.lastShake < SHAKE_COOLDOWN) { S.mouthSince = null; hideDwell(); setHover(cell); return; }
  // M-F2: mouth confirm. The digit is locked when the mouth starts to open, so a small nod while
  // opening cannot move the selection. One opening = one digit; the mouth must close to re-arm.
  if (h.mouth > MOUTH_OPEN && !S.mouthLatched) {
    if (S.mouthSince == null) { S.mouthSince = now; S.lockCell = cell; }
    setHover(S.lockCell);
    const key = S.lockCell == null ? '' : KEYS[S.lockCell];
    if (key === '') { hideDwell(); return; }                               // blank cell cannot be confirmed
    const p = (now - S.mouthSince) / MOUTH_HOLD_MS;
    showDwell(S.lockCell, Math.min(1, p));
    if (p >= 1) {                                                         // ⌫ cell + mouth = delete (backup for head shake)
      if (key === '⌫') deleteDigit(); else enterDigit(key);
      S.mouthLatched = true; S.mouthSince = null; hideDwell();
    }
    return;
  }
  if (h.mouth <= MOUTH_OPEN) { S.mouthSince = null; hideDwell(); }           // closed too early = cancelled
  if (h.mouth < MOUTH_CLOSE) S.mouthLatched = false;                         // re-armed for the next digit
  setHover(cell);
}
function setMeter(m, f) { m.style.width = (Math.max(0, Math.min(1, f)) * 100).toFixed(0) + '%'; }
function showDwell(idx, f) {
  const c = cells[idx], lock = el.pad.parentElement.getBoundingClientRect(), r = c.getBoundingClientRect();
  el.dwell.style.display = 'block';
  el.dwell.style.left = (r.right - lock.left - 30) + 'px'; el.dwell.style.top = (r.top - lock.top - 4) + 'px';
  el.dwellArc.style.strokeDashoffset = (94.25 * (1 - f)).toFixed(2) + 'px';
}
function hideDwell() { el.dwell.style.display = 'none'; }

// camera + face-api.js
async function initCamera() {
  if (S.faceReady) return true;
  el.camMsg.textContent = 'Loading face model…'; el.camMsg.style.display = 'flex';
  try {
    if (typeof faceapi === 'undefined') throw new Error('face-api.js did not load');
    await faceapi.nets.tinyFaceDetector.loadFromUri('models');
    await faceapi.nets.faceLandmark68Net.loadFromUri('models');
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false });
    el.video.srcObject = stream;
    await new Promise(r => { if (el.video.readyState >= 2) r(); else el.video.onloadeddata = r; });
    S.faceReady = true; el.camMsg.style.display = 'none';
    return true;
  } catch (e) {
    console.warn('Face tracking unavailable; using mouse simulation.', e);
    el.camMsg.textContent = 'Face tracking could not start (' + (e.message || e.name) + '). Mouse simulation is active: point at a digit, hold M to confirm, and press X to delete.';
    S.faceSrc = 'sim';
    return false;
  }
}
const detOpts = () => new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 });
async function faceLoop() {
  if (S.faceLoopOn) return; S.faceLoopOn = true;
  const ctx = el.overlay.getContext('2d');
  while (S.cond === 'face' && S.faceSrc === 'camera' && S.faceReady && document.querySelector('#screen-task.active')) {
    const vw = el.video.videoWidth, vh = el.video.videoHeight;
    let res = null;
    try { res = await faceapi.detectSingleFace(el.video, detOpts()).withFaceLandmarks(); } catch (e) { console.warn(e); }
    const h = S.head;
    ctx.clearRect(0, 0, 320, 240);
    drawBox(ctx);
    if (res) {
      const p = res.landmarks.positions, box = res.detection.box;
      const nose = p[30];
      const inH = Math.hypot(p[62].x - p[66].x, p[62].y - p[66].y), inW = Math.hypot(p[60].x - p[64].x, p[60].y - p[64].y);
      h.mouth = inH / Math.max(inW, 1);
      h.nx = 1 - nose.x / vw; h.ny = nose.y / vh; h.faceW = box.width / vw;
      const jawL = p[0].x, jawR = p[16].x;                                  // face edges at ear level
      h.yaw = (nose.x - (jawL + jawR) / 2) / Math.max(Math.abs(jawR - jawL), 1);
      // overlay is mirrored by CSS, so draw in raw camera coordinates
      ctx.strokeStyle = 'rgba(52,211,153,.8)'; ctx.lineWidth = 1.5;
      ctx.strokeRect(box.x / vw * 320, box.y / vh * 240, box.width / vw * 320, box.height / vh * 240);
      ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.arc(nose.x / vw * 320, nose.y / vh * 240, 5, 0, 7); ctx.fill();
      ctx.fillStyle = h.mouth > MOUTH_OPEN ? '#f87171' : '#93c5fd';
      [60, 62, 64, 66].forEach(i => { ctx.beginPath(); ctx.arc(p[i].x / vw * 320, p[i].y / vh * 240, 2.2, 0, 7); ctx.fill(); });
    } else { h.nx = h.ny = h.yaw = null; h.mouth = 0; }
    S.frames = (S.frames || 0) + 1;
    faceStep(performance.now());
    await new Promise(r => setTimeout(r, 15));
  }
  S.faceLoopOn = false;
}
function drawBox(ctx) {   // the 3x4 control region, drawn mirrored so it matches the mirrored video
  const x0 = (1 - BOX.x1) * 320, x1 = (1 - BOX.x0) * 320, y0 = BOX.y0 * 240, y1 = BOX.y1 * 240;
  ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i++) { const x = x0 + (x1 - x0) * i / 3; ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke(); }
  for (let j = 0; j <= 4; j++) { const y = y0 + (y1 - y0) * j / 4; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); }
}
// mouse simulation of the face channel (no camera / testing)
let simTimer = null;
function startSim() {
  el.camMsg.style.display = 'flex';
  if (!/simulation/.test(el.camMsg.textContent)) el.camMsg.textContent = 'Mouse simulation: point at a digit on the keypad, hold M = open mouth to confirm, press X = head shake.';
  clearInterval(simTimer);
  simTimer = setInterval(() => { if (S.cond === 'face' && S.faceSrc === 'sim') faceStep(performance.now()); }, 16);
}
el.pad.addEventListener('pointermove', e => { const c = e.target.closest('.cell'); S.head.cell = c ? +c.dataset.idx : null; });
el.pad.addEventListener('pointerleave', () => { S.head.cell = null; });

// ------------------------------------------------------------ keyboard
const keysDown = new Set();
document.addEventListener('keydown', e => {
  if (!$('screen-task').classList.contains('active')) return;
  if (e.repeat && e.code !== 'KeyM') return;
  if (e.key === 'Enter') {
    e.preventDefault();
    if (S.phase === 'waiting') startTrial();
    else if (S.phase === 'done') nextTrial();
    return;
  }
  if (e.code === 'KeyI') { e.preventDefault(); markInvalid(); return; }
  if (S.cond === 'face' && S.faceSrc === 'sim') {
    if (e.code === 'KeyM') { keysDown.add('M'); S.head.mouth = 0.7; }
    if (e.code === 'KeyX' && !e.repeat) {
      const now = performance.now();
      if (now - S.lastShake >= SHAKE_COOLDOWN) { S.lastShake = now; deleteDigit(); }
    }
  }
});
document.addEventListener('keyup', e => {
  if (e.code === 'KeyM') { keysDown.delete('M'); S.head.mouth = 0.1; }
});

// ------------------------------------------------------------ experiment planning
function participantNumber(pid) {
  const match = pid.match(/\d+/);
  if (!match) return null;
  const number = Number(match[0]);
  return Number.isInteger(number) && number > 0 ? number : null;
}
function orderGroupFor(pid, override) {
  const number = participantNumber(pid);
  if (number == null) return null;
  return override === 'auto' ? (number - 1) % ORDER_GROUPS.length : Number(override);
}
function listAssignmentFor(number) {
  return number % 2 === 0 ? { touch: 'list1', face: 'list2' } : { touch: 'list2', face: 'list1' };
}
function updateSetupPreview() {
  const pid = $('pid').value.trim();
  const number = participantNumber(pid);
  const group = orderGroupFor(pid, $('order-override').value);
  const error = $('setup-error');
  if (number == null || group == null || !ORDER_GROUPS[group]) {
    $('planned-order').textContent = 'A positive participant number is required.';
    $('pin-assignment').textContent = 'Enter a valid ID to assign lists.';
    error.textContent = pid ? 'Participant ID must contain a positive number (for example P01).' : '';
    $('btn-start').disabled = true;
    return null;
  }
  const order = ORDER_GROUPS[group].slice();
  const assignment = listAssignmentFor(number);
  $('planned-order').textContent = `Group ${group}: ${order.map(code => `${code} ${CONDITION[code].label}`).join(' → ')}`;
  $('pin-assignment').textContent = `Touch: ${assignment.touch}; Face: ${assignment.face} (for both PIN lengths)`;
  error.textContent = '';
  $('btn-start').disabled = false;
  return { number, group, order, assignment };
}

function makeSession(pid, number, group, order, assignment, id) {
  return {
    id: id || `${pid}_${Date.now()}`,
    pid,
    order: order.slice(),
    orderGroup: group,
    listAssignment: { ...assignment },
    rows: [],
    ratings: [],
    started: new Date().toISOString(),
  };
}

function makeConditionTrials(session, code, practice, blockNo, usedPins) {
  const condition = CONDITION[code];
  const listId = practice ? 'practice' : session.listAssignment[condition.technique];
  const pool = practice
    ? PIN_LISTS[`practice${condition.pinLength}`]
    : PIN_LISTS[`${listId}-${condition.pinLength}`];
  const first = practice ? 0 : (blockNo - 1) * TRIALS_PER_COND_PER_BLOCK;
  const count = practice ? PRACTICE_PER_COND : TRIALS_PER_COND_PER_BLOCK;
  const trials = [];
  for (let i = 0; i < count; i++) {
    const pin = pool[first + i];
    if (!pin) throw new Error(`PIN list ${listId} is too short for condition ${code}`);
    usedPins[condition.technique].add(pin);
    trials.push({ pin, practice, pin_list_id: listId, isRepeat: false });
  }
  const seedLabel = practice ? 'practice' : `block-${blockNo}`;
  const rnd = mulberry32(seedOf(`${session.pid}|${seedLabel}|${code}`));
  return shuffle(trials, rnd);
}

function nextRepeatPin(trial) {
  const condition = CONDITION[S.conditionCode];
  const listId = trial.practice ? 'practice' : trial.pin_list_id;
  const pool = trial.practice
    ? PIN_LISTS[`practice${condition.pinLength}`]
    : PIN_LISTS[`${listId}-${condition.pinLength}`];
  const key = `${condition.technique}-${condition.pinLength}-${listId}`;
  if (S.repeatCursor[key] == null) {
    S.repeatCursor[key] = trial.practice
      ? PRACTICE_PER_COND
      : BLOCKS * TRIALS_PER_COND_PER_BLOCK;
  }
  while (S.repeatCursor[key] < pool.length) {
    const pin = pool[S.repeatCursor[key]++];
    if (S.usedPins[condition.technique].has(pin)) continue;
    S.usedPins[condition.technique].add(pin);
    return pin;
  }
  throw new Error(`No unused repeat PIN remains for ${condition.technique} ${condition.pinLength}`);
}

function scheduleRepeat() {
  if (S.repeatScheduled || S.mode !== 'experiment') return;
  const current = S.trials[S.trialIdx];
  if (!current) return;
  const pin = nextRepeatPin(current);
  S.pendingRepeats.push({
    pin,
    practice: current.practice,
    pin_list_id: current.pin_list_id,
    isRepeat: true,
  });
  S.repeatScheduled = true;
}

function markInvalid() {
  if (S.mode !== 'experiment' || (S.phase !== 'input' && S.phase !== 'done') || S.invalidCurrent) return;
  S.invalidCurrent = true;
  el.invalidBtn.classList.add('flagged');
  el.invalidBtn.textContent = 'Marked invalid';
  if (S.phase === 'done' && S.currentRow) {
    S.currentRow.invalid = 1;
    scheduleRepeat();
    saveSession();
    el.feedback.textContent += ' · Invalid; a repeat is queued for this condition set.';
  }
}

// ------------------------------------------------------------ trial flow
let clockTimer = null;
let countdownTimer = null;
let breakTimer = null;
function setCondition(cond) {
  S.cond = cond;
  el.cond.textContent = S.mode === 'experiment' && S.conditionCode
    ? CONDITION[S.conditionCode].label
    : COND_NAME[cond];
  ['face', 'touch'].forEach(c => $('panel-' + c).classList.toggle('hidden', c !== cond));
  el.pad.classList.toggle('touch', cond === 'touch');
  document.querySelectorAll('.cond-btn').forEach(b => b.classList.toggle('primary', b.dataset.cond === cond));
  setHover(null); hideDwell();
  if (cond === 'face') {
    if (S.faceSrc === 'camera') initCamera().then(ok => { if (ok) faceLoop(); else startSim(); });
    else startSim();
  }
}
function prepareTrial() {
  S.phase = 'waiting'; S.pin = []; S.errors = 0; S.deletions = 0;
  S.tActivate = null; S.invalidCurrent = false; S.currentRow = null; S.repeatScheduled = false;
  S.mouthSince = null; S.mouthLatched = S.head.mouth > MOUTH_CLOSE; S.dwellCell = null; S.lastTap = -Infinity; S.shakeHist = [];
  if (S.mode === 'experiment') S.target = S.trials[S.trialIdx].pin;
  el.target.textContent = S.target; renderDots();
  setStatus('ready', 'Locked'); el.clock.textContent = '0.0 s'; el.feedback.textContent = ''; el.feedback.className = 'feedback';
  el.countdown.classList.add('hidden'); el.countdown.textContent = '';
  el.startBtn.disabled = false; el.startBtn.classList.remove('hidden');
  el.nextBtn.classList.add('hidden');
  el.invalidBtn.classList.toggle('hidden', S.mode !== 'experiment');
  el.invalidBtn.disabled = true; el.invalidBtn.classList.remove('flagged'); el.invalidBtn.innerHTML = 'Flag invalid <span class="key">I</span>';
  if (S.mode === 'experiment') {
    const t = S.trials[S.trialIdx];
    const total = S.trials.length;
    el.trial.textContent = `${t.practice ? 'Practice' : `Trial ${S.trialIdx + 1}`} · ${S.trialIdx + 1} / ${total}`;
  } else el.trial.textContent = 'Demo mode';
}
function startTrial() {
  if (S.phase !== 'waiting') return;
  S.phase = 'countdown';
  el.startBtn.disabled = true;
  el.startBtn.classList.add('hidden');
  el.countdown.textContent = '3';
  el.countdown.classList.remove('hidden');
  let count = 3;
  const tick = () => {
    if (count > 1) {
      count--;
      el.countdown.textContent = String(count);
      countdownTimer = setTimeout(tick, 1000);
    } else {
      countdownTimer = setTimeout(activateTrial, 1000);
    }
  };
  countdownTimer = setTimeout(tick, 1000);
}
function activateTrial() {
  el.countdown.classList.add('hidden');
  el.countdown.textContent = '';
  S.t0 = performance.now();
  S.startISO = new Date().toISOString();
  S.tActivate = 0;
  S.phase = 'armed';
  activate();
  el.invalidBtn.disabled = S.mode !== 'experiment';
  clearInterval(clockTimer);
  clockTimer = setInterval(() => {
    const ms = performance.now() - S.t0;
    el.clock.textContent = (ms / 1000).toFixed(1) + ' s';
    if (ms >= TRIAL_TIMEOUT && (S.phase === 'armed' || S.phase === 'input')) {
      if (S.phase === 'armed') S.phase = 'input';
      finishTrial('timeout');
    }
  }, 100);
}
function finishTrial(outcome) {
  if (S.phase === 'done') return;
  S.phase = 'done'; clearInterval(clockTimer); hideDwell(); setHover(null);
  const dur = performance.now() - S.t0;
  const statusText = outcome === 'correct' ? 'Unlocked' : (outcome === 'timeout' ? 'Timed out' : 'Error — wrong PIN');
  setStatus(outcome === 'correct' ? 'ok' : 'error', statusText);
  el.feedback.textContent = outcome === 'correct'
    ? `Unlocked in ${(dur / 1000).toFixed(1)} s`
    : (outcome === 'timeout' ? 'Time limit reached' : `Wrong PIN (${S.pin.join('')})`);
  el.feedback.className = 'feedback ' + (outcome === 'correct' ? 'ok' : 'bad');
  if (S.mode === 'experiment') logTrial(outcome, dur);
  el.nextBtn.classList.remove('hidden');
  el.invalidBtn.disabled = S.mode !== 'experiment' || S.invalidCurrent;
  if (S.mode === 'demo') el.invalidBtn.classList.add('hidden');
}
function nextTrial() {
  if (S.mode === 'demo') {
    S.target = randPin(Math.random, S.pinLength);
    prepareTrial();
    return;
  }
  if (S.mode !== 'experiment' || S.phase !== 'done') return;
  S.trialIdx++;
  if (S.trialIdx >= S.trials.length && S.pendingRepeats.length) {
    S.trials.push(...S.pendingRepeats);
    S.pendingRepeats = [];
  }
  if (S.trialIdx < S.trials.length) {
    prepareTrial();
    return;
  }
  if (S.stage === 'practice') {
    S.orderIndex++;
    beginNextSet();
  } else showRating();
}

// ------------------------------------------------------------ experiment instructions and sets
const INSTR = {
  touch: '<p>Touch or click each digit on the keypad. <b>⌫</b> deletes the last digit. The keypad submits automatically after all digits are entered.</p>',
  face: '<p><b>1. Select:</b> move your head so the highlight sits on a digit.</p><p><b>2. Confirm:</b> open your mouth for about 0.3 seconds to enter the highlighted digit, then close it before the next digit. Open and close twice for a repeated digit.</p><p><b>3. Delete:</b> shake your head, or select <b>⌫</b> and open your mouth.</p><p class="muted">If the camera is unavailable, mouse simulation is active: point at a digit, hold <span class="key">M</span> to confirm, and press <span class="key">X</span> to delete.</p>',
};
function beginNextSet() {
  if (S.stage === 'practice' && S.orderIndex >= S.session.order.length) {
    S.stage = 'main';
    S.blockNo = 1;
    S.orderIndex = 0;
  }
  if (S.stage === 'main' && S.orderIndex >= S.session.order.length) {
    if (S.blockNo < BLOCKS) {
      S.blockNo++;
      S.orderIndex = 0;
      startBreak();
    } else endSession();
    return;
  }
  const code = S.session.order[S.orderIndex];
  const condition = CONDITION[code];
  S.conditionCode = code;
  S.cond = condition.technique;
  S.pinLength = condition.pinLength;
  S.currentSetPractice = S.stage === 'practice';
  S.currentSetRows = [];
  S.pendingRepeats = [];
  S.repeatCursor = {};
  S.trials = makeConditionTrials(
    S.session,
    code,
    S.currentSetPractice,
    S.blockNo,
    S.usedPins,
  );
  S.trialIdx = 0;
  $('instr-step').textContent = S.currentSetPractice
    ? `Practice · condition ${code} of 4`
    : `Block ${S.blockNo} of ${BLOCKS} · condition ${code}`;
  $('instr-title').textContent = condition.label;
  $('instr-body').innerHTML = INSTR[condition.technique] +
    `<p>${S.currentSetPractice ? `${PRACTICE_PER_COND} practice trials.` : `${TRIALS_PER_COND_PER_BLOCK} trials, followed by an ease-of-use rating.`}</p>` +
    '<p class="muted">The target PIN remains visible during entry. Press <span class="key">I</span> or select “Flag invalid” during or after a trial to queue a repeat at the end of this condition set.</p>';
  show('screen-instr');
}
$('btn-begin').onclick = () => {
  $('demo-tools').classList.add('hidden');
  show('screen-task');
  setCondition(S.cond);
  prepareTrial();
  el.statusLine.textContent = `Participant ${S.session.pid}`;
};
function startExperiment() {
  const pid = $('pid').value.trim();
  const setup = updateSetupPreview();
  if (!setup) return;
  S.faceSrc = $('facesrc').value;
  S.session = makeSession(pid, setup.number, setup.group, setup.order, setup.assignment);
  S.mode = 'experiment';
  S.stage = 'practice';
  S.blockNo = 0;
  S.orderIndex = 0;
  S.usedPins = { touch: new Set(), face: new Set() };
  $('demo-tools').classList.add('hidden');
  saveSession();
  beginNextSet();
}
function buildTrialRow(data) {
  const { session, conditionCode, trial, trialNo, blockNo, outcome, userResponse, startTime, endTime, durationMs, errors, deletions, activationMs, invalid, easeRating, inputSource, trialGlobal, synthetic } = data;
  const condition = CONDITION[conditionCode];
  return {
    participant_id: session.pid,
    technique: condition.technique,
    condition_1: condition.technique,
    condition_2: condition.pinLength,
    trial_no: trialNo,
    block_no: blockNo,
    task_description: `Enter ${condition.pinLength}-digit PIN with ${condition.technique} input`,
    user_response: userResponse,
    trial_start_time: startTime,
    trial_end_time: endTime,
    trial_duration_ms: durationMs,
    accuracy: outcome === 'correct' ? 1 : 0,
    session_id: session.id,
    condition_code: conditionCode,
    order_group: session.orderGroup,
    is_practice: trial.practice ? 1 : 0,
    pin_list_id: trial.pin_list_id,
    target_pin: trial.pin,
    outcome,
    errors,
    deletions,
    activation_ms: activationMs,
    invalid,
    ease_rating: easeRating,
    input_source: inputSource,
    user_agent: navigator.userAgent,
    trial_global: trialGlobal,
    synthetic,
  };
}
function logTrial(outcome, dur) {
  const trial = S.trials[S.trialIdx];
  const endTime = new Date(Date.parse(S.startISO) + Math.round(dur)).toISOString();
  const row = buildTrialRow({
    session: S.session,
    conditionCode: S.conditionCode,
    trial,
    trialNo: S.trialIdx + 1,
    blockNo: S.currentSetPractice ? 0 : S.blockNo,
    outcome,
    userResponse: S.pin.join(''),
    startTime: S.startISO,
    endTime,
    durationMs: Math.round(dur),
    errors: S.errors,
    deletions: S.deletions,
    activationMs: S.tActivate == null ? 0 : Math.round(S.tActivate),
    invalid: S.invalidCurrent ? 1 : 0,
    easeRating: '',
    inputSource: S.cond === 'face' ? S.faceSrc : 'pointer',
    trialGlobal: S.session.rows.length + 1,
    synthetic: 0,
  });
  S.session.rows.push(row);
  S.currentSetRows.push(row);
  S.currentRow = row;
  if (S.invalidCurrent) scheduleRepeat();
  saveSession();
}

function showRating() {
  $('rating-context').textContent = `BLOCK ${S.blockNo} · CONDITION ${S.conditionCode} · ${CONDITION[S.conditionCode].label.toUpperCase()}`;
  show('screen-rating');
}
function saveRating(value) {
  const condition = CONDITION[S.conditionCode];
  const rating = {
    participant_id: S.session.pid,
    technique: condition.technique,
    pin_length: condition.pinLength,
    block_no: S.blockNo,
    rating: value,
    timestamp: new Date().toISOString(),
    session_id: S.session.id,
    condition_code: S.conditionCode,
    synthetic: 0,
  };
  S.session.ratings.push(rating);
  if (S.currentSetRows.length) S.currentSetRows[S.currentSetRows.length - 1].ease_rating = value;
  saveSession();
  S.orderIndex++;
  beginNextSet();
}
document.querySelectorAll('[data-rating]').forEach(button => {
  button.addEventListener('click', () => saveRating(Number(button.dataset.rating)));
});
function startBreak() {
  show('screen-break');
  clearInterval(breakTimer);
  let remaining = BREAK_MS;
  const render = () => {
    const seconds = Math.ceil(remaining / 1000);
    $('break-clock').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  };
  render();
  breakTimer = setInterval(() => {
    remaining -= 1000;
    render();
    if (remaining <= 0) {
      clearInterval(breakTimer);
      beginNextSet();
    }
  }, 1000);
}
$('btn-skip-break').onclick = () => {
  clearInterval(breakTimer);
  beginNextSet();
};

// ------------------------------------------------------------ storage, CSV, and summary
let storageError = '';
function loadAll() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const sessions = JSON.parse(raw);
    if (!Array.isArray(sessions)) throw new Error('Stored data is not a session list');
    storageError = '';
    return sessions;
  } catch (error) {
    storageError = `Saved data could not be read: ${error.message}`;
    console.error(storageError);
    return [];
  }
}
function writeAll(sessions) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(sessions));
    storageError = '';
    refreshSaved();
  } catch (error) {
    storageError = `Data could not be saved to this browser: ${error.message}`;
    console.error(storageError);
    $('saved-info').textContent = storageError;
  }
}
function saveSession() {
  if (!S.session) return;
  const sessions = loadAll();
  const index = sessions.findIndex(session => session.id === S.session.id);
  if (index >= 0) sessions[index] = S.session;
  else sessions.push(S.session);
  writeAll(sessions);
}
function toCSV(rows, columns) {
  const escape = value => {
    const text = value == null ? '' : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [columns.join(',')].concat(rows.map(row => columns.map(column => escape(row[column])).join(','))).join('\r\n');
}
function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function downloadTrials(session) {
  download(`${session.pid}_facetap_trials.csv`, toCSV(session.rows, TRIAL_COLUMNS));
}
function downloadRatings(session) {
  download(`${session.pid}_facetap_ratings.csv`, toCSV(session.ratings, RATING_COLUMNS));
}
function endSession() {
  const rows = S.session.rows;
  let html = '<thead><tr><th>Condition</th><th>Trials</th><th>Correct</th><th>Mean correct time</th></tr></thead><tbody>';
  for (const code of S.session.order) {
    const conditionRows = rows.filter(row => row.condition_code === code && row.is_practice === 0);
    const correct = conditionRows.filter(row => row.outcome === 'correct');
    const mean = correct.length
      ? `${(correct.reduce((sum, row) => sum + row.trial_duration_ms, 0) / correct.length / 1000).toFixed(1)} s`
      : '—';
    html += `<tr><td>${code} · ${CONDITION[code].label}</td><td>${conditionRows.length}</td><td>${correct.length} / ${conditionRows.length}</td><td>${mean}</td></tr>`;
  }
  html += '</tbody>';
  $('summary').innerHTML = html;
  show('screen-end');
  S.mode = 'idle';
  el.statusLine.textContent = '';
  saveSession();
  downloadTrials(S.session);
  setTimeout(() => downloadRatings(S.session), 350);
}
function exportAll() {
  const sessions = loadAll();
  const trials = sessions.flatMap(session => session.rows || []);
  const ratings = sessions.flatMap(session => session.ratings || []);
  if (!trials.length && !ratings.length) { alert('No saved data yet.'); return; }
  download('facetap_all_trials.csv', toCSV(trials, TRIAL_COLUMNS));
  setTimeout(() => download('facetap_all_ratings.csv', toCSV(ratings, RATING_COLUMNS)), 350);
}
function refreshSaved() {
  const sessions = loadAll();
  const trialCount = sessions.reduce((sum, session) => sum + (session.rows || []).length, 0);
  const ratingCount = sessions.reduce((sum, session) => sum + (session.ratings || []).length, 0);
  $('saved-info').textContent = storageError || (sessions.length
    ? `${sessions.length} saved session(s) · ${trialCount} trial rows · ${ratingCount} ratings in this browser.`
    : 'No saved data in this browser yet.');
}

// ------------------------------------------------------------ demo mode
function startDemo() {
  S.mode = 'demo'; S.faceSrc = $('facesrc').value; S.pinLength = 4; S.conditionCode = '';
  $('demo-tools').classList.remove('hidden');
  show('screen-task'); setCondition('touch'); S.target = randPin(Math.random, S.pinLength); prepareTrial();
  el.statusLine.textContent = 'Demo mode — nothing is logged';
}
document.querySelectorAll('.cond-btn').forEach(button => button.onclick = () => {
  setCondition(button.dataset.cond);
  S.pinLength = 4;
  S.target = randPin(Math.random, S.pinLength);
  prepareTrial();
  button.blur();
});

// ------------------------------------------------------------ startup checks and buttons
async function checkFaceAssets() {
  if (window.__faceApiLoadError || typeof faceapi === 'undefined') {
    $('face-startup').textContent = 'face-api.js could not load. Face trials will use mouse simulation.';
    return;
  }
  try {
    for (const path of [
      'models/tiny_face_detector_model-weights_manifest.json',
      'models/tiny_face_detector_model.bin',
      'models/face_landmark_68_model-weights_manifest.json',
      'models/face_landmark_68_model.bin',
    ]) {
      const response = await fetch(path, { method: 'HEAD' });
      if (!response.ok) throw new Error(`Missing ${path}`);
    }
    $('face-startup').textContent = '';
  } catch (error) {
    $('face-startup').textContent = `Face model weights are unavailable (${error.message}). Face trials will use mouse simulation.`;
  }
}
$('pid').addEventListener('input', updateSetupPreview);
$('order-override').addEventListener('change', updateSetupPreview);
$('btn-start').onclick = startExperiment;
$('btn-demo').onclick = startDemo;
el.startBtn.onclick = () => { startTrial(); el.startBtn.blur(); };
el.nextBtn.onclick = () => nextTrial();
el.invalidBtn.onclick = () => markInvalid();
$('btn-download').onclick = () => { if (S.session) downloadTrials(S.session); };
$('btn-download-ratings').onclick = () => { if (S.session) downloadRatings(S.session); };
$('btn-home').onclick = () => { show('screen-setup'); refreshSaved(); };
$('btn-demo-exit').onclick = () => {
  S.mode = 'idle'; S.phase = 'waiting';
  clearInterval(clockTimer); clearTimeout(countdownTimer);
  show('screen-setup'); el.statusLine.textContent = '';
};
$('btn-export-all').onclick = exportAll;
$('btn-clear').onclick = () => {
  if (!confirm('Delete all saved sessions from this browser? This cannot be undone.')) return;
  try {
    localStorage.removeItem(STORE_KEY);
    storageError = '';
    refreshSaved();
  } catch (error) {
    storageError = `Saved data could not be cleared: ${error.message}`;
    console.error(storageError);
    $('saved-info').textContent = storageError;
  }
};

// ------------------------------------------------------------ synthetic pilot and self-test
function simulateParticipant(pid) {
  const number = participantNumber(pid);
  const group = (number - 1) % ORDER_GROUPS.length;
  const order = ORDER_GROUPS[group].slice();
  const assignment = listAssignmentFor(number);
  const session = {
    id: `synthetic_${pid}`,
    pid,
    order,
    orderGroup: group,
    listAssignment: assignment,
    rows: [],
    ratings: [],
  };
  const usedPins = { touch: new Set(), face: new Set() };
  const baseTime = Date.UTC(2026, 0, number);
  let scriptIndex = 0;
  const appendSet = (code, practice, blockNo) => {
    const trials = makeConditionTrials(session, code, practice, blockNo, usedPins);
    for (const [index, trial] of trials.entries()) {
      const script = scriptIndex++ % 3;
      const outcome = script === 2 ? 'timeout' : (script === 1 ? 'incorrect' : 'correct');
      const response = outcome === 'correct'
        ? trial.pin
        : (outcome === 'incorrect' ? `${(+trial.pin[0] + 1) % 10}${trial.pin.slice(1)}` : '');
      const start = new Date(baseTime + scriptIndex * 120000);
      const duration = outcome === 'timeout' ? TRIAL_TIMEOUT : 1250 + index * 75;
      const end = new Date(start.getTime() + duration);
      const row = buildTrialRow({
        session,
        conditionCode: code,
        trial,
        trialNo: index + 1,
        blockNo: practice ? 0 : blockNo,
        outcome,
        userResponse: response,
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        durationMs: duration,
        errors: outcome === 'incorrect' ? 1 : 0,
        deletions: 0,
        activationMs: 0,
        invalid: 0,
        easeRating: '',
        inputSource: CONDITION[code].technique === 'face' ? 'sim' : 'pointer',
        trialGlobal: session.rows.length + 1,
        synthetic: 1,
      });
      session.rows.push(row);
    }
    if (!practice) {
      const rating = 1 + ((number + blockNo + order.indexOf(code)) % 7);
      session.ratings.push({
        participant_id: pid,
        technique: CONDITION[code].technique,
        pin_length: CONDITION[code].pinLength,
        block_no: blockNo,
        rating,
        timestamp: new Date(baseTime + (scriptIndex + 1) * 120000).toISOString(),
        session_id: session.id,
        condition_code: code,
        synthetic: 1,
      });
      session.rows[session.rows.length - 1].ease_rating = rating;
    }
  };
  for (const code of order) appendSet(code, true, 0);
  for (let blockNo = 1; blockNo <= BLOCKS; blockNo++) {
    for (const code of order) appendSet(code, false, blockNo);
  }
  return session;
}
function syntheticPilotRows() {
  return Array.from({ length: 8 }, (_, index) => simulateParticipant(`P${String(index + 1).padStart(2, '0')}`))
    .flatMap(session => session.rows);
}
function selfTest() {
  const expected = [
    'A,B,D,C', 'B,C,A,D', 'C,D,B,A', 'D,A,C,B',
    'A,B,D,C', 'B,C,A,D', 'C,D,B,A', 'D,A,C,B',
  ];
  const sessions = Array.from({ length: 8 }, (_, index) => simulateParticipant(`P${String(index + 1).padStart(2, '0')}`));
  const failures = [];
  sessions.forEach((session, index) => {
    const order = session.order.join(',');
    const practice = session.rows.filter(row => row.is_practice === 1);
    const main = session.rows.filter(row => row.is_practice === 0);
    if (order !== expected[index]) failures.push(`P${index + 1}: order`);
    if (practice.length !== 8 || main.length !== 24 || session.rows.length !== 32) failures.push(`P${index + 1}: trial counts`);
    if (session.ratings.length !== 8) failures.push(`P${index + 1}: rating count`);
    for (const technique of ['touch', 'face']) {
      const pins = session.rows.filter(row => row.technique === technique).map(row => row.target_pin);
      if (new Set(pins).size !== pins.length) failures.push(`P${index + 1}: duplicate ${technique} PIN`);
    }
    for (const row of session.rows) {
      if (TRIAL_COLUMNS.some(column => !Object.prototype.hasOwnProperty.call(row, column) || row[column] === undefined)) {
        failures.push(`P${index + 1}: missing trial column`);
        break;
      }
    }
    if (session.rows.some(row => row.outcome === 'timeout' && row.accuracy !== 0)) failures.push(`P${index + 1}: timeout accuracy`);
    if (!session.rows.some(row => row.outcome === 'correct') || !session.rows.some(row => row.outcome === 'incorrect')) {
      failures.push(`P${index + 1}: scripted outcomes`);
    }
  });
  const result = {
    passed: failures.length === 0,
    participants: sessions.length,
    practiceRows: sessions.reduce((sum, session) => sum + session.rows.filter(row => row.is_practice === 1).length, 0),
    mainRows: sessions.reduce((sum, session) => sum + session.rows.filter(row => row.is_practice === 0).length, 0),
    ratings: sessions.reduce((sum, session) => sum + session.ratings.length, 0),
    failures,
  };
  (result.passed ? console.info : console.error)(`FaceTap selfTest ${result.passed ? 'PASS' : 'FAIL'}`, result);
  return result;
}
$('btn-synthetic').onclick = () => download('facetap_synthetic_pilot.csv', toCSV(syntheticPilotRows(), TRIAL_COLUMNS));
window.__facetap = {
  get state() {
    return {
      phase: S.phase, pin: S.pin.join(''), target: S.target, cond: S.cond, pinLength: S.pinLength,
      errors: S.errors, deletions: S.deletions, faceSrc: S.faceSrc,
      faceReady: S.faceReady, head: { ...S.head }, lastShake: S.lastShake, frames: S.frames || 0,
    };
  },
  selfTest,
  downloadSyntheticPilot: () => download('facetap_synthetic_pilot.csv', toCSV(syntheticPilotRows(), TRIAL_COLUMNS)),
};

updateSetupPreview();
refreshSaved();
checkFaceAssets();
