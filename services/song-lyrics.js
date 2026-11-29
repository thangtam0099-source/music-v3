const { MAX_LENGTH, parseLrc } = require('../public/js/lyrics-format');

function readLyrics(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function lyricsDraft(body) {
  return {
    enabled: body.lyrics_enabled === '1',
    source: body.lyrics_source === 'lrclib' ? 'lrclib' : 'manual',
    lrclibId: typeof body.lyrics_lrclib_id === 'string' ? body.lyrics_lrclib_id : '',
    synced: typeof body.lyrics_synced === 'string' ? body.lyrics_synced : '',
    plain: typeof body.lyrics_plain === 'string' ? body.lyrics_plain : ''
  };
}

function saveLyrics(body, existing = null) {
  if (body.lyrics_present !== '1') return { value: existing };

  const draft = lyricsDraft(body);
  for (const field of ['lyrics_synced', 'lyrics_plain']) {
    if (body[field] !== undefined && typeof body[field] !== 'string') {
      return { error: 'Nội dung lời bài hát không hợp lệ.', draft };
    }
    if (body[field]?.length > MAX_LENGTH) {
      return { error: 'Mỗi phần lời bài hát được nhập tối đa 20.000 ký tự.', draft };
    }
  }

  const synced = draft.synced.replace(/\r\n?/g, '\n').trim();
  const plain = draft.plain.replace(/\r\n?/g, '\n').trim();
  if (!synced && !plain) return { value: null };

  const { error } = parseLrc(synced);
  if (error) return { error, draft };

  const lrclibId = draft.source === 'lrclib' ? Number(draft.lrclibId) : null;
  if (draft.source === 'lrclib' && (!/^\d+$/.test(draft.lrclibId) || !Number.isSafeInteger(lrclibId) || lrclibId < 1)) {
    return { error: 'Hãy chọn một kết quả LRCLIB hoặc đổi nguồn sang nhập thủ công.', draft };
  }

  const fields = { enabled: draft.enabled, source: draft.source, lrclibId, synced, plain };
  const previous = readLyrics(existing);
  if (previous && Object.entries(fields).every(([key, value]) => previous[key] === value)) {
    return { value: existing };
  }
  return { value: JSON.stringify({ ...fields, updatedAt: new Date().toISOString() }) };
}

function lyricsForListener(raw) {
  const stored = readLyrics(raw);
  if (!stored) return { status: 'unconfigured' };
  if (!stored.enabled) return { status: 'disabled' };
  if (stored.synced || stored.plain) {
    return { status: 'ready', synced: stored.synced, plain: stored.plain };
  }
  return { status: 'empty' };
}

module.exports = { readLyrics, saveLyrics, lyricsForListener };
