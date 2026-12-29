const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const LINK_CODE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_NOTIFY_TEXT =
  '❤️ Hey! Someone just messaged you on your chatting website. Come back and check your messages!';

function createDefaultState() {
  return {
    version: 1,
    accounts: {
      person1: {
        igsid: null,
        linkedAt: null,
        lastInboundAt: null,
        windowExpiresAt: null
      },
      person2: {
        igsid: null,
        linkedAt: null,
        lastInboundAt: null,
        windowExpiresAt: null
      }
    },
    pendingLinkCodes: {},
    conversations: {}
  };
}

function createDefaultRecipientState() {
  return {
    awaitingRead: false,
    pendingCount: 0,
    lastSenderId: null,
    lastIncomingMessageAt: null,
    lastNotifiedAt: null,
    cooldownUntil: 0,
    inFlightDispatchId: null,
    status: 'idle',
    lastDispatchId: null,
    lastExternalMessageId: null,
    lastError: null,
    lastErrorCode: null,
    retryCount: 0,
    nextRetryAt: null
  };
}

function parseMetaError(statusCode, jsonBody) {
  const errObj = jsonBody && jsonBody.error ? jsonBody.error : {};
  const errorCode = typeof errObj.code === 'number' ? errObj.code : null;
  const errorSubcode = typeof errObj.error_subcode === 'number' ? errObj.error_subcode : null;
  const message =
    errObj.message ||
    (statusCode ? `Meta API returned HTTP ${statusCode}` : 'Meta API request failed');

  // Policy / auth errors must NOT be retried automatically
  const isOutsideWindow =
    (errorCode === 10 && errorSubcode === 2534022) ||
    /outside.*allowed window/i.test(message);
  const isAuthOrPermError =
    statusCode === 401 ||
    statusCode === 403 ||
    errorCode === 190 ||
    errorCode === 200 ||
    errorCode === 230 ||
    errorCode === 551;

  // Rate limits & 5xx/1/2 transient Graph errors can be retried with backoff
  const isRateLimit =
    statusCode === 429 ||
    errorCode === 4 ||
    errorCode === 17 ||
    errorCode === 32 ||
    errorCode === 613;
  const isServerTransient =
    !statusCode || statusCode >= 500 || errorCode === 1 || errorCode === 2;

  const retryable = !isOutsideWindow && !isAuthOrPermError && (isRateLimit || isServerTransient);

  return {
    retryable,
    isOutsideWindow,
    isPolicyOrAuth: isOutsideWindow || isAuthOrPermError,
    statusCode: statusCode || null,
    errorCode,
    errorSubcode,
    message
  };
}

