const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { OfflineNotifier } = require('./services/offlineNotifier');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  path: '/study-rt',
  serveClient: false,
  cors: { origin: false },
  transports: ['websocket', 'polling'],
  maxHttpBufferSize: 1e8 // 100MB
});

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const PRIVATE_DIR = path.join(__dirname, 'private');
const UPLOADS_DIR = path.join(PRIVATE_DIR, 'uploads');
const MESSAGES_FILE = path.join(DATA_DIR, 'messages.json');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const PRESENCE_FILE = path.join(DATA_DIR, 'presence.json');
const STUDY_PDFS_FILE = path.join(DATA_DIR, 'study-pdfs.json');
const CONTENT_PDFS_DIR = path.join(__dirname, 'content_pdfs');

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE_NAME = '__ipmat_access';
const QB_ROOM = 'qb_room';

// Ephemeral + deterministic key for opaque remote clip references (no raw external URLs sent to browser)
const CLIP_CIPHER_KEY = crypto.createHash('sha256').update(process.env.SESSION_SECRET || 'ipmat_prepcore_clip_cipher_2026').digest();

function encryptClipUrl(rawUrl) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', CLIP_CIPHER_KEY, iv);
  const enc = Buffer.concat([cipher.update(String(rawUrl), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64url');
}

function decryptClipUrl(token) {
  try {
    const buf = Buffer.from(String(token), 'base64url');
    if (buf.length < 29) return null;
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', CLIP_CIPHER_KEY, iv);
    decipher.setAuthTag(tag);
    const url = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    if (!url.startsWith('https://')) return null;
    return url;
  } catch (e) {
    return null;
  }
}

// Strict 2-Level Verification Hashes (SHA-256)
// Person 1: Level 1 = 2125, Level 2 = 1800
// Person 2: Level 1 = 6969, Level 2 = 1905
const KEY_SALT = 'ipmat_prepcore_2026_v2_salt';
function hashKey(pin) {
  return crypto.createHash('sha256').update(`${KEY_SALT}:${String(pin).trim()}`).digest('hex');
}
function safeEqualHex(hexA, hexB) {
  const bufA = Buffer.from(hexA, 'hex');
  const bufB = Buffer.from(hexB, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const CRED_HASHES = {
  person1: { pin1: hashKey('2125'), pin2: hashKey('1800') },
  person2: { pin1: hashKey('6969'), pin2: hashKey('1905') }
};
const MAINTENANCE_HASH = hashKey('180012365651905030163');

// Security state tracking
const failedStep2Attempts = { person1: 0, person2: 0 };
const step1RateLimit = new Map();
const maintenanceRateLimit = new Map();
const maintenanceOverrideTokens = new Map();
const pendingStep1 = new Map();
const activeSessions = new Map(); // sessionToken -> { userId, createdAt }

// Ensure directories exist
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(PRIVATE_DIR)) fs.mkdirSync(PRIVATE_DIR, { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function normalizeMediaUrl(url) {
  if (!url || typeof url !== 'string') return '/api/study/res/default-pfp.svg';
  if (url === '/default-pfp.svg' || url === '/api/media/default-pfp.svg') {
    return '/api/study/res/default-pfp.svg';
  }
  if (url.startsWith('/uploads/') || url.startsWith('/api/media/')) {
    return `/api/study/res/${path.basename(url)}`;
  }
  return url;
}

const DEFAULT_USERS = {
  person1: {
    id: 'person1',
    name: '💿',
    username: '💿',
    bio: '💿',
    avatar: '/api/study/res/default-pfp.svg',
    color: '#8a3ab9'
  },
  person2: {
    id: 'person2',
    name: 'Pataka 😘💥',
    username: 'pataka',
    bio: '✨',
    avatar: '/api/study/res/default-pfp.svg',
    color: '#4c68d7'
  }
};

function loadUsers() {
  try {
    if (fs.existsSync(USERS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
      for (const uid of Object.keys(parsed)) {
        if (parsed[uid]) {
          delete parsed[uid].pin;
          delete parsed[uid].pin1;
          delete parsed[uid].pin2;
          parsed[uid].avatar = normalizeMediaUrl(parsed[uid].avatar);
        }
      }
      return parsed;
    }
  } catch (err) {
    console.error('Error loading users:', err);
  }
  fs.writeFileSync(USERS_FILE, JSON.stringify(DEFAULT_USERS, null, 2));
  return JSON.parse(JSON.stringify(DEFAULT_USERS));
}

function saveUsers(usersData) {
  try {
    fs.writeFileSync(USERS_FILE, JSON.stringify(usersData, null, 2));
  } catch (err) {
    console.error('Error saving users:', err);
  }
}

let users = loadUsers();

function normalizeMaintenanceState(raw) {
  const defaultMsg = 'We are currently performing scheduled maintenance. Please check back shortly.';
  if (!raw || typeof raw !== 'object') {
    return { enabled: false, message: defaultMsg, updatedAt: null };
  }
  const cleanMsg = (typeof raw.message === 'string' && raw.message.trim())
    ? raw.message.trim().slice(0, 600)
    : defaultMsg;
  return {
    enabled: Boolean(raw.enabled),
    message: cleanMsg,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : null
  };
}

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const data = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (data && data.nextResetAt) {
        if (!data.manualUnread || typeof data.manualUnread !== 'object') {
          data.manualUnread = { person1: false, person2: false };
        }
        data.maintenance = normalizeMaintenanceState(data.maintenance);
        return data;
      }
    }
  } catch (err) {}
  const now = Date.now();
  const newState = {
    cycleStartedAt: now,
    nextResetAt: now + SEVEN_DAYS_MS,
    lastResetAt: null,
    manualUnread: { person1: false, person2: false },
    maintenance: normalizeMaintenanceState(null)
  };
  fs.writeFileSync(STATE_FILE, JSON.stringify(newState, null, 2));
  return newState;
}

function saveState(stateData) {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(stateData, null, 2));
  } catch (err) {}
}

let state = loadState();

function loadMessages() {
  try {
    if (fs.existsSync(MESSAGES_FILE)) {
      const list = JSON.parse(fs.readFileSync(MESSAGES_FILE, 'utf8'));
      if (Array.isArray(list)) {
        return list.map((m) => ({
          ...m,
          image: m.image ? normalizeMediaUrl(m.image) : null
        }));
      }
    }
  } catch (err) {}
  return [];
}

let messages = loadMessages();
let writePending = false;
let writeInFlight = false;

function saveMessagesAsync() {
  writePending = true;
  if (writeInFlight) return;
  writeInFlight = true;

  const flush = () => {
    writePending = false;
    const payload = JSON.stringify(messages);
    fs.promises.writeFile(MESSAGES_FILE, payload, 'utf8')
      .catch((err) => console.error('Save error:', err))
      .finally(() => {
        if (writePending) flush();
        else writeInFlight = false;
      });
  };
  setImmediate(flush);
}

function cleanUploads() {
  try {
    if (!fs.existsSync(UPLOADS_DIR)) return;
    for (const file of fs.readdirSync(UPLOADS_DIR)) {
      if (file !== '.gitkeep') {
        try { fs.unlinkSync(path.join(UPLOADS_DIR, file)); } catch (e) {}
      }
    }
  } catch (err) {}
}

// =============================================================
// ACCURATE PRESENCE ENGINE (NO FAKE TIMESTAMPS!)
// =============================================================
const activeSockets = new Map(); // socketId -> { userId, sessionToken }

function loadPresence() {
  try {
    if (fs.existsSync(PRESENCE_FILE)) {
      const p = JSON.parse(fs.readFileSync(PRESENCE_FILE, 'utf8'));
      const rawCustom = p.person1CustomStatus;
      const customStatus = (rawCustom && typeof rawCustom === 'object' && ['auto', 'online', 'offline', 'custom'].includes(rawCustom.mode))
        ? {
            mode: rawCustom.mode,
            amount: Number(rawCustom.amount) || 10,
            unit: ['m', 'h', 'd'].includes(rawCustom.unit) ? rawCustom.unit : 'm',
            anchorTs: (typeof rawCustom.anchorTs === 'number') ? rawCustom.anchorTs : null
          }
        : { mode: 'auto', amount: 10, unit: 'm', anchorTs: null };
      return {
        person1: {
          online: false,
          lastSeen: (p.person1 && typeof p.person1.lastSeen === 'number') ? p.person1.lastSeen : null
        },
        person2: {
          online: false,
          lastSeen: (p.person2 && typeof p.person2.lastSeen === 'number') ? p.person2.lastSeen : null
        },
        person1CustomStatus: customStatus
      };
    }
  } catch (e) {}
  return {
    person1: { online: false, lastSeen: null },
    person2: { online: false, lastSeen: null },
    person1CustomStatus: { mode: 'auto', amount: 10, unit: 'm', anchorTs: null }
  };
}

function savePresence(presence) {
  try {
    fs.writeFileSync(PRESENCE_FILE, JSON.stringify(presence, null, 2));
  } catch (e) {}
}

let presenceState = loadPresence();
savePresence(presenceState);

function getEffectivePresence() {
  const custom = presenceState.person1CustomStatus || { mode: 'auto' };
  const now = Date.now();
  let p1 = {
    online: Boolean(presenceState.person1 && presenceState.person1.online),
    lastSeen: (presenceState.person1 && typeof presenceState.person1.lastSeen === 'number') ? presenceState.person1.lastSeen : null
  };

  if (custom.mode === 'online') {
    p1 = { online: true, lastSeen: now };
  } else if (custom.mode === 'offline') {
    p1 = { online: false, lastSeen: null };
  } else if (custom.mode === 'custom' && typeof custom.anchorTs === 'number') {
    p1 = { online: false, lastSeen: custom.anchorTs };
  }

  return {
    person1: p1,
    person2: {
      online: Boolean(presenceState.person2 && presenceState.person2.online),
      lastSeen: (presenceState.person2 && typeof presenceState.person2.lastSeen === 'number') ? presenceState.person2.lastSeen : null
    }
  };
}

function isMemberOnline(userId) {
  for (const info of activeSockets.values()) {
    if (info.userId === userId) return true;
  }
  return false;
}

const offlineNotifier = new OfflineNotifier({
  dataFile: path.join(DATA_DIR, 'notifications.json'),
  isUserOnline: isMemberOnline
});

function broadcastPresence() {
  const onlineUsers = new Set();
  for (const info of activeSockets.values()) {
    onlineUsers.add(info.userId);
  }
  presenceState.person1.online = onlineUsers.has('person1');
  presenceState.person2.online = onlineUsers.has('person2');
  if (presenceState.person1.online) presenceState.person1.lastSeen = Date.now();
  if (presenceState.person2.online) presenceState.person2.lastSeen = Date.now();
  savePresence(presenceState);
  io.to(QB_ROOM).emit('qb:presence', getEffectivePresence());
}

function resetPresenceAfterClear(resetCustomStatus = false) {
  const onlineUsers = new Set();
  for (const info of activeSockets.values()) {
    onlineUsers.add(info.userId);
  }
  const now = Date.now();
  const customToKeep = resetCustomStatus
    ? { mode: 'auto', amount: 10, unit: 'm', anchorTs: null }
    : (presenceState.person1CustomStatus || { mode: 'auto', amount: 10, unit: 'm', anchorTs: null });
  presenceState = {
    person1: { online: onlineUsers.has('person1'), lastSeen: onlineUsers.has('person1') ? now : null },
    person2: { online: onlineUsers.has('person2'), lastSeen: onlineUsers.has('person2') ? now : null },
    person1CustomStatus: customToKeep
  };
  savePresence(presenceState);
  io.to(QB_ROOM).emit('qb:presence', getEffectivePresence());
}

function wipeChatHistory(reason) {
  console.log(`[Security Clear] Triggered: ${reason}`);
  messages = [];
  saveMessagesAsync();
  cleanUploads();
  offlineNotifier.cancelAllPending(QB_ROOM);
  state.manualUnread = { person1: false, person2: false };
  saveState(state);
  // Also reset presence & custom status so failed PIN clears don't show stale activity
  resetPresenceAfterClear(true);
  io.to(QB_ROOM).emit('qb:cleared', {
    timestamp: Date.now(),
    reason: 'Security protocol triggered. Module cleared.'
  });
}

function checkAutoReset() {
  const now = Date.now();
  if (now >= state.nextResetAt) {
    messages = [];
    saveMessagesAsync();
    cleanUploads();
    offlineNotifier.cancelAllPending(QB_ROOM);
    resetPresenceAfterClear();

    state.lastResetAt = now;
    while (state.nextResetAt <= now) {
      state.cycleStartedAt = state.nextResetAt;
      state.nextResetAt += SEVEN_DAYS_MS;
    }
    saveState(state);

    io.to(QB_ROOM).emit('qb:reset', {
      timestamp: now,
      cycleStartedAt: state.cycleStartedAt,
      nextResetAt: state.nextResetAt,
      notice: '🧹 Scheduled 7-day reset completed!'
    });
  }
}

checkAutoReset();
setInterval(checkAutoReset, 15000);

// Multer storage inside PRIVATE directory
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, UPLOADS_DIR);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + crypto.randomBytes(6).toString('hex');
    const ext = path.extname(file.originalname).toLowerCase() || '.png';
    const safeExt = ['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext) ? ext : '.png';
    cb(null, 'att-' + uniqueSuffix + safeExt);
  }
});

