const express = require('express');
const router  = express.Router();
const { db, songColumns } = require('../database/db');
const { requireAdmin }         = require('../middleware/auth');
const { deleteFromCloudinary } = require('../config/cloudinary');
const { readLyrics, saveLyrics, lyricsRevision, lyricsConflict } = require('../services/song-lyrics');
const { searchLyrics } = require('../services/lrclib');

// ── Xóa file trên Cloudinary ─────────────────────
function deleteFile(url) {
  if (url && url.includes('cloudinary.com'))
    deleteFromCloudinary(url).catch(() => {});
}

async function getSettings() {
  const { rows } = await db.execute('SELECT * FROM settings WHERE id = 1');
  return rows[0] || {};
}

function base(extra) {
  return {
    user: null, songs: [], albums: [], editSong: null, editAlbum: null, settings: {},
    totalSongs: 0, totalUsers: 0, recentSongs: [],
    message: null, error: null, lyricsDraft: null, lyricsVersion: null, lyricsError: null, lyricsHasConflict: false, songDraft: null,
    // Truyền Cloudinary config cho client-side upload
    cloudName:    process.env.CLOUDINARY_CLOUD_NAME    || '',
    uploadPreset: process.env.CLOUDINARY_UPLOAD_PRESET || '',
    ...extra
  };
}

async function getAlbumSongs(albumId) {
  const { rows } = await db.execute(
    `SELECT ${songColumns} FROM album_songs a JOIN music m ON m.id = a.song_id
     WHERE a.album_id = ? ORDER BY a.position ASC, m.id ASC`, [albumId]
  );
  return rows;
}

async function getAlbumRows() {
  const { rows: albums } = await db.execute('SELECT * FROM albums ORDER BY created_at DESC');
  const { rows: links } = await db.execute('SELECT album_id, COUNT(*) AS song_count FROM album_songs GROUP BY album_id');
  return albums.map(album => ({
    ...album,
    songCount: Number(links.find(link => Number(link.album_id) === Number(album.id))?.song_count || 0)
  }));
}

// ── GET /admin ──────────────────────────────────
router.get('/', requireAdmin, async (req, res) => {
  const { rows: songs }  = await db.execute('SELECT COUNT(*) as c FROM music');
  const { rows: users }  = await db.execute('SELECT COUNT(*) as c FROM users');
  const { rows: recent } = await db.execute(`SELECT ${songColumns} FROM music ORDER BY created_at DESC LIMIT 5`);
  res.render('admin', base({
    user: req.session.user, page: 'dashboard', settings: await getSettings(),
    totalSongs: Number(songs[0].c), totalUsers: Number(users[0].c), recentSongs: recent
  }));
});

// ── GET /admin/songs ────────────────────────────
async function renderSongEditor(req, res, editSong = null, extra = {}) {
  const { rows: songs } = await db.execute(`SELECT ${songColumns} FROM music ORDER BY created_at DESC`);
  res.render('admin', base({
    user: req.session.user, page: 'songs', songs, editSong, settings: await getSettings(),
    lyricsDraft: readLyrics(editSong?.lyrics_config), lyricsVersion: lyricsRevision(editSong?.lyrics_config),
    message: req.query.message || null, ...extra
  }));
}

router.get('/songs', requireAdmin, async (req, res, next) => {
  try {
    await renderSongEditor(req, res);
  } catch (error) {
    next(error);
  }
});

