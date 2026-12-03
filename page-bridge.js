(function () {
  'use strict';

  function readPageContext() {
    let apiKey = '';
    let visitorData = '';
    let hl = 'vi';
    let gl = 'VN';
    let videoId = '';

    try {
      if (window.ytcfg && typeof window.ytcfg.get === 'function') {
        apiKey = window.ytcfg.get('INNERTUBE_API_KEY') || '';
        visitorData = window.ytcfg.get('VISITOR_DATA') || '';
        hl = window.ytcfg.get('HL') || hl;
        gl = window.ytcfg.get('GL') || gl;
      }
    } catch {
      // Ignore
    }

    try {
      const playerBar = document.querySelector('ytmusic-player-bar');
      const playerApi = playerBar && typeof playerBar.getPlayerApi === 'function'
        ? playerBar.getPlayerApi()
        : document.getElementById('movie_player');

      if (playerApi && typeof playerApi.getVideoData === 'function') {
        const data = playerApi.getVideoData();
        if (data && data.video_id) {
          videoId = data.video_id;
        }
      }
    } catch {
      // Ignore
    }

    if (!videoId) {
      try {
        videoId = new URLSearchParams(window.location.search).get('v') || '';
      } catch {
        // Ignore
      }
    }

    return { apiKey, visitorData, hl, gl, videoId };
  }

  window.addEventListener('ytm-sl-request-context', () => {
    const ctx = readPageContext();
    window.dispatchEvent(new CustomEvent('ytm-sl-context-response', { detail: ctx }));
  });
})();
