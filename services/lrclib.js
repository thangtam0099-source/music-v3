const { get } = require('node:https');
const { version } = require('../package.json');
const { parseLrc, MAX_LENGTH } = require('../public/js/lyrics-format');

const BASE_URL = 'https://lrclib.net/api/search';
const USER_AGENT = `Tam Music v${version} (https://github.com/thangtam0099-source/music-v3)`;
const MAX_RESPONSE = 2 * 1024 * 1024;
const NETWORK_ERROR = 'Không thể kết nối LRCLIB. Vui lòng thử lại.';
const INVALID_RESPONSE = 'LRCLIB trả dữ liệu không hợp lệ. Vui lòng thử lại.';
const RATE_LIMIT = 'LRCLIB đang giới hạn lượt tìm. Vui lòng thử lại sau.';

class LyricsSearchError extends Error {
  constructor(status, message, retryAfter) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function fetchRecords(url) {
  return new Promise((resolve, reject) => {
    const request = get(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }
    }, response => {
      const { statusCode, headers } = response;
      if (statusCode !== 200) {
        response.resume();
        resolve({ statusCode, retryAfter: headers['retry-after'] });
        return;
      }
      let size = 0;
      const chunks = [];
      response.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_RESPONSE) {
          response.destroy(new LyricsSearchError(502, INVALID_RESPONSE));
          return;
        }
        chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        try {
          resolve({ statusCode, records: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
        } catch {
          reject(new LyricsSearchError(502, INVALID_RESPONSE));
        }
      });
    });
    const deadline = setTimeout(() => {
      request.destroy(new LyricsSearchError(504, 'LRCLIB phản hồi quá lâu. Vui lòng thử lại.'));
    }, 5500);
    request.once('error', reject);
    request.once('close', () => clearTimeout(deadline));
  });
}

function cleanRecord(record) {
  if (!record || !Number.isSafeInteger(record.id) || record.id < 1 ||
      typeof record.trackName !== 'string' || !record.trackName.trim() ||
      typeof record.artistName !== 'string' ||
      ['syncedLyrics', 'plainLyrics'].some(key => record[key] != null && typeof record[key] !== 'string')) {
    return null;
  }
  const synced = record.syncedLyrics?.trim();
  const plain = record.plainLyrics?.trim();
  const validSync = synced && !parseLrc(synced).error;
  return {
    id: record.id,
    title: record.trackName.slice(0, 200),
    artist: record.artistName.slice(0, 200),
    album: typeof record.albumName === 'string' ? record.albumName.slice(0, 200) : '',
    duration: Number.isFinite(record.duration) && record.duration > 0 ? record.duration : null,
    synced: !record.instrumental && validSync ? synced : '',
    plain: !record.instrumental && plain && plain.length <= MAX_LENGTH ? plain : ''
  };
}

function comparable(text) {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function rankRecords(records, query) {
  const trackTitle = comparable(query.title);
  const trackArtist = comparable(query.artist);
  const trackAlbum = comparable(query.album);
  const ranked = records.map(record => {
    const durationDiff = query.duration && record.duration ? Math.abs(query.duration - record.duration) : null;
    const albumMatches = Boolean(trackAlbum && comparable(record.album) === trackAlbum);
    const similarity = 4 * (comparable(record.title) === trackTitle) + 4 * (comparable(record.artist) === trackArtist);
    const version = (durationDiff === null ? 0 : durationDiff <= 2 ? 3 : durationDiff <= 6 ? 0 : -3) + 2 * albumMatches;
    return { result: { ...record, durationDiff, albumMatches }, score: similarity + version + Boolean(record.synced) };
  });
  return ranked.sort((a, b) => b.score - a.score || (a.result.durationDiff ?? Infinity) - (b.result.durationDiff ?? Infinity))
    .map(({ result }) => result);
}

function retryDelay(value, fallback, now) {
  if (typeof value !== 'string') return fallback;
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - now) / 1000);
  return Number.isFinite(seconds) ? Math.max(1, seconds) : fallback;
}

function createLyricsSearch(request = fetchRecords, now = Date.now) {
  const cache = new Map();
  const inFlight = new Map();
  let blockedUntil = 0;
  let blockedError;

  async function requestResults(url) {
    let response;
    try {
      response = await request(url);
    } catch (error) {
      if (error instanceof LyricsSearchError) throw error;
      throw new LyricsSearchError(502, NETWORK_ERROR);
    }
    if (response.statusCode === 429 || (response.statusCode === 503 && response.retryAfter)) {
      const limited = response.statusCode === 429;
      const seconds = retryDelay(response.retryAfter, limited ? 60 : 5, now());
      blockedUntil = Math.max(blockedUntil, now() + seconds * 1000);
      blockedError = new LyricsSearchError(response.statusCode, limited ? RATE_LIMIT : NETWORK_ERROR, seconds);
      throw blockedError;
    }
    if (response.statusCode !== 200) throw new LyricsSearchError(502, NETWORK_ERROR);
    if (!Array.isArray(response.records) || response.records.length > 20) throw new LyricsSearchError(502, INVALID_RESPONSE);
    const records = response.records.map(cleanRecord).filter(Boolean);
    if (response.records.length && !records.length) throw new LyricsSearchError(502, INVALID_RESPONSE);
    const usable = records.filter(record => record.synced || record.plain);
    if (!usable.length && response.records.some(record => record && !record.instrumental &&
        (record.syncedLyrics || record.plainLyrics))) {
      throw new LyricsSearchError(502, INVALID_RESPONSE);
    }
    return usable;
  }

  return async function searchLyrics(query) {
    const key = JSON.stringify([comparable(query.title), comparable(query.artist)]);
    const cached = cache.get(key);
    if (cached && cached.expires > now()) return rankRecords(cached.records, query);
    cache.delete(key);

    if (!inFlight.has(key)) {
      if (blockedUntil > now()) {
        throw new LyricsSearchError(blockedError.status, blockedError.message, Math.ceil((blockedUntil - now()) / 1000));
      }
      if (inFlight.size >= 4) throw new LyricsSearchError(429, RATE_LIMIT, 2);

      const url = new URL(BASE_URL);
      url.searchParams.set('track_name', query.title);
      url.searchParams.set('artist_name', query.artist);
      const pending = requestResults(url).then(records => {
        if (cache.size >= 40) cache.delete(cache.keys().next().value);
        cache.set(key, { records, expires: now() + (records.length ? 600_000 : 60_000) });
        return records;
      }).finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
    }
    return rankRecords(await inFlight.get(key), query);
  };
}

module.exports = { createLyricsSearch, searchLyrics: createLyricsSearch() };
