const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const run = promisify(execFile);
const cache = new Map();
const pending = new Map();
const ttl = 3 * 60 * 1000;
const idPattern = /^[A-Za-z0-9_-]{11}$/;

function videoId(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  if (idPattern.test(value)) return value;
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase();
    let id;
    if (host === 'youtu.be') id = url.pathname.split('/')[1];
    else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)) {
      const parts = url.pathname.split('/');
      id = url.pathname === '/watch' ? url.searchParams.get('v')
        : ['shorts', 'embed', 'live'].includes(parts[1]) ? parts[2] : null;
    }
    return idPattern.test(id || '') ? id : null;
  } catch { return null; }
}

function isAudioUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname === 'googlevideo.com' || url.hostname.endsWith('.googlevideo.com'));
  } catch { return false; }
}

async function resolveAudio(id) {
  if (!idPattern.test(id)) throw new Error('Invalid video ID');
  const existing = cache.get(id);
  if (existing && existing.expiresAt > Date.now()) return existing;
  if (pending.has(id)) return pending.get(id);
  if (pending.size >= 8) throw new Error('Extractor busy');
  const request = (async () => {
    const bundled = path.join(__dirname, '..', '.bin', 'yt-dlp');
    const executable = process.env.YT_DLP_PATH || (fs.existsSync(bundled) ? bundled : 'yt-dlp');
    const { stdout } = await run(executable, [
      '--no-playlist', '--no-warnings', '--no-progress', '--skip-download',
      '--js-runtimes', 'node', '-f', 'bestaudio[ext=m4a]/bestaudio',
      '--dump-single-json', '--', 'https://www.youtube.com/watch?v=' + id
    ], { timeout: 25000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
    const info = JSON.parse(stdout);
    if (!isAudioUrl(info.url) || !info.acodec || info.acodec === 'none') throw new Error('No audio stream');
    const signedExpiry = Number(new URL(info.url).searchParams.get('expire')) * 1000;
    const expiresAt = Math.min(Date.now() + ttl, signedExpiry > 0 ? signedExpiry - 30000 : Infinity);
    if (expiresAt <= Date.now()) throw new Error('Stream expired');
    const entry = { url: info.url, headers: info.http_headers || {}, expiresAt };
    cache.delete(id);
    cache.set(id, entry);
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    return entry;
  })().finally(() => pending.delete(id));
  pending.set(id, request);
  return request;
}

function invalidateAudio(id) { cache.delete(id); }

module.exports = { videoId, resolveAudio, invalidateAudio };