router.post('/songs/lyrics/search', requireAdmin, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!req.is('application/json')) return res.status(415).json({ error: 'Yêu cầu tìm kiếm không hợp lệ.' });
  const { title, artist, album = '', duration = null } = req.body || {};
  if ([title, artist, album].some(value => typeof value !== 'string' || value.length > 200) ||
      !title.trim() || !artist.trim() ||
      (duration !== null && (!Number.isFinite(duration) || duration <= 0 || duration > 86400))) {
    return res.status(400).json({ error: 'Kiểm tra tên bài hát, nghệ sĩ, album và thời lượng.' });
  }
  try {
    const results = await searchLyrics({ title: title.trim(), artist: artist.trim(), album: album.trim(), duration });
    res.json({ results });
  } catch (error) {
    if (error.retryAfter) res.set('Retry-After', String(error.retryAfter));
    if (error.status) return res.status(error.status).json({ error: error.message, retryAfter: error.retryAfter });
    console.error('[LRCLIB]', error.message);
    res.status(502).json({ error: 'Không thể kết nối LRCLIB. Vui lòng thử lại.' });
  }
});

router.get('/albums', requireAdmin, async (req, res) => {
  const { rows: songs } = await db.execute(`SELECT ${songColumns} FROM music ORDER BY title COLLATE NOCASE ASC`);
  res.render('admin', base({
    user: req.session.user, page: 'albums', songs, albums: await getAlbumRows(),
    settings: await getSettings(), message: req.query.message || null
  }));
});

router.get('/albums/edit/:id', requireAdmin, async (req, res) => {
  const { rows } = await db.execute('SELECT * FROM albums WHERE id = ?', [req.params.id]);
  if (!rows[0]) return res.redirect('/admin/albums');
  const { rows: songs } = await db.execute(`SELECT ${songColumns} FROM music ORDER BY title COLLATE NOCASE ASC`);
  const albumSongs = await getAlbumSongs(req.params.id);
  res.render('admin', base({
    user: req.session.user, page: 'albums', songs, albums: await getAlbumRows(),
    editAlbum: { ...rows[0], songIds: albumSongs.map(song => Number(song.id)) },
    settings: await getSettings()
  }));
});

async function saveAlbumSongs(albumId, songIds) {
  await db.execute('DELETE FROM album_songs WHERE album_id = ?', [albumId]);
  const ids = (Array.isArray(songIds) ? songIds : songIds ? [songIds] : [])
    .map(id => parseInt(id, 10)).filter(Number.isInteger);
  for (let position = 0; position < ids.length; position++) {
    await db.execute(
      'INSERT OR IGNORE INTO album_songs (album_id, song_id, position) VALUES (?, ?, ?)',
      [albumId, ids[position], position]
    );
  }
}

router.post('/albums/add', requireAdmin, async (req, res) => {
  const { name, description, thumbnail_url, songIds } = req.body;
  if (!name?.trim()) return res.redirect('/admin/albums?message=Tên album không được để trống');
  const result = await db.execute(
    'INSERT INTO albums (name, description, thumbnail) VALUES (?, ?, ?)',
    [name.trim(), description?.trim() || null, thumbnail_url || null]
  );
  await saveAlbumSongs(result.lastInsertRowid, songIds);
  res.redirect('/admin/albums?message=Đã thêm album thành công!');
});

router.post('/albums/edit/:id', requireAdmin, async (req, res) => {
  const { rows } = await db.execute('SELECT * FROM albums WHERE id = ?', [req.params.id]);
  if (!rows[0]) return res.redirect('/admin/albums');
  const { name, description, thumbnail_url, songIds } = req.body;
  if (!name?.trim()) return res.redirect(`/admin/albums/edit/${req.params.id}?message=Tên album không được để trống`);
  if (thumbnail_url && thumbnail_url !== rows[0].thumbnail) deleteFile(rows[0].thumbnail);
  await db.execute(
    'UPDATE albums SET name = ?, description = ?, thumbnail = ? WHERE id = ?',
    [name.trim(), description?.trim() || null, thumbnail_url || rows[0].thumbnail, req.params.id]
  );
  await saveAlbumSongs(req.params.id, songIds);
  res.redirect('/admin/albums?message=Đã cập nhật album!');
});

