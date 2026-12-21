const express = require('express');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { videoId, resolveAudio, invalidateAudio } = require('../services/youtube-audio');
const router = express.Router();

router.post('/resolve', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = videoId(req.body?.videoId || req.body?.url);
  if (!id) return res.status(400).json({ error: 'invalid_video' });
  try {
    await resolveAudio(id);
    return res.json({ src: '/api/youtube-audio/stream/' + id });
  } catch {
    return res.status(503).json({ error: 'audio_unavailable' });
  }
});

router.get('/stream/:id', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const id = videoId(req.params.id);
  if (!id) return res.status(400).json({ error: 'invalid_video' });
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.on('close', abort);
  try {
    let upstream;
    for (let attempt = 0; attempt < 2; attempt++) {
      const entry = await resolveAudio(id);
      const headers = {};
      for (const [key, value] of Object.entries(entry.headers)) {
        if (['user-agent', 'referer', 'origin', 'accept', 'accept-language'].includes(key.toLowerCase())) headers[key] = value;
      }
      if (req.headers.range && /^bytes=\d*-\d*$/.test(req.headers.range)) headers.Range = req.headers.range;
      upstream = await fetch(entry.url, { headers, redirect: 'error', signal: controller.signal });
      if (![403, 410].includes(upstream.status) || attempt) break;
      await upstream.body?.cancel();
      invalidateAudio(id);
    }
    if (upstream.status === 416) {
      const range = upstream.headers.get('content-range');
      if (range) res.set('Content-Range', range);
      await upstream.body?.cancel();
      return res.status(416).end();
    }
    if (!upstream.ok || !upstream.body) {
      await upstream.body?.cancel();
      return res.status(503).json({ error: 'stream_unavailable' });
    }
    res.status(upstream.status);
    for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const value = upstream.headers.get(name);
      if (value) res.set(name, value);
    }
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch {
    if (!res.headersSent && !res.destroyed) res.status(503).json({ error: 'stream_unavailable' });
    else if (!res.destroyed) res.destroy();
  } finally {
    res.off('close', abort);
  }
});

module.exports = router;
