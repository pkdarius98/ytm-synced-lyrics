'use strict';

const LRCLIB_BASE = 'https://lrclib.net/api';
const YTM_INNERTUBE_BASE = 'https://music.youtube.com/youtubei/v1';
const CACHE_PREFIX = 'lyrics_cache_v2::';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

const LRCLIB_HEADERS = {
  'Lrclib-Client': 'YTM-Synced-Lyrics/1.1.0'
};

function makeCacheKey({ videoId, title, artist, duration }) {
  if (videoId) {
    return `${CACHE_PREFIX}vid::${videoId}`;
  }
  const normTitle = (title || '').toLowerCase().trim();
  const normArtist = (artist || '').toLowerCase().trim();
  const durBucket = duration ? Math.round(duration / 5) * 5 : 0;
  return `${CACHE_PREFIX}${normArtist}::${normTitle}::${durBucket}`;
}

async function getCachedLyrics(key) {
  try {
    const data = await chrome.storage.local.get(key);
    const entry = data[key];
    if (!entry) return null;
    if (Date.now() - entry.cachedAt > CACHE_TTL_MS) {
      await chrome.storage.local.remove(key);
      return null;
    }
    return entry.payload;
  } catch {
    return null;
  }
}

async function setCachedLyrics(key, payload) {
  try {
    await chrome.storage.local.set({
      [key]: {
        cachedAt: Date.now(),
        payload
      }
    });

    const all = await chrome.storage.local.get(null);
    const cacheEntries = Object.entries(all)
      .filter(([k]) => k.startsWith(CACHE_PREFIX))
      .sort((a, b) => (a[1]?.cachedAt || 0) - (b[1]?.cachedAt || 0));

    if (cacheEntries.length > MAX_CACHE_ENTRIES) {
      const toRemove = cacheEntries
        .slice(0, cacheEntries.length - MAX_CACHE_ENTRIES)
        .map(([k]) => k);
      await chrome.storage.local.remove(toRemove);
    }
  } catch {
    // Ignore storage quota errors
  }
}

async function fetchJson(url, headers = LRCLIB_HEADERS) {
  const res = await fetch(url, { headers });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

// ---------- YouTube Music InnerTube (Native Timed Lyrics) ----------
function findFirstKey(obj, targetKey, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 20) return null;
  if (Object.prototype.hasOwnProperty.call(obj, targetKey)) {
    return obj[targetKey];
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = findFirstKey(item, targetKey, depth + 1);
      if (found !== null) return found;
    }
  } else {
    for (const val of Object.values(obj)) {
      const found = findFirstKey(val, targetKey, depth + 1);
      if (found !== null) return found;
    }
  }
  return null;
}

function findLyricsBrowseId(nextData) {
  const tabs = findFirstKey(nextData, 'tabs');
  if (!Array.isArray(tabs)) return null;

  for (const tab of tabs) {
    const renderer = tab?.tabRenderer;
    const browseId = renderer?.endpoint?.browseEndpoint?.browseId;
    if (typeof browseId === 'string' && browseId.startsWith('MPLYt')) {
      return browseId;
    }
  }
  return null;
}