router.post('/albums/delete/:id', requireAdmin, async (req, res) => {
  const { rows } = await db.execute('SELECT * FROM albums WHERE id = ?', [req.params.id]);
  if (rows[0]) {
    deleteFile(rows[0].thumbnail);
    await db.execute('DELETE FROM album_songs WHERE album_id = ?', [req.params.id]);
    await db.execute('DELETE FROM albums WHERE id = ?', [req.params.id]);
  }
  res.redirect('/admin/albums?message=Đã xóa album!');
});

// ── GET /admin/songs/edit/:id ───────────────────
router.get('/songs/edit/:id', requireAdmin, async (req, res, next) => {
  try {
    const { rows } = await db.execute('SELECT * FROM music WHERE id = ?', [req.params.id]);
    if (!rows[0]) return res.redirect('/admin/songs');
    await renderSongEditor(req, res, rows[0]);
  } catch (error) {
    next(error);
  }
});

function renderLyricsError(req, res, song, lyrics) {
  return renderSongEditor(req, res.status(lyrics.status || 422), song, {
    songDraft: req.body, lyricsDraft: lyrics.draft, lyricsError: lyrics.error, lyricsHasConflict: lyrics.status === 409,
    lyricsVersion: typeof req.body.lyrics_revision === 'string' ? req.body.lyrics_revision : lyricsRevision(song?.lyrics_config)
  });
}