class OfflineNotifier {
  constructor(options = {}) {
    this.dataFile =
      options.dataFile || path.join(__dirname, '..', 'data', 'notifications.json');
    this.isUserOnline =
      typeof options.isUserOnline === 'function' ? options.isUserOnline : () => false;

    const envCooldownMin = Number(process.env.NOTIFY_COOLDOWN_MINUTES);
    const defaultCooldownMs =
      Number.isFinite(envCooldownMin) && envCooldownMin > 0
        ? envCooldownMin * 60 * 1000
        : 5 * 60 * 1000;
    const envCooldownMs = Number(process.env.NOTIFY_COOLDOWN_MS);

    this.cooldownMs =
      typeof options.cooldownMs === 'number'
        ? options.cooldownMs
        : Number.isFinite(envCooldownMs) && envCooldownMs >= 0
          ? envCooldownMs
          : defaultCooldownMs;

    const envBatchMs = Number(process.env.NOTIFY_BATCH_DELAY_MS);
    this.batchDelayMs =
      typeof options.batchDelayMs === 'number'
        ? options.batchDelayMs
        : Number.isFinite(envBatchMs) && envBatchMs >= 0
          ? envBatchMs
          : 1500;

    const envMaxRetries = Number(process.env.NOTIFY_MAX_RETRIES);
    this.maxRetries =
      typeof options.maxRetries === 'number'
        ? options.maxRetries
        : Number.isFinite(envMaxRetries) && envMaxRetries >= 0
          ? envMaxRetries
          : 3;

    const envRetryBase = Number(process.env.NOTIFY_RETRY_BASE_MS);
    this.retryBaseDelayMs =
      typeof options.retryBaseDelayMs === 'number'
        ? options.retryBaseDelayMs
        : Number.isFinite(envRetryBase) && envRetryBase >= 50
          ? envRetryBase
          : 2500;

    this.resetCooldownOnRead =
      typeof options.resetCooldownOnRead === 'boolean'
        ? options.resetCooldownOnRead
        : process.env.NOTIFY_RESET_COOLDOWN_ON_READ !== 'false';

    this.enforce24hWindow =
      typeof options.enforce24hWindow === 'boolean'
        ? options.enforce24hWindow
        : process.env.IG_ENFORCE_24H_WINDOW !== 'false';

    this.messageText =
      options.messageText || process.env.NOTIFY_MESSAGE_TEXT || DEFAULT_NOTIFY_TEXT;

    this.igAccessToken =
      options.igAccessToken !== undefined
        ? options.igAccessToken
        : process.env.IG_ACCESS_TOKEN || process.env.META_PAGE_ACCESS_TOKEN || '';
    this.igAccountId = options.igAccountId || process.env.IG_ACCOUNT_ID || 'me';
    this.igApiVersion = options.igApiVersion || process.env.IG_API_VERSION || 'v21.0';
    this.igApiHost =
      options.igApiHost ||
      process.env.IG_API_HOST ||
      (process.env.IG_API_MODE === 'facebook'
        ? 'https://graph.facebook.com'
        : 'https://graph.instagram.com');

    this.envIgsids = {
      person1: options.person1Igsid !== undefined
        ? options.person1Igsid
        : (process.env.IG_PERSON1_IGSID || '').trim() || null,
      person2: options.person2Igsid !== undefined
        ? options.person2Igsid
        : (process.env.IG_PERSON2_IGSID || '').trim() || null
    };

    this.metaVerifyToken =
      options.metaVerifyToken !== undefined
        ? options.metaVerifyToken
        : process.env.META_VERIFY_TOKEN || '';
    this.metaAppSecret =
      options.metaAppSecret !== undefined
        ? options.metaAppSecret
        : process.env.META_APP_SECRET || '';

    // Injectable transport for unit tests / Meta Graph HTTP client
    this.hasCustomTransport = typeof options.sendTransport === 'function';
    this.sendTransport = this.hasCustomTransport
      ? options.sendTransport
      : (params) => this._sendViaMetaGraphApi(params);

    this.activeTimers = new Map(); // `${conversationId}:${recipientId}` -> Timeout
    this.writePending = false;
    this.writeInFlight = false;

    this.state = this._loadState();
  }

  _loadState() {
    try {
      fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
      if (fs.existsSync(this.dataFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.dataFile, 'utf8'));
        const base = createDefaultState();
        if (parsed && typeof parsed === 'object') {
          base.accounts = {
            person1: { ...base.accounts.person1, ...(parsed.accounts?.person1 || {}) },
            person2: { ...base.accounts.person2, ...(parsed.accounts?.person2 || {}) }
          };
          base.pendingLinkCodes = parsed.pendingLinkCodes || {};
          base.conversations = parsed.conversations || {};

          // Clear stale in-flight markers from previous process crash/restart
          for (const convId of Object.keys(base.conversations)) {
            const conv = base.conversations[convId] || {};
            for (const uid of Object.keys(conv)) {
              const rec = conv[uid];
              if (rec && rec.inFlightDispatchId) {
                rec.inFlightDispatchId = null;
                if (rec.status === 'queued' || rec.status === 'sending' || rec.status === 'retrying') {
                  rec.status = rec.lastNotifiedAt ? 'sent' : 'idle';
                  if (!rec.lastNotifiedAt) rec.awaitingRead = false;
                }
              }
            }
          }
          return base;
        }
      }
    } catch (err) {
      console.error('[OfflineNotifier] Failed to load state:', err.message);
    }

