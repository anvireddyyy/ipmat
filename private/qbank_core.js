// ===================================================
// IPMAT QUESTION BANK RUNTIME MODULE
// Authenticated-only execution + zero-lag local rendering
// ===================================================

(function (__BOOT__) {
  'use strict';

  const ac = new AbortController();
  const sig = { signal: ac.signal };

  const sessionToken = __BOOT__.token;
  let currentUser = __BOOT__.user;
  let currentPartner = __BOOT__.partner;
  let partnerPresence = (__BOOT__.presence && __BOOT__.presence[currentPartner.id]) || { online: false, lastSeen: null };
  let ownerCustomStatus = __BOOT__.customStatus || { mode: 'auto', amount: 10, unit: 'm', anchorTs: null };
  let manualUnread = Boolean(__BOOT__.manualUnread);
  let activeThreadOpen = false;
  let messages = Array.isArray(__BOOT__.messages) ? __BOOT__.messages : [];
  let nextResetAt = __BOOT__.nextResetAt;
  let activeReplyTo = null;
  let stagedImageFile = null;
  let isTypingTimeout = null;
  let lastTypingSent = 0;
  let isScrolledToBottom = true;
  let unreadCount = computeInitialUnreadCount();
  let countdownInterval = null;
  let activeStatusInterval = null;
  let activeReactionMessageId = null;
  let pendingUnsendMessageId = null;
  let currentClipTag = 'all';
  let currentClipType = 'gifs';
  let clipOffset = 0;
  let clipHasMore = false;
  let isLoadingClips = false;
  let clipSearchDebounceTimer = null;
  let activeClipFetchAbort = null;
  let socket = null;
  let lastBubbleTapTime = 0;
  let lastBubbleTapId = null;
  let lastDividerTimestamp = null;

  function computeInitialUnreadCount() {
    let count = 0;
    const msgs = Array.isArray(__BOOT__.messages) ? __BOOT__.messages : [];
    for (const m of msgs) {
      if (m.senderId !== currentUser.id && !m.seen) count++;
    }
    return count;
  }

  const DEFAULT_AVATAR = '/api/study/res/default-pfp.svg';
  const DEFAULT_RECENT_ICONS = ['❤️', '😂', '🔥', '😍', '👍', '😎', '🙏', '🥺', '✨', '😭', '🥳', '💯', '👏', '👀', '🥰', '💀'];
  let recentIcons = [...DEFAULT_RECENT_ICONS];

  // In-memory Blob cache (never leaves persistent URLs in DOM Sources)
  const mediaBlobCache = new Map();
  const tempBlobUrls = new Set();

  // DOM References
  const elSidebar = document.getElementById('qb-sidebar');
  const elSidebarUsername = document.getElementById('qb-sidebar-username');
  const elSidebarPartnerAvatar = document.getElementById('qb-sidebar-partner-avatar');
  const elSidebarPartnerName = document.getElementById('qb-sidebar-partner-name');
  const elSidebarPresenceDot = document.getElementById('qb-sidebar-presence-dot');
  const elSidebarLastSnippet = document.getElementById('qb-sidebar-last-snippet');
  const elSidebarLastTime = document.getElementById('qb-sidebar-last-time');
  const elSidebarActiveStatus = document.getElementById('qb-sidebar-active-status');
  const elSidebarUnreadPill = document.getElementById('qb-sidebar-unread-pill');
  const elSidebarUnreadDot = document.getElementById('qb-sidebar-unread-dot');
  const elPartnerItem = document.getElementById('qb-partner-item');
  const elThreadMenuBtn = document.getElementById('qb-thread-menu-btn');
  const elThreadMenuPopover = document.getElementById('qb-thread-menu-popover');
  const elBtnActivityStatus = document.getElementById('qb-btn-activity-status');
  const elOwnerStatusDot = document.getElementById('qb-owner-status-dot');
  const elOwnerStatusLabel = document.getElementById('qb-owner-status-label');
  const elSidebarResetCountdown = document.getElementById('qb-sidebar-reset-countdown');
  const elSidebarMyAvatar = document.getElementById('qb-sidebar-my-avatar');
  const elSidebarMyName = document.getElementById('qb-sidebar-my-name');
  const elSidebarMyRole = document.getElementById('qb-sidebar-my-role');

  const elInboxEmpty = document.getElementById('qb-inbox-empty');
  const elInboxEmptySub = document.getElementById('qb-inbox-empty-sub');
  const elBtnOpenChat = document.getElementById('qb-btn-open-chat');
  const elActiveHeader = document.getElementById('qb-active-header');
  const elHeaderPartnerAvatar = document.getElementById('qb-header-partner-avatar');
  const elHeaderPartnerName = document.getElementById('qb-header-partner-name');
  const elHeaderStatusText = document.getElementById('qb-header-status-text');

  const elFeedContainer = document.getElementById('qb-feed-container');
  const elComposerWrap = document.getElementById('qb-composer-wrap');
  const elStream = document.getElementById('qb-stream');
  const elTypingRow = document.getElementById('qb-typing-row');
  const elTypingAvatar = document.getElementById('qb-typing-avatar');
  const elBtnScrollBottom = document.getElementById('qb-btn-scroll-bottom');
  const elScrollBadge = document.getElementById('qb-scroll-badge');

  const elReplyBanner = document.getElementById('qb-reply-banner');
  const elReplyUser = document.getElementById('qb-reply-user');
  const elReplySnippet = document.getElementById('qb-reply-snippet');
  const elBtnCancelReply = document.getElementById('qb-btn-cancel-reply');
  const elAttachBanner = document.getElementById('qb-attach-banner');
  const elAttachPreviewImg = document.getElementById('qb-attach-preview-img');
  const elBtnRemoveAttach = document.getElementById('qb-btn-remove-attach');
  const elTextarea = document.getElementById('qb-textarea');
  const elFileInput = document.getElementById('qb-file-input');
  const elBtnAttachImage = document.getElementById('qb-btn-attach-image');
  const elBtnToggleIcons = document.getElementById('qb-btn-toggle-icons');
  const elBtnToggleClips = document.getElementById('qb-btn-toggle-clips');
  const elMediaGroup = document.getElementById('qb-media-group');
  const elBtnSend = document.getElementById('qb-btn-send');

  const elDetailsDrawer = document.getElementById('qb-details-drawer');
  const elBtnOpenDetails = document.getElementById('qb-btn-open-details');
  const elBtnCloseDetails = document.getElementById('qb-btn-close-details');
  const elIconsPopover = document.getElementById('qb-icons-popover');
  const elClipsPopover = document.getElementById('qb-clips-popover');
  const elReactionBar = document.getElementById('qb-reaction-bar');
  const elLightboxModal = document.getElementById('qb-lightbox-modal');
  const elLightboxImg = document.getElementById('qb-lightbox-img');
  const elLightboxDownload = document.getElementById('qb-lightbox-download');
  const elBtnCloseLightbox = document.getElementById('qb-btn-close-lightbox');
  const elProfileModal = document.getElementById('qb-profile-modal');
  const elStatusModal = document.getElementById('qb-status-modal');
  const elClearModal = document.getElementById('qb-clear-modal');
  const elTapHeart = document.getElementById('qb-tap-heart');
  const elUnsendModal = document.getElementById('qb-unsend-modal');

  const elDrawerAvatar1 = document.getElementById('qb-drawer-avatar-1');
  const elDrawerName1 = document.getElementById('qb-drawer-name-1');
  const elDrawerStatus1 = document.getElementById('qb-drawer-status-1');
  const elDrawerAvatar2 = document.getElementById('qb-drawer-avatar-2');
  const elDrawerName2 = document.getElementById('qb-drawer-name-2');
  const elDrawerStatus2 = document.getElementById('qb-drawer-status-2');
  const elDrawerExactResetDate = document.getElementById('qb-drawer-exact-reset-date');
  const elDrawerTimeRemaining = document.getElementById('qb-drawer-time-remaining');
  const elSharedMediaGrid = document.getElementById('qb-shared-media-grid');
  const elDrawerPhotoCount = document.getElementById('qb-drawer-photo-count');

  const elProfileName = document.getElementById('qb-profile-name');
  const elProfileUsername = document.getElementById('qb-profile-username');
  const elProfileBio = document.getElementById('qb-profile-bio');

  // Cleanup hook on Esc / Lock
  window.__destroyPrivateModule = function () {
    ac.abort();
    if (countdownInterval) clearInterval(countdownInterval);
    if (activeStatusInterval) clearInterval(activeStatusInterval);
    if (isTypingTimeout) clearTimeout(isTypingTimeout);
    if (clipSearchDebounceTimer) clearTimeout(clipSearchDebounceTimer);
    if (activeClipFetchAbort) {
      try { activeClipFetchAbort.abort(); } catch (e) {}
    }
    if (socket) {
      try { socket.disconnect(); } catch (e) {}
      socket = null;
    }
    for (const blobUrl of mediaBlobCache.values()) {
      try { URL.revokeObjectURL(blobUrl); } catch (e) {}
    }
    mediaBlobCache.clear();
    for (const u of tempBlobUrls) {
      try { URL.revokeObjectURL(u); } catch (e) {}
    }
    tempBlobUrls.clear();
    messages = [];
    activeReplyTo = null;
    stagedImageFile = null;
  };

  // Startup sequence: Always begin in Peer Sync Inbox view (do NOT mark Seen until opened!)
  renderUserProfiles();
  updateActiveStatusDisplay();
  updateOwnerStatusChip();
  setupOwnerControls();
  startResetCountdown();
  activeStatusInterval = setInterval(updateActiveStatusDisplay, 15000);
  renderAllMessages();
  updateUnreadNotificationUI();
  updateSharedMediaGallery();
  setupSocket();
  setupInputAndNavigation();
  setupStreamDelegation();
  setupIconsDrawer();
  setupClipsDrawer();
  setupDetailsDrawer();
  setupAttachmentHandling();
  setupProfileModal();
  setupClearModal();
  setupUnsendModal();
  setupActionStubs();

  document.getElementById('qb-btn-lock').addEventListener('click', () => {
    if (typeof __BOOT__.onLockExit === 'function') {
      __BOOT__.onLockExit();
    }
  }, sig);

  // ===================================================
  // SECURE MEDIA BLOB LOADER (NO DIRECT SERVER URLS OR EXTERNAL HOSTS IN DOM)
  // ===================================================
  async function resolveMediaBlobUrl(rawPath) {
    if (!rawPath) return '';
    if (rawPath.startsWith('data:') || rawPath.startsWith('blob:')) return rawPath;
    if (mediaBlobCache.has(rawPath)) return mediaBlobCache.get(rawPath);

    try {
      const res = await fetch(rawPath, {
        headers: { 'Authorization': `Bearer ${sessionToken}` },
        signal: ac.signal
      });
      if (!res.ok) return '';
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      mediaBlobCache.set(rawPath, objUrl);
      return objUrl;
    } catch (e) {
      return '';
    }
  }

  function applySecureMediaSrc(imgEl, rawPath, onComplete) {
    if (!imgEl || !rawPath) {
      if (typeof onComplete === 'function') onComplete();
      return;
    }
    if (rawPath.startsWith('data:') || rawPath.startsWith('blob:')) {
      imgEl.src = rawPath;
      if (typeof onComplete === 'function') onComplete();
      return;
    }
    if (mediaBlobCache.has(rawPath)) {
      imgEl.src = mediaBlobCache.get(rawPath);
      if (typeof onComplete === 'function') onComplete();
      return;
    }
    resolveMediaBlobUrl(rawPath).then((blobUrl) => {
      if (blobUrl && imgEl.isConnected) {
        imgEl.src = blobUrl;
      }
      if (typeof onComplete === 'function') onComplete();
    });
  }

  function hydrateMediaElements(root = elStream) {
    if (!root) return;
    root.querySelectorAll('img[data-src-key]').forEach((img) => {
      const raw = img.getAttribute('data-src-key');
      if (raw) applySecureMediaSrc(img, raw);
    });
  }

  // ===================================================
  // REAL-TIME SYNC ENGINE (/study-rt)
  // ===================================================
  function setupSocket() {
    socket = window.io({
      path: '/study-rt',
      auth: { token: sessionToken },
      transports: ['websocket', 'polling']
    });

    socket.on('connect', () => {
      if (activeThreadOpen && document.visibilityState === 'visible') {
        socket.emit('qb:read');
      }
    });

    socket.on('qb:ready', (data) => {
      if (data && data.presence && data.presence[currentPartner.id]) {
        partnerPresence = data.presence[currentPartner.id];
        updateActiveStatusDisplay();
      }
      if (data && data.customStatus && currentUser.id === 'person1') {
        ownerCustomStatus = data.customStatus;
        updateOwnerStatusChip();
      }
      if (data && typeof data.manualUnread === 'boolean') {
        manualUnread = data.manualUnread;
        updateUnreadNotificationUI();
      }
    });

    socket.on('connect_error', (err) => {
      if (err && err.message === 'Unauthorized' && typeof __BOOT__.onLockExit === 'function') {
        __BOOT__.onLockExit();
      }
    });

    socket.on('qb:cleared', () => {
      messages = [];
      unreadCount = 0;
      manualUnread = false;
      lastDividerTimestamp = null;
      renderAllMessages();
      updateUnreadNotificationUI();
      updateSharedMediaGallery();
      showToast('⚠️ Session cleared.');
    });

    socket.on('qb:maintenance', () => {
      window.location.href = '/';
    });

    socket.on('qb:presence', (presence) => {
      if (presence && presence[currentPartner.id]) {
        partnerPresence = presence[currentPartner.id];
        updateActiveStatusDisplay();
      }
    });

    socket.on('qb:typing', ({ userId, isTyping }) => {
      if (userId === currentPartner.id) {
        if (isTyping) {
          applySecureMediaSrc(elTypingAvatar, currentPartner.avatar || DEFAULT_AVATAR);
          elTypingRow.classList.remove('hidden');
          if (isScrolledToBottom) jumpToBottomInstant();
        } else {
          elTypingRow.classList.add('hidden');
        }
      }
    });

    socket.on('qb:new', (msg) => {
      if (msg.senderId === currentUser.id) {
        const idx = messages.findIndex((m) => (msg.tempId && m.id === msg.tempId) || (m.optimistic && m.id === msg.id));
        if (idx !== -1) {
          const oldId = messages[idx].id;
          const oldImage = messages[idx].image;
          const oldGif = messages[idx].gif;
          // Preserve cached blob mapping for uploaded images (GIF upgrades to full-resolution stream)
          if (msg.image && oldImage && oldImage.startsWith('blob:')) {
            mediaBlobCache.set(msg.image, oldImage);
            tempBlobUrls.delete(oldImage);
          }
          messages[idx] = { ...msg, optimistic: false };
          reconcileOptimisticDomIds(oldId, msg.id, msg.image, msg.gif);
          const lineEl = elStream.querySelector(`[data-msg-id="${msg.id}"]`);
          if (lineEl && msg.gif) {
            const gifImg = lineEl.querySelector('.qb-media-img');
            if (gifImg) {
              gifImg.setAttribute('data-src-key', msg.gif);
              applySecureMediaSrc(gifImg, msg.gif);
            }
          }
          updateSharedMediaGallery();
          return;
        }
      }

      if (messages.some((m) => m.id === msg.id)) return;

      if (shouldShowDateDivider(msg.timestamp)) {
        appendDateDivider(formatMessageDate(msg.timestamp), msg.timestamp);
      }

      messages.push(msg);
      appendMessageToDOM(msg, true);
      updateLastMessageSnippet(msg);
      updateSharedMediaGallery();

      if (msg.senderId !== currentUser.id) {
        if (activeThreadOpen && document.visibilityState === 'visible') {
          socket.emit('qb:read');
          unreadCount = 0;
          manualUnread = false;
        } else {
          unreadCount++;
        }
        updateUnreadNotificationUI();
      }

      if (activeThreadOpen) {
        if (isScrolledToBottom || msg.senderId === currentUser.id) {
          jumpToBottomInstant();
        } else {
          elBtnScrollBottom.classList.remove('hidden');
          elScrollBadge.classList.remove('hidden');
        }
      }
    });

    socket.on('qb:reaction_updated', ({ messageId, reactions }) => {
      const msg = messages.find((m) => m.id === messageId);
      if (msg) {
        msg.reactions = reactions;
        updateReactionsInDOM(messageId, reactions);
      }
    });

    socket.on('qb:deleted', ({ messageId }) => {
      messages = messages.filter((m) => m.id !== messageId);
      const wrapper = elStream.querySelector(`[data-msg-id="${messageId}"]`);
      if (messages.length === 0) renderAllMessages();
      else if (wrapper) wrapper.remove();
      else renderAllMessages();
      updateSharedMediaGallery();
      unreadCount = computeUnreadCountFromMessages();
      updateUnreadNotificationUI();
      if (messages.length > 0) updateLastMessageSnippet(messages[messages.length - 1]);
      else if (elSidebarLastSnippet) elSidebarLastSnippet.textContent = 'No messages yet';
    });

    socket.on('qb:seen', () => {
      messages.forEach((m) => {
        if (m.senderId === currentUser.id) m.seen = true;
      });
      renderSeenReceipt();
    });

    socket.on('qb:reset', ({ nextResetAt: newResetAt, notice }) => {
      messages = [];
      unreadCount = 0;
      manualUnread = false;
      lastDividerTimestamp = null;
      nextResetAt = newResetAt;
      elStream.innerHTML = '';
      if (elSidebarLastSnippet) elSidebarLastSnippet.textContent = 'Tap to open conversation';
      if (elSidebarLastTime) elSidebarLastTime.classList.add('hidden');
      updateUnreadNotificationUI();
      showToast(notice || '🧹 Reset completed.');
      updateSharedMediaGallery();
      startResetCountdown();
    });

    socket.on('qb:profile_updated', ({ userId, user }) => {
      if (userId === currentUser.id) currentUser = user;
      else if (userId === currentPartner.id) currentPartner = user;
      renderUserProfiles();
      renderAllMessages();
    });
  }

  function reconcileOptimisticDomIds(oldId, newId, serverImageUrl, serverClipUrl) {
    const lineWrapper = elStream.querySelector(`[data-msg-id="${oldId}"]`);
    if (!lineWrapper) return;
    lineWrapper.dataset.msgId = newId;
    lineWrapper.id = `qb-line-${newId}`;

    const row = lineWrapper.querySelector(`#qb-row-${CSS.escape(oldId)}`);
    if (row) row.id = `qb-row-${newId}`;

    const bubble = lineWrapper.querySelector(`#qb-bubble-${CSS.escape(oldId)}`);
    if (bubble) {
      bubble.id = `qb-bubble-${newId}`;
      bubble.dataset.msgId = newId;
    }

    const dock = lineWrapper.querySelector(`#qb-reactions-${CSS.escape(oldId)}`);
    if (dock) dock.id = `qb-reactions-${newId}`;

    const meta = lineWrapper.querySelector(`#qb-meta-${CSS.escape(oldId)}`);
    if (meta) meta.id = `qb-meta-${newId}`;

    const imgWrap = lineWrapper.querySelector('.qb-media-wrap');
    if (imgWrap) {
      if (serverImageUrl) imgWrap.dataset.imgKey = serverImageUrl;
      else if (serverClipUrl) imgWrap.dataset.imgKey = serverClipUrl;
    }
  }

  // ===================================================
  // ACCURATE ACTIVITY STATUS (NO FAKE FALLBACKS)
  // ===================================================
  function formatActivityStatus(presence) {
    if (!presence) return 'Offline';
    if (presence.online === true) return 'Active now';
    if (typeof presence.lastSeen !== 'number' || !presence.lastSeen) return 'Offline';

    const diffMs = Math.max(0, Date.now() - presence.lastSeen);
    const diffMins = Math.max(1, Math.floor(diffMs / 60000));
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 60) return `Active ${diffMins}m ago`;
    if (diffHours < 24) return `Active ${diffHours}h ago`;
    if (diffDays < 7) return `Active ${diffDays}d ago`;
    return 'Offline';
  }

  function updateActiveStatusDisplay() {
    const statusText = formatActivityStatus(partnerPresence);
    if (elHeaderStatusText) elHeaderStatusText.textContent = statusText;
    if (elSidebarActiveStatus) elSidebarActiveStatus.textContent = statusText;

    const elHeaderPresenceDot = document.getElementById('qb-header-presence-dot');
    const isPartnerOnline = Boolean(partnerPresence && partnerPresence.online === true);

    if (isPartnerOnline) {
      elSidebarPresenceDot.classList.add('online');
      if (elHeaderPresenceDot) elHeaderPresenceDot.classList.remove('hidden');
    } else {
      elSidebarPresenceDot.classList.remove('online');
      if (elHeaderPresenceDot) elHeaderPresenceDot.classList.add('hidden');
    }

    if (currentUser.id === 'person1') {
      elDrawerStatus1.textContent = formatOwnerSelfLabel();
      elDrawerStatus2.textContent = statusText;
    } else {
      elDrawerStatus1.textContent = statusText;
      elDrawerStatus2.textContent = 'Active now';
    }
  }

  function formatOwnerSelfLabel() {
    if (!ownerCustomStatus || ownerCustomStatus.mode === 'auto') return 'Auto (Active now)';
    if (ownerCustomStatus.mode === 'online') return 'Online';
    if (ownerCustomStatus.mode === 'offline') return 'Offline';
    if (ownerCustomStatus.mode === 'custom') {
      return `Active ${ownerCustomStatus.amount || 10}${ownerCustomStatus.unit || 'm'} ago`;
    }
    return 'Auto';
  }

  function updateOwnerStatusChip() {
    if (!elBtnActivityStatus || currentUser.id !== 'person1') return;
    elBtnActivityStatus.classList.remove('hidden');
    const mode = (ownerCustomStatus && ownerCustomStatus.mode) || 'auto';
    if (elOwnerStatusDot) {
      elOwnerStatusDot.classList.toggle('is-online', mode === 'online' || mode === 'auto');
      elOwnerStatusDot.classList.toggle('is-custom', mode === 'custom');
    }
    if (elOwnerStatusLabel) {
      if (mode === 'auto') elOwnerStatusLabel.textContent = 'Auto';
      else if (mode === 'online') elOwnerStatusLabel.textContent = 'Online';
      else if (mode === 'offline') elOwnerStatusLabel.textContent = 'Offline';
      else elOwnerStatusLabel.textContent = `${ownerCustomStatus.amount || 10}${ownerCustomStatus.unit || 'm'} ago`;
    }
    document.querySelectorAll('.qb-status-mode-btn[data-mode]').forEach((b) => {
      b.classList.toggle('selected', b.getAttribute('data-mode') === mode);
    });
  }

  function openActiveThread() {
    activeThreadOpen = true;
    manualUnread = false;
    unreadCount = 0;

    if (elPartnerItem) elPartnerItem.classList.add('active');
    if (window.innerWidth <= 768 && elSidebar) {
      elSidebar.classList.add('sidebar-collapsed');
    }
    if (elInboxEmpty) elInboxEmpty.classList.add('hidden');
    if (elActiveHeader) elActiveHeader.classList.remove('hidden');
    if (elFeedContainer) elFeedContainer.classList.remove('hidden');
    if (elComposerWrap) elComposerWrap.classList.remove('hidden');

    updateUnreadNotificationUI();
    jumpToBottomInstant();

    if (socket && socket.connected && document.visibilityState === 'visible') {
      socket.emit('qb:read');
    }
    if (window.innerWidth > 768 && elTextarea) {
      setTimeout(() => elTextarea.focus(), 40);
    }
  }

  function closeActiveThreadToInbox() {
    activeThreadOpen = false;
    if (elPartnerItem) elPartnerItem.classList.remove('active');
    if (elSidebar) elSidebar.classList.remove('sidebar-collapsed');
    if (elInboxEmpty) elInboxEmpty.classList.remove('hidden');
    if (elActiveHeader) elActiveHeader.classList.add('hidden');
    if (elFeedContainer) elFeedContainer.classList.add('hidden');
    if (elComposerWrap) elComposerWrap.classList.add('hidden');
    if (elIconsPopover) elIconsPopover.classList.add('hidden');
    if (elClipsPopover) elClipsPopover.classList.add('hidden');
    if (elBtnScrollBottom) elBtnScrollBottom.classList.add('hidden');
  }

  function computeUnreadCountFromMessages() {
    let count = 0;
    for (const m of messages) {
      if (m.senderId !== currentUser.id && !m.seen) count++;
    }
    return count;
  }

  function setupOwnerControls() {
    if (currentUser.id !== 'person1') return;

    if (elThreadMenuBtn) elThreadMenuBtn.classList.remove('hidden');
    if (elBtnActivityStatus) elBtnActivityStatus.classList.remove('hidden');

    if (elThreadMenuBtn && elThreadMenuPopover) {
      elThreadMenuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        elThreadMenuPopover.classList.toggle('hidden');
      }, sig);
    }

    const btnMarkUnread = document.getElementById('qb-menu-mark-unread');
    if (btnMarkUnread) {
      btnMarkUnread.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (elThreadMenuPopover) elThreadMenuPopover.classList.add('hidden');
        try {
          const res = await fetch('/api/study/qbank-mark-unread', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${sessionToken}`
            }
          });
          const data = await res.json();
          if (data.success) {
            manualUnread = true;
            closeActiveThreadToInbox();
            updateUnreadNotificationUI();
            showToast('Marked as unread');
          }
        } catch (err) {
          showToast('Could not mark as unread.');
        }
      }, sig);
    }

    const btnMenuClear = document.getElementById('qb-menu-clear-chat');
    if (btnMenuClear) {
      btnMenuClear.addEventListener('click', (e) => {
        e.stopPropagation();
        if (elThreadMenuPopover) elThreadMenuPopover.classList.add('hidden');
        if (elClearModal) elClearModal.classList.remove('hidden');
      }, sig);
    }

    const openStatusModal = (e) => {
      if (e) e.stopPropagation();
      if (elThreadMenuPopover) elThreadMenuPopover.classList.add('hidden');
      updateOwnerStatusChip();
      if (elStatusModal) elStatusModal.classList.remove('hidden');
    };

    const btnMenuStatus = document.getElementById('qb-menu-activity-status');
    if (btnMenuStatus) btnMenuStatus.addEventListener('click', openStatusModal, sig);
    if (elBtnActivityStatus) elBtnActivityStatus.addEventListener('click', openStatusModal, sig);

    const btnCloseStatus = document.getElementById('qb-btn-close-status-modal');
    if (btnCloseStatus) {
      btnCloseStatus.addEventListener('click', () => elStatusModal.classList.add('hidden'), sig);
    }
    if (elStatusModal) {
      elStatusModal.addEventListener('click', (e) => {
        if (e.target === elStatusModal) elStatusModal.classList.add('hidden');
      }, sig);
    }

    async function saveCustomStatus(payload) {
      try {
        const res = await fetch('/api/study/qbank-custom-status', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${sessionToken}`
          },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (data.success) {
          ownerCustomStatus = data.customStatus;
          updateOwnerStatusChip();
          updateActiveStatusDisplay();
          if (elStatusModal) elStatusModal.classList.add('hidden');
          showToast(`Activity status: ${formatOwnerSelfLabel()}`);
        } else {
          showToast(data.error || 'Could not update status.');
        }
      } catch (err) {
        showToast('Network error updating status.');
      }
    }

    document.querySelectorAll('.qb-status-mode-btn[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        saveCustomStatus({ mode: btn.getAttribute('data-mode') });
      }, sig);
    });

    document.querySelectorAll('.qb-status-preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        saveCustomStatus({
          mode: 'custom',
          amount: Number(btn.getAttribute('data-amount')) || 10,
          unit: btn.getAttribute('data-unit') || 'm'
        });
      }, sig);
    });

    const btnApplyCustomAgo = document.getElementById('qb-btn-apply-custom-ago');
    if (btnApplyCustomAgo) {
      btnApplyCustomAgo.addEventListener('click', () => {
        const amtEl = document.getElementById('qb-custom-ago-amount');
        const unitEl = document.getElementById('qb-custom-ago-unit');
        saveCustomStatus({
          mode: 'custom',
          amount: Number(amtEl && amtEl.value) || 10,
          unit: (unitEl && unitEl.value) || 'm'
        });
      }, sig);
    }

    // Website Maintenance control (Person 1 only)
    const elProfileMaintSection = document.getElementById('qb-profile-maint-section');
    const elBtnOpenMaint = document.getElementById('qb-btn-open-maint');
    const elMenuMaint = document.getElementById('qb-menu-maintenance');
    const elMaintModal = document.getElementById('qb-maintenance-modal');
    const elMaintInput = document.getElementById('qb-maint-message-input');
    const elBtnEnableMaint = document.getElementById('qb-btn-enable-maint');
    const elBtnCancelMaint = document.getElementById('qb-btn-cancel-maint');
    const elBtnCloseMaint = document.getElementById('qb-btn-close-maint-modal');

    if (elProfileMaintSection) elProfileMaintSection.classList.remove('hidden');

    const openMaintenanceModal = (e) => {
      if (e) e.stopPropagation();
      if (elThreadMenuPopover) elThreadMenuPopover.classList.add('hidden');
      if (elProfileModal) elProfileModal.classList.add('hidden');
      if (elMaintModal) elMaintModal.classList.remove('hidden');
      if (elMaintInput) setTimeout(() => elMaintInput.focus(), 40);
    };

    if (elBtnOpenMaint) elBtnOpenMaint.addEventListener('click', openMaintenanceModal, sig);
    if (elMenuMaint) elMenuMaint.addEventListener('click', openMaintenanceModal, sig);
    if (elBtnCancelMaint) elBtnCancelMaint.addEventListener('click', () => elMaintModal && elMaintModal.classList.add('hidden'), sig);
    if (elBtnCloseMaint) elBtnCloseMaint.addEventListener('click', () => elMaintModal && elMaintModal.classList.add('hidden'), sig);
    if (elMaintModal) {
      elMaintModal.addEventListener('click', (e) => {
        if (e.target === elMaintModal) elMaintModal.classList.add('hidden');
      }, sig);
    }

    if (elBtnEnableMaint) {
      elBtnEnableMaint.addEventListener('click', async () => {
        const message = (elMaintInput && elMaintInput.value || '').trim();
        elBtnEnableMaint.disabled = true;
        try {
          const res = await fetch('/api/study/maint-enable', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${sessionToken}`
            },
            body: JSON.stringify({ message })
          });
          const data = await res.json();
          if (data && data.success) {
            window.location.href = '/';
          } else {
            showToast((data && data.error) || 'Could not enable maintenance mode.');
            elBtnEnableMaint.disabled = false;
          }
        } catch (err) {
          showToast('Connection error enabling maintenance mode.');
          elBtnEnableMaint.disabled = false;
        }
      }, sig);
    }
  }

  function setupClearModal() {
    const btnCancel = document.getElementById('qb-btn-cancel-clear');
    const btnConfirm = document.getElementById('qb-btn-confirm-clear');
    if (btnCancel && elClearModal) {
      btnCancel.addEventListener('click', () => elClearModal.classList.add('hidden'), sig);
      elClearModal.addEventListener('click', (e) => {
        if (e.target === elClearModal) elClearModal.classList.add('hidden');
      }, sig);
    }
    if (btnConfirm && elClearModal) {
      btnConfirm.addEventListener('click', async () => {
        elClearModal.classList.add('hidden');
        try {
          const res = await fetch('/api/study/qbank-clear', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${sessionToken}`
            }
          });
          const data = await res.json();
          if (data.success) showToast('Chat cleared.');
          else showToast('Failed to clear chat.');
        } catch (err) {
          showToast('Failed to clear chat.');
        }
      }, sig);
    }
  }

  function renderUserProfiles() {
    elSidebarUsername.textContent = currentUser.username;
    applySecureMediaSrc(elSidebarMyAvatar, currentUser.avatar || DEFAULT_AVATAR);
    elSidebarMyName.textContent = currentUser.name;
    elSidebarMyRole.textContent = currentUser.id === 'person1' ? 'Member 1 • Edit profile' : 'Member 2 • Edit profile';

    applySecureMediaSrc(elSidebarPartnerAvatar, currentPartner.avatar || DEFAULT_AVATAR);
    elSidebarPartnerName.textContent = currentPartner.name;

    applySecureMediaSrc(elHeaderPartnerAvatar, currentPartner.avatar || DEFAULT_AVATAR);
    elHeaderPartnerName.textContent = currentPartner.name;

    const p1Avatar = (currentUser.id === 'person1' ? currentUser.avatar : currentPartner.avatar) || DEFAULT_AVATAR;
    const p2Avatar = (currentUser.id === 'person2' ? currentUser.avatar : currentPartner.avatar) || DEFAULT_AVATAR;
    applySecureMediaSrc(elDrawerAvatar1, p1Avatar);
    elDrawerName1.textContent = currentUser.id === 'person1' ? currentUser.name : currentPartner.name;
    applySecureMediaSrc(elDrawerAvatar2, p2Avatar);
    elDrawerName2.textContent = currentUser.id === 'person2' ? currentUser.name : currentPartner.name;
  }

  // ===================================================
  // MESSAGE RENDERING
  // ===================================================
  function shouldShowDateDivider(timestamp) {
    const ts = Number(timestamp) || Date.now();
    if (!lastDividerTimestamp) return true;
    const prevDate = new Date(lastDividerTimestamp).toDateString();
    const nextDate = new Date(ts).toDateString();
    if (prevDate !== nextDate) return true;
    const minDelta = Math.floor(ts / 60000) - Math.floor(lastDividerTimestamp / 60000);
    return minDelta >= 10 || (ts - lastDividerTimestamp) >= 10 * 60 * 1000;
  }

  function renderAllMessages() {
    elStream.innerHTML = '';
    lastDividerTimestamp = null;

    messages.forEach((msg, idx) => {
      if (shouldShowDateDivider(msg.timestamp)) {
        appendDateDivider(formatMessageDate(msg.timestamp), msg.timestamp);
      }

      const isSent = msg.senderId === currentUser.id;
      let isLastInCluster = false;
      if (!isSent) {
        const nextMsg = messages[idx + 1];
        if (!nextMsg || nextMsg.senderId !== msg.senderId) {
          isLastInCluster = true;
        }
      }
      appendMessageToDOM(msg, isLastInCluster);
    });

    renderSeenReceipt();
    if (messages.length > 0) updateLastMessageSnippet(messages[messages.length - 1]);
  }

  function appendDateDivider(dateStr, timestamp = null) {
    if (typeof timestamp === 'number' && !Number.isNaN(timestamp)) {
      lastDividerTimestamp = timestamp;
    }
    const divider = document.createElement('div');
    divider.className = 'qb-date-divider';
    divider.innerHTML = `<span class="qb-date-divider-text">${escapeHtml(dateStr)}</span>`;
    elStream.appendChild(divider);
  }

  function appendMessageToDOM(msg, isLastInCluster = false) {
    const isSent = msg.senderId === currentUser.id;
    const sender = isSent ? currentUser : currentPartner;

    const lineWrapper = document.createElement('div');
    lineWrapper.className = `qb-line-wrapper ${isSent ? 'sent' : 'received'}`;
    lineWrapper.id = `qb-line-${msg.id}`;
    lineWrapper.dataset.msgId = msg.id;

    let avatarSlotHtml = '';
    if (!isSent) {
      avatarSlotHtml = isLastInCluster
        ? `<div class="qb-avatar-slot"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" data-src-key="${escapeHtml(sender.avatar || DEFAULT_AVATAR)}" alt="${escapeHtml(sender.name)}" class="qb-msg-avatar"></div>`
        : `<div class="qb-avatar-slot"></div>`;
    }

    let quotedHtml = '';
    if (msg.replyTo) {
      let replyHeader = '';
      if (isSent) {
        replyHeader = msg.replyTo.senderId === currentUser.id
          ? 'You replied to yourself'
          : `You replied to ${escapeHtml(currentPartner.name)}`;
      } else {
        replyHeader = msg.replyTo.senderId === currentPartner.id
          ? `${escapeHtml(currentPartner.name)} replied to themselves`
          : `${escapeHtml(currentPartner.name)} replied to you`;
      }
      const quotedIsUserSent = msg.replyTo.senderId === currentUser.id;
      quotedHtml = `
        <div class="qb-reply-context" data-action="jump-quote" data-quote-id="${escapeHtml(msg.replyTo.id || '')}" title="Jump to reference">
          <div class="qb-reply-header">${replyHeader}</div>
          <div class="qb-reply-quote-row">
            <span class="qb-reply-quote-bar"></span>
            <div class="qb-reply-quote-pill ${quotedIsUserSent ? 'quote-sent-style' : 'quote-received-style'}">
              ${escapeHtml(msg.replyTo.snippet || 'Attachment')}
            </div>
          </div>
        </div>
      `;
    }

    let mediaHtml = '';
    if (msg.image) {
      const immediateSrc = (msg.image.startsWith('blob:') || msg.image.startsWith('data:'))
        ? escapeHtml(msg.image)
        : (mediaBlobCache.has(msg.image) ? escapeHtml(mediaBlobCache.get(msg.image)) : 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==');
      mediaHtml = `
        <div class="qb-media-wrap" data-action="open-lightbox" data-img-key="${escapeHtml(msg.image)}">
          <img src="${immediateSrc}" data-src-key="${escapeHtml(msg.image)}" alt="Attachment" class="qb-media-img" loading="lazy">
        </div>
      `;
    } else if (msg.gif) {
      const cachedFull = mediaBlobCache.get(msg.gif);
      const immediateSrc = (msg.gif.startsWith('blob:') || msg.gif.startsWith('data:'))
        ? escapeHtml(msg.gif)
        : (cachedFull ? escapeHtml(cachedFull) : (msg._tempPreviewBlob ? escapeHtml(msg._tempPreviewBlob) : 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='));
      mediaHtml = `
        <div class="qb-media-wrap is-gif" data-action="open-lightbox" data-img-key="${escapeHtml(msg.gif)}">
          <img src="${immediateSrc}" data-src-key="${escapeHtml(msg.gif)}" alt="Clip" class="qb-media-img" loading="lazy">
        </div>
      `;
    }

    const isMediaOnly = !msg.text && Boolean(msg.image || msg.gif);
    const bubbleMediaClass = isMediaOnly ? ' media-only' : '';
    const textHtml = msg.text ? `<div class="qb-text-content">${formatMessageText(msg.text)}</div>` : '';
    const reactionsHtml = buildReactionsDockHtml(msg.reactions);
    const hasReactionsClass = reactionsHtml ? ' has-reactions' : '';

    const hoverActionsHtml = `
      <div class="qb-hover-actions">
        <button type="button" class="qb-hover-btn" data-action="react" data-tooltip="React">
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8">
            <circle cx="12" cy="12" r="10"></circle>
            <path d="M8 14s1.5 2 4 2 4-2 4-2"></path>
            <line x1="9" y1="9" x2="9.01" y2="9"></line>
            <line x1="15" y1="9" x2="15.01" y2="9"></line>
          </svg>
        </button>
        <button type="button" class="qb-hover-btn" data-action="reply" data-tooltip="Reply">
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="9 17 4 12 9 7"></polyline>
            <path d="M20 18v-2a4 4 0 0 0-4-4H4"></path>
          </svg>
        </button>
        <button type="button" class="qb-hover-btn" data-action="unsend" data-tooltip="Remove">
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
          </svg>
        </button>
      </div>
    `;

    const rowHtml = `
      <div class="qb-row ${isSent ? 'sent' : 'received'}${hasReactionsClass}" id="qb-row-${msg.id}">
        <div class="qb-content-wrap">
          ${quotedHtml}
          <div class="qb-bubble${bubbleMediaClass}" id="qb-bubble-${msg.id}" data-msg-id="${msg.id}" title="${formatTime(msg.timestamp)}">
            ${mediaHtml}
            ${textHtml}
            <div class="qb-reactions-dock ${reactionsHtml ? '' : 'hidden'}" id="qb-reactions-${msg.id}" data-action="react">
              ${reactionsHtml}
            </div>
          </div>
          <div class="qb-meta-row" id="qb-meta-${msg.id}"></div>
        </div>
      </div>
    `;

    lineWrapper.innerHTML = isSent
      ? `${hoverActionsHtml}${rowHtml}`
      : `${avatarSlotHtml}${rowHtml}${hoverActionsHtml}`;

    elStream.appendChild(lineWrapper);
    hydrateMediaElements(lineWrapper);
  }

  function setupStreamDelegation() {
    elStream.addEventListener('click', (e) => {
      const actionEl = e.target.closest('[data-action]');
      const lineWrapper = e.target.closest('.qb-line-wrapper');
      if (!lineWrapper) return;
      const msgId = lineWrapper.dataset.msgId;

      if (actionEl) {
        const action = actionEl.dataset.action;
        e.stopPropagation();

        if (action === 'react') {
          openQuickReactions(actionEl, msgId);
          return;
        }
        if (action === 'reply') {
          triggerReply(msgId);
          lineWrapper.classList.remove('mobile-actions-open');
          return;
        }
        if (action === 'unsend') {
          promptUnsend(msgId);
          lineWrapper.classList.remove('mobile-actions-open');
          return;
        }
        if (action === 'jump-quote') {
          scrollToQuoted(actionEl.dataset.quoteId);
          return;
        }
        if (action === 'open-lightbox') {
          openLightbox(actionEl.dataset.imgKey);
          return;
        }
      }

      const bubble = e.target.closest('.qb-bubble');
      if (bubble) {
        const now = Date.now();
        if (lastBubbleTapId === msgId && now - lastBubbleTapTime < 300) {
          triggerDoubleTapHeart(e, bubble, msgId);
          lastBubbleTapTime = 0;
          lastBubbleTapId = null;
          return;
        }
        lastBubbleTapTime = now;
        lastBubbleTapId = msgId;

        if (window.innerWidth <= 768) {
          const wasOpen = lineWrapper.classList.contains('mobile-actions-open');
          elStream.querySelectorAll('.mobile-actions-open').forEach((el) => el.classList.remove('mobile-actions-open'));
          if (!wasOpen) lineWrapper.classList.add('mobile-actions-open');
        }
      }
    }, sig);
  }

  function buildReactionsDockHtml(reactions) {
    if (!reactions) return '';
    const counts = {};
    Object.values(reactions).forEach((emoji) => {
      counts[emoji] = (counts[emoji] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([emoji, count]) => `<span>${escapeHtml(emoji)}${count > 1 ? ' ' + count : ''}</span>`)
      .join('');
  }

  function updateReactionsInDOM(messageId, reactions) {
    const dock = document.getElementById(`qb-reactions-${messageId}`);
    const row = document.getElementById(`qb-row-${messageId}`);
    if (!dock) return;
    const html = buildReactionsDockHtml(reactions);
    if (html) {
      dock.innerHTML = html;
      dock.classList.remove('hidden');
      if (row) row.classList.add('has-reactions');
    } else {
      dock.innerHTML = '';
      dock.classList.add('hidden');
      if (row) row.classList.remove('has-reactions');
    }
  }

  function renderSeenReceipt() {
    elStream.querySelectorAll('.qb-seen-receipt').forEach((el) => el.remove());
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.senderId === currentUser.id) {
        const metaRow = document.getElementById(`qb-meta-${m.id}`);
        if (metaRow && m.seen) {
          const seenEl = document.createElement('span');
          seenEl.className = 'qb-seen-receipt';
          seenEl.innerHTML = `Seen <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" data-src-key="${escapeHtml(currentPartner.avatar || DEFAULT_AVATAR)}" class="qb-seen-avatar" alt="Seen">`;
          metaRow.appendChild(seenEl);
          hydrateMediaElements(seenEl);
        }
        break;
      }
    }
  }

  function updateLastMessageSnippet(msg) {
    if (!elSidebarLastSnippet && !elSidebarLastTime) return;
    const isSent = msg.senderId === currentUser.id;
    let snippet = '';
    if (msg.image) snippet = isSent ? 'You shared a photo' : 'Shared a photo';
    else if (msg.gif) snippet = isSent ? 'You shared a clip' : 'Shared a clip';
    else snippet = (isSent ? 'You: ' : '') + msg.text;
    if (elSidebarLastSnippet) elSidebarLastSnippet.textContent = snippet;
    if (elSidebarLastTime) {
      elSidebarLastTime.textContent = formatTime(msg.timestamp);
      elSidebarLastTime.classList.remove('hidden');
    }
  }

  function updateUnreadNotificationUI() {
    const effectiveUnread = unreadCount > 0 || manualUnread;
    if (elPartnerItem) {
      elPartnerItem.classList.toggle('has-unread', effectiveUnread);
    }
    if (unreadCount > 0) {
      if (elSidebarUnreadPill) {
        elSidebarUnreadPill.textContent = unreadCount;
        elSidebarUnreadPill.classList.remove('hidden');
      }
      if (elSidebarUnreadDot) elSidebarUnreadDot.classList.add('hidden');
      if (elInboxEmptySub) {
        elInboxEmptySub.textContent = unreadCount === 1
          ? `1 unread message from ${currentPartner.name}`
          : `${unreadCount} unread messages from ${currentPartner.name}`;
      }
    } else if (manualUnread) {
      if (elSidebarUnreadPill) elSidebarUnreadPill.classList.add('hidden');
      if (elSidebarUnreadDot) elSidebarUnreadDot.classList.remove('hidden');
      if (elInboxEmptySub) elInboxEmptySub.textContent = `Marked unread • Open ${currentPartner.name} to view`;
    } else {
      if (elSidebarUnreadPill) elSidebarUnreadPill.classList.add('hidden');
      if (elSidebarUnreadDot) elSidebarUnreadDot.classList.add('hidden');
      if (elInboxEmptySub) elInboxEmptySub.textContent = 'Send a message to start a chat.';
    }
  }

  // ===================================================
  // REACTIONS, REPLIES & REMOVE
  // ===================================================
  function triggerDoubleTapHeart(event, targetEl, messageId) {
    const rect = targetEl.getBoundingClientRect();
    const x = event.clientX || rect.left + rect.width / 2;
    const y = event.clientY || rect.top + rect.height / 2;

    elTapHeart.style.left = `${x}px`;
    elTapHeart.style.top = `${y}px`;
    elTapHeart.classList.remove('hidden');
    setTimeout(() => elTapHeart.classList.add('hidden'), 750);

    if (socket && socket.connected) {
      socket.emit('qb:react', { messageId, emoji: '❤️' });
    }
  }

  function openQuickReactions(targetEl, messageId) {
    activeReactionMessageId = messageId;
    const rect = targetEl.getBoundingClientRect();
    const left = Math.min(window.innerWidth - 230, Math.max(10, rect.left - 60));
    const top = Math.max(12, rect.top - 48);
    elReactionBar.style.left = `${left}px`;
    elReactionBar.style.top = `${top}px`;
    elReactionBar.classList.remove('hidden');
  }

  document.querySelectorAll('.qb-react-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (activeReactionMessageId && socket && socket.connected) {
        socket.emit('qb:react', {
          messageId: activeReactionMessageId,
          emoji: btn.getAttribute('data-emoji')
        });
      }
      elReactionBar.classList.add('hidden');
      activeReactionMessageId = null;
    }, sig);
  });

  function triggerReply(messageId) {
    const msg = messages.find((m) => m.id === messageId);
    if (!msg) return;
    activeReplyTo = {
      id: msg.id,
      senderId: msg.senderId,
      snippet: msg.text || (msg.image ? 'Attachment' : 'Clip')
    };
    elReplyUser.textContent = `Replying to ${msg.senderId === currentUser.id ? 'yourself' : currentPartner.name}`;
    elReplySnippet.textContent = activeReplyTo.snippet;
    elReplyBanner.classList.remove('hidden');
    elTextarea.focus();
  }

  elBtnCancelReply.addEventListener('click', () => {
    activeReplyTo = null;
    elReplyBanner.classList.add('hidden');
  }, sig);

  function scrollToQuoted(quotedId) {
    if (!quotedId) return;
    const targetBubble = document.getElementById(`qb-bubble-${quotedId}`);
    if (targetBubble) {
      targetBubble.scrollIntoView({ behavior: 'smooth', block: 'center' });
      targetBubble.classList.add('qb-flash');
      setTimeout(() => targetBubble.classList.remove('qb-flash'), 900);
    }
  }

  function setupUnsendModal() {
    const btnConfirm = document.getElementById('qb-btn-confirm-unsend');
    const btnCancel = document.getElementById('qb-btn-cancel-unsend');
    if (btnCancel) btnCancel.addEventListener('click', closeUnsendModal, sig);
    if (btnConfirm) {
      btnConfirm.addEventListener('click', () => {
        if (pendingUnsendMessageId && socket && socket.connected) {
          socket.emit('qb:delete', { messageId: pendingUnsendMessageId });
        }
        closeUnsendModal();
      }, sig);
    }
    if (elUnsendModal) {
      elUnsendModal.addEventListener('click', (e) => {
        if (e.target === elUnsendModal) closeUnsendModal();
      }, sig);
    }
  }

  function promptUnsend(messageId) {
    pendingUnsendMessageId = messageId;
    if (elUnsendModal) elUnsendModal.classList.remove('hidden');
  }

  function closeUnsendModal() {
    pendingUnsendMessageId = null;
    if (elUnsendModal) elUnsendModal.classList.add('hidden');
  }

  // ===================================================
  // ZERO-LAG SENDING
  // ===================================================
  function setupInputAndNavigation() {
    elTextarea.addEventListener('input', () => {
      elTextarea.style.height = 'auto';
      elTextarea.style.height = `${Math.min(elTextarea.scrollHeight, 120)}px`;
      updateSendButtonState();
      handleTypingEmit();
    }, sig);

    elTextarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    }, sig);

    elBtnSend.addEventListener('click', sendMessage, sig);

    window.addEventListener('paste', (e) => {
      const clipboard = e.clipboardData || e.originalEvent?.clipboardData;
      if (!clipboard || !clipboard.items) return;
      for (const item of clipboard.items) {
        if (item.type.indexOf('image') === 0) {
          const file = item.getAsFile();
          if (file) stageAttachment(file);
          break;
        }
      }
    }, sig);

    window.addEventListener('dragover', (e) => e.preventDefault(), sig);
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      if (e.dataTransfer?.files?.[0] && e.dataTransfer.files[0].type.startsWith('image/')) {
        stageAttachment(e.dataTransfer.files[0]);
      }
    }, sig);

    const btnBackInbox = document.getElementById('qb-btn-back-inbox');
    if (btnBackInbox) {
      btnBackInbox.addEventListener('click', closeActiveThreadToInbox, sig);
    }

    if (elPartnerItem) {
      elPartnerItem.addEventListener('click', (e) => {
        if (e.target.closest('#qb-thread-menu-btn')) return;
        openActiveThread();
      }, sig);
    }

    if (elBtnOpenChat) {
      elBtnOpenChat.addEventListener('click', openActiveThread, sig);
    }

    document.addEventListener('visibilitychange', () => {
      if (activeThreadOpen && document.visibilityState === 'visible' && socket && socket.connected) {
        socket.emit('qb:read');
        unreadCount = 0;
        manualUnread = false;
        updateUnreadNotificationUI();
      }
    }, sig);

    elFeedContainer.addEventListener('scroll', () => {
      const threshold = 100;
      const scrollPos = elFeedContainer.scrollTop + elFeedContainer.clientHeight;
      isScrolledToBottom = elFeedContainer.scrollHeight - scrollPos <= threshold;
      if (isScrolledToBottom) {
        elBtnScrollBottom.classList.add('hidden');
        elScrollBadge.classList.add('hidden');
      }
    }, sig);

    elBtnScrollBottom.addEventListener('click', () => {
      jumpToBottomInstant();
      elBtnScrollBottom.classList.add('hidden');
      elScrollBadge.classList.add('hidden');
    }, sig);

    document.addEventListener('click', (e) => {
      if (elThreadMenuPopover && !elThreadMenuPopover.contains(e.target) && (!elThreadMenuBtn || !elThreadMenuBtn.contains(e.target))) {
        elThreadMenuPopover.classList.add('hidden');
      }
      if (!elIconsPopover.contains(e.target) && !elBtnToggleIcons.contains(e.target)) {
        elIconsPopover.classList.add('hidden');
      }
      if (!elClipsPopover.contains(e.target) && !elBtnToggleClips.contains(e.target)) {
        elClipsPopover.classList.add('hidden');
      }
      if (!elReactionBar.contains(e.target)) {
        elReactionBar.classList.add('hidden');
      }
      if (window.innerWidth <= 768 && !e.target.closest('.qb-line-wrapper')) {
        elStream.querySelectorAll('.mobile-actions-open').forEach((el) => el.classList.remove('mobile-actions-open'));
      }
    }, sig);
  }

  function updateSendButtonState() {
    const hasText = elTextarea.value.trim().length > 0;
    const hasImage = stagedImageFile !== null;
    if (hasText || hasImage) {
      elMediaGroup.classList.add('hidden');
      elBtnSend.classList.remove('hidden');
    } else {
      elMediaGroup.classList.remove('hidden');
      elBtnSend.classList.add('hidden');
    }
  }

  function handleTypingEmit() {
    if (!socket || !socket.connected) return;
    const now = Date.now();
    if (now - lastTypingSent > 1500) {
      socket.emit('qb:typing_start');
      lastTypingSent = now;
    }
    clearTimeout(isTypingTimeout);
    isTypingTimeout = setTimeout(() => {
      if (socket && socket.connected) socket.emit('qb:typing_stop');
    }, 2000);
  }

  async function sendMessage() {
    const text = elTextarea.value.trim();
    const pendingFile = stagedImageFile;
    if (!text && !pendingFile) return;

    const replyData = activeReplyTo ? { ...activeReplyTo } : null;
    const tempId = 'tmp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);

    elTextarea.value = '';
    elTextarea.style.height = 'auto';
    if (pendingFile) clearStagedAttachment();
    if (activeReplyTo) {
      activeReplyTo = null;
      elReplyBanner.classList.add('hidden');
    }
    updateSendButtonState();

    const localPreviewUrl = pendingFile ? URL.createObjectURL(pendingFile) : null;
    if (localPreviewUrl) tempBlobUrls.add(localPreviewUrl);

    const now = Date.now();
    if (shouldShowDateDivider(now)) {
      appendDateDivider(formatMessageDate(now), now);
    }

    const clientMsg = {
      id: tempId,
      senderId: currentUser.id,
      text: text,
      image: localPreviewUrl,
      replyTo: replyData,
      timestamp: now,
      reactions: {},
      seen: false,
      seenAt: null,
      optimistic: true
    };

    messages.push(clientMsg);
    appendMessageToDOM(clientMsg, true);
    updateLastMessageSnippet(clientMsg);
    jumpToBottomInstant();

    let uploadedUrl = null;
    if (pendingFile) {
      uploadedUrl = await uploadAttachment(pendingFile);
      if (!uploadedUrl && !text) {
        messages = messages.filter((m) => m.id !== tempId);
        const failedEl = elStream.querySelector(`[data-msg-id="${tempId}"]`);
        if (failedEl) failedEl.remove();
        return;
      }
    }

    if (socket) {
      socket.emit('qb:send', {
        tempId,
        text,
        image: uploadedUrl,
        replyTo: replyData
      });
      socket.emit('qb:typing_stop');
    }
  }

  function sendOptimisticClip(clipToken, previewBlobUrl) {
    const replyData = activeReplyTo ? { ...activeReplyTo } : null;
    const tempId = 'tmp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const now = Date.now();

    elClipsPopover.classList.add('hidden');
    if (activeReplyTo) {
      activeReplyTo = null;
      elReplyBanner.classList.add('hidden');
    }

    const streamPath = `/api/study/qbank-clip-stream?c=${encodeURIComponent(clipToken)}`;

    if (shouldShowDateDivider(now)) {
      appendDateDivider(formatMessageDate(now), now);
    }

    const clientMsg = {
      id: tempId,
      senderId: currentUser.id,
      text: '',
      gif: streamPath,
      _tempPreviewBlob: previewBlobUrl || '',
      replyTo: replyData,
      timestamp: now,
      reactions: {},
      seen: false,
      optimistic: true
    };

    messages.push(clientMsg);
    appendMessageToDOM(clientMsg, true);
    updateLastMessageSnippet(clientMsg);
    jumpToBottomInstant();

    if (socket) {
      socket.emit('qb:send', {
        tempId,
        clipToken,
        replyTo: replyData
      });
    }
  }

  function jumpToBottomInstant() {
    if (!elFeedContainer) return;
    elFeedContainer.scrollTop = elFeedContainer.scrollHeight;
    isScrolledToBottom = true;
  }

  function setupActionStubs() {
    document.getElementById('qb-btn-call-audio').addEventListener('click', () => {
      showToast('📞 Live audio is disabled in Study Bank mode.');
    }, sig);
    document.getElementById('qb-btn-call-video').addEventListener('click', () => {
      showToast('📹 Live video is disabled in Study Bank mode.');
    }, sig);
    document.getElementById('qb-btn-voice-note').addEventListener('click', () => {
      showToast('🎙️ Audio notes are disabled in Study Bank mode.');
    }, sig);
  }

  // ===================================================
  // ATTACHMENTS & LIGHTBOX (ZERO RAW SERVER URLS IN DOM)
  // ===================================================
  function setupAttachmentHandling() {
    elBtnAttachImage.addEventListener('click', () => elFileInput.click(), sig);
    elFileInput.addEventListener('change', (e) => {
      if (e.target.files?.[0]) stageAttachment(e.target.files[0]);
    }, sig);
    elBtnRemoveAttach.addEventListener('click', clearStagedAttachment, sig);
    elBtnCloseLightbox.addEventListener('click', closeLightbox, sig);
    document.getElementById('qb-lightbox-backdrop').addEventListener('click', closeLightbox, sig);
  }

  function stageAttachment(file) {
    stagedImageFile = file;
    const reader = new FileReader();
    reader.onload = (e) => {
      elAttachPreviewImg.src = e.target.result;
      elAttachBanner.classList.remove('hidden');
      updateSendButtonState();
      elTextarea.focus();
    };
    reader.readAsDataURL(file);
  }

  function clearStagedAttachment() {
    stagedImageFile = null;
    elFileInput.value = '';
    elAttachBanner.classList.add('hidden');
    updateSendButtonState();
  }

  async function uploadAttachment(file) {
    const formData = new FormData();
    formData.append('image', file);
    try {
      const res = await fetch('/api/study/qbank-attach', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Authorization': `Bearer ${sessionToken}` },
        body: formData
      });
      const data = await res.json();
      if (data.success) return data.url;
    } catch (err) {}
    showToast('Attachment upload failed.');
    return null;
  }

  async function openLightbox(rawKey) {
    if (!rawKey) return;
    elLightboxModal.classList.remove('hidden');
    const blobUrl = await resolveMediaBlobUrl(rawKey);
    if (blobUrl) {
      elLightboxImg.src = blobUrl;
      elLightboxDownload.href = blobUrl;
    }
  }

  function closeLightbox() {
    elLightboxModal.classList.add('hidden');
    elLightboxImg.src = '';
    elLightboxDownload.href = '';
  }

  // ===================================================
  // SYMBOLS DRAWER
  // ===================================================
  function setupIconsDrawer() {
    const searchInput = document.getElementById('qb-icon-search-input');
    const clearBtn = document.getElementById('qb-btn-clear-icon-search');
    const closeBtn = document.getElementById('qb-btn-close-icons');
    const scrollBody = document.getElementById('qb-icon-scroll');

    elBtnToggleIcons.addEventListener('click', (e) => {
      e.stopPropagation();
      elClipsPopover.classList.add('hidden');
      const isOpening = elIconsPopover.classList.contains('hidden');
      elIconsPopover.classList.toggle('hidden');
      if (isOpening) {
        if (!searchInput.value) renderIconsCenter();
        if (window.innerWidth > 768) setTimeout(() => searchInput.focus(), 40);
      }
    }, sig);

    closeBtn.addEventListener('click', () => elIconsPopover.classList.add('hidden'), sig);

    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      clearBtn.classList.add('hidden');
      renderIconsCenter();
      searchInput.focus();
    }, sig);

    searchInput.addEventListener('input', () => {
      const q = searchInput.value.toLowerCase().trim();
      if (q) {
        clearBtn.classList.remove('hidden');
        filterIcons(q);
      } else {
        clearBtn.classList.add('hidden');
        renderIconsCenter();
      }
    }, sig);

    renderIconNav();
    renderIconsCenter();

    let spyTimeout = null;
    scrollBody.addEventListener('scroll', () => {
      if (searchInput.value.trim() || spyTimeout) return;
      spyTimeout = setTimeout(() => {
        spyTimeout = null;
        updateActiveIconCategory();
      }, 60);
    }, sig);
  }

  function renderIconNav() {
    const nav = document.getElementById('qb-icon-nav');
    if (!nav || !window.QB_ICON_GROUPS) return;
    nav.innerHTML = '';
    window.QB_ICON_GROUPS.forEach((cat, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `qb-icon-cat-btn ${idx === 0 ? 'active' : ''}`;
      btn.dataset.category = cat.id;
      btn.title = cat.name;
      btn.textContent = cat.icon;
      btn.addEventListener('click', () => {
        const searchInput = document.getElementById('qb-icon-search-input');
        if (searchInput.value) {
          searchInput.value = '';
          document.getElementById('qb-btn-clear-icon-search').classList.add('hidden');
          renderIconsCenter();
        }
        const target = document.getElementById(`qb-sec-icon-${cat.id}`);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        document.querySelectorAll('.qb-icon-cat-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
      nav.appendChild(btn);
    });
  }

  function updateActiveIconCategory() {
    const scrollBody = document.getElementById('qb-icon-scroll');
    const bodyTop = scrollBody.getBoundingClientRect().top;
    let currentCat = null;
    scrollBody.querySelectorAll('.qb-icon-section').forEach((sec) => {
      const rect = sec.getBoundingClientRect();
      if (rect.top - bodyTop <= 45 && rect.bottom - bodyTop > 10) {
        currentCat = sec.id.replace('qb-sec-icon-', '');
      }
    });
    if (currentCat) {
      document.querySelectorAll('.qb-icon-cat-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.category === currentCat);
      });
    }
  }

  function createIconCell(char, name) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'qb-icon-cell';
    btn.textContent = char;
    btn.title = name || char;
    btn.addEventListener('click', () => {
      recentIcons = [char, ...recentIcons.filter((c) => c !== char)].slice(0, 24);
      insertTextAtCursor(elTextarea, char);
      updateSendButtonState();
      handleTypingEmit();
    });
    return btn;
  }

  function renderIconsCenter() {
    const scrollBody = document.getElementById('qb-icon-scroll');
    const nav = document.getElementById('qb-icon-nav');
    if (!scrollBody) return;
    nav.classList.remove('hidden');
    scrollBody.innerHTML = '';

    const groups = window.QB_ICON_GROUPS || [];
    const items = window.QB_ICON_SET || [];

    groups.forEach((cat) => {
      const sec = document.createElement('div');
      sec.className = 'qb-icon-section';
      sec.id = `qb-sec-icon-${cat.id}`;
      const header = document.createElement('div');
      header.className = 'qb-icon-section-header';
      header.textContent = cat.name;
      sec.appendChild(header);

      const grid = document.createElement('div');
      grid.className = 'qb-icon-grid';
      if (cat.id === 'recent') {
        recentIcons.forEach((ch) => {
          const match = items.find((e) => e.emoji === ch);
          grid.appendChild(createIconCell(ch, match?.name));
        });
      } else {
        items.filter((e) => e.category === cat.id).forEach((item) => {
          grid.appendChild(createIconCell(item.emoji, item.name));
        });
      }
      sec.appendChild(grid);
      scrollBody.appendChild(sec);
    });
  }

  function filterIcons(query) {
    const scrollBody = document.getElementById('qb-icon-scroll');
    const nav = document.getElementById('qb-icon-nav');
    if (!scrollBody || !window.QB_ICON_SET) return;
    nav.classList.add('hidden');
    scrollBody.innerHTML = '';

    const matches = window.QB_ICON_SET.filter((item) =>
      item.emoji === query ||
      item.name.toLowerCase().includes(query) ||
      item.keywords.some((kw) => kw.includes(query))
    );

    if (matches.length === 0) {
      scrollBody.innerHTML = `
        <div class="qb-no-results">
          <div class="qb-no-results-icon">🔍</div>
          <div class="qb-no-results-title">No symbols found</div>
          <div class="qb-no-results-hint">Try another keyword</div>
        </div>
      `;
      return;
    }

    const status = document.createElement('div');
    status.className = 'qb-icon-search-status';
    status.textContent = `Results (${matches.length})`;
    scrollBody.appendChild(status);

    const grid = document.createElement('div');
    grid.className = 'qb-icon-grid';
    matches.forEach((item) => grid.appendChild(createIconCell(item.emoji, item.name)));
    scrollBody.appendChild(grid);
  }

  // ===================================================
  // VISUAL CLIPS DRAWER (PAGINATED INFINITE SCROLL + CONCURRENCY POOL)
  // ===================================================
  function setupClipsDrawer() {
    const clipSearchInput = document.getElementById('qb-clip-search-input');
    const grid = document.getElementById('qb-clip-grid');

    elBtnToggleClips.addEventListener('click', (e) => {
      e.stopPropagation();
      elIconsPopover.classList.add('hidden');
      elClipsPopover.classList.toggle('hidden');
      if (!elClipsPopover.classList.contains('hidden')) {
        if (window.innerWidth > 768) clipSearchInput.focus();
        clipOffset = 0;
        fetchClips(false);
      }
    }, sig);

    document.getElementById('qb-btn-close-clips').addEventListener('click', () => elClipsPopover.classList.add('hidden'), sig);

    document.querySelectorAll('.qb-clip-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.qb-clip-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        currentClipTag = tab.getAttribute('data-tag') || 'all';
        currentClipType = tab.getAttribute('data-type') || 'gifs';
        clipSearchInput.value = '';
        clipOffset = 0;
        fetchClips(false);
      }, sig);
    });

    clipSearchInput.addEventListener('input', () => {
      clearTimeout(clipSearchDebounceTimer);
      clipSearchDebounceTimer = setTimeout(() => {
        clipOffset = 0;
        fetchClips(false);
      }, 300);
    }, sig);

    if (grid) {
      grid.addEventListener('scroll', () => {
        if (!clipHasMore || isLoadingClips) return;
        if (grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 100) {
          fetchClips(true);
        }
      }, sig);
    }
  }

  async function fetchClips(append = false) {
    if (isLoadingClips && append) return;
    const input = document.getElementById('qb-clip-search-input');
    const query = input ? input.value.trim() : '';

    if (query.startsWith('https://')) {
      try {
        const res = await fetch(`/api/study/qbank-clip-url?u=${encodeURIComponent(query)}`, {
          headers: { 'Authorization': `Bearer ${sessionToken}` }
        });
        const data = await res.json();
        if (data.success && data.token) {
          clipHasMore = false;
          renderClipGrid([{ title: 'Custom Clip', previewToken: data.token, fullToken: data.token }], false);
          return;
        }
      } catch (e) {}
    }

    const grid = document.getElementById('qb-clip-grid');
    if (!append && grid) {
      grid.innerHTML = `
        <div class="qb-clip-spinner">
          <div class="qb-spinner-ring"></div>
          <span>Loading GIFs...</span>
        </div>
      `;
    } else if (append && grid) {
      let loadRow = grid.querySelector('.qb-clip-load-row');
      if (!loadRow) {
        loadRow = document.createElement('div');
        loadRow.className = 'qb-clip-load-row';
        loadRow.textContent = 'Loading more...';
        grid.appendChild(loadRow);
      }
    }

    if (!append && activeClipFetchAbort) {
      try { activeClipFetchAbort.abort(); } catch (e) {}
    }
    activeClipFetchAbort = new AbortController();
    isLoadingClips = true;

    try {
      const tagQuery = (currentClipTag === 'all' || currentClipTag === 'stickers') ? '' : currentClipTag;
      const qParam = query || tagQuery;
      const offsetToFetch = append ? clipOffset : 0;
      const params = new URLSearchParams();
      if (qParam) params.set('q', qParam);
      params.set('type', currentClipType);
      params.set('offset', String(offsetToFetch));

      const res = await fetch(`/api/study/qbank-clips?${params.toString()}`, {
        credentials: 'same-origin',
        headers: { 'Authorization': `Bearer ${sessionToken}` },
        signal: activeClipFetchAbort.signal
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.clips)) {
        clipOffset = typeof data.nextOffset === 'number' ? data.nextOffset : offsetToFetch + data.clips.length;
        clipHasMore = Boolean(data.hasMore);
        renderClipGrid(data.clips, append);
      } else {
        clipHasMore = false;
        if (!append) renderClipGrid([], false);
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      clipHasMore = false;
      if (!append) renderClipGrid([], false);
    } finally {
      isLoadingClips = false;
      const leftover = grid ? grid.querySelector('.qb-clip-load-row') : null;
      if (leftover) leftover.remove();
    }
  }

  function renderClipGrid(list, append = false) {
    const grid = document.getElementById('qb-clip-grid');
    if (!grid) return;
    if (!append) grid.innerHTML = '';
    const existingLoadRow = grid.querySelector('.qb-clip-load-row');
    if (existingLoadRow) existingLoadRow.remove();

    if ((!list || list.length === 0) && !append) {
      grid.innerHTML = '<div class="qb-no-clips-msg">No GIFs found. Try another search.</div>';
      return;
    }

    const pendingTasks = [];
    list.forEach((c) => {
      const previewPath = `/api/study/qbank-clip-stream?c=${encodeURIComponent(c.previewToken)}`;
      const img = document.createElement('img');
      img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
      img.alt = c.title || 'GIF';
      img.className = 'qb-clip-item';
      img.title = c.title || 'GIF';
      img.addEventListener('click', () => {
        const currentBlob = mediaBlobCache.get(previewPath) || '';
        sendOptimisticClip(c.fullToken, currentBlob);
      });
      grid.appendChild(img);
      pendingTasks.push(() => new Promise((resolve) => {
        applySecureMediaSrc(img, previewPath, () => {
          if (!mediaBlobCache.has(previewPath) && img.isConnected) {
            img.classList.add('clip-error');
          }
          resolve();
        });
      }));
    });

    // Concurrency pool (max 6 concurrent fetches so proxy/browser never saturates)
    const CONCURRENCY = 6;
    let cursor = 0;
    async function worker() {
      while (cursor < pendingTasks.length && !ac.signal.aborted) {
        const idx = cursor++;
        await pendingTasks[idx]();
      }
    }
    for (let i = 0; i < Math.min(CONCURRENCY, pendingTasks.length); i++) {
      worker();
    }
  }

  // ===================================================
  // DETAILS DRAWER & COUNTDOWN
  // ===================================================
  async function refreshAlertSyncStatus() {
    const elLink = document.getElementById('qb-drawer-alert-link');
    const elWin = document.getElementById('qb-drawer-alert-window');
    if (!elLink || !elWin) return;
    try {
      const res = await fetch('/api/study/notify-status', {
        credentials: 'same-origin',
        headers: { 'Authorization': `Bearer ${sessionToken}` },
        signal: ac.signal
      });
      const data = await res.json();
      if (!data || !data.success || !data.self) return;
      const s = data.self;
      elLink.textContent = s.linked ? 'Linked' : 'Not linked';
      if (!s.apiReady) {
        elWin.textContent = 'Pending server key';
      } else if (s.windowActive === true) {
        elWin.textContent = 'Active';
      } else if (s.windowActive === false) {
        elWin.textContent = 'Needs DM reply';
      } else {
        elWin.textContent = s.linked ? 'Ready' : '—';
      }
    } catch (e) {}
  }

  function setupDetailsDrawer() {
    elBtnOpenDetails.addEventListener('click', () => {
      updateSharedMediaGallery();
      refreshAlertSyncStatus();
      elDetailsDrawer.classList.remove('hidden');
    }, sig);

    elBtnCloseDetails.addEventListener('click', () => elDetailsDrawer.classList.add('hidden'), sig);
    document.getElementById('qb-sidebar-reset-card').addEventListener('click', () => {
      updateSharedMediaGallery();
      refreshAlertSyncStatus();
      elDetailsDrawer.classList.remove('hidden');
    }, sig);

    const btnGenAlertCode = document.getElementById('qb-btn-generate-alert-code');
    const elCodeBox = document.getElementById('qb-alert-code-box');
    if (btnGenAlertCode) {
      btnGenAlertCode.addEventListener('click', async () => {
        try {
          const res = await fetch('/api/study/notify-link', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${sessionToken}`
            }
          });
          const data = await res.json();
          if (data && data.success && data.code && elCodeBox) {
            elCodeBox.textContent = `DM this code to your linked alert account within 10m: ${data.code}`;
            elCodeBox.classList.remove('hidden');
            showToast('Sync code generated!');
          }
        } catch (e) {
          showToast('Failed to generate sync code.');
        }
      }, sig);
    }

    document.getElementById('qb-btn-force-reset').addEventListener('click', () => {
      if (elClearModal) elClearModal.classList.remove('hidden');
    }, sig);
  }

  function updateSharedMediaGallery() {
    const mediaMessages = messages.filter((m) => m.image || m.gif);
    elDrawerPhotoCount.textContent = mediaMessages.length;
    if (mediaMessages.length === 0) {
      elSharedMediaGrid.innerHTML = '<div class="qb-no-media-text">No attachments shared yet.</div>';
      return;
    }
    elSharedMediaGrid.innerHTML = '';
    mediaMessages.slice(-18).reverse().forEach((m) => {
      const rawKey = m.image || m.gif;
      const img = document.createElement('img');
      img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
      img.className = 'qb-shared-thumb';
      applySecureMediaSrc(img, rawKey);
      img.addEventListener('click', () => openLightbox(rawKey));
      elSharedMediaGrid.appendChild(img);
    });
  }

  function startResetCountdown() {
    if (countdownInterval) clearInterval(countdownInterval);
    function update() {
      if (!nextResetAt) return;
      const diff = Math.max(0, nextResetAt - Date.now());
      const days = Math.floor(diff / 86400000);
      const hours = Math.floor((diff / 3600000) % 24);
      const mins = Math.floor((diff / 60000) % 60);
      const secs = Math.floor((diff / 1000) % 60);
      const text = `${days}d ${hours}h ${mins}m ${secs}s`;
      if (elSidebarResetCountdown) elSidebarResetCountdown.textContent = text;
      if (elDrawerTimeRemaining) elDrawerTimeRemaining.textContent = text;
      if (elDrawerExactResetDate) {
        elDrawerExactResetDate.textContent = new Date(nextResetAt).toLocaleString(undefined, {
          weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
        });
      }
    }
    update();
    countdownInterval = setInterval(update, 1000);
  }

  // ===================================================
  // PROFILE MODAL
  // ===================================================
  function setupProfileModal() {
    let selectedAvatar = currentUser.avatar || DEFAULT_AVATAR;
    const presetsGrid = document.getElementById('qb-avatar-presets-grid');
    const previewImg = document.getElementById('qb-profile-avatar-preview');

    const makePresetSvg = (bg, fg) =>
      `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 150"><rect width="150" height="150" rx="75" fill="${bg}"/><circle cx="75" cy="56" r="26" fill="${fg}"/><path d="M75 93c-29 0-52 18-54 44 14 10 32 16 54 16s40-6 54-16c-2-26-25-44-54-44z" fill="${fg}"/></svg>`)}`;

    const presetAvatars = [
      DEFAULT_AVATAR,
      makePresetSvg('#3b2063', '#c4b5fd'),
      makePresetSvg('#1e3a8a', '#93c5fd'),
      makePresetSvg('#701a45', '#f9a8d4')
    ];

    const renderPresets = () => {
      if (!presetsGrid) return;
      presetsGrid.innerHTML = '';
      presetAvatars.forEach((src) => {
        const img = document.createElement('img');
        img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
        img.className = `qb-preset-option${selectedAvatar === src ? ' selected' : ''}`;
        img.alt = 'Avatar option';
        applySecureMediaSrc(img, src);
        img.addEventListener('click', () => {
          selectedAvatar = src;
          if (previewImg) applySecureMediaSrc(previewImg, src);
          renderPresets();
        });
        presetsGrid.appendChild(img);
      });
    };

    const openModal = () => {
      selectedAvatar = currentUser.avatar || DEFAULT_AVATAR;
      elProfileName.value = currentUser.name || '';
      elProfileUsername.value = currentUser.username || '';
      elProfileBio.value = currentUser.bio || '';
      if (previewImg) applySecureMediaSrc(previewImg, selectedAvatar);
      renderPresets();
      elProfileModal.classList.remove('hidden');
    };

    document.getElementById('qb-btn-edit-profile').addEventListener('click', openModal, sig);
    document.getElementById('qb-sidebar-user-info').addEventListener('click', openModal, sig);
    document.getElementById('qb-btn-close-profile').addEventListener('click', () => elProfileModal.classList.add('hidden'), sig);
    document.getElementById('qb-btn-cancel-profile').addEventListener('click', () => elProfileModal.classList.add('hidden'), sig);

    document.getElementById('qb-btn-save-profile').addEventListener('click', async () => {
      const name = elProfileName.value.trim();
      const username = elProfileUsername.value.trim().toLowerCase();
      const bio = elProfileBio.value.trim();
      if (!name) return;

      try {
        const res = await fetch('/api/study/qbank-prefs', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${sessionToken}`
          },
          body: JSON.stringify({ name, username, bio, avatar: selectedAvatar })
        });
        const data = await res.json();
        if (data.success) {
          currentUser = data.user;
          renderUserProfiles();
          elProfileModal.classList.add('hidden');
          showToast('Profile updated!');
        }
      } catch (e) {
        showToast('Failed to update profile.');
      }
    }, sig);
  }

  // ===================================================
  // UTILITIES
  // ===================================================
  function showToast(msg) {
    const container = document.getElementById('qb-toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'qb-toast';
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 2600);
  }

  function insertTextAtCursor(input, text) {
    const start = input.selectionStart || 0;
    const end = input.selectionEnd || 0;
    input.value = input.value.substring(0, start) + text + input.value.substring(end);
    input.selectionStart = input.selectionEnd = start + text.length;
    input.focus();
  }

  function formatTime(timestamp) {
    return new Date(timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function formatMessageDate(timestamp) {
    const d = new Date(timestamp);
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return `${days[d.getDay()]} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatMessageText(text) {
    return escapeHtml(text).replace(/\n/g, '<br>');
  }
})(__BOOT__);
