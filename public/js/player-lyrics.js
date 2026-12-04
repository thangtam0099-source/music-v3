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
  const SCROLL_RESPONSE = 21;
  const LYRIC_ANCHOR = 0.36;
  const LYRIC_TOP_INSET = 0.14;
  const LAST_LINE_FALLBACK_DURATION = 4;
  const WORD_SCALE_LIFT = 0.07;

  function buildSweep(label, segments) {
    const unlit = document.createElement('span');
    unlit.className = 'player-lyric-unlit';
    const sweep = document.createElement('span');
    sweep.className = 'player-lyric-sweep';
    sweep.setAttribute('aria-hidden', 'true');
    label.append(unlit, sweep);

    let token;
    return segments.map(({ text, start, end }) => {
      const length = text.replace(/\s/g, '').length;
      const pieces = [];
      let offset = 0;
      for (const part of text.match(/\s+|\S+/g) || []) {
        if (!part.trim()) {
          unlit.append(part);
          sweep.append(part);
          token = undefined;
          continue;
        }

        // Timestamp markers can split a word. Keep its pieces in one wrapper.
        let lift;
        if (!token) {
          const base = document.createElement('span');
          base.className = 'player-lyric-token';
          const lit = base.cloneNode();
          unlit.append(base);
          sweep.append(lit);
          token = lift = { base, lit, scale: 1 };
        }
        const element = document.createElement('span');
        element.className = 'player-lyric-word';
        element.textContent = part;
        token.lit.append(element);
        token.base.append(element.cloneNode(true));
        const from = offset / length;
        offset += part.length;
        pieces.push({ element, from, to: offset / length, lift, progress: 0 });
      }
      return { start, end, pieces };
    });
  }

  window.createPlayerLyrics = function (modal, audio, seek) {
    const panel = modal.querySelector('#playerLyrics');
    const scroll = panel.querySelector('#playerLyricsScroll');
    const status = panel.querySelector('#playerLyricsStatus');
    const retry = panel.querySelector('#playerLyricsRetry');
    const follow = panel.querySelector('#playerLyricsFollow');
    const content = panel.querySelector('#playerLyricsLines');
    const pendingStatus = modal.querySelector('#nowPlayingLyricsPending');
    const translationToggle = panel.querySelector('#playerLyricsTranslation');
    const heading = panel.querySelector('#playerLyricsTitle');
    const toggle = modal.querySelector('#playerLyricsToggle');
    const toggleLabel = toggle.querySelector('span');
    const track = modal.querySelector('.now-playing-track');
    const metadata = modal.querySelector('.now-playing-meta-row');
    const playbackControls = modal.querySelector('.now-playing-console');
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let songId;
    let request;
    let payload;
    let cachedLyrics;
    let mode = 'closed';
    let lines = [];
    let lineButtons = [];
    let wordElements = [];
    let playbackFrame = 0;
    let showTranslation = false;
    let activeIndex = -1;
    let browsing = false;
    let scrollFrame = 0;
    let scrollTarget = 0;
    let scrollPosition = 0;
    let scrollVelocity = 0;
    let scrollTime = 0;
    let incoming;
    let outgoing;
    let lastRequest = 0;

    function stopScroll() {
      cancelAnimationFrame(scrollFrame);
      scrollFrame = 0;
      scrollVelocity = 0;
    }

    function stopTracking() {
      cancelAnimationFrame(playbackFrame);
      playbackFrame = 0;
    }

    function setBrowsing(value) {
      browsing = value;
      scroll.classList.toggle('is-browsing', value);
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
      translationToggle.hidden = true;
      lines = [];
      lineButtons = [];
      wordElements = [];
      stopTracking();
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
      const height = scroll.clientHeight;
      // Keep the first row visible even when a cue wraps or includes a translation.
      const anchor = Math.min(current.offsetHeight / 2, height * (LYRIC_ANCHOR - LYRIC_TOP_INSET));
      const target = Math.max(0, Math.min(scroll.scrollHeight - scroll.clientHeight,
        current.offsetTop + anchor - height * LYRIC_ANCHOR));
      if (instant || motion.matches || document.hidden) {
        stopScroll();
        scroll.scrollTop = target;
        return;
      }
      scrollTarget = target;
      if (scrollFrame || Math.abs(target - scroll.scrollTop) < 1) return;
      scrollPosition = scroll.scrollTop;
      scrollTime = performance.now();
      scrollFrame = requestAnimationFrame(moveScroll);
    }

    function moveScroll(now) {
      const seconds = Math.max(0, now - scrollTime) / 1000;
      const distance = scrollPosition - scrollTarget;
      const momentum = scrollVelocity + SCROLL_RESPONSE * distance;
      const decay = Math.exp(-SCROLL_RESPONSE * seconds);
      // A critically damped spring keeps its velocity when the next cue changes the target.
      scrollPosition = scrollTarget + (distance + momentum * seconds) * decay;
      scrollVelocity = (scrollVelocity - SCROLL_RESPONSE * momentum * seconds) * decay;
      scrollTime = now;
      if (Math.abs(scrollPosition - scrollTarget) < 0.5 && Math.abs(scrollVelocity) < 8) {
        scroll.scrollTop = scrollTarget;
        stopScroll();
        return;
      }
      scroll.scrollTop = scrollPosition;
      scrollFrame = requestAnimationFrame(moveScroll);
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
      const time = audio.currentTime;
      const index = window.TamLyricsFormat.activeLineAt(lines, time);
      if (index !== activeIndex) {
        const previous = activeIndex;
        lineButtons[previous]?.removeAttribute('aria-current');
        activeIndex = index;
        lineButtons[index]?.setAttribute('aria-current', 'true');
        updateProximity(previous);
        centerLine(instant);
      }
      if (!motion.matches) paintWords(time);
      if (audio.paused || audio.ended || document.hidden) {
        stopTracking();
      } else if (!playbackFrame) {
        playbackFrame = requestAnimationFrame(trackPlayback);
      }
    }

    function paintWords(time) {
      for (const segment of wordElements[activeIndex] || []) {
        const end = segment.end ?? (Number.isFinite(audio.duration)
          ? audio.duration
          : segment.start + LAST_LINE_FALLBACK_DURATION);
        const elapsed = time - segment.start;
        const duration = Math.max(0, end - segment.start);
        for (const piece of segment.pieces) {
          const sinceEntry = elapsed - duration * piece.from;
          const sweepTime = duration * (piece.to - piece.from);
          const fraction = sinceEntry < 0 ? 0 : sweepTime === 0 ? 1 : Math.min(1, sinceEntry / sweepTime);
          const progress = Math.round(fraction * 1000) / 10;
          if (piece.progress !== progress) {
            piece.progress = progress;
            piece.element.style.setProperty('--word-progress', `${progress}%`);
          }
          if (piece.lift) paintLift(piece.lift, sinceEntry, sweepTime);
        }
      }
    }

    function paintLift(token, elapsed, sweepTime) {
      // Ease in and out on the playback clock, with a short tail for quick words.
      const liftTime = Math.max(0.28, Math.min(0.55, sweepTime * 1.25));
      const phase = Math.max(0, Math.min(1, elapsed / liftTime));
      const scale = Math.round((1 + WORD_SCALE_LIFT * Math.sin(Math.PI * phase) ** 2) * 1000) / 1000;
      if (token.scale === scale) return;
      token.scale = scale;
      token.lit.style.setProperty('--word-scale', scale);
      token.base.style.setProperty('--word-scale', scale);
    }

    function trackPlayback() {
      playbackFrame = 0;
      syncLine(audio.seeking);
    }

    function applyTranslation() {
      translationToggle.setAttribute('aria-pressed', String(showTranslation));
      panel.classList.toggle('show-translation', showTranslation);
    }

    function render(data, syncedLines) {
      resetContent();
      status.textContent = '';
      if (data.status !== 'ready') {
        status.textContent = messages[data.status] || messages.error;
        retry.hidden = data.status !== 'error';
        return;
      }

      lines = syncedLines;
      if (!lines.length) {
        if (!data.plain?.trim()) {
          status.textContent = messages.empty;
          return;
        }
        const plain = document.createElement('p');
        plain.className = 'player-lyrics-plain';
        plain.textContent = data.plain;
        content.append(plain);
        panel.dataset.state = 'plain';
        fadeIn();
        return;
      }

      panel.dataset.state = 'synced';
      const parsedTranslation = window.TamLyricsFormat.parseTranslation(data.translation || '', lines);
      const translations = new Map((parsedTranslation.lines || []).filter(line => line.text).map(line => [line.time, line.text]));
      translationToggle.hidden = translations.size === 0;
      applyTranslation();
      const fragment = document.createDocumentFragment();
      lineButtons = lines.map(({ time, text, words }, index) => {
        if (!text) return null; // An empty timed line marks a pause in the lyrics.
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'player-lyric-line';
        const label = document.createElement('span');
        label.className = 'player-lyric-text';
        const nextTime = lines[index + 1]?.time;
        // Without word timing, sweep across the whole cue until the next timestamp.
        const segments = words?.map(segment => ({
          ...segment,
          // Some enhanced LRC files omit the final end marker.
          end: segment.end ?? Math.min(nextTime ?? Infinity, segment.start + 0.8)
        })) ?? [{ text, start: time, end: nextTime }];
        wordElements[index] = buildSweep(label, segments);
        button.append(label);
        if (translations.has(time)) {
          const translation = document.createElement('span');
          translation.className = 'player-lyric-translation';
          translation.textContent = translations.get(time);
          button.append(translation);
        }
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

    function showLyrics(data) {
      const syncedLines = data.status === 'ready'
        ? window.TamLyricsFormat.parseLrc(data.synced || '').lines || []
        : [];
      const hasLyrics = data.status === 'ready' && (syncedLines.length > 0 || Boolean(data.plain?.trim()));
      const open = hasLyrics || mode === 'manual';
      setOpen(open, !open && panel.contains(document.activeElement));
      if (open) render(data, syncedLines);
      setPending(false);
    }

    async function fetchLyrics(refresh = false) {
      if (!songId || request) return;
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
      const stillCurrent = () => request === controller && id === songId;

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
        cachedLyrics = data;
        if (mode !== 'closed') showLyrics(data);
      } catch {
        if (outgoing) await outgoing.finished.catch(() => {});
        if (stillCurrent() && !cachedLyrics && mode !== 'closed') showLyrics({ status: 'error' });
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
      cachedLyrics = undefined;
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
      stopTracking();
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
      if (cachedLyrics) showLyrics(cachedLyrics);
      else if (songId) fetchLyrics();
      else status.textContent = 'Chọn một bài hát để xem lời.';
    }

    function setPending(pending) {
      modal.classList.toggle('lyrics-pending', pending);
      pendingStatus.hidden = !pending;
    }

    function setOpen(open, moveFocus = false) {
      if (open === !panel.hidden) return;
      modal.classList.toggle('lyrics-open', open);
      panel.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggleLabel.textContent = open ? 'Đóng lời bài hát' : 'Lời bài hát';
      if (open) {
        track.append(metadata);
        if (moveFocus) heading.focus({ preventScroll: true });
      } else {
        playbackControls.prepend(metadata);
        resetContent();
        if (moveFocus) toggle.focus({ preventScroll: true });
      }
    }

    function close(restoreFocus) {
      const wasOpen = !panel.hidden;
      mode = 'closed';
      setPending(false);
      setOpen(false, restoreFocus);
      return wasOpen;
    }

    toggle.addEventListener('click', event => {
      if (!panel.hidden) {
        close(event.detail === 0);
        return;
      }
      mode = 'manual';
      setOpen(true, event.detail === 0);
      showTrack();
    });
    translationToggle.addEventListener('click', () => {
      showTranslation = !showTranslation;
      applyTranslation();
      centerLine(true);
    });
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
      if (motion.matches) {
        incoming?.cancel();
        outgoing?.finish();
        centerLine(true);
      }
      syncLine();
    });
    document.addEventListener('visibilitychange', () => {
      syncLine(true);
      centerLine(true);
    });
    for (const event of ['timeupdate', 'playing', 'pause', 'ended', 'seeking', 'seeked', 'loadedmetadata', 'durationchange']) {
      audio.addEventListener(event, () => {
        if (panel.hidden) return;
        syncLine(event === 'seeking' || event === 'loadedmetadata');
        // Revalidate open lyrics during playback without a separate polling loop.
        if (event === 'timeupdate' && !audio.paused && !document.hidden && Date.now() - lastRequest >= REFRESH_INTERVAL) {
          fetchLyrics(Boolean(payload));
        }
      });
    }
    window.addEventListener('focus', () => {
      if (mode !== 'closed') fetchLyrics(Boolean(payload));
    });
    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel('tam-music-lyrics');
      channel.addEventListener('message', ({ data }) => {
        if (data !== songId) return;
        request?.abort();
        request = null;
        fetchLyrics(Boolean(payload));
      });
    }

    return {
      open() {
        mode = 'auto';
        setPending(Boolean(songId && !cachedLyrics));
        showTrack();
      },
      trackChanged(id) {
        const nextId = Number(id);
        if (nextId === songId) return;
        songId = nextId;
        clearRequest();
        if (mode === 'closed') {
          fetchLyrics();
          return;
        }
        mode = 'auto';
        if (!panel.hidden) fadePreviousTrack();
        showTrack();
      },
      close
    };
  };
}());
