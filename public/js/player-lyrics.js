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
  const SCROLL_DURATION = 480;

  window.createPlayerLyrics = function (modal, audio, seek) {
    const panel = modal.querySelector('#playerLyrics');
    const scroll = panel.querySelector('#playerLyricsScroll');
    const status = panel.querySelector('#playerLyricsStatus');
    const retry = panel.querySelector('#playerLyricsRetry');
    const follow = panel.querySelector('#playerLyricsFollow');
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
    let browsing = false;
    let scrollFrame = 0;
    let incoming;
    let outgoing;
    let lastRequest = 0;

    function stopScroll() {
      cancelAnimationFrame(scrollFrame);
      scrollFrame = 0;
    }

    function setBrowsing(value) {
      browsing = value;
      scroll.classList.toggle('is-browsing', value);
      kind.hidden = value;
      follow.hidden = !value;
      if (value) stopScroll();
    }

    function resetContent() {
      incoming?.cancel();
      incoming = undefined;
      outgoing?.cancel();
      outgoing = undefined;
      stopScroll();
      setBrowsing(false);
      content.inert = false;
      content.replaceChildren();
      kind.textContent = '';
      lines = [];
      lineButtons = [];
      activeIndex = -1;
      scroll.scrollTop = 0;
      panel.dataset.state = 'status';
      retry.hidden = true;
    }

    function centerLine(instant = false) {
      if (panel.hidden || browsing || outgoing) return;
      // Empty cues pause the highlight. Keep the viewport in place until the next lyric.
      const current = activeIndex < 0 ? content.firstElementChild : lineButtons[activeIndex];
      if (!current) return;
      stopScroll();
      const start = scroll.scrollTop;
      const target = Math.max(0, Math.min(scroll.scrollHeight - scroll.clientHeight,
        current.offsetTop + (current.offsetHeight - scroll.clientHeight) / 2));
      if (instant || motion.matches || Math.abs(target - start) < 1) {
        scroll.scrollTop = target;
        return;
      }
      const started = performance.now();
      function step(now) {
        const progress = Math.min(1, (now - started) / SCROLL_DURATION);
        scroll.scrollTop = start + (target - start) * (1 - (1 - progress) ** 3);
        scrollFrame = progress < 1 ? requestAnimationFrame(step) : 0;
      }
      scrollFrame = requestAnimationFrame(step);
    }

    function updateProximity(previous) {
      // The default style covers distant lines, so only the old and new neighbors need updates.
      const affected = new Set();
      for (const center of [previous, activeIndex]) {
        for (let index = Math.max(0, center - 2); index <= center + 2; index++) affected.add(index);
      }
      for (const index of affected) {
        const distance = Math.abs(activeIndex - index);
        const button = lineButtons[index];
        if (!button) continue;
        if (distance < 3) button.dataset.distance = distance;
        else delete button.dataset.distance;
      }
    }

    function syncLine(instant = false) {
      if (panel.hidden || outgoing || !lines.length || audio.readyState < 1) return;
      const index = window.TamLyricsFormat.activeLineAt(lines, audio.currentTime);
      if (index === activeIndex) return;
      const previous = activeIndex;
      lineButtons[previous]?.removeAttribute('aria-current');
      activeIndex = index;
      lineButtons[index]?.setAttribute('aria-current', 'true');
      updateProximity(previous);
      centerLine(instant);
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
        panel.dataset.state = 'plain';
        fadeIn();
        return;
      }

      kind.textContent = 'Đồng bộ';
      panel.dataset.state = 'synced';
      const fragment = document.createDocumentFragment();
      lineButtons = lines.map(({ time, text }) => {
        if (!text) return null; // An empty timed line marks a pause in the lyrics.
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'player-lyric-line';
        const label = document.createElement('span');
        label.textContent = text;
        button.append(label);
        button.addEventListener('click', () => {
          setBrowsing(false);
          seek(time);
          syncLine();
          if (!scrollFrame) centerLine();
        });
        fragment.append(button);
        return button;
      });
      content.append(fragment);
      updateProximity(activeIndex);
      syncLine(true);
      fadeIn();
    }

    function fadeIn() {
      if (!motion.matches) {
        incoming = content.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 260, easing: 'ease-out'
        });
      }
    }

    async function fetchLyrics(refresh = false) {
      if (panel.hidden || !songId || request) return;
      const id = songId;
      const controller = new AbortController();
      request = controller;
      lastRequest = Date.now();
      const deadline = setTimeout(() => controller.abort(), 8000);
      if (!refresh) {
        panel.setAttribute('data-loading', '');
        status.textContent = 'Đang tải lời bài hát…';
        retry.hidden = true;
      }
      const stillCurrent = () => request === controller && !panel.hidden && id === songId;

      try {
        const response = await fetch(`/api/songs/${id}/lyrics`, { signal: controller.signal, cache: 'no-cache' });
        if (!response.ok && response.status !== 404) throw new Error('Lyrics request failed');
        const data = await response.json();
        if (outgoing) await outgoing.finished.catch(() => {});
        if (!stillCurrent()) return;
        if (controller.signal.aborted) throw new Error('Lyrics request timed out');
        const signature = JSON.stringify(data);
        if (signature === payload) return;
        payload = signature;
        render(data);
      } catch {
        if (outgoing) await outgoing.finished.catch(() => {});
        if (stillCurrent() && !payload) render({ status: 'error' });
      } finally {
        clearTimeout(deadline);
        if (request === controller) {
          panel.removeAttribute('data-loading');
          request = null;
        }
      }
    }

    function clearRequest() {
      request?.abort();
      request = null;
      payload = undefined;
      panel.removeAttribute('data-loading');
    }

    function fadePreviousTrack() {
      if (outgoing) return;
      if (motion.matches || !content.firstElementChild) {
        resetContent();
        return;
      }
      const opacity = getComputedStyle(content).opacity;
      incoming?.cancel();
      stopScroll();
      if (content.contains(document.activeElement) || document.activeElement === follow) {
        heading.focus({ preventScroll: true });
      }
      content.inert = true;
      const animation = content.animate([{ opacity }, { opacity: 0 }], {
        duration: 160, easing: 'ease-out', fill: 'forwards'
      });
      outgoing = animation;
      animation.finished.then(() => {
        if (outgoing === animation) resetContent();
      }, () => {});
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
        resetContent();
        if (moveFocus) toggle.focus({ preventScroll: true });
      }
    }

    toggle.addEventListener('click', event => setOpen(panel.hidden, event.detail === 0));
    retry.addEventListener('click', () => fetchLyrics());
    follow.addEventListener('click', () => {
      scroll.focus({ preventScroll: true });
      setBrowsing(false);
      centerLine();
    });
    function browseLines() {
      if (!browsing && !outgoing && lines.length) setBrowsing(true);
    }
    scroll.addEventListener('wheel', browseLines, { passive: true });
    scroll.addEventListener('touchmove', browseLines, { passive: true });
    scroll.addEventListener('keydown', event => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)
          || (event.key === ' ' && event.target === scroll)) browseLines();
    });
    scroll.addEventListener('focusin', event => {
      if (event.target.matches('.player-lyric-line:focus-visible')) browseLines();
    });
    const layout = new ResizeObserver(() => centerLine(true));
    layout.observe(scroll);
    layout.observe(content);
    motion.addEventListener('change', () => {
      if (!motion.matches) return;
      incoming?.cancel();
      outgoing?.finish();
      centerLine(true);
    });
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
        if (!panel.hidden) {
          fadePreviousTrack();
          showTrack();
        }
      },
      close(restoreFocus) {
        if (panel.hidden) return false;
        setOpen(false, restoreFocus);
        return true;
      }
    };
  };
}());
