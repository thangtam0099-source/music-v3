const { createHash } = require('node:crypto');
const { MAX_LENGTH, parseLrc, parseTranslation } = require('../public/js/lyrics-format');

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
    plain: typeof body.lyrics_plain === 'string' ? body.lyrics_plain : '',
    translation: typeof body.lyrics_translation === 'string' ? body.lyrics_translation : ''
  };
}

function lyricsFingerprint(fields) {
  const content = fields ? [fields.enabled, fields.source, fields.lrclibId, fields.synced, fields.plain] : null;
  if (fields?.translation) content.push(fields.translation);
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

function lyricsRevision(raw) {
  return lyricsFingerprint(readLyrics(raw));
}

function lyricsConflict(draft) {
  return {
    status: 409,
    error: 'Lời bài hát đã thay đổi ở phiên khác. Mở lại trang sửa để xem bản mới trước khi lưu.',
    draft
  };
}

function saveLyrics(body, existing = null) {
  if (body.lyrics_present !== '1') return { value: existing };

  const draft = lyricsDraft(body);
  if (body.lyrics_translation === undefined) draft.translation = readLyrics(existing)?.translation || '';
  for (const field of ['lyrics_synced', 'lyrics_plain', 'lyrics_translation']) {
    if (body[field] !== undefined && typeof body[field] !== 'string') {
      return { error: 'Nội dung lời bài hát không hợp lệ.', draft };
    }
  }

  // The browser counts LF in textarea maxlength, but submits those lines as CRLF.
  const normalizedSynced = draft.synced.replace(/\r\n?/g, '\n');
  const normalizedPlain = draft.plain.replace(/\r\n?/g, '\n');
  const normalizedTranslation = draft.translation.replace(/\r\n?/g, '\n');
  if ([normalizedSynced, normalizedPlain, normalizedTranslation].some(text => text.length > MAX_LENGTH)) {
    return { error: 'Mỗi phần lời bài hát được nhập tối đa 20.000 ký tự.', draft };
  }
  const synced = normalizedSynced.trim();
  const plain = normalizedPlain.trim();
  const translation = normalizedTranslation.trim();
  const { error, lines } = parseLrc(synced);
  if (error) return { error, draft };
  const translated = parseTranslation(translation, lines);
  if (translated.error) return { error: `Bản dịch: ${translated.error}`, draft };

  const lrclibId = draft.source === 'lrclib' ? Number(draft.lrclibId) : null;
  if ((synced || plain) && draft.source === 'lrclib' &&
      (!/^\d+$/.test(draft.lrclibId) || !Number.isSafeInteger(lrclibId) || lrclibId < 1)) {
    return { error: 'Hãy chọn một kết quả LRCLIB hoặc đổi nguồn sang nhập thủ công.', draft };
  }

  const fields = synced || plain ? { enabled: draft.enabled, source: draft.source, lrclibId, synced, plain } : null;
  if (translation) fields.translation = translation;
  const incoming = lyricsFingerprint(fields);
  const current = lyricsRevision(existing);
  // A form that still contains its original lyrics is a metadata-only edit.
  if (incoming === current || incoming === body.lyrics_revision) return { value: existing };
  if (typeof body.lyrics_revision === 'string' && body.lyrics_revision !== current) {
    return lyricsConflict(draft);
  }
  return { draft, value: fields ? JSON.stringify({ ...fields, updatedAt: new Date().toISOString() }) : null };
}

function lyricsForListener(raw) {
  const stored = readLyrics(raw);
  if (!stored) return { status: 'unconfigured' };
  if (!stored.enabled) return { status: 'disabled' };
  if (stored.synced || stored.plain) {
    const lyrics = { status: 'ready', synced: stored.synced, plain: stored.plain };
    if (stored.translation) lyrics.translation = stored.translation;
    return lyrics;
  }
  return { status: 'empty' };
}

module.exports = { readLyrics, saveLyrics, lyricsForListener, lyricsRevision, lyricsConflict };
