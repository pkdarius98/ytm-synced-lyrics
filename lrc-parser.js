(function (root) {
  'use strict';

  const TIMESTAMP_RE = /\[(\d{1,2}:)?(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const OFFSET_RE = /^\[offset:\s*([+-]?\d+)\s*\]$/i;

  /**
   * Parse LRC-formatted text into sorted timestamped lines.
   * @param {string} lrcText
   * @returns {{ lines: Array<{ time: number, text: string }>, offsetMs: number }}
   */
  function parseLRC(lrcText) {
    if (!lrcText || typeof lrcText !== 'string') {
      return { lines: [], offsetMs: 0 };
    }

    let offsetMs = 0;
    const rawLines = lrcText.split(/\r?\n/);
    const parsed = [];

    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;

      const offsetMatch = trimmed.match(OFFSET_RE);
      if (offsetMatch) {
        offsetMs = parseInt(offsetMatch[1], 10) || 0;
        continue;
      }

      TIMESTAMP_RE.lastIndex = 0;
      const timestamps = [];
      let match;
      let lastIndex = 0;

      while ((match = TIMESTAMP_RE.exec(trimmed)) !== null) {
        const hours = match[1] ? parseInt(match[1].replace(':', ''), 10) : 0;
        const minutes = parseInt(match[2], 10);
        const seconds = parseInt(match[3], 10);
        const fracStr = match[4] || '0';
        const frac =
          fracStr.length === 3
            ? parseInt(fracStr, 10) / 1000
            : parseInt(fracStr, 10) / Math.pow(10, fracStr.length);

        const totalSec = hours * 3600 + minutes * 60 + seconds + frac;
        timestamps.push(totalSec);
        lastIndex = TIMESTAMP_RE.lastIndex;
      }

      if (timestamps.length === 0) {
        // Metadata tag like [ti:...], [ar:...], or plain text without timestamp
        continue;
      }

      const text = trimmed.slice(lastIndex).trim();
      for (const time of timestamps) {
        parsed.push({
          time: Math.max(0, time - offsetMs / 1000),
          text
        });
      }
    }

    parsed.sort((a, b) => a.time - b.time);

    // Collapse consecutive empty instrumental markers if identical timestamp
    const lines = [];
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i];
      if (
        lines.length > 0 &&
        Math.abs(lines[lines.length - 1].time - item.time) < 0.05 &&
        !item.text &&
        !lines[lines.length - 1].text
      ) {
        continue;
      }
      lines.push(item);
    }

    return { lines, offsetMs };
  }

  /**
   * Binary search to find the active lyric line index for a given playback time.
   * Returns -1 if playback is before the first timestamp.
   * @param {Array<{ time: number, text: string }>} lines
   * @param {number} currentTimeSec
   * @returns {number}
   */
  function findActiveLineIndex(lines, currentTimeSec) {
    if (!lines || lines.length === 0 || currentTimeSec < lines[0].time) {
      return -1;
    }

    let low = 0;
    let high = lines.length - 1;
    let best = 0;

    while (low <= high) {
      const mid = (low + high) >> 1;
      if (lines[mid].time <= currentTimeSec + 0.04) {
        best = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    return best;
  }

  const api = { parseLRC, findActiveLineIndex };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.YTMLrcParser = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
