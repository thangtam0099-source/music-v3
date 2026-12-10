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
  const LINE_FALLBACK_DURATION = 4;
  const MIN_INTERLUDE_DURATION = 5;
  const SWEEP_TAIL = 0.1;
  const POP_LEAD = 0.05;
  const CLOCK_TOLERANCE = 0.05;
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let nextNoteId = 0;

  function characterCount(text) {
    return Array.from(graphemes.segment(text)).length;
  }

  function clampProgress(value) {
    return Math.max(0, Math.min(1, value));
  }

  function createInterludeNote() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.classList.add('player-lyric-note');
    svg.setAttribute('viewBox', '0 0 18 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('hidden', '');
    const base = document.createElementNS(svg.namespaceURI, 'path');
    base.setAttribute('d', 'M7 14.4V3.5l9-2v4.2L10 7v11c0 2.4-2.1 4-4.7 4C2.9 22 1 20.6 1 18.6c0-2.3 2.5-4.2 5.2-4.2H7Z');
    const clip = document.createElementNS(svg.namespaceURI, 'clipPath');
    clip.id = `lyric-note-clip-${++nextNoteId}`;
    clip.append(base.cloneNode());
    const clipped = document.createElementNS(svg.namespaceURI, 'g');
    clipped.setAttribute('clip-path', `url(#${clip.id})`);
    const level = document.createElementNS(svg.namespaceURI, 'g');
    level.classList.add('player-lyric-note-fill');
    const wave = document.createElementNS(svg.namespaceURI, 'path');
    wave.classList.add('player-lyric-note-wave');
    // Two identical periods keep the wave continuous as it slides by one period.
    wave.setAttribute('d', 'M0 0 Q6 -3 12 0 T24 0 T36 0 T48 0 V30 H0Z');
    level.append(wave);
    clipped.append(level);
    svg.append(clip, base, clipped);
    return svg;
  }

  function readTimedLyrics(data) {
    let source = data.lines ?? data.synced;
    if (typeof source === 'string') {
      if (!/^\s*(?:\{|\[\s*\{)/.test(source)) {
        return window.TamLyricsFormat.parseLrc(source).lines || [];
      }
      try {
        source = JSON.parse(source);
      } catch {
        return [];
      }
    }

    const cues = Array.isArray(source) ? source : source?.lines;
    if (!Array.isArray(cues)) return [];
    const byTime = new Map();
    for (const cue of cues) {
      if (!Number.isFinite(cue?.time) || cue.time < 0) continue;
      const words = [];
      let previousEnd = cue.time;
      for (const word of Array.isArray(cue.words) ? cue.words : []) {
        const text = typeof word?.text === 'string' ? word.text.trim() : '';
        if (!text || !Number.isFinite(word.start) || !Number.isFinite(word.end) ||
            word.start < previousEnd || word.end < word.start) {
          words.length = 0;
          break;
        }
        if (words.length) words.at(-1).text += ' ';
        words.push({ text, start: word.start, end: word.end });
        previousEnd = word.end;
      }
      const text = words.length ? words.map(word => word.text).join('') : cue.text;
      if (typeof text !== 'string') continue;
      byTime.set(cue.time, {
        time: cue.time,
        text: text.trim(),
        words: words.length ? words : undefined,
        translation: typeof cue.translation === 'string' ? cue.translation.trim() : ''
      });
    }
    return [...byTime.values()].sort((a, b) => a.time - b.time);
  }

  // Return the length of the prefix whose timings or positions have already passed.
  function prefixLength(items, passed) {
    let low = 0;
    let high = items.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (passed(items[middle])) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  function buildSweep(label, segments) {
    const parts = [];
    for (const segment of segments) {
      const matches = [...segment.text.matchAll(/\S+|\s+/gu)];
      const length = characterCount(segment.text);
      let consumed = 0;
      for (const [index, [text]] of matches.entries()) {
        const from = index === 1 && !matches[0][0].trim() ? 0 : consumed / length;
        consumed += characterCount(text);
        if (!text.trim()) {
          parts.push(text);
          continue;
        }
        // Give each word its following space when dividing a cue or a timed group.
        const next = matches[index + 1]?.[0];
        const until = (consumed + (next && !next.trim() ? characterCount(next) : 0)) / length;
        const previous = parts.at(-1);
        if (previous && typeof previous !== 'string') {
          // Enhanced LRC can put a marker inside a word. Keep the glyph run together.
          previous.text += text;
          previous.endPoint = { segment, fraction: until };
        } else {
          parts.push({
            text,
            startPoint: { segment, fraction: from },
            endPoint: { segment, fraction: until }
          });
        }
      }
    }

    const words = [];
    const letters = [];
    for (const part of parts) {
      if (typeof part === 'string') {
        label.append(part);
        continue;
      }
      const element = document.createElement('span');
      element.className = 'player-lyric-word';
      // Mirror the graphemes across all three layers under the same word-level mask.
      const wordLetters = Array.from(graphemes.segment(part.text), ({ segment }) => ({
        text: segment,
        layers: []
      }));
      for (const layer of ['base', 'fill', 'glow']) {
        const span = document.createElement('span');
        span.className = 'player-lyric-' + layer;
        for (const letter of wordLetters) {
          const glyph = document.createElement('span');
          glyph.className = 'player-lyric-letter';
          glyph.textContent = letter.text;
          letter.layers.push(glyph);
          span.append(glyph);
        }
        element.append(span);
      }
      label.append(element);
      words.push({ ...part, element, letters: wordLetters });
      letters.push(...wordLetters);
    }
    return { words, letters, done: 0, spent: 0, popping: [], masked: [] };
  }

  function cssSeconds(value) {
    return parseFloat(value) / (value.endsWith('ms') ? 1000 : 1);
  }

  function scrollEasing(value) {
    const [x1, y1, x2, y2] = value.match(/-?(?:\d*\.)?\d+/g).map(Number);
    const bezier = (p, a, b) => 3 * (1 - p) ** 2 * p * a + 3 * (1 - p) * p ** 2 * b + p ** 3;
    return progress => {
      // CSS cubic-bezier uses x as time. Solve for the curve parameter before reading y.
      let low = 0;
      let high = 1;
      for (let step = 0; step < 16; step++) {
        const middle = (low + high) / 2;
        if (bezier(middle, x1, x2) < progress) low = middle;
        else high = middle;
      }
      return bezier((low + high) / 2, y1, y2);
    };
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
    let sweeps = [];
    let scrollCues = [];
    let scrollDuration;
    let scrollLead;
    let popInDuration;
    let popOutDuration;
    let easeScroll;
    let edge;
    let pad;
    let lyricOffset = 0;
    let recedingIndex = -1;
    let upcomingSweep;
    let clockTime = NaN;
    let clockAnchor = 0;
    let buffering = false;
    let frozenTransitions = [];
    let playbackFrame = 0;
    let showTranslation = true;
    let activeIndex = -1;
    let activeNote;
    let browsing = false;
    let scrollIndex = -1;
    let scrollPosition = 0;
    let scrollMove;
    let afterJump = false;
    let incoming;
    let outgoing;
    let lastRequest = 0;

    function stopTracking() {
      cancelAnimationFrame(playbackFrame);
      playbackFrame = 0;
    }

    function setBrowsing(value) {
      if (value === browsing) return;
      const position = value ? scrollPosition : scroll.scrollTop;
      browsing = value;
      scroll.classList.toggle('is-browsing', value);
      follow.hidden = !value;
      scrollMove = undefined;
      if (value) {
        content.style.removeProperty('transform');
        scroll.scrollTop = position;
      } else {
        scrollIndex = -1;
        scrollPosition = -1;
        placeScroll(position);
      }
    }

    function resetContent() {
      incoming?.cancel();
      incoming = undefined;
      outgoing?.cancel();
      outgoing = undefined;
      setBrowsing(false);
      scrollMove = undefined;
      scrollIndex = -1;
      scrollPosition = 0;
      content.style.removeProperty('transform');
      content.inert = false;
      content.replaceChildren();
      translationToggle.hidden = true;
      lines = [];
      lineButtons = [];
      sweeps = [];
      scrollCues = [];
      frozenTransitions = [];
      stopTracking();
      clockTime = NaN;
      activeIndex = -1;
      activeNote = undefined;
      recedingIndex = -1;
      upcomingSweep = undefined;
      scroll.scrollTop = 0;
      panel.dataset.state = 'status';
      retry.hidden = true;
    }

    function measureLyrics() {
      if (panel.hidden || outgoing || !scrollCues.length) return;
      const styles = getComputedStyle(panel);
      const anchor = parseFloat(styles.getPropertyValue('--anchor-y'));
      edge = parseFloat(styles.getPropertyValue('--edge'));
      pad = parseFloat(styles.getPropertyValue('--pad'));
      scrollDuration = cssSeconds(styles.getPropertyValue('--scroll-dur').trim());
      scrollLead = cssSeconds(styles.getPropertyValue('--scroll-lead').trim());
      popInDuration = cssSeconds(styles.getPropertyValue('--pop-in').trim());
      popOutDuration = cssSeconds(styles.getPropertyValue('--pop-out').trim());
      easeScroll = scrollEasing(styles.getPropertyValue('--scroll-ease'));
      content.style.setProperty('--anchor-top', `${anchor}cqh`);
      content.style.setProperty('--anchor-bottom', `${100 - anchor}cqh`);

      const probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font-weight:700';
      probe.textContent = ' ';
      content.append(probe);
      const space = probe.getBoundingClientRect().width;
      probe.remove();

      const anchorPx = scroll.clientHeight * anchor / 100;
      for (const cue of scrollCues) {
        cue.y = Math.max(0, lineButtons[cue.index].offsetTop - anchorPx);
        const sweep = sweeps[cue.index];
        if (!sweep) continue;
        let position = 0;
        for (const word of sweep.words) {
          word.left = position;
          word.width = word.element.offsetWidth;
          word.start = pointTime(word.startPoint);
          word.end = pointTime(word.endPoint);
          const secondsPerPixel = (word.end - word.start) / (word.width || 1);
          for (const [index, letter] of word.letters.entries()) {
            const left = letter.layers[0].offsetLeft;
            const right = word.letters[index + 1]?.layers[0].offsetLeft ?? word.width;
            letter.start = word.start + left * secondsPerPixel;
            letter.end = word.start + right * secondsPerPixel;
          }
          position += word.width + space;
        }
      }
      syncLine(true);
    }

    function pointTime({ segment, fraction }) {
      const end = segment.end ?? (Number.isFinite(audio.duration)
        ? Math.max(segment.start, audio.duration)
        : segment.start + LINE_FALLBACK_DURATION);
      return segment.start + fraction * (end - segment.start);
    }

    function placeScroll(position) {
      if (position === scrollPosition) return;
      scrollPosition = position;
      content.style.transform = `translate3d(0, ${-position}px, 0)`;
    }

    function paintScroll(time, jump, interludeIndex, interludeStart) {
      if (browsing) return;
      const lead = jump ? 0 : scrollLead;
      const target = interludeIndex ?? Math.max(0, prefixLength(scrollCues, cue => cue.time <= time + lead) - 1);
      const cue = scrollCues[target];
      if (jump) {
        scrollIndex = target;
        scrollMove = undefined;
        afterJump = true;
        placeScroll(cue.y);
        return;
      }

      if (target !== scrollIndex) {
        // A close cue can interrupt a move. Start it from the current transform.
        const start = afterJump ? time : interludeStart ?? cue.time - scrollLead;
        scrollIndex = target;
        scrollMove = { start, from: scrollPosition, to: cue.y };
      }
      afterJump = false;
      if (!scrollMove) return;
      const progress = clampProgress((time - scrollMove.start) / scrollDuration);
      const eased = motion.matches || progress === 0 || progress === 1 ? progress : easeScroll(progress);
      placeScroll(scrollMove.from + (scrollMove.to - scrollMove.from) * eased);
      if (progress === 1) scrollMove = undefined;
    }

    function readClock(now, reset) {
      const actual = audio.currentTime;
      const moving = !audio.paused && !audio.ended && !audio.seeking && !buffering;
      let time = actual;
      if (moving && !reset && actual === clockTime) {
        time += (now - clockAnchor) / 1000 * audio.playbackRate;
      }
      if (reset || actual !== clockTime || Math.abs(time - actual) > CLOCK_TOLERANCE) {
        clockTime = actual;
        clockAnchor = now;
        time = actual;
      }
      return time + lyricOffset;
    }

    function syncLine(jump = false, now = performance.now()) {
      if (panel.hidden || outgoing || !scrollCues.length || audio.readyState < 1) return;
      const time = readClock(now, jump);
      const nextCueIndex = prefixLength(scrollCues, cue => cue.time <= time);
      const nextCue = scrollCues[nextCueIndex];
      // The intro starts at the beginning of the audio, even when lyrics use an offset.
      const interludeStart = nextCueIndex === 0 ? lyricOffset : nextCue?.interludeStart;
      const showNote = nextCue?.note && !audio.ended && time >= interludeStart &&
        nextCue.time >= interludeStart + MIN_INTERLUDE_DURATION;
      // Let the note finish its pop when playback reaches the first sung cue.
      const finishedCue = scrollCues[nextCueIndex - 1];
      const finishAge = time - finishedCue?.time;
      const finishing = !jump && !audio.ended && activeNote && finishedCue?.note === activeNote &&
        finishAge < popInDuration + popOutDuration;
      const note = showNote ? nextCue.note : finishing ? activeNote : undefined;
      if (note !== activeNote) {
        activeNote?.setAttribute('hidden', '');
        note?.removeAttribute('hidden');
        activeNote = note;
      }
      if (note) {
        const progress = showNote ? (time - interludeStart) / (nextCue.time - interludeStart) : 1;
        const fade = showNote ? 0 : clampProgress((finishAge - popInDuration) / popOutDuration);
        note.classList.toggle('is-popping', !showNote && finishAge < popInDuration);
        note.classList.toggle('is-flowing', !audio.paused && !audio.seeking && !buffering && !document.hidden);
        note.style.setProperty('--interlude-progress', progress.toFixed(4));
        note.style.setProperty('--interlude-opacity', (1 - fade).toFixed(4));
      }
      const index = showNote ? -1 : window.TamLyricsFormat.activeLineAt(lines, time);
      if (jump) {
        resumeTransitions();
        scroll.classList.add('is-syncing');
      }

      if (index !== activeIndex || jump) {
        lineButtons[recedingIndex]?.classList.remove('is-receding');
        const previous = lineButtons[activeIndex];
        previous?.removeAttribute('aria-current');
        const receding = !jump && Boolean(sweeps[activeIndex]);
        previous?.classList.toggle('is-receding', receding);
        recedingIndex = receding ? activeIndex : -1;
        activeIndex = index;
        lineButtons[index]?.setAttribute('aria-current', 'true');
      }

      const current = sweeps[activeIndex];
      const next = sweeps[nextCue?.index];
      if (upcomingSweep && upcomingSweep !== next && upcomingSweep !== current) {
        paintPop(upcomingSweep, 0, 0);
      }
      if (next && (next === upcomingSweep || next.letters[0].start <= time + POP_LEAD)) {
        paintPop(next, 0, prefixLength(next.letters, letter => letter.start <= time + POP_LEAD));
        upcomingSweep = next;
      } else {
        upcomingSweep = undefined;
      }

      const endTime = current?.words.at(-1).end;
      const sweepTime = audio.ended && time >= endTime ? Math.max(time, endTime + SWEEP_TAIL) : time;
      const writes = paintSweep(current, sweepTime, 3);
      const receding = sweeps[recedingIndex];
      if (receding) {
        const end = receding.words.at(-1).end;
        // Allow the final feather to clear after the next cue starts.
        if (end > (lines[index]?.time ?? time) || time >= end + SWEEP_TAIL) {
          paintSweep(receding, end + SWEEP_TAIL, 0);
          lineButtons[recedingIndex].classList.remove('is-receding');
          recedingIndex = -1;
        } else {
          paintSweep(receding, time, writes);
        }
      }

      paintScroll(time, jump, showNote ? nextCueIndex : undefined, showNote ? interludeStart : undefined);
      if (jump) {
        // Commit seek/resize state before allowing transitions again.
        content.getBoundingClientRect();
        scroll.classList.remove('is-syncing');
      }

      if (audio.paused || audio.ended || document.hidden || buffering || audio.seeking) {
        stopTracking();
      } else if (!playbackFrame) {
        playbackFrame = requestAnimationFrame(trackPlayback);
      }
    }

    function movePrefix(sweep, key, count, className) {
      const previous = sweep[key];
      for (let i = Math.min(previous, count); i < Math.max(previous, count); i++) {
        sweep.words[i].element.classList.toggle(className, i < count);
      }
      sweep[key] = count;
    }

    function paintPop(sweep, from, until) {
      const popping = sweep.letters.slice(from, until);
      for (const letter of sweep.popping) {
        if (!popping.includes(letter)) {
          for (const layer of letter.layers) layer.classList.remove('is-popping');
        }
      }
      for (const letter of popping) {
        if (!sweep.popping.includes(letter)) {
          for (const layer of letter.layers) layer.classList.add('is-popping');
        }
      }
      sweep.popping = popping;
    }

    function paintSweep(sweep, time, remaining) {
      if (!sweep) return remaining;
      const { words } = sweep;
      const started = prefixLength(words, word => word.start <= time);
      const spent = prefixLength(words, word => word.end <= time);
      const word = words[started - 1];
      let position = 0;
      if (word) {
        const progress = clampProgress((time - word.start) / (word.end - word.start || 1));
        position = word.left + word.width * (time >= word.end ? 1 : progress);
        if (time >= word.end) {
          const next = words[started];
          const gap = next ? next.left - position : edge;
          const duration = next ? next.start - word.end : SWEEP_TAIL;
          position += gap * clampProgress((time - word.end) / (duration || SWEEP_TAIL));
        }
      }

      const done = prefixLength(words, entry => entry.left + entry.width + edge - 0.001 <= position);
      movePrefix(sweep, 'done', done, 'is-done');
      movePrefix(sweep, 'spent', spent, 'is-spent');

      const { letters } = sweep;
      const popFrom = prefixLength(letters, letter => letter.end <= time);
      const popUntil = prefixLength(letters, letter => letter.start <= time + POP_LEAD);
      paintPop(sweep, popFrom, popUntil);

      // Only the current edge and the two preceding words can need a gradient update.
      const masked = words.slice(Math.max(0, started - 3), started);
      for (const entry of sweep.masked) {
        if (!masked.includes(entry)) entry.element.classList.remove('is-masking');
      }
      for (let i = masked.length - 1; i >= 0; i--) {
        const entry = masked[i];
        if (!sweep.masked.includes(entry)) entry.element.classList.add('is-masking');
        const front = Math.max(0, Math.min(entry.width + edge + pad, position - entry.left));
        if (entry.front === front || !remaining) continue;
        entry.element.style.setProperty('--e', `${front}px`);
        entry.front = front;
        remaining--;
      }
      sweep.masked = masked;
      return remaining;
    }

    function trackPlayback(now) {
      playbackFrame = 0;
      syncLine(false, now);
      if (!document.hidden && Date.now() - lastRequest >= REFRESH_INTERVAL) {
        fetchLyrics(Boolean(payload));
      }
    }

    function freezeTransitions() {
      frozenTransitions = content.getAnimations({ subtree: true })
        .filter(animation => animation.constructor.name === 'CSSTransition');
      for (const animation of frozenTransitions) animation.pause();
    }

    function resumeTransitions() {
      for (const animation of frozenTransitions) {
        if (animation.playState === 'paused') animation.play();
      }
      frozenTransitions = [];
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
      translationToggle.hidden = translations.size === 0 && !lines.some(line => line.translation);
      applyTranslation();
      const fragment = document.createDocumentFragment();
      lineButtons = lines.map(({ time, text, words, translation: inlineTranslation }, index) => {
        if (!text) return null; // An empty timed line marks a pause in the lyrics.
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'player-lyric-line';
        const label = document.createElement('span');
        label.className = 'player-lyric-text';
        const nextLine = lines[index + 1];
        const nextTime = nextLine?.time;
        // Plain LRC gives line starts only. Estimate its end when there is room for a break.
        // An explicit empty cue already gives the end, so keep that timestamp.
        const estimatedEnd = time + LINE_FALLBACK_DURATION;
        const lineEnd = nextLine?.text && nextTime >= estimatedEnd + MIN_INTERLUDE_DURATION ? estimatedEnd : nextTime;
        const segments = words?.map(segment => ({
          ...segment,
          // Some enhanced LRC files omit the final end marker.
          end: segment.end ?? Math.max(segment.start, Math.min(nextTime ?? Infinity, segment.start + 0.8))
        }));
        if (segments?.length) {
          const readable = document.createElement('span');
          readable.className = 'player-lyric-readable';
          readable.textContent = text;
          const visual = document.createElement('span');
          visual.setAttribute('aria-hidden', 'true');
          label.append(readable, visual);
          sweeps[index] = buildSweep(visual, segments);
        } else {
          label.classList.add('player-lyric-text-untimed');
          label.textContent = text;
        }
        const previousCue = scrollCues.at(-1);
        const interludeStart = previousCue?.end;
        const cue = { index, time, end: segments?.at(-1)?.end ?? lineEnd, interludeStart };
        if (!previousCue || time >= interludeStart + MIN_INTERLUDE_DURATION) {
          cue.note = createInterludeNote();
          button.append(cue.note);
        }
        scrollCues.push(cue);
        button.append(label);
        const translatedText = inlineTranslation || translations.get(time);
        if (translatedText) {
          const translation = document.createElement('span');
          translation.className = 'player-lyric-translation';
          translation.textContent = translatedText;
          button.append(translation);
        }
        button.addEventListener('click', () => {
          setBrowsing(false);
          seek(Math.max(0, time - lyricOffset));
          syncLine(true);
        });
        fragment.append(button);
        return button;
      });
      content.append(fragment);
      measureLyrics();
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
        ? readTimedLyrics(data)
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
      scrollMove = undefined;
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
      measureLyrics();
    });
    retry.addEventListener('click', () => fetchLyrics());
    follow.addEventListener('click', () => {
      scroll.focus({ preventScroll: true });
      setBrowsing(false);
      syncLine(true);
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
    const layout = new ResizeObserver(() => measureLyrics());
    layout.observe(scroll);
    layout.observe(content);
    document.fonts.ready.then(measureLyrics);
    document.fonts.addEventListener('loadingdone', measureLyrics);

    motion.addEventListener('change', () => {
      if (motion.matches) {
        incoming?.cancel();
        outgoing?.finish();
      }
      syncLine(true);
    });
    document.addEventListener('visibilitychange', () => syncLine(true));
    for (const event of ['seeking', 'seeked', 'loadedmetadata', 'durationchange', 'ratechange']) {
      audio.addEventListener(event, () => {
        if (event === 'durationchange' || event === 'loadedmetadata') measureLyrics();
        else if (event === 'ratechange') {
          clockTime = NaN;
          syncLine();
        } else {
          if (event === 'seeking') setBrowsing(false);
          syncLine(true);
        }
      });
    }
    audio.addEventListener('waiting', () => {
      buffering = true;
      syncLine();
      freezeTransitions();
    });
    audio.addEventListener('playing', () => {
      buffering = false;
      clockTime = NaN;
      resumeTransitions();
      syncLine();
    });
    audio.addEventListener('pause', () => {
      syncLine();
      freezeTransitions();
    });
    audio.addEventListener('ended', () => syncLine());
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
        buffering = false;
        clearRequest();
        if (mode === 'closed') {
          fetchLyrics();
          return;
        }
        mode = 'auto';
        if (!panel.hidden) fadePreviousTrack();
        showTrack();
      },
      setOffset(seconds) {
        if (!Number.isFinite(seconds)) return;
        lyricOffset = seconds;
        syncLine(true);
      },
      close
    };
  };
}());
