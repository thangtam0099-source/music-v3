(function () {
  'use strict';

  const messages = {
    unconfigured: 'Bài hát này chưa được cài đặt lời.',
    disabled: 'Lời bài hát này đã tắt.',
    missing: 'Bài hát này không còn trong thư viện.',
    empty: 'Không có lời cho bài hát này.',
    error: 'Chưa thể tải lời bài hát.'
  };
  const REFRESH_INTERVAL = 20_000;

  window.createPlayerLyrics = function (modal, audio, seek) {
    const panel = modal.querySelector('#playerLyrics');
    const scroll = panel.querySelector('#playerLyricsScroll');
    const status = panel.querySelector('#playerLyricsStatus');
    const retry = panel.querySelector('#playerLyricsRetry');
    const content = panel.querySelector('#playerLyricsLines');
    const kind = panel.querySelector('#playerLyricsType');
    const heading = panel.querySelector('#playerLyricsTitle');
    const toggle = modal.querySelector('#playerLyricsToggle');
    const toggleLabel = toggle.querySelector('span');
    const artworkWrap = modal.querySelector('.now-playing-artwork-wrap');
    const artwork = modal.querySelector('#nowPlayingArtCard');
    const artworkSlot = panel.querySelector('.player-lyrics-artwork-slot');
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let songId;
    let request;
    let payload;
    let lines = [];
    let lineButtons = [];
    let activeIndex = -1;
    let lastRequest = 0;

    function resetContent() {
      content.replaceChildren();
      kind.textContent = '';
      lines = [];
      lineButtons = [];
      activeIndex = -1;
      scroll.scrollTop = 0;
      scroll.classList.remove('has-synced-lines');
      retry.hidden = true;
    }

    function syncLine(instant = false) {
      if (panel.hidden || !lines.length || audio.readyState < 1) return;
      const index = window.TamLyricsFormat.activeLineAt(lines, audio.currentTime);
      if (index === activeIndex) return;
      lineButtons[activeIndex]?.removeAttribute('aria-current');
      activeIndex = index;
      const current = lineButtons[index];
      if (!current) {
        if (index < 0) scroll.scrollTo({ top: 0, behavior: 'instant' });
        return;
      }
      current.setAttribute('aria-current', 'true');
      const bounds = current.getBoundingClientRect();
      const top = scroll.scrollTop + bounds.top - scroll.getBoundingClientRect().top;
      scroll.scrollTo({
        top: top + (bounds.height - scroll.clientHeight) / 2,
        behavior: instant || motion.matches ? 'instant' : 'smooth'
      });
    }

    function render(data) {
      resetContent();
      status.textContent = '';
      if (data.status !== 'ready') {
        status.textContent = messages[data.status] || messages.error;
        retry.hidden = data.status !== 'error';
        return;
      }

      lines = window.TamLyricsFormat.parseLrc(data.synced || '').lines || [];
      if (!lines.length) {
        if (!data.plain) {
          status.textContent = messages.empty;
          return;
        }
        kind.textContent = 'Văn bản';
        const plain = document.createElement('p');
        plain.className = 'player-lyrics-plain';
        plain.textContent = data.plain;
        content.append(plain);
        return;
      }

      kind.textContent = 'Đồng bộ';
      scroll.classList.add('has-synced-lines');
      const fragment = document.createDocumentFragment();
      lineButtons = lines.map(({ time, text }) => {
        if (!text) return null; // An empty timed line marks a pause in the lyrics.
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'player-lyric-line';
        button.textContent = text;
        button.addEventListener('click', () => {
          seek(time);
          syncLine();
        });
        fragment.append(button);
        return button;
      });
      content.append(fragment);
      syncLine(true);
    }

    async function fetchLyrics(refresh = false) {
      if (panel.hidden || !songId || request) return;
      const id = songId;
      const controller = new AbortController();
      request = controller;
      lastRequest = Date.now();
      const deadline = setTimeout(() => controller.abort(), 8000);
      if (!refresh) {
        status.textContent = 'Đang tải lời bài hát…';
        retry.hidden = true;
      }
      const stillCurrent = () => request === controller && !panel.hidden && id === songId;

      try {
        const response = await fetch(`/api/songs/${id}/lyrics`, { signal: controller.signal, cache: 'no-cache' });
        if (!response.ok && response.status !== 404) throw new Error('Lyrics request failed');
        const data = await response.json();
        if (!stillCurrent()) return;
        if (controller.signal.aborted) throw new Error('Lyrics request timed out');
        const signature = JSON.stringify(data);
        if (signature === payload) return;
        payload = signature;
        render(data);
      } catch {
        if (stillCurrent() && !payload) render({ status: 'error' });
      } finally {
        clearTimeout(deadline);
        if (request === controller) request = null;
      }
    }

    function clearRequest() {
      request?.abort();
      request = null;
      payload = undefined;
      resetContent();
    }

    function showTrack() {
      if (songId) fetchLyrics();
      else status.textContent = 'Chọn một bài hát để xem lời.';
    }

    function setOpen(open, moveFocus = false) {
      if (open === !panel.hidden) return;
      modal.classList.toggle('lyrics-open', open);
      panel.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggleLabel.textContent = open ? 'Đóng lời bài hát' : 'Lời bài hát';
      if (open) {
        artworkSlot.append(artwork);
        if (moveFocus) heading.focus({ preventScroll: true });
        showTrack();
      } else {
        artworkWrap.append(artwork);
        clearRequest();
        if (moveFocus) toggle.focus({ preventScroll: true });
      }
    }

    toggle.addEventListener('click', event => setOpen(panel.hidden, event.detail === 0));
    retry.addEventListener('click', () => fetchLyrics());
    for (const event of ['timeupdate', 'seeking', 'seeked', 'loadedmetadata']) {
      audio.addEventListener(event, () => {
        if (panel.hidden) return;
        syncLine(event === 'seeking' || event === 'loadedmetadata');
        // Revalidate open lyrics during playback without a separate polling loop.
        if (event === 'timeupdate' && !audio.paused && !document.hidden && Date.now() - lastRequest >= REFRESH_INTERVAL) {
          fetchLyrics(Boolean(payload));
        }
      });
    }
    window.addEventListener('focus', () => fetchLyrics(Boolean(payload)));
    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel('tam-music-lyrics');
      channel.addEventListener('message', ({ data }) => {
        if (data !== songId || panel.hidden) return;
        request?.abort();
        request = null;
        fetchLyrics(Boolean(payload));
      });
    }

    return {
      trackChanged(id) {
        const nextId = Number(id);
        if (nextId === songId) return;
        songId = nextId;
        clearRequest();
        if (!panel.hidden) showTrack();
      },
      close(restoreFocus) {
        if (panel.hidden) return false;
        setOpen(false, restoreFocus);
        return true;
      }
    };
  };
}());
