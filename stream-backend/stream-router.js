const express = require('express');
const { spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const router = express.Router();
const cache = new Map();
let activeProcesses = 0;
let rateLimitedUntil = 0;
const rateLimitCooldownMs = 5 * 60 * 1000;
const allowedOrigins = new Set([
  'https://tammusic.vercel.app',
  ...(process.env.FRONTEND_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
]);
const idPattern = /^[A-Za-z0-9_-]{11}$/;
const format = 'bestaudio[ext=m4a]/bestaudio[ext=webm]';
const common = ['--no-playlist', '--no-progress', '--no-config',
  '--js-runtimes', 'node'];

function streamError(code) {
  return Object.assign(new Error(code), { streamCode: code });
}

function classifyDlp(stderr, timedOut) {
  if (timedOut) return 'extractor_timeout';
  if (/sign in to confirm|not a bot|sign in to watch|login required/i.test(stderr)) return 'youtube_signin_required';
  if (/429|too many requests|rate.limit/i.test(stderr)) return 'youtube_rate_limited';
  if (/requested format is not available|no video formats/i.test(stderr)) return 'audio_format_unavailable';
  if (/javascript runtime|js runtime|challenge|ejs/i.test(stderr)) return 'extractor_runtime_error';
  return 'extractor_failed';
}

function logFailure(code, detail = '') {
  // Keep diagnostics useful without logging signed URLs.
  const safe = detail.replace(/https?:\/\/\S+/gi, '[url]').replace(/[\x00-\x1f]/g, ' ').slice(-1200);
  console.warn('[stream]', code, safe);
}

function originAllowed(origin) {
  return allowedOrigins.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

router.use('/api/stream', (req, res, next) => {
  const origin = req.get('Origin');
  res.vary('Origin');
  if (origin && !originAllowed(origin)) return res.status(403).json({ error: 'origin_not_allowed' });
  if (origin) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range, Content-Length');
  }
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Range');
    return res.status(204).end();
  }
  next();
});

function startDlp(args) {
  if (activeProcesses >= 8) throw streamError('stream_busy');
  const child = spawn(process.env.YT_DLP_PATH || 'yt-dlp', [...common, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  activeProcesses++;
  child.once('close', () => activeProcesses--);
  return child;
}

function resolveAudio(id, signal) {
  const cached = cache.get(id);
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached);
  if (Date.now() < rateLimitedUntil) return Promise.reject(streamError('youtube_rate_limited'));
  return new Promise((resolve, reject) => {
    const child = startDlp(['-f', format, '--skip-download', '--dump-single-json', '--',
      'https://www.youtube.com/watch?v=' + id]);
    const chunks = [];
    let size = 0;
    let stderr = '';
    let timedOut = false;
    const stop = () => child.kill();
    const timer = setTimeout(() => { timedOut = true; stop(); }, 45000);
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) stop();
      else chunks.push(chunk);
    });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-8192); });
    child.on('error', error => {
      clearTimeout(timer);
      const code = error.code === 'ENOENT' ? 'yt_dlp_missing' : 'extractor_start_failed';
      logFailure(code);
      reject(streamError(code));
    });
    child.on('close', code => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      if (signal.aborted) return reject(streamError('client_disconnected'));
      if (code !== 0 || timedOut || size > 8 * 1024 * 1024) {
        const reason = classifyDlp(stderr, timedOut);
        if (reason === 'youtube_rate_limited') {
          rateLimitedUntil = Math.max(rateLimitedUntil, Date.now() + rateLimitCooldownMs);
        }
        logFailure(reason, stderr);
        return reject(streamError(reason));
      }
      try {
        const info = JSON.parse(Buffer.concat(chunks).toString());
        const url = new URL(info.url);
        if (url.protocol !== 'https:' || !url.hostname.endsWith('.googlevideo.com') ||
          !['m4a', 'webm'].includes(info.ext) || !/^[\w.-]+$/.test(info.format_id)) throw new Error();
        const expiry = Number(url.searchParams.get('expire')) * 1000;
        const entry = { url: url.href, ext: info.ext, formatId: info.format_id,
          headers: info.http_headers || {}, expires: Math.min(Date.now() + 180000, expiry ? expiry - 30000 : Infinity) };
        if (entry.expires <= Date.now()) throw new Error();
        cache.delete(id);
        cache.set(id, entry);
        if (cache.size > 100) cache.delete(cache.keys().next().value);
        resolve(entry);
      } catch {
        logFailure('invalid_stream_metadata', stderr);
        reject(streamError('invalid_stream_metadata'));
      }
    });
  });
}

