'use strict';

const DEFAULT_SETTINGS = {
  enabled: true,
  fontSize: 18,
  autoScroll: true
};

const optEnabled = document.getElementById('opt-enabled');
const optAutoScroll = document.getElementById('opt-auto-scroll');
const optFontSize = document.getElementById('opt-font-size');
const fontSizeVal = document.getElementById('font-size-val');
const btnClearCache = document.getElementById('btn-clear-cache');
const statusMsg = document.getElementById('status-msg');

async function load() {
  const data = await chrome.storage.local.get('ytm_lyrics_settings');
  const settings = { ...DEFAULT_SETTINGS, ...(data.ytm_lyrics_settings || {}) };

  optEnabled.checked = settings.enabled;
  optAutoScroll.checked = settings.autoScroll;
  optFontSize.value = settings.fontSize;
  fontSizeVal.textContent = `${settings.fontSize}px`;
}

async function save() {
  const settings = {
    enabled: optEnabled.checked,
    autoScroll: optAutoScroll.checked,
    fontSize: parseInt(optFontSize.value, 10) || 18
  };
  fontSizeVal.textContent = `${settings.fontSize}px`;
  await chrome.storage.local.set({ ytm_lyrics_settings: settings });
}

optEnabled.addEventListener('change', save);
optAutoScroll.addEventListener('change', save);
optFontSize.addEventListener('input', save);

btnClearCache.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' }, (res) => {
    if (res?.ok) {
      statusMsg.textContent = `Đã xoá ${res.cleared} bài khỏi bộ nhớ đệm.`;
      setTimeout(() => {
        statusMsg.textContent = '';
      }, 2500);
    }
  });
});

load();