    const fresh = createDefaultState();
    this._saveStateSync(fresh);
    return fresh;
  }

  _saveStateSync(stateObj = this.state) {
    try {
      fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
      const tmp = `${this.dataFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(stateObj, null, 2), 'utf8');
      fs.renameSync(tmp, this.dataFile);
    } catch (err) {
      console.error('[OfflineNotifier] Sync save error:', err.message);
    }
  }

  _saveStateAsync() {
    this.writePending = true;
    if (this.writeInFlight) return;
    this.writeInFlight = true;

    const flush = () => {
      this.writePending = false;
      const payload = JSON.stringify(this.state, null, 2);
      const tmp = `${this.dataFile}.tmp`;
      fs.promises
        .mkdir(path.dirname(this.dataFile), { recursive: true })
        .then(() => fs.promises.writeFile(tmp, payload, 'utf8'))
        .then(() => fs.promises.rename(tmp, this.dataFile))
        .catch((err) => console.error('[OfflineNotifier] Async save error:', err.message))
        .finally(() => {
          if (this.writePending) flush();
          else this.writeInFlight = false;
        });
    };
    setImmediate(flush);
  }

  _ensureRecipientState(conversationId, recipientId) {
    if (!this.state.conversations[conversationId]) {
      this.state.conversations[conversationId] = {};
    }
    if (!this.state.conversations[conversationId][recipientId]) {
      this.state.conversations[conversationId][recipientId] = createDefaultRecipientState();
    }
    return this.state.conversations[conversationId][recipientId];
  }

  _timerKey(conversationId, recipientId) {
    return `${conversationId}:${recipientId}`;
  }

  _clearTimer(conversationId, recipientId) {
    const key = this._timerKey(conversationId, recipientId);
    const existing = this.activeTimers.get(key);
    if (existing) {
      clearTimeout(existing);
      this.activeTimers.delete(key);
    }
  }

  getLinkedIgsid(userId) {
    const stored = this.state.accounts[userId] && this.state.accounts[userId].igsid;
    return stored || this.envIgsids[userId] || null;
  }

  isMessagingConfigured() {
    return Boolean(this.igAccessToken);
  }

  isWindowKnownExpired(userId, now = Date.now()) {
    if (!this.enforce24hWindow) return false;
    const acct = this.state.accounts[userId];
    if (!acct) return false;
    if (typeof acct.windowExpiresAt === 'number') {
      return now >= acct.windowExpiresAt;
    }
    // If windowExpiresAt is null (e.g. IGSID configured via env manually), allow the API attempt
    // and let Meta enforce the 24h policy on the Graph API response.
    return false;
  }

  getSafeMemberStatus(userId, conversationId = 'qb_room') {
    const acct = this.state.accounts[userId] || {};
    const rec =
      (this.state.conversations[conversationId] &&
        this.state.conversations[conversationId][userId]) ||
      createDefaultRecipientState();
    const igsid = this.getLinkedIgsid(userId);
    const now = Date.now();
    const hasOpenWindow =
      typeof acct.windowExpiresAt === 'number' ? now < acct.windowExpiresAt : null;

    return {
      linked: Boolean(igsid),
      apiReady: this.isMessagingConfigured(),
      windowActive: hasOpenWindow,
      windowExpiresAt: acct.windowExpiresAt || null,
      awaitingRead: Boolean(rec.awaitingRead),
      pendingCount: rec.pendingCount || 0,
      lastNotifiedAt: rec.lastNotifiedAt || null,
      cooldownUntil: rec.cooldownUntil || 0,
      status: rec.status || 'idle',
      lastError: rec.lastError || null
    };
  }

  createLinkCode(userId) {
    if (userId !== 'person1' && userId !== 'person2') return null;
    const now = Date.now();
    // Clean expired codes and any previous code for this member
    for (const [code, info] of Object.entries(this.state.pendingLinkCodes)) {
      if (!info || info.userId === userId || info.expiresAt <= now) {
        delete this.state.pendingLinkCodes[code];
      }
    }
    const code = `QB-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const expiresAt = now + LINK_CODE_TTL_MS;
    this.state.pendingLinkCodes[code] = { userId, expiresAt };
    this._saveStateAsync();
    return { code, expiresAt };
  }

  verifyWebhookChallenge(query) {
    const mode = query && query['hub.mode'];
    const token = query && query['hub.verify_token'];
    const challenge = query && query['hub.challenge'];

    if (!this.metaVerifyToken || mode !== 'subscribe' || typeof token !== 'string') {
      return { ok: false };
    }
    const a = Buffer.from(token, 'utf8');
    const b = Buffer.from(this.metaVerifyToken, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false };
    }
    return { ok: true, challenge: String(challenge || '') };
  }

  verifyWebhookSignature(rawBody, signatureHeader) {
    if (!this.metaAppSecret) return true;
    if (!rawBody || typeof signatureHeader !== 'string' || !signatureHeader.startsWith('sha256=')) {
      return false;
    }
    const expected = crypto
      .createHmac('sha256', this.metaAppSecret)
      .update(rawBody)
      .digest('hex');
    const provided = signatureHeader.slice(7).trim();
    const bufA = Buffer.from(expected, 'hex');
    const bufB = Buffer.from(provided, 'hex');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  async handleMetaWebhook(body) {
    if (!body || !Array.isArray(body.entry)) return { processed: 0 };
    let processed = 0;
    const now = Date.now();

    for (const entry of body.entry) {
      const events = Array.isArray(entry.messaging) ? entry.messaging : [];
      for (const evt of events) {
        if (!evt || !evt.sender || !evt.sender.id) continue;
        // Skip outgoing echoes sent by our own account
        if (evt.message && evt.message.is_echo) continue;

        const senderIgsid = String(evt.sender.id);
        const text = (evt.message && typeof evt.message.text === 'string')
          ? evt.message.text.trim()
          : '';
        const upperText = text.toUpperCase();

        // 1. Check for one-time link code match (e.g., "QB-A1B2C3")
        const matchedCode = Object.keys(this.state.pendingLinkCodes).find((c) =>
          upperText.includes(c.toUpperCase())
        );

        let targetUserId = null;
        if (matchedCode) {
          const codeInfo = this.state.pendingLinkCodes[matchedCode];
          if (codeInfo && codeInfo.expiresAt > now) {
            targetUserId = codeInfo.userId;
            delete this.state.pendingLinkCodes[matchedCode];
            this.state.accounts[targetUserId] = {
              igsid: senderIgsid,
              linkedAt: now,
              lastInboundAt: now,
              windowExpiresAt: now + TWENTY_FOUR_HOURS_MS
            };
            processed++;
            this._clearPolicyBlockForUser(targetUserId);
            this._saveStateAsync();

            if (this.isMessagingConfigured()) {
              this.sendTransport({
                igsid: senderIgsid,
                text: '✅ Study alert link verified for this account.',
                dispatchId: `link_${crypto.randomBytes(6).toString('hex')}`
              }).catch(() => {});
            }
            continue;
          }
          delete this.state.pendingLinkCodes[matchedCode];
        }

        // 2. Otherwise refresh 24h messaging window if sender IGSID is already linked
        for (const uid of ['person1', 'person2']) {
          if (this.getLinkedIgsid(uid) === senderIgsid) {
            this.state.accounts[uid] = {
              ...this.state.accounts[uid],
              igsid: senderIgsid,
              linkedAt: this.state.accounts[uid].linkedAt || now,
              lastInboundAt: now,
              windowExpiresAt: now + TWENTY_FOUR_HOURS_MS
            };
            this._clearPolicyBlockForUser(uid);
            processed++;
          }
        }
      }
    }

    if (processed > 0) this._saveStateAsync();
    return { processed };
  }

  _clearPolicyBlockForUser(userId) {
    for (const convId of Object.keys(this.state.conversations)) {
      const rec = this.state.conversations[convId] && this.state.conversations[convId][userId];
      if (rec && rec.status === 'policy_blocked') {
        rec.awaitingRead = false;
        rec.inFlightDispatchId = null;
        rec.status = 'idle';
        rec.lastError = null;
        rec.lastErrorCode = null;
      }
    }
  }

  handleOutgoingMessage({ conversationId = 'qb_room', senderId, recipientId }) {
    if (!senderId || !recipientId || senderId === recipientId) {
      return { action: 'ignored_invalid_participants' };
    }
    if (recipientId !== 'person1' && recipientId !== 'person2') {
      return { action: 'ignored_unknown_recipient' };
    }

    // Rule: If the recipient is online, NEVER send an offline notification.
    if (this.isUserOnline(recipientId)) {
      return { action: 'skipped_online' };
    }

    const now = Date.now();
    const rec = this._ensureRecipientState(conversationId, recipientId);

    // Group incoming messages cleanly while offline
    rec.pendingCount = (rec.pendingCount || 0) + 1;
    rec.lastSenderId = senderId;
    rec.lastIncomingMessageAt = now;

    // Rule: One notification per unread offline episode
    if (rec.awaitingRead) {
      this._saveStateAsync();
      return { action: 'suppressed_awaiting_read', pendingCount: rec.pendingCount };
    }

    // Guard against concurrent duplicate dispatch
    if (rec.inFlightDispatchId) {
      this._saveStateAsync();
      return { action: 'suppressed_inflight', pendingCount: rec.pendingCount };
    }

    // Rule: Configurable cooldown window (default 5 minutes)
    if (rec.cooldownUntil && now < rec.cooldownUntil) {
      rec.status = 'cooldown';
      this._saveStateAsync();
      return {
        action: 'suppressed_cooldown',
        cooldownUntil: rec.cooldownUntil,
        pendingCount: rec.pendingCount
      };
    }

    const igsid = this.getLinkedIgsid(recipientId);
    if (!igsid) {
      rec.status = 'skipped_no_link';
      this._saveStateAsync();
      return { action: 'skipped_no_link', pendingCount: rec.pendingCount };
    }

    if (this.isWindowKnownExpired(recipientId, now)) {
      rec.status = 'policy_blocked';
      rec.lastError = 'Outside Meta 24h messaging window until user replies on Instagram';
      rec.lastErrorCode = 2534022;
      this._saveStateAsync();
      return { action: 'policy_blocked', pendingCount: rec.pendingCount };
    }

    if (!this.isMessagingConfigured() && !this.hasCustomTransport) {
      rec.status = 'not_configured';
      this._saveStateAsync();
      return { action: 'not_configured', pendingCount: rec.pendingCount };
    }

    // Lock notification episode atomically before scheduling batch dispatch
    const dispatchId = `ntf_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    rec.awaitingRead = true;
    rec.inFlightDispatchId = dispatchId;
    rec.status = 'queued';
    rec.retryCount = 0;
    rec.nextRetryAt = null;
    rec.lastError = null;
    rec.lastErrorCode = null;
    this._saveStateAsync();

    this._scheduleDispatch(conversationId, recipientId, dispatchId, this.batchDelayMs);
    return { action: 'queued', dispatchId, pendingCount: rec.pendingCount };
  }

  _scheduleDispatch(conversationId, recipientId, dispatchId, delayMs) {
    this._clearTimer(conversationId, recipientId);
    const key = this._timerKey(conversationId, recipientId);
    const delay = Math.max(0, Number(delayMs) || 0);

    const timer = setTimeout(() => {
      this.activeTimers.delete(key);
      this._executeDispatch(conversationId, recipientId, dispatchId).catch((err) => {
        console.error('[OfflineNotifier] Unexpected dispatch error:', err);
      });
    }, delay);

    if (typeof timer.unref === 'function') timer.unref();
    this.activeTimers.set(key, timer);
  }

  async _executeDispatch(conversationId, recipientId, dispatchId) {
    const rec = this._ensureRecipientState(conversationId, recipientId);

    // Abort if state was reset (e.g., recipient read messages or chat cleared)
    if (!rec.awaitingRead || rec.inFlightDispatchId !== dispatchId) {
      return { action: 'aborted_stale' };
    }

    // Abort if recipient came online while waiting in batch delay or backoff
    if (this.isUserOnline(recipientId)) {
      rec.awaitingRead = false;
      rec.inFlightDispatchId = null;
      rec.pendingCount = 0;
      rec.retryCount = 0;
      rec.nextRetryAt = null;
      rec.status = 'idle';
      this._saveStateAsync();
      return { action: 'aborted_recipient_online' };
    }

    const igsid = this.getLinkedIgsid(recipientId);
    if (!igsid) {
      rec.awaitingRead = false;
      rec.inFlightDispatchId = null;
      rec.status = 'skipped_no_link';
      this._saveStateAsync();
      return { action: 'skipped_no_link' };
    }

    if (this.isWindowKnownExpired(recipientId, Date.now())) {
      rec.awaitingRead = false;
      rec.inFlightDispatchId = null;
      rec.status = 'policy_blocked';
      rec.lastError = 'Outside Meta 24h messaging window';
      rec.lastErrorCode = 2534022;
      this._saveStateAsync();
      return { action: 'policy_blocked' };
    }

    rec.status = 'sending';
    this._saveStateAsync();

    const result = await this.sendTransport({
      igsid,
      text: this.messageText,
      dispatchId,
      recipientId,
      conversationId,
      pendingCount: rec.pendingCount
    });

    const currentRec = this._ensureRecipientState(conversationId, recipientId);
    const now = Date.now();

    if (result && result.ok) {
      currentRec.lastNotifiedAt = now;
      currentRec.lastDispatchId = dispatchId;
      currentRec.lastExternalMessageId = result.externalMessageId || null;
      currentRec.lastError = null;
      currentRec.lastErrorCode = null;
      currentRec.retryCount = 0;
      currentRec.nextRetryAt = null;

      // Only preserve episode lock / cooldown if recipient didn't already read mid-request
      if (currentRec.inFlightDispatchId === dispatchId && currentRec.awaitingRead) {
        currentRec.inFlightDispatchId = null;
        currentRec.cooldownUntil = now + this.cooldownMs;
        currentRec.status = 'sent';
      }
      this._saveStateAsync();
      return { action: 'sent', externalMessageId: currentRec.lastExternalMessageId };
    }

    // Request failed -> check if conversation was already read/cancelled during request
    if (currentRec.inFlightDispatchId !== dispatchId || !currentRec.awaitingRead) {
      return { action: 'aborted_after_failure' };
    }

    // If recipient came online during failed API request, don't retry
    if (this.isUserOnline(recipientId)) {
      currentRec.awaitingRead = false;
      currentRec.inFlightDispatchId = null;
      currentRec.pendingCount = 0;
      currentRec.status = 'idle';
      this._saveStateAsync();
      return { action: 'aborted_recipient_online' };
    }

    const parsedErr = result || parseMetaError(null, null);

    if (parsedErr.isOutsideWindow) {
      if (!this.state.accounts[recipientId]) {
        this.state.accounts[recipientId] = { igsid, linkedAt: now, lastInboundAt: null, windowExpiresAt: 0 };
      } else {
        this.state.accounts[recipientId].windowExpiresAt = 0;
      }
    }

    if (parsedErr.retryable && currentRec.retryCount < this.maxRetries) {
      currentRec.retryCount += 1;
      const jitter = Math.floor(Math.random() * Math.max(25, Math.floor(this.retryBaseDelayMs * 0.25)));
      const backoff = this.retryBaseDelayMs * Math.pow(2, currentRec.retryCount - 1) + jitter;
      currentRec.status = 'retrying';
      currentRec.nextRetryAt = now + backoff;
      currentRec.lastError = parsedErr.message;
      currentRec.lastErrorCode = parsedErr.errorCode || parsedErr.statusCode || null;
      this._saveStateAsync();

      this._scheduleDispatch(conversationId, recipientId, dispatchId, backoff);
      return { action: 'retrying', retryCount: currentRec.retryCount, backoffMs: backoff };
    }

    // Terminal failure or policy block: release in-flight lock; keep cooldown to avoid API hammering
    currentRec.inFlightDispatchId = null;
    currentRec.nextRetryAt = null;
    currentRec.status = parsedErr.isPolicyOrAuth ? 'policy_blocked' : 'failed';
    currentRec.lastError = parsedErr.message;
    currentRec.lastErrorCode = parsedErr.errorCode || parsedErr.statusCode || null;
    if (!parsedErr.isPolicyOrAuth) {
      currentRec.awaitingRead = false;
      currentRec.cooldownUntil = now + Math.min(this.cooldownMs, 60 * 1000);
    }
    this._saveStateAsync();
    return { action: currentRec.status, error: parsedErr.message };
  }

  async _sendViaMetaGraphApi({ igsid, text }) {
    if (!this.igAccessToken) {
      return {
        ok: false,
        retryable: false,
        isPolicyOrAuth: true,
        statusCode: 401,
        errorCode: null,
        message: 'IG_ACCESS_TOKEN not configured'
      };
    }

    const endpoint = `${this.igApiHost.replace(/\/$/, '')}/${this.igApiVersion}/${encodeURIComponent(this.igAccountId)}/messages`;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.igAccessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          recipient: { id: String(igsid) },
          messaging_type: 'RESPONSE',
          message: { text: String(text) }
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);

      const json = await res.json().catch(() => null);
      if (res.ok) {
        return {
          ok: true,
          externalMessageId: (json && (json.message_id || json.id)) || null
        };
      }
      return { ok: false, ...parseMetaError(res.status, json) };
    } catch (err) {
      return {
        ok: false,
        retryable: true,
        isOutsideWindow: false,
        isPolicyOrAuth: false,
        statusCode: null,
        errorCode: null,
        message: err && err.name === 'AbortError' ? 'Meta API timeout' : (err.message || 'Network error')
      };
    }
  }

  markConversationRead(userId, conversationId = 'qb_room') {
    if (userId !== 'person1' && userId !== 'person2') return false;
    this._clearTimer(conversationId, userId);

    const rec = this._ensureRecipientState(conversationId, userId);
    const hadState =
      rec.awaitingRead ||
      rec.pendingCount > 0 ||
      rec.inFlightDispatchId !== null ||
      rec.cooldownUntil > 0 ||
      rec.status !== 'idle';

    rec.awaitingRead = false;
    rec.pendingCount = 0;
    rec.inFlightDispatchId = null;
    rec.retryCount = 0;
    rec.nextRetryAt = null;
    rec.status = 'idle';
    rec.lastError = null;
    rec.lastErrorCode = null;
    if (this.resetCooldownOnRead) {
      rec.cooldownUntil = 0;
    }

    if (hadState) this._saveStateAsync();
    return hadState;
  }

  cancelAllPending(conversationId = null) {
    for (const [key, timer] of this.activeTimers.entries()) {
      if (!conversationId || key.startsWith(`${conversationId}:`)) {
        clearTimeout(timer);
        this.activeTimers.delete(key);
      }
    }

    const targets = conversationId ? [conversationId] : Object.keys(this.state.conversations);
    for (const cid of targets) {
      const conv = this.state.conversations[cid];
      if (!conv) continue;
      for (const uid of Object.keys(conv)) {
        const rec = conv[uid];
        if (!rec) continue;
        rec.awaitingRead = false;
        rec.pendingCount = 0;
        rec.inFlightDispatchId = null;
        rec.retryCount = 0;
        rec.nextRetryAt = null;
        rec.cooldownUntil = 0;
        rec.status = 'idle';
        rec.lastError = null;
        rec.lastErrorCode = null;
      }
    }
    this._saveStateAsync();
  }
}

module.exports = {
  OfflineNotifier,
  DEFAULT_NOTIFY_TEXT,
  parseMetaError
};
