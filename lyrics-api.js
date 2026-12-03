(function (root) {
  'use strict';

  const TITLE_NOISE_PATTERNS = [
    /\s*[\(\[](official\s*(music\s*)?(video|audio|lyric\s*video|visualizer|mv)|lyric\s*video|lyrics?|audio|mv|hd|4k|hq|remastered(\s*\d{4})?|explicit|clean)[\)\]]/gi,
    /\s*[\(\[](feat\.?|ft\.?|with)\s+[^\)\]]+[\)\]]/gi,
    /\s*[-–|]\s*(official\s*(music\s*)?(video|audio)|lyrics?|mv)$/gi
  ];

  const ARTIST_NOISE_PATTERNS = [
    /\s*-\s*Topic$/i,
    /\s*VEVO$/i,
    /\s*Official$/i
  ];

  function cleanTitle(rawTitle) {
    let title = (rawTitle || '').trim();
    for (const re of TITLE_NOISE_PATTERNS) {
      title = title.replace(re, '');
    }
    return title.replace(/\s{2,}/g, ' ').trim();
  }

  function cleanArtist(rawArtist) {
    let artist = (rawArtist || '').trim();
    for (const re of ARTIST_NOISE_PATTERNS) {
      artist = artist.replace(re, '');
    }
    artist = artist.split(/\s*(?:,|feat\.?|ft\.?|&|x)\s*/i)[0].trim();
    return artist.replace(/\s{2,}/g, ' ').trim();
  }

  function getPageContext() {
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve({});
        }
      }, 100);

      const onResponse = (e) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        window.removeEventListener('ytm-sl-context-response', onResponse);
        resolve(e.detail || {});
      };

      window.addEventListener('ytm-sl-context-response', onResponse, { once: true });
      window.dispatchEvent(new CustomEvent('ytm-sl-request-context'));
    });
  }

  function sendMessage(payload) {
    return new Promise((resolve, reject) => {
      if (!chrome?.runtime?.sendMessage) {
        reject(new Error('Extension runtime unavailable'));
        return;
      }
      chrome.runtime.sendMessage(payload, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(response);
      });
    });
  }

  async function fetchLyrics({ title, artist, album, duration }) {
    const cleanedTitle = cleanTitle(title);
    const cleanedArtist = cleanArtist(artist);
    const pageCtx = await getPageContext();

    return sendMessage({
      type: 'FETCH_LYRICS',
      title: cleanedTitle || title,
      artist: cleanedArtist || artist,
      album: (album || '').trim(),
      duration: Number.isFinite(duration) ? duration : 0,
      videoId: pageCtx.videoId || '',
      apiKey: pageCtx.apiKey || '',
      visitorData: pageCtx.visitorData || '',
      hl: pageCtx.hl || 'vi',
      gl: pageCtx.gl || 'VN'
    });
  }

  async function searchLyrics(query) {
    return sendMessage({
      type: 'SEARCH_LYRICS',
      query
    });
  }

  async function saveManualMatch({ title, artist, duration, track }) {
    const cleanedTitle = cleanTitle(title);
    const cleanedArtist = cleanArtist(artist);
    const pageCtx = await getPageContext();

    return sendMessage({
      type: 'SAVE_MANUAL_MATCH',
      title: cleanedTitle || title,
      artist: cleanedArtist || artist,
      duration: Number.isFinite(duration) ? duration : 0,
      videoId: pageCtx.videoId || '',
      track
    });
  }

  root.YTMLyricsAPI = {
    cleanTitle,
    cleanArtist,
    fetchLyrics,
    searchLyrics,
    saveManualMatch
  };
})(window);