// ── POST /admin/songs/add ───────────────────────
// Nhận URL Cloudinary từ client (browser đã upload trực tiếp)
router.post('/songs/add', requireAdmin, async (req, res, next) => {
  try {
    const { title, artist, album, description, music_url, image_url, is_hot, hot_label } = req.body;

    if (!title || !artist)
      return res.redirect('/admin/songs?message=Thiếu tên bài hoặc ca sĩ');
    if (!music_url)
      return res.redirect('/admin/songs?message=Vui lòng upload file mp3');

    const lyrics = saveLyrics(req.body);
    if (lyrics.error) return await renderLyricsError(req, res, null, lyrics);

    const hotFlag = is_hot === 'on' || is_hot === '1' || is_hot === true ? 1 : 0;
    const label = hotFlag ? (hot_label?.trim() || 'HOT') : null;

    await db.execute(
      `INSERT INTO music (title, artist, album, description, image, music_file, is_hot, hot_label, lyrics_config)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title.trim(), artist.trim(),
        album?.trim()       || null,
        description?.trim() || null,
        image_url || null,
        music_url,
        hotFlag,
        label,
        lyrics.value
      ]
    );
    res.redirect('/admin/songs?message=Đã thêm bài hát thành công!');
  } catch (error) {
    next(error);
  }
});

// ── POST /admin/songs/edit/:id ──────────────────
router.post('/songs/edit/:id', requireAdmin, async (req, res, next) => {
  try {
    const { rows } = await db.execute('SELECT * FROM music WHERE id = ?', [req.params.id]);
    const song = rows[0];
    if (!song) return res.redirect('/admin/songs');

    const { title, artist, album, description, music_url, image_url, is_hot, hot_label } = req.body;

    const lyrics = saveLyrics(req.body, song.lyrics_config);
    if (lyrics.error) return await renderLyricsError(req, res, song, lyrics);

    const hotFlag = is_hot === 'on' || is_hot === '1' || is_hot === true ? 1 : 0;
    const label = hotFlag ? (hot_label?.trim() || 'HOT') : null;

    const lyricsChanged = Number(lyrics.value !== song.lyrics_config);
    const result = await db.execute(
      `UPDATE music SET title=?, artist=?, album=?, description=?, image=?, music_file=?, is_hot=?, hot_label=?,
       lyrics_config=CASE WHEN ? THEN ? ELSE lyrics_config END
       WHERE id=? AND (? = 0 OR lyrics_config IS ?)`,
      [
        title?.trim()       || song.title,
        artist?.trim()      || song.artist,
        album?.trim()       || null,
        description?.trim() || null,
        image_url  || song.image,
        music_url  || song.music_file,
        hotFlag,
        label,
        lyricsChanged,
        lyrics.value,
        req.params.id,
        lyricsChanged,
        song.lyrics_config
      ]
    );
    if (!result.rowsAffected) {
      const latest = (await db.execute('SELECT * FROM music WHERE id = ?', [req.params.id])).rows[0];
      if (!latest) return res.redirect('/admin/songs');
      return await renderLyricsError(req, res, latest, lyricsConflict(lyrics.draft));
    }

    // Chỉ dọn file cũ sau khi cập nhật thành công.
    if (music_url && music_url !== song.music_file) deleteFile(song.music_file);
    if (image_url && image_url !== song.image) deleteFile(song.image);

    const changed = lyricsChanged ? `&lyricsUpdated=${Number(song.id)}` : '';
    res.redirect(`/admin/songs?message=Đã cập nhật bài hát!${changed}`);
  } catch (error) {
    next(error);
  }
});

// ── POST /admin/songs/delete/:id ────────────────
router.post('/songs/delete/:id', requireAdmin, async (req, res) => {
  const { rows } = await db.execute('SELECT * FROM music WHERE id = ?', [req.params.id]);
  if (rows[0]) {
    deleteFile(rows[0].music_file);
    deleteFile(rows[0].image);
    await db.execute('DELETE FROM music WHERE id = ?', [req.params.id]);
  }
  res.redirect('/admin/songs?message=Đã xóa bài hát!');
});

// ── GET /admin/settings ─────────────────────────
router.get('/settings', requireAdmin, async (req, res) => {
  res.render('admin', base({
    user: req.session.user, page: 'settings', settings: await getSettings(),
    message: req.query.message || null
  }));
});

router.get('/feedback', requireAdmin, async (req, res, next) => {
  const cursor = Number(req.query.before);
  const before = Number.isSafeInteger(cursor) && cursor > 0 ? cursor : null;
  const pageSize = 25;
  try {
    const { rows } = await db.execute(
      `SELECT id, message, created_at FROM feedback ${before ? 'WHERE id < ?' : ''} ORDER BY id DESC LIMIT ?`,
      before ? [before, pageSize + 1] : [pageSize + 1]
    );
    const feedback = rows.slice(0, pageSize);
    res.render('admin', base({
      user: req.session.user, page: 'feedback', settings: await getSettings(), feedback,
      before, nextBefore: rows.length > pageSize ? feedback.at(-1).id : null
    }));
  } catch (error) {
    next(error);
  }
});

// ── POST /admin/settings/update ─────────────────
// Nhận URL Cloudinary và nội dung footer từ form cài đặt
router.post('/settings/update', requireAdmin, async (req, res) => {
  const allowed = ['logo', 'banner', 'background', 'login_background'];
  const socialFields = ['facebook_url', 'messenger_url', 'zalo_url'];
  const settings = await getSettings();

  for (const type of allowed) {
    const url = req.body[type];
    if (url && url !== settings[type]) {
      if (settings[type]) deleteFile(settings[type]);
      await db.execute(`UPDATE settings SET ${type} = ? WHERE id = 1`, [url]);
    }
  }

  const footerFields = ['footer_title', 'footer_text', 'footer_copyright'];
  for (const field of footerFields) {
    const value = typeof req.body[field] === 'string' ? req.body[field].trim() : '';
    await db.execute(`UPDATE settings SET ${field} = ? WHERE id = 1`, [value || null]);
  }

  for (const field of socialFields) {
    const value = typeof req.body[field] === 'string' ? req.body[field].trim() : '';
    if (value) {
      try {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error('invalid protocol');
      } catch {
        return res.redirect('/admin/settings?message=Liên kết mạng xã hội phải bắt đầu bằng http:// hoặc https://');
      }
    }
    await db.execute(`UPDATE settings SET ${field} = ? WHERE id = 1`, [value || null]);
  }

  res.redirect('/admin/settings?message=Đã cập nhật giao diện thành công!');
});

module.exports = router;