function msToLrcTag(ms) {
  const totalSec = Math.max(0, ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const hundredths = Math.floor((totalSec - Math.floor(totalSec)) * 100);
  return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}]`;
}

async function fetchYtmNativeLyrics({ videoId, apiKey, visitorData, hl, gl, title, artist, duration }) {
  if (!videoId || !apiKey) return null;

  try {
    const nextRes = await fetch(`${YTM_INNERTUBE_BASE}/next?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: '1.20241120.01.00',
            hl: hl || 'vi',
            gl: gl || 'VN',
            ...(visitorData ? { visitorData } : {})
          }
        },
        videoId
      })
    });

    if (!nextRes.ok) return null;
    const nextData = await nextRes.json();
    const browseId = findLyricsBrowseId(nextData);
    if (!browseId) return null;

    const browseRes = await fetch(`${YTM_INNERTUBE_BASE}/browse?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'ANDROID_MUSIC',
            clientVersion: '7.27.52',
            androidSdkVersion: 34,
            hl: hl || 'vi',
            gl: gl || 'VN',
            ...(visitorData ? { visitorData } : {})
          }
        },
        browseId
      })
    });

    if (!browseRes.ok) return null;
    const browseData = await browseRes.json();

    const timedLyricsData = findFirstKey(browseData, 'timedLyricsData');
    if (Array.isArray(timedLyricsData) && timedLyricsData.length > 0) {
      const lrcLines = [];
      for (const item of timedLyricsData) {
        const startMs = parseInt(item?.cueRange?.startTimeMilliseconds, 10);
        if (!Number.isFinite(startMs)) continue;
        const text = (item.lyricLine || '').trim();
        lrcLines.push(`${msToLrcTag(startMs)}${text}`);
      }

      if (lrcLines.length > 0) {
        return {
          trackName: title,
          artistName: artist,
          duration,
          syncedLyrics: lrcLines.join('\n'),
          plainLyrics: timedLyricsData.map((i) => i.lyricLine || '').join('\n'),
          instrumental: false,
          source: 'ytm'
        };
      }
    }

    // Check if YTM has plain lyrics as fallback
    const shelf = findFirstKey(browseData, 'musicDescriptionShelfRenderer');
    const plainText = shelf?.description?.runs?.map((r) => r.text).join('') || '';
    if (plainText.trim()) {
      return {
        trackName: title,
        artistName: artist,
        duration,
        syncedLyrics: '',
        plainLyrics: plainText.trim(),
        instrumental: false,
        source: 'ytm'
      };
    }

    return null;
  } catch {
    return null;
  }
}

// ---------- LRCLIB Fallback ----------
function pickBestSearchResult(results, targetDuration) {
  if (!Array.isArray(results) || results.length === 0) return null;

  const scored = results
    .filter((item) => item && (item.syncedLyrics || item.plainLyrics || item.instrumental))
    .map((item) => {
      let score = 0;
      if (item.syncedLyrics) score += 1000;
      else if (item.instrumental) score += 500;
      else if (item.plainLyrics) score += 100;

      if (targetDuration && item.duration) {
        const diff = Math.abs(item.duration - targetDuration);
        if (diff <= 3) score += 300;
        else if (diff <= 10) score += 200;
        else if (diff <= 20) score += 50;
        else score -= Math.min(200, diff);
      }

      return { item, score };
    })
    .sort((a, b) => b.score - a.score);

  return scored.length > 0 ? scored[0].item : null;
}

async function fetchFromLrclib({ title, artist, album, duration }) {
  let bestMatch = null;

  try {
    const params = new URLSearchParams({
      track_name: title,
      artist_name: artist || ''
    });
    if (album) params.set('album_name', album);
    if (duration && duration > 0) params.set('duration', String(Math.round(duration)));

    const exact = await fetchJson(`${LRCLIB_BASE}/get?${params.toString()}`);
    if (exact && (exact.syncedLyrics || exact.plainLyrics || exact.instrumental)) {
      bestMatch = exact;
    }
  } catch {
    // Continue
  }

  if (!bestMatch || !bestMatch.syncedLyrics) {
    try {
      const params = new URLSearchParams({ track_name: title });
      if (artist) params.set('artist_name', artist);
      const results = await fetchJson(`${LRCLIB_BASE}/search?${params.toString()}`);
      const candidate = pickBestSearchResult(results, duration);
      if (candidate && (candidate.syncedLyrics || !bestMatch)) {
        bestMatch = candidate;
      }
    } catch {
      // Continue
    }
  }

  if (!bestMatch || !bestMatch.syncedLyrics) {
    try {
      const q = [title, artist].filter(Boolean).join(' ');
      const params = new URLSearchParams({ q });
      const results = await fetchJson(`${LRCLIB_BASE}/search?${params.toString()}`);
      const candidate = pickBestSearchResult(results, duration);
      if (candidate && (candidate.syncedLyrics || !bestMatch)) {
        bestMatch = candidate;
      }
    } catch {
      // Ignore
    }
  }

  if (bestMatch) {
    bestMatch.source = 'lrclib';
  }
  return bestMatch;
}

async function handleFetchLyrics(msg) {
  const { title, artist, album, duration, videoId, apiKey, visitorData, hl, gl } = msg;
  if (!title && !videoId) {
    return { ok: false, error: 'Missing track info' };
  }

  const cacheKey = makeCacheKey({ videoId, title, artist, duration });
  const cached = await getCachedLyrics(cacheKey);
  if (cached) {
    return { ok: true, track: cached, fromCache: true };
  }

  // 1. Try YouTube Music native timed lyrics first
  const ytmTrack = await fetchYtmNativeLyrics({
    videoId,
    apiKey,
    visitorData,
    hl,
    gl,
    title,
    artist,
    duration
  });

  if (ytmTrack && ytmTrack.syncedLyrics) {
    await setCachedLyrics(cacheKey, ytmTrack);
    return { ok: true, track: ytmTrack, fromCache: false };
  }

  // 2. Fallback to LRCLIB (especially if YTM only had plain lyrics or none)
  const lrcTrack = title ? await fetchFromLrclib({ title, artist, album, duration }) : null;
  const finalTrack =
    lrcTrack && lrcTrack.syncedLyrics
      ? lrcTrack
      : ytmTrack || lrcTrack;

  if (!finalTrack) {
    return { ok: false, error: 'NOT_FOUND' };
  }

  await setCachedLyrics(cacheKey, finalTrack);
  return { ok: true, track: finalTrack, fromCache: false };
}

async function handleSearchLyrics(msg) {
  const query = (msg.query || '').trim();
  if (!query) return { ok: true, results: [] };

  try {
    const params = new URLSearchParams({ q: query });
    const results = await fetchJson(`${LRCLIB_BASE}/search?${params.toString()}`);
    return {
      ok: true,
      results: Array.isArray(results) ? results.slice(0, 15) : []
    };
  } catch (err) {
    return { ok: false, error: err.message || 'Search failed', results: [] };
  }
}

async function handleSaveManualMatch(msg) {
  const { videoId, title, artist, duration, track } = msg;
  if ((!title && !videoId) || !track) return { ok: false };
  const cacheKey = makeCacheKey({ videoId, title, artist, duration });
  await setCachedLyrics(cacheKey, { ...track, source: 'lrclib' });
  return { ok: true };
}

async function handleClearCache() {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith(CACHE_PREFIX) || k.startsWith('lyrics_cache_v1::'));
  if (keys.length > 0) {
    await chrome.storage.local.remove(keys);
  }
  return { ok: true, cleared: keys.length };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;

  const handlers = {
    FETCH_LYRICS: handleFetchLyrics,
    SEARCH_LYRICS: handleSearchLyrics,
    SAVE_MANUAL_MATCH: handleSaveManualMatch,
    CLEAR_CACHE: handleClearCache
  };

  const handler = handlers[message.type];
  if (!handler) return false;

  handler(message)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: err?.message || 'Unknown error' }));

  return true;
});