const upload = multer({
  storage: storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: function (req, file, cb) {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed'), false);
    }
  }
});

// Strict Security Headers
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

app.use(express.json({
  limit: '20mb',
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

function escapeHtmlServer(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderMaintenanceHtml() {
  const tplPath = path.join(PRIVATE_DIR, 'maintenance_view.html');
  const raw = fs.readFileSync(tplPath, 'utf8');
  const msg = (state.maintenance && state.maintenance.message)
    ? state.maintenance.message
    : 'We are currently performing scheduled maintenance. Please check back shortly.';
  return raw.replace('__MAINT_MESSAGE__', escapeHtmlServer(msg));
}

const MAINTENANCE_ALLOWED_PATHS = new Set([
  '/api/status',
  '/api/study/maint-verify',
  '/api/study/maint-disable'
]);

app.use((req, res, next) => {
  if (!state.maintenance || !state.maintenance.enabled) {
    return next();
  }
  if (MAINTENANCE_ALLOWED_PATHS.has(req.path)) {
    return next();
  }
  if (req.path.startsWith('/api/')) {
    return res.status(503).json({
      success: false,
      maintenance: true,
      error: 'Website is under maintenance.'
    });
  }
  if (req.path === '/favicon.ico') {
    return res.status(204).end();
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(200).send(renderMaintenanceHtml());
});

// Public static folder contains ONLY IPMAT study website
app.use(express.static(path.join(__dirname, 'public')));
app.use('/vendor/pdfjs', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'legacy', 'build')));

// =============================================================
// VIEW-ONLY STUDY PDF MANIFEST & PROTECTED STREAM ENDPOINTS
// =============================================================
function loadStudyPdfs() {
  try {
    if (fs.existsSync(STUDY_PDFS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STUDY_PDFS_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (err) {}
  return {};
}

function extractDriveFileId(url) {
  if (!url || typeof url !== 'string') return null;
  const m1 = url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
  if (m1) return m1[1];
  const m2 = url.match(/drive\.google\.com\/(?:open|uc)\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i);
  if (m2) return m2[1];
  return null;
}

function resolveStudyPdfSource(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) return null;
  const driveId = extractDriveFileId(url);
  if (driveId) {
    return {
      kind: 'remote',
      fetchUrl: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveId)}`,
      fallbackEmbedUrl: `https://drive.google.com/file/d/${encodeURIComponent(driveId)}/preview`
    };
  }
  if (/^https?:\/\//i.test(url)) {
    return { kind: 'remote', fetchUrl: url, fallbackEmbedUrl: null };
  }
  const safeName = path.basename(url.replace(/^local:/i, ''));
  return { kind: 'local', filePath: path.join(CONTENT_PDFS_DIR, safeName) };
}

const pdfByteCache = new Map();
const PDF_CACHE_TTL = 10 * 60 * 1000;

const PDF_SLUG_ALIASES = { 'practise-sets': 'quant' };

app.get('/api/study/pdf-meta/:slug', (req, res) => {
  const rawSlug = String(req.params.slug || '').trim();
  const slug = PDF_SLUG_ALIASES[rawSlug] || rawSlug;
  const manifest = loadStudyPdfs();
  const entry = manifest[slug];
  if (!entry) {
    return res.status(404).json({ success: false, error: 'Module not found' });
  }
  const resolved = resolveStudyPdfSource(entry.url);
  res.json({
    success: true,
    slug: entry.slug || slug,
    label: entry.label || slug,
    title: entry.title || entry.label || slug,
    subtitle: entry.subtitle || '',
    configured: Boolean(resolved),
    fallbackEmbedUrl: resolved ? resolved.fallbackEmbedUrl : null
  });
});

app.get('/api/study/pdf-stream/:slug', async (req, res) => {
  if (req.headers['x-reader-client'] !== 'ipmat-view') {
    return res.status(403).send('Direct download disabled');
  }
  const rawSlug = String(req.params.slug || '').trim();
  const slug = PDF_SLUG_ALIASES[rawSlug] || rawSlug;
  const manifest = loadStudyPdfs();
  const entry = manifest[slug];
  const resolved = entry ? resolveStudyPdfSource(entry.url) : null;
  if (!resolved) {
    return res.status(404).json({ success: false, error: 'No PDF linked for this section yet' });
  }

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Content-Disposition', 'inline');

  if (resolved.kind === 'local') {
    if (!fs.existsSync(resolved.filePath)) {
      return res.status(404).send('PDF file missing');
    }
    res.setHeader('Content-Type', 'application/pdf');
    return res.sendFile(resolved.filePath);
  }

  const cached = pdfByteCache.get(resolved.fetchUrl);
  if (cached && Date.now() - cached.ts < PDF_CACHE_TTL) {
    res.setHeader('Content-Type', 'application/pdf');
    return res.send(cached.buf);
  }

  try {
    const upstream = await fetch(resolved.fetchUrl, { redirect: 'follow' });
    const ct = (upstream.headers.get('content-type') || '').toLowerCase();
    if (!upstream.ok || (!ct.includes('pdf') && !ct.includes('octet-stream'))) {
      return res.status(422).json({
        success: false,
        useFallbackEmbed: Boolean(resolved.fallbackEmbedUrl),
        error: 'Remote host did not return raw PDF bytes'
      });
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (pdfByteCache.size > 10) {
      pdfByteCache.delete(pdfByteCache.keys().next().value);
    }
    pdfByteCache.set(resolved.fetchUrl, { buf, ts: Date.now() });
    res.setHeader('Content-Type', 'application/pdf');
    return res.send(buf);
  } catch (err) {
    return res.status(502).json({
      success: false,
      useFallbackEmbed: Boolean(resolved.fallbackEmbedUrl),
      error: 'Unable to load remote PDF'
    });
  }
});

function parseCookies(cookieHeader) {
  const list = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return list;
  cookieHeader.split(';').forEach((cookie) => {
    const parts = cookie.split('=');
    const name = parts.shift().trim();
    if (!name) return;
    list[name] = decodeURIComponent(parts.join('='));
  });
  return list;
}

function extractSessionToken(req) {
  const authHeader = req.headers['authorization'];
  const bearerToken = (authHeader && authHeader.startsWith('Bearer '))
    ? authHeader.slice(7).trim()
    : (req.headers['x-session-token'] || null);
  const cookies = parseCookies(req.headers['cookie']);
  const cookieToken = cookies[SESSION_COOKIE_NAME] || null;
  return { bearerToken, cookieToken };
}

function authenticateSession(req, res, next) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');

  const { bearerToken, cookieToken } = extractSessionToken(req);
  const candidate = bearerToken || cookieToken;
  if (!candidate || !activeSessions.has(candidate)) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  if (bearerToken && cookieToken && bearerToken !== cookieToken) {
    return res.status(401).json({ success: false, error: 'Session mismatch' });
  }

  req.sessionToken = candidate;
  req.sessionUser = activeSessions.get(candidate);
  next();
}

// Strict header-authenticated route for media/clips so direct URL tab opening is ALSO blocked!
function authenticateStrictBearer(req, res, next) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');

  const { bearerToken } = extractSessionToken(req);
  if (!bearerToken || !activeSessions.has(bearerToken)) {
    return res.status(401).send('Unauthorized');
  }
  req.sessionToken = bearerToken;
  req.sessionUser = activeSessions.get(bearerToken);
  next();
}

function setSessionCookie(req, res, token) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const flags = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/'
  ];
  if (isHttps) flags.push('Secure');
  res.setHeader('Set-Cookie', flags.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
}

// =============================================================
// PUBLIC HEALTH CHECK & MAINTENANCE CONTROL ENDPOINTS
// =============================================================
app.get('/api/status', (req, res) => {
  res.json({
    ok: true,
    status: 'awake',
    maintenance: Boolean(state.maintenance && state.maintenance.enabled)
  });
});

app.post('/api/study/maint-enable', authenticateSession, (req, res) => {
  const userId = req.sessionUser.userId;
  if (userId !== 'person1') {
    return res.status(403).json({ success: false, error: 'Restricted' });
  }
  const rawMessage = (req.body && typeof req.body.message === 'string') ? req.body.message.trim() : '';
  const cleanMessage = rawMessage.slice(0, 600) || 'We are currently performing scheduled maintenance. Please check back shortly.';

  state.maintenance = {
    enabled: true,
    message: cleanMessage,
    updatedAt: Date.now()
  };
  saveState(state);

  // Stop all active sessions & live sockets immediately
  for (const [sockId] of activeSockets.entries()) {
    const sock = io.sockets.sockets.get(sockId);
    if (sock) {
      try {
        sock.emit('qb:maintenance', { enabled: true });
        sock.disconnect(true);
      } catch (e) {}
    }
  }
  activeSockets.clear();
  activeSessions.clear();
  clearSessionCookie(res);

  res.json({ success: true, maintenance: state.maintenance });
});

app.post('/api/study/maint-verify', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const limitRec = maintenanceRateLimit.get(clientIp);
  if (limitRec && limitRec.resetAt > now && limitRec.count >= 10) {
    return res.status(429).json({
      success: false,
      error: 'Too many attempts. Wait 60 seconds.'
    });
  }

  const pin = (req.body && typeof req.body.pin === 'string') ? req.body.pin.trim() : '';
  if (!pin || !/^\d{6,40}$/.test(pin)) {
    return res.status(400).json({ success: false, error: 'Invalid passkey' });
  }

  const inputHash = hashKey(pin);
  if (!safeEqualHex(inputHash, MAINTENANCE_HASH)) {
    const entry = (limitRec && limitRec.resetAt > now) ? limitRec : { count: 0, resetAt: now + 60 * 1000 };
    entry.count += 1;
    maintenanceRateLimit.set(clientIp, entry);

    return setTimeout(() => {
      res.status(401).json({ success: false, error: 'Invalid passkey' });
    }, 300);
  }

  maintenanceRateLimit.delete(clientIp);
  for (const [tok, rec] of maintenanceOverrideTokens.entries()) {
    if (rec.expiresAt < now) maintenanceOverrideTokens.delete(tok);
  }

  const overrideToken = crypto.randomBytes(24).toString('hex');
  maintenanceOverrideTokens.set(overrideToken, { expiresAt: now + 5 * 60 * 1000 });

  res.json({
    success: true,
    overrideToken,
    message: state.maintenance ? state.maintenance.message : ''
  });
});