function pipeDownload(id, entry, res, signal) {
  const child = startDlp(['-f', entry.formatId, '-o', '-', '--',
    'https://www.youtube.com/watch?v=' + id]);
  const stop = () => child.kill();
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  const timer = setTimeout(stop, 30000);
  let stderr = '';
  child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-8192); });
  child.stdout.once('data', () => clearTimeout(timer));
  child.on('error', () => {
    if (!res.headersSent && !res.destroyed) res.status(503).json({ error: 'yt_dlp_failed' });
  });
  child.stdout.once('data', chunk => {
    if (res.destroyed) return;
    res.type(entry.ext === 'm4a' ? 'audio/mp4' : 'audio/webm');
    res.set('Accept-Ranges', 'bytes');
    res.write(chunk);
    child.stdout.pipe(res, { end: false });
  });
  child.on('close', code => {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    if (res.destroyed || res.writableEnded) return;
    if (code !== 0) logFailure(classifyDlp(stderr, false), stderr);
    if (code === 0 && res.headersSent) res.end();
    else if (!res.headersSent) res.status(503).json({ error: 'yt_dlp_failed' });
    else res.destroy();
  });
}

router.get('/api/stream', async (req, res) => {
  const id = req.query.videoId;
  if (typeof id !== 'string' || !idPattern.test(id)) {
    return res.status(400).json({ error: 'invalid_video_id' });
  }
  const range = req.get('Range');
  if (range && !/^bytes=(\d+-\d*|-\d+)$/.test(range)) {
    return res.status(400).json({ error: 'invalid_range' });
  }
  res.set('Cache-Control', 'private, no-store');
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once('close', abort);
  try {
    const entry = await resolveAudio(id, controller.signal);
    if (controller.signal.aborted) return;
    if (req.method === 'HEAD') {
      res.type(entry.ext === 'm4a' ? 'audio/mp4' : 'audio/webm');
      return res.set('Accept-Ranges', 'bytes').end();
    }
    if (!range) return pipeDownload(id, entry, res, controller.signal);

    // A stdout pipe cannot seek. Forward byte ranges to the CDN from Render.
    const headers = { Range: range };
    for (const [key, value] of Object.entries(entry.headers)) {
      if (['user-agent', 'referer', 'origin', 'accept', 'accept-language'].includes(key.toLowerCase())) {
        headers[key] = value;
      }
    }
    const upstream = await fetch(entry.url, { headers, redirect: 'error', signal: controller.signal });
    if (upstream.status === 403 || upstream.status === 410) cache.delete(id);
    if (upstream.status === 416) {
      if (upstream.headers.get('content-range')) res.set('Content-Range', upstream.headers.get('content-range'));
      await upstream.body?.cancel();
      return res.status(416).end();
    }
    if (!upstream.ok || !upstream.body) {
      logFailure('cdn_http_' + upstream.status);
      await upstream.body?.cancel();
      return res.status(503).json({ error: 'stream_unavailable' });
    }
    res.status(upstream.status);
    res.type(entry.ext === 'm4a' ? 'audio/mp4' : 'audio/webm');
    for (const name of ['accept-ranges', 'content-range', 'content-length']) {
      if (upstream.headers.has(name)) res.set(name, upstream.headers.get(name));
    }
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch (error) {
    if (!res.headersSent && !res.destroyed) {
      if (error.streamCode === 'youtube_rate_limited') {
        res.set('Retry-After', String(Math.max(1, Math.ceil((rateLimitedUntil - Date.now()) / 1000))));
      }
      res.status(503).json({ error: error.streamCode || 'audio_unavailable' });
    }
    else if (!res.destroyed) res.destroy();
  }
});

module.exports = router;
