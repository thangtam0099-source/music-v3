(function () {
  'use strict';

  // The save redirect runs only after SQLite/Turso has committed the new lyrics.
  const currentUrl = new URL(location.href);
  const updatedId = Number(currentUrl.searchParams.get('lyricsUpdated'));
  if (Number.isSafeInteger(updatedId) && updatedId > 0) {
    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel('tam-music-lyrics');
      channel.postMessage(updatedId);
      channel.close();
    }
    currentUrl.searchParams.delete('lyricsUpdated');
    history.replaceState(history.state, '', currentUrl);
  }

  const form = document.getElementById('songForm');
  if (!form) return;
  const { title, artist, album, lyrics_synced: synced, lyrics_plain: plain, lyrics_translation: translation, lyrics_enabled: enabled,
    lyrics_source: source, lyrics_lrclib_id: recordId, music_url: musicUrl } = form.elements;
  const search = document.getElementById('lyricsSearch');
  const duration = document.getElementById('lyricsDuration');
  const context = document.getElementById('lyricsSongContext');
  const results = document.getElementById('lyricsSearchResults');
  const searchStatus = document.getElementById('lyricsSearchStatus');
  const formatStatus = document.getElementById('lyricsFormatStatus');
  const editStatus = document.getElementById('lyricsEditStatus');
  const sourceRecord = document.getElementById('lyricsSourceRecord');
  const mp3Input = document.getElementById('mp3Input');
  let request;
  let measuredSource;
  let measuredDuration;
  let visibilityChosen = Boolean(form.querySelector('[name="lyrics_present"]').dataset.configured);

  function setStatus(element, message, error = false) {
    if (element.textContent !== message) element.textContent = message;
    element.classList.toggle('is-error', error);
  }

  function updateContext() {
    context.textContent = [title.value.trim(), artist.value.trim()].filter(Boolean).join(' · ') ||
      'Chưa nhập tên bài hát và nghệ sĩ';
  }

  function updateSource() {
    sourceRecord.textContent = source.value === 'lrclib'
      ? (recordId.value ? `Bản ghi LRCLIB #${recordId.value}` : 'Chưa chọn bản ghi LRCLIB')
      : '';
  }

  function validate() {
    const parsed = window.TamLyricsFormat.parseLrc(synced.value);
    const needsRecord = source.value === 'lrclib' && !recordId.value && (synced.value.trim() || plain.value.trim());
    const translated = window.TamLyricsFormat.parseTranslation(translation.value, parsed.lines || []);
    const translationError = !parsed.error && translated.error ? `Bản dịch: ${translated.error}` : '';
    const sourceError = needsRecord ? 'Hãy chọn một kết quả LRCLIB hoặc đổi nguồn sang nhập thủ công.' : '';
    const message = parsed.error || translationError || sourceError;
    synced.setCustomValidity(parsed.error || '');
    synced.setAttribute('aria-invalid', String(Boolean(parsed.error)));
    translation.setCustomValidity(translationError);
    translation.setAttribute('aria-invalid', String(Boolean(translationError)));
    source.setCustomValidity(sourceError);
    setStatus(formatStatus, message || (parsed.lines.length ? `${parsed.lines.length} mốc thời gian hợp lệ.` : ''), Boolean(message));
    return !message;
  }

  function getDuration(signal) {
    if (duration.value) return Number(duration.value);
    const media = mp3Input.files[0] || musicUrl.value;
    if (!media) return null;
    if (media === measuredSource) return measuredDuration;

    return new Promise(resolve => {
      const probe = document.createElement('audio');
      probe.preload = 'metadata';
      const blobUrl = typeof media === 'string' ? null : URL.createObjectURL(media);

      function finish(seconds) {
        clearTimeout(deadline);
        signal.removeEventListener('abort', abort);
        probe.removeAttribute('src');
        probe.load();
        if (blobUrl) URL.revokeObjectURL(blobUrl);
        if (seconds) {
          measuredSource = media;
          measuredDuration = seconds;
        }
        resolve(seconds);
      }
      const abort = () => finish(null);
      const deadline = setTimeout(abort, 2200);
      signal.addEventListener('abort', abort, { once: true });
      probe.addEventListener('loadedmetadata', () => {
        finish(Number.isFinite(probe.duration) && probe.duration >= 1 && probe.duration <= 86400 ? probe.duration : null);
      }, { once: true });
      probe.addEventListener('error', abort, { once: true });
      probe.src = blobUrl || media;
    });
  }

  function invalidateSearch() {
    request?.abort();
    request = null;
    search.disabled = false;
    results.replaceChildren();
    results.hidden = true;
    results.removeAttribute('aria-busy');
    setStatus(searchStatus, '');
  }

  function formatDuration(seconds) {
    if (!Number.isFinite(seconds)) return 'Chưa rõ thời lượng';
    const total = Math.round(seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  function useResult(result) {
    synced.value = result.synced;
    plain.value = result.plain;
    source.value = 'lrclib';
    recordId.value = result.id;
    // Newly imported lyrics are visible by default. Keep the explicit setting
    // when the Admin is replacing lyrics that have already been configured.
    if (!visibilityChosen) enabled.checked = true;
    visibilityChosen = true;
    updateSource();
    validate();
    editStatus.textContent = 'Đã chọn kết quả. Lưu bài hát để áp dụng.';
  }

  function renderResults(records) {
    const cards = records.map(record => {
      const card = document.createElement('article');
      card.className = 'lyrics-search-result';
      const title = document.createElement('h5');
      title.textContent = record.title;
      const metadata = document.createElement('p');
      metadata.textContent = [record.artist, record.album || 'Chưa rõ album', formatDuration(record.duration)].filter(Boolean).join(' · ');
      const types = document.createElement('p');
      const matching = [
        record.synced ? 'Đồng bộ (Synced Lyrics)' : 'Văn bản (Plain Lyrics)',
        record.albumMatches && 'Trùng album',
        record.durationDiff !== null && `Lệch ${Math.round(record.durationDiff)} giây`
      ];
      types.className = 'lyrics-result-type';
      types.textContent = matching.filter(Boolean).join(' · ');

      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'Xem trước lời';
      const preview = document.createElement('pre');
      preview.textContent = record.synced || record.plain;
      details.append(summary, preview);
      const select = document.createElement('button');
      select.className = 'btn btn-secondary btn-sm';
      select.type = 'button';
      select.textContent = 'Dùng bản này';
      select.setAttribute('aria-pressed', String(Number(recordId.value) === record.id && source.value === 'lrclib'));
      select.addEventListener('click', () => {
        useResult(record);
        for (const button of results.querySelectorAll('button[aria-pressed]')) {
          button.setAttribute('aria-pressed', String(button === select));
        }
      });
      card.append(title, metadata, types, details, select);
      return card;
    });
    results.replaceChildren(...cards);
    results.hidden = cards.length === 0;
  }

  async function lookup() {
    invalidateSearch();
    const query = { title: title.value.trim(), artist: artist.value.trim(), album: album.value.trim() };
    if (!query.title || !query.artist) {
      setStatus(searchStatus, 'Nhập tên bài hát và nghệ sĩ trước khi tìm.', true);
      (query.title ? artist : title).focus();
      return;
    }
    if (!duration.reportValidity()) return;

    const controller = new AbortController();
    request = controller;
    search.disabled = true;
    results.setAttribute('aria-busy', 'true');
    setStatus(searchStatus, 'Đang tìm lời bài hát…');
    try {
      query.duration = await getDuration(controller.signal);
      if (request !== controller) return;
      const response = await fetch('/admin/songs/lyrics/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(query),
        signal: controller.signal
      });
      if (response.redirected) throw new Error('Phiên Admin đã hết hạn. Đăng nhập lại để tìm lời.');
      const data = await response.json().catch(() => null);
      if (request !== controller) return;
      if (!response.ok || !Array.isArray(data?.results)) {
        const wait = data?.retryAfter ? ` Thử lại sau ${data.retryAfter} giây.` : '';
        throw new Error((data?.error || 'Không thể kết nối LRCLIB. Vui lòng thử lại.') + wait);
      }
      renderResults(data.results);
      setStatus(searchStatus, data.results.length
        ? `${data.results.length} kết quả. Xem trước lời và đối chiếu bản thu trước khi chọn.`
        : 'Không tìm thấy lời bài hát trên LRCLIB. Bạn có thể nhập lời thủ công.');
    } catch (error) {
      if (request === controller) setStatus(searchStatus, error instanceof TypeError
        ? 'Không thể kết nối để tìm lời LRCLIB. Vui lòng thử lại.' : error.message, true);
    } finally {
      if (request === controller) {
        request = null;
        search.disabled = false;
        results.removeAttribute('aria-busy');
      }
    }
  }

  for (const field of [title, artist, album, duration, mp3Input]) {
    field.addEventListener('input', () => {
      updateContext();
      invalidateSearch();
    });
  }
  for (const field of [synced, plain, translation]) field.addEventListener('input', validate);
  enabled.addEventListener('change', () => { visibilityChosen = true; });
  source.addEventListener('change', () => {
    updateSource();
    validate();
    for (const button of results.querySelectorAll('button[aria-pressed]')) button.setAttribute('aria-pressed', 'false');
  });
  form.addEventListener('submit', event => {
    if (validate()) return;
    event.preventDefault();
    form.reportValidity();
  });
  document.getElementById('lyricsClear').addEventListener('click', () => {
    synced.value = '';
    plain.value = '';
    translation.value = '';
    source.value = 'manual';
    recordId.value = '';
    enabled.checked = false;
    visibilityChosen = false;
    updateSource();
    validate();
    editStatus.textContent = 'Đã bỏ lời trong form. Lưu bài hát để xóa lời đã lưu.';
    for (const button of results.querySelectorAll('button[aria-pressed]')) button.setAttribute('aria-pressed', 'false');
  });
  search.addEventListener('click', lookup);
  window.addEventListener('pagehide', invalidateSearch);
  updateSource();
  const updatedTime = form.querySelector('.lyrics-editor-time');
  if (updatedTime) updatedTime.textContent = new Date(updatedTime.dateTime).toLocaleString('vi-VN');
}());