app.post('/api/study/maint-disable', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const token = (req.body && typeof req.body.overrideToken === 'string') ? req.body.overrideToken.trim() : '';
  const rec = token ? maintenanceOverrideTokens.get(token) : null;
  if (!rec || rec.expiresAt < Date.now()) {
    if (token) maintenanceOverrideTokens.delete(token);
    return res.status(403).json({ success: false, error: 'Verification expired. Re-enter passkey.' });
  }

  maintenanceOverrideTokens.delete(token);
  state.maintenance = {
    enabled: false,
    message: (state.maintenance && state.maintenance.message) || 'We are currently performing scheduled maintenance. Please check back shortly.',
    updatedAt: Date.now()
  };
  saveState(state);

  res.json({ success: true, maintenance: state.maintenance });
});

// =============================================================
// 2-LEVEL AUTHENTICATION ENDPOINTS
// =============================================================
app.post('/api/study/verify-l1', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const limitRec = step1RateLimit.get(clientIp);
  if (limitRec && limitRec.resetAt > now && limitRec.count >= 10) {
    return res.status(429).json({
      success: false,
      error: 'Too many attempts. Wait 60 seconds and try again.'
    });
  }

  const { pin } = req.body || {};
  if (!pin || typeof pin !== 'string' || !/^\d{4}$/.test(pin.trim())) {
    return res.status(400).json({ success: false, error: 'Enter a 4-digit key.' });
  }

  const inputHash = hashKey(pin);
  let matchedUserId = null;
  if (safeEqualHex(inputHash, CRED_HASHES.person1.pin1)) matchedUserId = 'person1';
  else if (safeEqualHex(inputHash, CRED_HASHES.person2.pin1)) matchedUserId = 'person2';

  if (!matchedUserId) {
    const entry = (limitRec && limitRec.resetAt > now) ? limitRec : { count: 0, resetAt: now + 60 * 1000 };
    entry.count += 1;
    step1RateLimit.set(clientIp, entry);

    return setTimeout(() => {
      res.status(401).json({
        success: false,
        error: 'Invalid access key. Contact the owner for paid access.'
      });
    }, 350);
  }

  step1RateLimit.delete(clientIp);

  const step1Token = crypto.randomBytes(24).toString('hex');
  pendingStep1.set(step1Token, {
    userId: matchedUserId,
    expiresAt: now + 2 * 60 * 1000
  });

  for (const [t, data] of pendingStep1.entries()) {
    if (data.expiresAt < now) pendingStep1.delete(t);
  }

  const remaining = Math.max(1, 3 - (failedStep2Attempts[matchedUserId] || 0));
  res.json({
    success: true,
    step: 2,
    step1Token,
    attemptsRemaining: remaining
  });
});

