(function () {
  'use strict';

  const { parseLRC, findActiveLineIndex } = window.YTMLrcParser;
  const { cleanTitle, cleanArtist, fetchLyrics, searchLyrics, saveManualMatch } = window.YTMLyricsAPI;

  const DEFAULT_SETTINGS = {
    enabled: true,
    fontSize: 18,
    autoScroll: true
  };

  const state = {
    settings: { ...DEFAULT_SETTINGS },
    trackKey: '',
    currentTrack: null, // { title, artist, album, duration }
    lyricsData: null,   // { synced, lines, plainLyrics, instrumental, trackName, artistName, source }
    loading: false,
    error: null,
    activeIndex: -1,
    offsetSec: 0,
    userScrolling: false,
    userScrollTimer: null,
    searchOpen: false,
    searchResults: [],
    searchLoading: false,
    showOriginal: false,
    rafId: null
  };

  let containerEl = null;
  let scrollTargetEl = null;
  let trackCheckTimer = null;
  let lastRenderKey = '';

  // ---------- Settings ----------
  async function loadSettings() {
    try {
      const stored = await chrome.storage.local.get('ytm_lyrics_settings');
      if (stored && stored.ytm_lyrics_settings) {
        state.settings = { ...DEFAULT_SETTINGS, ...stored.ytm_lyrics_settings };
      }
    } catch {
      // Ignore
    }
  }

  // ---------- YouTube Music DOM / Media Helpers ----------
  function getVideoElement() {
    return (
      document.querySelector('video.video-stream.html5-main-video') ||
      document.querySelector('video')
    );
  }

  function parseTimeStr(str) {
    if (!str) return 0;
    const parts = str.trim().split(':').map((n) => parseInt(n, 10));
    if (parts.some(Number.isNaN)) return 0;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
  }

  function getCurrentTrackInfo() {
    const playerBar = document.querySelector('ytmusic-player-bar');
    const titleEl = playerBar?.querySelector('.title.ytmusic-player-bar');
    const bylineEl = playerBar?.querySelector('.byline.ytmusic-player-bar');
    const timeInfoEl = playerBar?.querySelector('.time-info.ytmusic-player-bar');

    let title = titleEl?.textContent?.trim() || '';
    let artist = '';
    let album = '';

    if (bylineEl) {
      const links = Array.from(bylineEl.querySelectorAll('a'));
      if (links.length > 0) {
        artist = links[0].textContent.trim();
        if (links.length > 1) {
          const second = links[1].textContent.trim();
          if (!/views|lượt xem|\d{4}/i.test(second)) {
            album = second;
          }
        }
      } else {
        const parts = bylineEl.textContent.split('•').map((s) => s.trim());
        artist = parts[0] || '';
      }
    }

    const ms = navigator.mediaSession?.metadata;
    if (!title && ms?.title) title = ms.title;
    if (!artist && ms?.artist) artist = ms.artist;
    if (!album && ms?.album) album = ms.album;

    const video = getVideoElement();
    let duration = video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (!duration && timeInfoEl) {
      const match = timeInfoEl.textContent.match(/\/\s*([\d:]+)/);
      if (match) duration = parseTimeStr(match[1]);
    }

    if (!title) return null;
    return { title, artist, album, duration };
  }

  function findNativeLyricsTarget() {
    // Primary: <yt-formatted-string class="non-expandable description style-scope ytmusic-description-shelf-renderer" split-lines="">
    const descEl = document.querySelector(
      'ytmusic-player-page ytmusic-description-shelf-renderer yt-formatted-string.non-expandable.description'
    );
    if (descEl) {
      const shelf = descEl.closest('ytmusic-description-shelf-renderer');
      if (shelf) {
        return { host: shelf, nativeDesc: descEl, mode: 'shelf' };
      }
    }

    // Fallback: when YTM Lyrics tab says "Lyrics not available" (no description-shelf-renderer)
    const lyricsTab = document.querySelector(
      'ytmusic-player-page ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"]'
    );
    if (lyricsTab) {
      const contents = lyricsTab.querySelector('#contents') || lyricsTab;
      return { host: contents, nativeDesc: null, mode: 'empty-tab' };
    }

    return null;
  }

  // ---------- Lyrics Fetching ----------
  async function loadLyricsForCurrentTrack(force = false) {
    const info = getCurrentTrackInfo();
    if (!info) return;

    const newKey = `${info.artist}::${info.title}`;
    if (!force && newKey === state.trackKey) return;

    state.trackKey = newKey;
    state.currentTrack = info;
    state.lyricsData = null;
    state.error = null;
    state.activeIndex = -1;
    state.offsetSec = 0;
    state.loading = true;
    state.searchOpen = false;
    state.userScrolling = false;
    state.showOriginal = false;
    lastRenderKey = '';
    renderIntoNativeTab();

    try {
      const res = await fetchLyrics(info);
      if (state.trackKey !== newKey) return;

      state.loading = false;
      if (res && res.ok && res.track) {
        applyTrackLyrics(res.track);
      } else {
        state.error =
          res?.error === 'NOT_FOUND'
            ? 'Không tìm thấy lời bài hát đồng bộ.'
            : 'Không thể tải lời bài hát.';
      }
    } catch {
      if (state.trackKey !== newKey) return;
      state.loading = false;
      state.error = 'Lỗi kết nối khi tải lời bài hát.';
    }

    lastRenderKey = '';
    renderIntoNativeTab();
  }

  function applyTrackLyrics(track) {
    const source = track.source || 'lrclib';
    if (track.syncedLyrics) {
      const parsed = parseLRC(track.syncedLyrics);
      state.lyricsData = {
        synced: parsed.lines.length > 0,
        lines: parsed.lines,
        plainLyrics: track.plainLyrics || '',
        instrumental: Boolean(track.instrumental),
        trackName: track.trackName || state.currentTrack?.title || '',
        artistName: track.artistName || state.currentTrack?.artist || '',
        source
      };
    } else if (track.instrumental) {
      state.lyricsData = {
        synced: false,
        lines: [],
        plainLyrics: '',
        instrumental: true,
        trackName: track.trackName || state.currentTrack?.title || '',
        artistName: track.artistName || state.currentTrack?.artist || '',
        source
      };
    } else if (track.plainLyrics) {
      state.lyricsData = {
        synced: false,
        lines: [],
        plainLyrics: track.plainLyrics,
        instrumental: false,
        trackName: track.trackName || state.currentTrack?.title || '',
        artistName: track.artistName || state.currentTrack?.artist || '',
        source
      };
    } else {
      state.lyricsData = null;
      state.error = 'Bài hát này chưa có lời.';
    }
  }

  // ---------- Sync Loop ----------
  function updateActiveLine() {
    if (
      !state.settings.enabled ||
      state.showOriginal ||
      !state.lyricsData?.synced ||
      !state.lyricsData.lines.length ||
      !containerEl ||
      !document.contains(containerEl)
    ) {
      return;
    }

    const video = getVideoElement();
    if (!video) return;

    const currentTime = video.currentTime + state.offsetSec;
    const newIndex = findActiveLineIndex(state.lyricsData.lines, currentTime);

    if (newIndex !== state.activeIndex) {
      state.activeIndex = newIndex;
      highlightActiveLine(newIndex);
    }
  }

  function startSyncLoop() {
    if (state.rafId) return;
    const tick = () => {
      updateActiveLine();
      state.rafId = requestAnimationFrame(tick);
    };
    state.rafId = requestAnimationFrame(tick);
  }

  function highlightActiveLine(activeIdx) {
    if (!containerEl) return;
    const lineEls = containerEl.querySelectorAll('.ytm-sl-line');
    lineEls.forEach((el, idx) => {
      el.classList.toggle('is-active', idx === activeIdx);
      el.classList.toggle('is-past', activeIdx >= 0 && idx < activeIdx);
    });

    if (state.settings.autoScroll && !state.userScrolling && activeIdx >= 0 && lineEls[activeIdx]) {
      lineEls[activeIdx].scrollIntoView({
        behavior: 'smooth',
        block: 'center'
      });
    }
  }

  // ---------- Native Tab Injection & Rendering ----------
  function attachScrollListener(host) {
    const tabRenderer = host.closest('ytmusic-tab-renderer') || host.parentElement;
    if (!tabRenderer || tabRenderer === scrollTargetEl) return;

    scrollTargetEl = tabRenderer;
    const pauseAutoScroll = () => {
      if (!state.lyricsData?.synced || state.showOriginal) return;
      state.userScrolling = true;
      updateResumeSyncBtn();
      clearTimeout(state.userScrollTimer);
      state.userScrollTimer = setTimeout(() => {
        state.userScrolling = false;
        updateResumeSyncBtn();
      }, 5000);
    };

    tabRenderer.addEventListener('wheel', pauseAutoScroll, { passive: true });
    tabRenderer.addEventListener('touchstart', pauseAutoScroll, { passive: true });
  }

  function ensureNativeContainer(target) {
    const { host, nativeDesc } = target;

    if (!containerEl || !document.contains(containerEl)) {
      containerEl = document.createElement('div');
      containerEl.id = 'ytm-sl-native-container';
      containerEl.addEventListener('click', handleContainerClick);
      containerEl.addEventListener('submit', handleSearchSubmit);
    }

    if (containerEl.parentElement !== host) {
      if (nativeDesc && nativeDesc.parentElement === host) {
        host.insertBefore(containerEl, nativeDesc);
      } else {
        host.prepend(containerEl);
      }
    }

    // Hide/show native static <yt-formatted-string>
    if (nativeDesc) {
      const shouldHideNative =
        state.settings.enabled &&
        !state.showOriginal &&
        (state.loading || Boolean(state.lyricsData?.synced));

      nativeDesc.style.display = shouldHideNative ? 'none' : '';
    }

    attachScrollListener(host);
    return containerEl;
  }

  function handleContainerClick(e) {
    const target = e.target.closest('[data-action]');
    if (!target) return;

    const action = target.dataset.action;

    if (action === 'toggle-original') {
      state.showOriginal = !state.showOriginal;
      lastRenderKey = '';
      renderIntoNativeTab();
      return;
    }

    if (action === 'toggle-search') {
      state.searchOpen = !state.searchOpen;
      lastRenderKey = '';
      if (state.searchOpen && state.searchResults.length === 0 && state.currentTrack) {
        const defaultQuery = `${cleanTitle(state.currentTrack.title)} ${cleanArtist(state.currentTrack.artist)}`.trim();
        runManualSearch(defaultQuery);
      } else {
        renderIntoNativeTab();
      }
      return;
    }

    if (action === 'offset-minus') {
      state.offsetSec = Math.round((state.offsetSec - 0.2) * 10) / 10;
      updateOffsetBadge();
      updateActiveLine();
      return;
    }

    if (action === 'offset-plus') {
      state.offsetSec = Math.round((state.offsetSec + 0.2) * 10) / 10;
      updateOffsetBadge();
      updateActiveLine();
      return;
    }

    if (action === 'offset-reset') {
      state.offsetSec = 0;
      updateOffsetBadge();
      updateActiveLine();
      return;
    }

    if (action === 'seek-line') {
      const time = parseFloat(target.dataset.time);
      const video = getVideoElement();
      if (video && Number.isFinite(time)) {
        video.currentTime = Math.max(0, time - state.offsetSec);
        state.userScrolling = false;
        updateResumeSyncBtn();
        updateActiveLine();
      }
      return;
    }

    if (action === 'resume-sync') {
      state.userScrolling = false;
      updateResumeSyncBtn();
      highlightActiveLine(state.activeIndex);
      return;
    }

    if (action === 'retry') {
      loadLyricsForCurrentTrack(true);
      return;
    }

    if (action === 'pick-result') {
      const idx = parseInt(target.dataset.index, 10);
      const chosen = state.searchResults[idx];
      if (chosen) {
        state.searchOpen = false;
        state.showOriginal = false;
        state.error = null;
        state.activeIndex = -1;
        state.offsetSec = 0;
        applyTrackLyrics(chosen);
        if (state.currentTrack) {
          saveManualMatch({
            ...state.currentTrack,
            track: chosen
          }).catch(() => {});
        }
        lastRenderKey = '';
        renderIntoNativeTab();
      }
    }
  }

  async function handleSearchSubmit(e) {
    if (!e.target.matches('.ytm-sl-search-form')) return;
    e.preventDefault();
    const input = e.target.querySelector('.ytm-sl-search-input');
    const query = input?.value?.trim();
    if (query) {
      await runManualSearch(query);
    }
  }

  async function runManualSearch(query) {
    state.searchLoading = true;
    lastRenderKey = '';
    renderIntoNativeTab();
    try {
      const res = await searchLyrics(query);
      state.searchResults = res?.ok ? res.results || [] : [];
    } catch {
      state.searchResults = [];
    }
    state.searchLoading = false;
    lastRenderKey = '';
    renderIntoNativeTab();
  }

  function updateOffsetBadge() {
    if (!containerEl) return;
    const badge = containerEl.querySelector('[data-action="offset-reset"]');
    if (badge) {
      const sign = state.offsetSec > 0 ? '+' : '';
      badge.textContent = `${sign}${state.offsetSec.toFixed(1)}s`;
    }
  }

  function updateResumeSyncBtn() {
    if (!containerEl) return;
    const btn = containerEl.querySelector('.ytm-sl-resume-btn');
    if (btn) {
      btn.classList.toggle('is-visible', state.userScrolling && Boolean(state.lyricsData?.synced));
    }
  }

  function escapeHtml(str) {
    return (str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatDuration(sec) {
    if (!sec || !Number.isFinite(sec)) return '--:--';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function renderIntoNativeTab() {
    const target = findNativeLyricsTarget();
    if (!target) return;

    if (!state.settings.enabled) {
      if (target.nativeDesc) target.nativeDesc.style.display = '';
      if (containerEl && containerEl.parentElement) containerEl.remove();
      return;
    }

    // If YTM has its own empty message and we neither are loading nor have synced lyrics, don't clutter empty tab
    if (target.mode === 'empty-tab' && !state.loading && !state.lyricsData?.synced && !state.searchOpen) {
      if (containerEl && containerEl.parentElement) containerEl.remove();
      return;
    }

    const container = ensureNativeContainer(target);
    container.style.setProperty('--ytm-sl-font-size', `${state.settings.fontSize}px`);

    const renderKey = [
      state.trackKey,
      state.loading,
      state.error,
      state.searchOpen,
      state.searchLoading,
      state.searchResults.length,
      state.showOriginal,
      state.lyricsData?.synced,
      state.lyricsData?.source,
      state.lyricsData?.lines?.length,
      Boolean(target.nativeDesc)
    ].join('|');

    if (renderKey === lastRenderKey && container.innerHTML) {
      return;
    }
    lastRenderKey = renderKey;

    let badgeHtml = '';
    if (state.lyricsData?.synced) {
      const label = state.lyricsData.source === 'ytm' ? 'YTM Synced' : 'LRCLIB';
      badgeHtml = `<span class="ytm-sl-badge is-synced">${label}</span>`;
    } else if (state.lyricsData?.plainLyrics) {
      badgeHtml = '<span class="ytm-sl-badge">Lời tĩnh</span>';
    }

    const sign = state.offsetSec > 0 ? '+' : '';
    const offsetLabel = `${sign}${state.offsetSec.toFixed(1)}s`;

    let bodyHtml = '';

    if (state.showOriginal) {
      bodyHtml = '';
    } else if (state.searchOpen) {
      const defaultQuery = state.currentTrack
        ? `${cleanTitle(state.currentTrack.title)} ${cleanArtist(state.currentTrack.artist)}`.trim()
        : '';
      bodyHtml = `
        <div class="ytm-sl-search-wrap">
          <form class="ytm-sl-search-form">
            <input
              type="text"
              class="ytm-sl-search-input"
              value="${escapeHtml(defaultQuery)}"
              placeholder="Tìm tên bài hát, ca sĩ trên LRCLIB..."
            />
            <button type="submit" class="ytm-sl-btn-primary">Tìm</button>
          </form>
          <div class="ytm-sl-search-results">
            ${
              state.searchLoading
                ? '<div class="ytm-sl-status">Đang tìm kiếm trên LRCLIB...</div>'
                : state.searchResults.length === 0
                  ? '<div class="ytm-sl-status">Không có kết quả nào.</div>'
                  : state.searchResults
                      .map(
                        (item, i) => `
                      <button type="button" class="ytm-sl-result-item" data-action="pick-result" data-index="${i}">
                        <div class="ytm-sl-result-main">
                          <span class="ytm-sl-result-title">${escapeHtml(item.trackName)}</span>
                          <span class="ytm-sl-result-artist">${escapeHtml(item.artistName)}</span>
                        </div>
                        <div class="ytm-sl-result-meta">
                          <span class="ytm-sl-badge ${item.syncedLyrics ? 'is-synced' : ''}">
                            ${item.syncedLyrics ? 'Synced' : item.instrumental ? 'Inst' : 'Plain'}
                          </span>
                          <span>${formatDuration(item.duration)}</span>
                        </div>
                      </button>
                    `
                      )
                      .join('')
            }
          </div>
        </div>
      `;
    } else if (state.loading) {
      bodyHtml = '<div class="ytm-sl-status"><span class="ytm-sl-spinner"></span>Đang đồng bộ lời bài hát...</div>';
    } else if (state.lyricsData?.synced) {
      bodyHtml = `
        <div class="ytm-sl-lines">
          ${state.lyricsData.lines
            .map((line, idx) => {
              const activeCls = idx === state.activeIndex ? 'is-active' : idx < state.activeIndex ? 'is-past' : '';
              const text = line.text ? escapeHtml(line.text) : '♪ • • • ♪';
              const emptyCls = line.text ? '' : 'is-interlude';
              return `<button type="button" class="ytm-sl-line ${activeCls} ${emptyCls}" data-action="seek-line" data-time="${line.time}">${text}</button>`;
            })
            .join('')}
        </div>
      `;
    } else if (!target.nativeDesc && state.error) {
      bodyHtml = `
        <div class="ytm-sl-status">
          <p>${escapeHtml(state.error)}</p>
          <div class="ytm-sl-status-actions">
            <button type="button" class="ytm-sl-btn" data-action="retry">Thử lại</button>
            <button type="button" class="ytm-sl-btn-primary" data-action="toggle-search">Tìm thủ công</button>
          </div>
        </div>
      `;
    }

    container.innerHTML = `
      <div class="ytm-sl-toolbar">
        <div class="ytm-sl-toolbar-left">
          ${badgeHtml}
          ${
            state.lyricsData?.synced && !state.showOriginal
              ? `
            <div class="ytm-sl-offset" title="Chỉnh độ trễ đồng bộ">
              <button type="button" class="ytm-sl-icon-btn" data-action="offset-minus" title="Sớm hơn 0.2s">−</button>
              <button type="button" class="ytm-sl-offset-val" data-action="offset-reset" title="Đặt lại 0.0s">${offsetLabel}</button>
              <button type="button" class="ytm-sl-icon-btn" data-action="offset-plus" title="Trễ hơn 0.2s">+</button>
            </div>
          `
              : ''
          }
        </div>
        <div class="ytm-sl-toolbar-right">
          ${
            target.nativeDesc
              ? `<button type="button" class="ytm-sl-pill-btn ${state.showOriginal ? 'is-active' : ''}" data-action="toggle-original">${
                  state.showOriginal ? 'Bật Sync' : 'Lời gốc'
                }</button>`
              : ''
          }
          <button type="button" class="ytm-sl-icon-btn ${state.searchOpen ? 'is-active' : ''}" data-action="toggle-search" title="Tìm bản lyric khác trên LRCLIB">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
              <path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/>
            </svg>
          </button>
        </div>
      </div>
      ${bodyHtml}
      <button type="button" class="ytm-sl-resume-btn" data-action="resume-sync">↓ Đồng bộ lại</button>
    `;

    if (state.lyricsData?.synced && !state.showOriginal && state.activeIndex >= 0) {
      highlightActiveLine(state.activeIndex);
    }
  }

  // ---------- Observers & Initialization ----------
  function scheduleCheck() {
    clearTimeout(trackCheckTimer);
    trackCheckTimer = setTimeout(() => {
      loadLyricsForCurrentTrack(false);
      renderIntoNativeTab();
    }, 250);
  }

  function observePlayer() {
    const observer = new MutationObserver(() => {
      const info = getCurrentTrackInfo();
      if (info && `${info.artist}::${info.title}` !== state.trackKey) {
        scheduleCheck();
        return;
      }

      // Re-attach if YouTube Music rendered/switched into the Lyrics tab
      const target = findNativeLyricsTarget();
      if (target && (!containerEl || !document.contains(containerEl))) {
        renderIntoNativeTab();
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });

    window.addEventListener('yt-navigate-finish', scheduleCheck);

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.ytm_lyrics_settings) {
        state.settings = { ...DEFAULT_SETTINGS, ...changes.ytm_lyrics_settings.newValue };
        lastRenderKey = '';
        renderIntoNativeTab();
      }
    });
  }

  async function init() {
    await loadSettings();
    observePlayer();
    startSyncLoop();
    scheduleCheck();
  }

  init();
})();
