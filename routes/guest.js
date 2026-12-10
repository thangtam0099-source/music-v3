const express = require('express');
const router  = express.Router();
const { db, songColumns } = require('../database/db');
const { lyricsForListener } = require('../services/song-lyrics');
const { readSearchQuery, normalizeSearch, songRelevance } = require('../services/song-search');
const { searchYouTube } = require('../services/youtube');

router.post('/api/youtube-search', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const q = readSearchQuery(req.body?.q);
  const query = normalizeSearch(q);
  if (!query || q.length > 160) return res.status(400).json({ status: 'invalid', videos: [] });

  try {
    const { rows } = await db.execute('SELECT title, artist FROM music');
    if (rows.some(song => songRelevance(song, query) < 3)) {
      return res.json({ status: 'library', videos: [] });
    }
    res.json(await searchYouTube(q));
  } catch (error) {
    next(error);
  }
});

router.get('/api/songs/:id/lyrics', async (req, res, next) => {
  res.set('Cache-Control', 'private, no-cache');
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(404).json({ status: 'missing' });
  try {
    const { rows } = await db.execute('SELECT lyrics_config FROM music WHERE id = ?', [id]);
    if (!rows[0]) return res.status(404).json({ status: 'missing' });
    res.json(lyricsForListener(rows[0].lyrics_config));
  } catch (error) {
    next(error);
  }
});

// Gợi ý nhanh dùng chung dữ liệu bài hát với tìm kiếm trang chủ.
router.get('/api/search-suggestions', async (req, res, next) => {
  const query = normalizeSearch(readSearchQuery(req.query.q));

  if (!query) return res.json({ suggestions: [] });

  try {
    const { rows } = await db.execute(
      'SELECT id, title, artist, album, image, description FROM music ORDER BY title COLLATE NOCASE ASC'
    );
    const suggestions = rows
      .map(song => ({ song, relevance: songRelevance(song, query) }))
      .filter(({ relevance }) => Number.isFinite(relevance))
      .sort((a, b) => a.relevance - b.relevance)
      .slice(0, 8)
      .map(({ song: { id, title, artist, album, image } }) => ({ id, title, artist, album, image }));
    res.json({ suggestions });
  } catch (err) {
    next(err);
  }
});

async function getAlbumSongs(albumId) {
  const { rows } = await db.execute(
    `SELECT ${songColumns} FROM album_songs a JOIN music m ON m.id = a.song_id
     WHERE a.album_id = ? ORDER BY a.position ASC, m.id ASC`, [albumId]
  );
  return rows;
}

router.get('/albums', async (req, res) => {
  const { rows: albums } = await db.execute(`
    SELECT a.*, COUNT(s.song_id) AS song_count
    FROM albums a LEFT JOIN album_songs s ON s.album_id = a.id
    GROUP BY a.id ORDER BY a.created_at DESC
  `);
  const { rows: settingsR } = await db.execute('SELECT * FROM settings WHERE id = 1');
  res.render('albums', { user: req.session.user, albums, settings: settingsR[0] || {} });
});

router.get('/albums/:id', async (req, res) => {
  const { rows } = await db.execute('SELECT * FROM albums WHERE id = ?', [req.params.id]);
  if (!rows[0]) return res.redirect('/albums');
  const { rows: settingsR } = await db.execute('SELECT * FROM settings WHERE id = 1');
  res.render('album_detail', {
    user: req.session.user, album: rows[0], songs: await getAlbumSongs(req.params.id),
    settings: settingsR[0] || {}
  });
});

async function renderContact(req, res, { message = '', error = null, sent = false } = {}) {
  const { rows } = await db.execute('SELECT * FROM settings WHERE id = 1');
  res.render('contact', { user: req.session.user, settings: rows[0] || {}, message, error, sent });
}

router.get('/contact', async (req, res, next) => {
  try {
    await renderContact(req, res, { sent: req.query.sent === '1' });
  } catch (error) {
    next(error);
  }
});

router.post('/contact', async (req, res, next) => {
  const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
  const wantsJson = req.accepts(['html', 'json']) === 'json';
  try {
    if (!message || message.length > 2000) {
      const error = 'Vui lòng nhập góp ý từ 1 đến 2.000 ký tự.';
      res.status(422);
      if (wantsJson) return res.json({ error });
      return await renderContact(req, res, { message, error });
    }
    await db.execute('INSERT INTO feedback (message) VALUES (?)', [message]);
    if (wantsJson) return res.status(201).json({ message: 'Cảm ơn bạn đã gửi góp ý!' });
    res.redirect(303, '/contact?sent=1');
  } catch (error) {
    next(error);
  }
});

// Trang Bài hát yêu thích
router.get('/favorites', async (req, res) => {
  const { rows: songs } = await db.execute(`SELECT ${songColumns} FROM music ORDER BY title COLLATE NOCASE ASC`);
  const { rows: settingsR } = await db.execute('SELECT * FROM settings WHERE id = 1');
  res.render('favorites', {
    user: req.session.user,
    songs,
    settings: settingsR[0] || {},
    activeNav: 'favorites'
  });
});

// Trang chủ: cho phép xem & nghe nhạc mà không cần đăng nhập
router.get('/', async (req, res, next) => {
  const q = readSearchQuery(req.query.q);
  const query = normalizeSearch(q);
  const sort = req.query.sort === 'az' ? 'az' : 'newest';
  try {
    const order = sort === 'az' ? 'title ASC' : 'created_at DESC';
    const { rows } = await db.execute(`SELECT ${songColumns} FROM music ORDER BY ${order}`);
    const songs = q ? rows.filter(song => query && songRelevance(song, query) < 3) : rows;
    const [{ rows: albums }, { rows: settingsRows }] = await Promise.all([
      db.execute(`
        SELECT a.*, COUNT(s.song_id) AS song_count
        FROM albums a LEFT JOIN album_songs s ON s.album_id = a.id
        GROUP BY a.id ORDER BY a.created_at DESC LIMIT 8
      `),
      db.execute('SELECT * FROM settings WHERE id = 1')
    ]);

    res.render('home', {
      user: req.session.user,
      songs,
      albums,
      settings: settingsRows[0] || {},
      q,
      sort
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
