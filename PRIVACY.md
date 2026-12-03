# Privacy Policy — Synced Lyrics for YouTube Music

**Last updated:** 2026-12-03

**Synced Lyrics for YouTube Music** respects your privacy and is designed to operate with minimal data access.

## 1. Data Collected and Stored
- **Local Settings & Lyrics Cache:** User preferences (enabled state, font size, auto-scroll) and fetched lyrics are stored locally on your device using `chrome.storage.local` to improve performance. This data never leaves your browser.
- **No Personal Data:** This extension does **not** collect, store, track, or sell any personally identifiable information (PII), browsing history, account credentials, cookies, or analytics.

## 2. Network Requests
To display time-synchronized lyrics for the track currently playing on `music.youtube.com`, the extension performs requests only to:
- `https://music.youtube.com/*` — to retrieve synchronized lyrics metadata for the currently playing track ID.
- `https://lrclib.net/*` — as a fallback source, sending only the cleaned track title, artist name, album name, and duration to search for matching LRC lyrics.

## 3. Third-Party Sharing
No user data is sold, shared, or transferred to any third parties for advertising, tracking, or profiling.

## 4. Contact
If you have any questions about this privacy policy, please open an issue on the GitHub repository:
https://github.com/pkdarius98/ytm-synced-lyrics/issues