app.post('/api/study/verify-l2', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { step1Token, pin2 } = req.body || {};
  if (!step1Token || !pin2) {
    return res.status(400).json({ success: false, error: 'Verification token and secondary key required.' });
  }

  const pending = pendingStep1.get(step1Token);
  if (!pending || pending.expiresAt < Date.now()) {
    if (pending) pendingStep1.delete(step1Token);
    return res.status(403).json({
      success: false,
      sessionExpired: true,
      error: 'Verification timed out. Please re-enter Step 1 key.'
    });
  }

  const userId = pending.userId;
  const inputHash2 = hashKey(pin2);
  const expectedHash2 = CRED_HASHES[userId].pin2;

  if (!safeEqualHex(inputHash2, expectedHash2)) {
    failedStep2Attempts[userId] = (failedStep2Attempts[userId] || 0) + 1;
    const remaining = 3 - failedStep2Attempts[userId];

    if (remaining <= 0) {
      failedStep2Attempts[userId] = 0;
      pendingStep1.delete(step1Token);
      wipeChatHistory(`3 incorrect Step-2 keys for ${userId}`);
      return res.status(403).json({
        success: false,
        wiped: true,
        error: 'Security alert: 3 incorrect attempts. Module data cleared.'
      });
    }

    return res.status(401).json({
      success: false,
      attemptsRemaining: remaining,
      error: `Invalid security key. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
    });
  }

  failedStep2Attempts[userId] = 0;
  pendingStep1.delete(step1Token);

  const sessionToken = crypto.randomBytes(32).toString('hex');
  activeSessions.set(sessionToken, {
    userId,
    createdAt: Date.now()
  });

  setSessionCookie(req, res, sessionToken);

  users = loadUsers();
  const matchedUser = users[userId];
  const partnerId = userId === 'person1' ? 'person2' : 'person1';
  const partner = users[partnerId];

  res.json({
    success: true,
    token: sessionToken,
    user: matchedUser,
    partner: partner,
    presence: getEffectivePresence(),
    customStatus: userId === 'person1' ? presenceState.person1CustomStatus : null,
    manualUnread: Boolean(state.manualUnread && state.manualUnread[userId]),
    nextResetAt: state.nextResetAt,
    cycleStartedAt: state.cycleStartedAt
  });
});

app.post('/api/study/logout', (req, res) => {
  const { bearerToken, cookieToken } = extractSessionToken(req);
  const tokensToKill = new Set([bearerToken, cookieToken].filter(Boolean));

  for (const [sockId, info] of activeSockets.entries()) {
    if (tokensToKill.has(info.sessionToken)) {
      const sock = io.sockets.sockets.get(sockId);
      if (sock) {
        try { sock.disconnect(true); } catch (e) {}
      }
      activeSockets.delete(sockId);
      const stillOnline = Array.from(activeSockets.values()).some((v) => v.userId === info.userId);
      if (!stillOnline && presenceState[info.userId]) {
        presenceState[info.userId].online = false;
        presenceState[info.userId].lastSeen = Date.now();
      }
    }
  }

  for (const t of tokensToKill) activeSessions.delete(t);
  clearSessionCookie(res);
  broadcastPresence();
  res.json({ success: true });
});

// =============================================================
// PROTECTED IPMAT QUESTION BANK MODULE BUNDLE
// =============================================================
app.get('/api/study/qbank-bundle', authenticateSession, (req, res) => {
  try {
    const html = fs.readFileSync(path.join(PRIVATE_DIR, 'qbank_view.html'), 'utf8');
    const css = fs.readFileSync(path.join(PRIVATE_DIR, 'qbank_theme.css'), 'utf8');
    const rtEngine = fs.readFileSync(path.join(__dirname, 'node_modules', 'socket.io', 'client-dist', 'socket.io.min.js'), 'utf8');
    const iconData = fs.readFileSync(path.join(PRIVATE_DIR, 'qbank_icons.js'), 'utf8');
    const appRuntime = fs.readFileSync(path.join(PRIVATE_DIR, 'qbank_core.js'), 'utf8');

    users = loadUsers();
    const userId = req.sessionUser.userId;
    const partnerId = userId === 'person1' ? 'person2' : 'person1';

    res.json({
      success: true,
      html,
      css,
      rtEngine,
      iconData,
      appRuntime,
      user: users[userId],
      partner: users[partnerId],
      presence: getEffectivePresence(),
      customStatus: userId === 'person1' ? presenceState.person1CustomStatus : null,
      manualUnread: Boolean(state.manualUnread && state.manualUnread[userId]),
      nextResetAt: state.nextResetAt,
      cycleStartedAt: state.cycleStartedAt,
      messages: messages
    });
  } catch (err) {
    console.error('Bundle error:', err);
    res.status(500).json({ success: false, error: 'Failed to load question bank module' });
  }
});

// Protected attachment/avatar bytes (strictly requires active Bearer token)
app.get('/api/study/res/:filename', authenticateStrictBearer, (req, res) => {
  const safeName = path.basename(req.params.filename || '');
  if (!safeName || safeName.includes('..')) {
    return res.status(400).send('Invalid file');
  }

  if (safeName === 'default-pfp.svg') {
    const svgPath = path.join(PRIVATE_DIR, 'default-pfp.svg');
    if (fs.existsSync(svgPath)) {
      res.setHeader('Content-Type', 'image/svg+xml');
      return res.sendFile(svgPath);
    }
  }

  const filePath = path.join(UPLOADS_DIR, safeName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).send('Not found');
  }
  res.sendFile(filePath);
});

app.get('/api/study/qbank-sync', authenticateSession, (req, res) => {
  res.json({
    success: true,
    messages: messages,
    nextResetAt: state.nextResetAt,
    cycleStartedAt: state.cycleStartedAt
  });
});

app.post('/api/study/qbank-prefs', authenticateSession, (req, res) => {
  const { name, username, bio, avatar } = req.body || {};
  const userId = req.sessionUser.userId;
  users = loadUsers();

  if (!users[userId]) {
    return res.status(400).json({ success: false, error: 'User not found' });
  }

  if (name) users[userId].name = String(name).trim().slice(0, 30);
  if (username) users[userId].username = String(username).trim().toLowerCase().slice(0, 20);
  if (bio !== undefined) users[userId].bio = String(bio).trim().slice(0, 100);
  if (avatar) users[userId].avatar = normalizeMediaUrl(String(avatar));

  saveUsers(users);
  io.to(QB_ROOM).emit('qb:profile_updated', { userId, user: users[userId] });

  return res.json({ success: true, user: users[userId] });
});

app.post('/api/study/qbank-attach', authenticateSession, upload.single('image'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, error: 'No attachment uploaded' });
  }
  const fileUrl = `/api/study/res/${req.file.filename}`;
  res.json({
    success: true,
    url: fileUrl,
    filename: req.file.filename,
    size: req.file.size
  });
});

// =============================================================
// PROXIED ANIMATED CLIPS (ZERO giphy.com EXPOSURE IN BROWSER!)
// =============================================================
const GIPHY_API_KEY = process.env.GIPHY_API_KEY || 'sXpGFDGZs0Dv1mmNFvYaGUvYwKX0PWIh';
const clipSearchCache = new Map();
const CLIP_CACHE_TTL = 10 * 60 * 1000;
const clipByteCache = new Map(); // encryptedToken -> { buf, contentType, ts }

function loadFallbackClips() {
  try {
    const raw = fs.readFileSync(path.join(PRIVATE_DIR, 'qbank_media.js'), 'utf8');
    const items = JSON.parse(raw);
    return items.map((item) => ({
      title: item.title,
      tags: item.tags || [],
      fullToken: encryptClipUrl(item.url),
      previewToken: encryptClipUrl(item.url)
    }));
  } catch (e) {
    return [];
  }
}

async function fetchLiveClips(cacheKey, apiUrl) {
  const cached = clipSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CLIP_CACHE_TTL) {
    return cached.data;
  }
  const response = await fetch(apiUrl);
  if (!response.ok) throw new Error(`Clip source status ${response.status}`);
  const json = await response.json();
  const clips = (json.data || []).map((g) => {
    const imgs = g.images || {};
    const fullUrl = imgs.fixed_height?.url || imgs.downsized_medium?.url || imgs.original?.url;
    const previewUrl = imgs.fixed_height_small?.url || imgs.fixed_width_small?.url || imgs.downsized_small?.url || fullUrl;
    if (!fullUrl) return null;
    return {
      title: g.title || 'Visual Clip',
      fullToken: encryptClipUrl(fullUrl),
      previewToken: encryptClipUrl(previewUrl)
    };
  }).filter(Boolean);

  const totalCount = Number(json.pagination?.total_count || clips.length);
  const payload = { clips, totalCount };
  if (clips.length > 0) {
    if (clipSearchCache.size > 120) clipSearchCache.delete(clipSearchCache.keys().next().value);
    clipSearchCache.set(cacheKey, { timestamp: Date.now(), data: payload });
  }
  return payload;
}

app.get('/api/study/qbank-clips', authenticateSession, async (req, res) => {
  const query = String(req.query.q || '').trim();
  const offset = Math.max(0, Math.min(480, parseInt(req.query.offset, 10) || 0));
  const type = req.query.type === 'stickers' ? 'stickers' : 'gifs';
  const limit = 24;

  try {
    const cacheKey = `${type}:${query ? 'q:' + query.toLowerCase() : 'trending'}:${offset}`;
    const url = query
      ? `https://api.giphy.com/v1/${type}/search?api_key=${GIPHY_API_KEY}&q=${encodeURIComponent(query)}&limit=${limit}&offset=${offset}&rating=pg-13`
      : `https://api.giphy.com/v1/${type}/trending?api_key=${GIPHY_API_KEY}&limit=${limit}&offset=${offset}&rating=pg-13`;

    const result = await fetchLiveClips(cacheKey, url);
    if (result && result.clips.length > 0) {
      return res.json({
        success: true,
        clips: result.clips,
        nextOffset: offset + result.clips.length,
        hasMore: (offset + result.clips.length) < result.totalCount && (offset + limit) < 480,
        live: true
      });
    }
  } catch (err) {
    // Fallback cleanly when offline
  }

  let fallback = loadFallbackClips();
  if (query) {
    const qLower = query.toLowerCase();
    fallback = fallback.filter((c) => c.title.toLowerCase().includes(qLower) || c.tags.some((t) => t.includes(qLower)));
  }
  const page = fallback.slice(offset, offset + limit);
  res.json({
    success: true,
    clips: page.map(({ title, fullToken, previewToken }) => ({ title, fullToken, previewToken })),
    nextOffset: offset + page.length,
    hasMore: (offset + page.length) < fallback.length,
    live: false
  });
});

app.get('/api/study/qbank-clip-url', authenticateSession, (req, res) => {
  const raw = String(req.query.u || '').trim();
  if (!raw.startsWith('https://')) {
    return res.status(400).json({ success: false });
  }
  res.json({ success: true, token: encryptClipUrl(raw) });
});

app.get('/api/study/qbank-clip-stream', authenticateStrictBearer, async (req, res) => {
  const token = String(req.query.c || '');
  const targetUrl = decryptClipUrl(token);
  if (!targetUrl) {
    return res.status(400).send('Invalid clip token');
  }

  const cached = clipByteCache.get(token);
  if (cached && Date.now() - cached.ts < CLIP_CACHE_TTL) {
    res.setHeader('Content-Type', cached.contentType);
    return res.send(cached.buf);
  }

  try {
    const upstream = await fetch(targetUrl);
    if (!upstream.ok) return res.status(502).send('Clip unavailable');
    const contentType = upstream.headers.get('content-type') || 'image/gif';
    const arrBuf = await upstream.arrayBuffer();
    const buf = Buffer.from(arrBuf);
    if (clipByteCache.size > 150) {
      const oldestKey = clipByteCache.keys().next().value;
      clipByteCache.delete(oldestKey);
    }
    clipByteCache.set(token, { buf, contentType, ts: Date.now() });
    res.setHeader('Content-Type', contentType);
    return res.send(buf);
  } catch (err) {
    return res.status(502).send('Clip unavailable');
  }
});

app.post('/api/study/qbank-mark-unread', authenticateSession, (req, res) => {
  const userId = req.sessionUser.userId;
  if (userId !== 'person1') {
    return res.status(403).json({ success: false, error: 'Restricted' });
  }
  if (!state.manualUnread) state.manualUnread = { person1: false, person2: false };
  state.manualUnread.person1 = true;
  saveState(state);
  res.json({ success: true, manualUnread: true });
});

app.post('/api/study/qbank-custom-status', authenticateSession, (req, res) => {
  const userId = req.sessionUser.userId;
  if (userId !== 'person1') {
    return res.status(403).json({ success: false, error: 'Restricted' });
  }
  const { mode, amount, unit } = req.body || {};
  const validModes = ['auto', 'online', 'offline', 'custom'];
  if (!validModes.includes(mode)) {
    return res.status(400).json({ success: false, error: 'Invalid status mode' });
  }

  let custom = { mode, amount: 10, unit: 'm', anchorTs: null };
  if (mode === 'custom') {
    const cleanAmount = Math.max(1, Math.min(365, parseInt(amount, 10) || 10));
    const cleanUnit = ['m', 'h', 'd'].includes(unit) ? unit : 'm';
    const unitMs = cleanUnit === 'm' ? 60000 : (cleanUnit === 'h' ? 3600000 : 86400000);
    custom = {
      mode: 'custom',
      amount: cleanAmount,
      unit: cleanUnit,
      anchorTs: Date.now() - cleanAmount * unitMs
    };
  }

  presenceState.person1CustomStatus = custom;
  broadcastPresence();
  res.json({
    success: true,
    customStatus: custom,
    effective: getEffectivePresence().person1
  });
});

app.post('/api/study/qbank-clear', authenticateSession, (req, res) => {
  const now = Date.now();
  messages = [];
  saveMessagesAsync();
  cleanUploads();
  offlineNotifier.cancelAllPending(QB_ROOM);
  state.manualUnread = { person1: false, person2: false };
  resetPresenceAfterClear(false);

  state.cycleStartedAt = now;
  state.nextResetAt = now + SEVEN_DAYS_MS;
  state.lastResetAt = now;
  saveState(state);

  io.to(QB_ROOM).emit('qb:reset', {
    timestamp: now,
    cycleStartedAt: state.cycleStartedAt,
    nextResetAt: state.nextResetAt,
    notice: '🧹 Discussion cleared cleanly.'
  });

  res.json({ success: true, nextResetAt: state.nextResetAt });
});

// =============================================================
// BACKEND OFFLINE ALERT STATUS, SELF-LINKING & META WEBHOOK
// =============================================================
app.get('/api/study/notify-hook', (req, res) => {
  const check = offlineNotifier.verifyWebhookChallenge(req.query);
  if (!check.ok) return res.status(403).send('Forbidden');
  return res.status(200).send(check.challenge);
});

app.post('/api/study/notify-hook', async (req, res) => {
  const sigHeader = req.headers['x-hub-signature-256'];
  if (!offlineNotifier.verifyWebhookSignature(req.rawBody, sigHeader)) {
    return res.status(401).send('Invalid signature');
  }
  try {
    await offlineNotifier.handleMetaWebhook(req.body);
  } catch (err) {
    console.error('[OfflineNotifier] Webhook handling error:', err.message);
  }
  return res.status(200).send('EVENT_RECEIVED');
});

app.get('/api/study/notify-status', authenticateSession, (req, res) => {
  const userId = req.sessionUser.userId;
  res.json({
    success: true,
    self: offlineNotifier.getSafeMemberStatus(userId, QB_ROOM)
  });
});

app.post('/api/study/notify-link', authenticateSession, (req, res) => {
  const userId = req.sessionUser.userId;
  const issued = offlineNotifier.createLinkCode(userId);
  if (!issued) {
    return res.status(400).json({ success: false, error: 'Cannot generate link code' });
  }
  res.json({
    success: true,
    code: issued.code,
    expiresAt: issued.expiresAt
  });
});

// =============================================================
// SOCKET.IO HANDSHAKE MIDDLEWARE (/study-rt)
// =============================================================
io.use((socket, next) => {
  if (state.maintenance && state.maintenance.enabled) {
    return next(new Error('Maintenance'));
  }
  const authToken = socket.handshake.auth && socket.handshake.auth.token;
  const cookies = parseCookies(socket.handshake.headers && socket.handshake.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  const token = authToken || cookieToken;

  if (!token || !activeSessions.has(token)) {
    return next(new Error('Unauthorized'));
  }

  socket.userId = activeSessions.get(token).userId;
  socket.sessionToken = token;
  next();
});

io.on('connection', (socket) => {
  const authenticatedUserId = socket.userId;
  socket.join(QB_ROOM);
  activeSockets.set(socket.id, { userId: authenticatedUserId, sessionToken: socket.sessionToken });

  // Only mark online with fresh timestamp when partner genuinely opens the discussion view
  presenceState[authenticatedUserId] = {
    online: true,
    lastSeen: Date.now()
  };
  broadcastPresence();

  socket.emit('qb:ready', {
    userId: authenticatedUserId,
    presence: getEffectivePresence(),
    customStatus: authenticatedUserId === 'person1' ? presenceState.person1CustomStatus : null,
    manualUnread: Boolean(state.manualUnread && state.manualUnread[authenticatedUserId]),
    nextResetAt: state.nextResetAt
  });

  socket.on('qb:typing_start', () => {
    if (!activeSessions.has(socket.sessionToken)) return;
    socket.to(QB_ROOM).emit('qb:typing', { userId: authenticatedUserId, isTyping: true });
  });

  socket.on('qb:typing_stop', () => {
    if (!activeSessions.has(socket.sessionToken)) return;
    socket.to(QB_ROOM).emit('qb:typing', { userId: authenticatedUserId, isTyping: false });
  });

  socket.on('qb:send', (msgData) => {
    if (!activeSessions.has(socket.sessionToken) || !msgData) return;

    const cleanText = typeof msgData.text === 'string' ? msgData.text.trim().slice(0, 4000) : '';
    const cleanImage = typeof msgData.image === 'string' ? normalizeMediaUrl(msgData.image) : null;
    let cleanClipPath = null;

    if (typeof msgData.clipToken === 'string' && decryptClipUrl(msgData.clipToken)) {
      cleanClipPath = `/api/study/qbank-clip-stream?c=${encodeURIComponent(msgData.clipToken)}`;
    } else if (typeof msgData.gif === 'string' && msgData.gif.startsWith('/api/study/qbank-clip-stream')) {
      cleanClipPath = msgData.gif;
    }

    if (!cleanText && !cleanImage && !cleanClipPath) return;

    const message = {
      id: 'qb_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex'),
      tempId: typeof msgData.tempId === 'string' ? msgData.tempId : null,
      senderId: authenticatedUserId,
      text: cleanText,
      image: cleanImage,
      gif: cleanClipPath,
      replyTo: msgData.replyTo || null,
      timestamp: Date.now(),
      reactions: {},
      seen: false,
      seenAt: null
    };

    messages.push(message);
    io.to(QB_ROOM).emit('qb:new', message);
    saveMessagesAsync();

    const recipientId = authenticatedUserId === 'person1' ? 'person2' : 'person1';
    offlineNotifier.handleOutgoingMessage({
      conversationId: QB_ROOM,
      senderId: authenticatedUserId,
      recipientId
    });
  });

  socket.on('qb:react', ({ messageId, emoji }) => {
    if (!activeSessions.has(socket.sessionToken)) return;
    const msg = messages.find((m) => m.id === messageId);
    if (!msg || typeof emoji !== 'string') return;

    if (!msg.reactions) msg.reactions = {};
    if (msg.reactions[authenticatedUserId] === emoji) {
      delete msg.reactions[authenticatedUserId];
    } else {
      msg.reactions[authenticatedUserId] = emoji.slice(0, 12);
    }

    io.to(QB_ROOM).emit('qb:reaction_updated', {
      messageId,
      reactions: msg.reactions,
      reactedBy: authenticatedUserId
    });
    saveMessagesAsync();
  });

  socket.on('qb:delete', ({ messageId }) => {
    if (!activeSessions.has(socket.sessionToken)) return;
    const index = messages.findIndex((m) => m.id === messageId);
    if (index === -1) return;

    const msg = messages[index];
    if (msg.image && msg.image.startsWith('/api/study/res/')) {
      const filename = path.basename(msg.image);
      if (filename !== 'default-pfp.svg') {
        const filePath = path.join(UPLOADS_DIR, filename);
        if (fs.existsSync(filePath)) {
          fs.promises.unlink(filePath).catch(() => {});
        }
      }
    }

    messages.splice(index, 1);
    io.to(QB_ROOM).emit('qb:deleted', { messageId });
    saveMessagesAsync();
  });

  socket.on('qb:read', () => {
    if (!activeSessions.has(socket.sessionToken)) return;
    offlineNotifier.markConversationRead(authenticatedUserId, QB_ROOM);
    if (state.manualUnread && state.manualUnread[authenticatedUserId]) {
      state.manualUnread[authenticatedUserId] = false;
      saveState(state);
    }
    let modified = false;
    const now = Date.now();

    for (const msg of messages) {
      if (msg.senderId !== authenticatedUserId && !msg.seen) {
        msg.seen = true;
        msg.seenAt = now;
        modified = true;
      }
    }

    if (modified) {
      socket.to(QB_ROOM).emit('qb:seen', { seenBy: authenticatedUserId, seenAt: now });
      saveMessagesAsync();
    }
  });

  socket.on('disconnect', () => {
    if (activeSockets.has(socket.id)) {
      const { userId } = activeSockets.get(socket.id);
      activeSockets.delete(socket.id);
      const stillOnline = Array.from(activeSockets.values()).some((v) => v.userId === userId);
      if (!stillOnline && presenceState[userId]) {
        presenceState[userId].online = false;
        presenceState[userId].lastSeen = Date.now();
      }
      broadcastPresence();
    }
  });
});

server.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(`IPMAT PrepCore Study Server listening on port ${PORT}`);
  console.log(`2-Factor Access Protocol: Active`);
  console.log(`====================================================`);
});
