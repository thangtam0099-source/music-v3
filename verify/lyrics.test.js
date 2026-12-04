const assert = require('node:assert/strict');
const { test } = require('node:test');
const { activeLineAt, parseLrc } = require('../public/js/lyrics-format');
const { lyricsForListener, lyricsRevision, readLyrics, saveLyrics } = require('../services/song-lyrics');
const { createLyricsSearch } = require('../services/lrclib');

const synced = '[00:07.03] Sau\n[00:02.5][00:04.00] Trước\n[00:05]\n[offset:+500]';
const manual = { lyrics_present: '1', lyrics_enabled: '1', lyrics_source: 'manual', lyrics_synced: synced };
const query = { title: 'Song', artist: 'Artist', album: 'Record', duration: 180 };

test('state: missing, disabled, synced, plain, and empty are distinct', () => {
  assert.deepEqual(lyricsForListener(null), { status: 'unconfigured' });
  assert.deepEqual(lyricsForListener(saveLyrics({ ...manual, lyrics_enabled: '' }).value), { status: 'disabled' });
  assert.deepEqual(lyricsForListener(saveLyrics(manual).value), { status: 'ready', synced, plain: '' });
  assert.deepEqual(lyricsForListener(saveLyrics({ ...manual, lyrics_synced: '', lyrics_plain: 'Lời' }).value),
    { status: 'ready', synced: '', plain: 'Lời' });
  assert.deepEqual(lyricsForListener('{"enabled":true}'), { status: 'empty' });
});

test('transition: ordinary edits, repeated saves, replacements and removals', () => {
  const first = saveLyrics(manual).value;
  assert.equal(saveLyrics({}, first).value, first);
  assert.equal(saveLyrics(manual, first).value, first);
  assert.equal(saveLyrics({ ...manual, lyrics_synced: '' }, first).value, null);
  const openBeforeLyrics = lyricsRevision(null);
  const openWithLyrics = lyricsRevision(first);
  assert.equal(saveLyrics({ ...manual, lyrics_synced: '', lyrics_revision: openBeforeLyrics }, first).value, first);
  assert.equal(saveLyrics({ ...manual, lyrics_revision: openWithLyrics }, null).value, null);
  assert.equal(saveLyrics({ ...manual, lyrics_synced: '[00:09] Updated', lyrics_revision: openBeforeLyrics }, first).status, 409);
  const replaced = saveLyrics({ ...manual, lyrics_source: 'lrclib', lyrics_lrclib_id: '301', lyrics_enabled: '' }, first).value;
  assert.equal(readLyrics(replaced).lrclibId, 301);
  assert.equal(readLyrics(replaced).enabled, false);
  assert.match(readLyrics(replaced).updatedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test('precondition: malformed timestamps or LRCLIB identity prevent save', () => {
  assert.match(saveLyrics({ ...manual, lyrics_synced: '[00:65] Lỗi' }).error, /dòng 1/);
  assert.match(saveLyrics({ ...manual, lyrics_synced: '[00:10][00:90] Lỗi' }).error, /dòng 1/);
  assert.match(saveLyrics({ ...manual, lyrics_source: 'lrclib' }).error, /chọn một kết quả/);
  assert.match(saveLyrics({ ...manual, lyrics_plain: ['Lời'] }).error, /không hợp lệ/);
  assert.match(saveLyrics({ ...manual, lyrics_plain: 'a'.repeat(20_001) }).error, /20.000/);
  const browserText = 'a\n'.repeat(9999) + 'aa';
  assert.equal(readLyrics(saveLyrics({ ...manual, lyrics_plain: browserText.replace(/\n/g, '\r\n') }).value).plain, browserText);
});

test('postcondition: listener payload contains only enabled lyrics', () => {
  const record = saveLyrics({ ...manual, lyrics_source: 'lrclib', lyrics_lrclib_id: '301' }).value;
  assert.deepEqual(Object.keys(lyricsForListener(record)).sort(), ['plain', 'status', 'synced']);
  const disabled = saveLyrics({ ...manual, lyrics_enabled: '' }, record).value;
  assert.deepEqual(Object.keys(lyricsForListener(disabled)), ['status']);
});

test('invariant: playback cue equals the most recent timestamp on forward and backward seeks', () => {
  const { lines } = parseLrc(lyricsForListener(saveLyrics(manual).value).synced);
  assert.deepEqual(lines.map(line => line.time), [2, 3.5, 4.5, 6.53]);
  assert.equal(lines[2].text, '');
  for (let frame = 800; frame >= 0; frame--) {
    const time = frame / 100;
    const expected = lines.filter(line => line.time <= time).length - 1;
    assert.equal(activeLineAt(lines, time), expected, `Incorrect line at ${time}`);
  }
});

test('enhanced LRC retains word timings, including offsets and repeated lines', () => {
  const { lines } = parseLrc('[00:02][00:08]<00:02>Lời <00:02.5>nhạc<00:03>\n[00:05]Dòng thường\n[offset:+500]');
  assert.deepEqual(lines, [
    { time: 1.5, text: 'Lời nhạc', words: [
      { text: 'Lời ', start: 1.5, end: 2 }, { text: 'nhạc', start: 2, end: 2.5 }
    ] },
    { time: 4.5, text: 'Dòng thường' },
    { time: 7.5, text: 'Lời nhạc', words: [
      { text: 'Lời ', start: 7.5, end: 8 }, { text: 'nhạc', start: 8, end: 8.5 }
    ] }
  ]);
  assert.deepEqual(parseLrc('[00:04]<00:01>Dòng sai mốc chữ').lines,
    [{ time: 4, text: 'Dòng sai mốc chữ' }]);
});

test('translations match visible cues, can be removed, and participate in revision checks', () => {
  const original = saveLyrics(manual).value;
  const translation = '[00:02] Earlier\n[00:06.53] Later';
  const entered = { ...manual, lyrics_translation: translation, lyrics_revision: lyricsRevision(original) };
  const saved = saveLyrics(entered, original).value;
  assert.equal(lyricsForListener(saved).translation, translation);
  assert.equal(saveLyrics(manual, saved).value, saved);
  assert.equal(saveLyrics({ ...entered, lyrics_translation: '[00:03.50] New' }, saved).status, 409);
  assert.match(saveLyrics({ ...manual, lyrics_translation: '[00:04.50] Empty cue' }, saved).error, /câu lời gốc/);
  const removed = saveLyrics({ ...manual, lyrics_translation: '' }, saved).value;
  assert.equal(lyricsForListener(removed).translation, undefined);
});

test('liveness: deduplicated searches resolve, cache expires, rate-limit retry recovers', async () => {
  let time = 0;
  let calls = 0;
  const search = createLyricsSearch(async () => {
    calls++;
    if (calls === 2) return { statusCode: 429, retryAfter: '2' };
    return { statusCode: 200, records: [] };
  }, () => time);
  assert.deepEqual(await Promise.all([search(query), search({ ...query, duration: 200 })]), [[], []]);
  assert.deepEqual(await search(query), []);
  assert.equal(calls, 1);
  time += 60_001;
  await assert.rejects(search(query), { status: 429, retryAfter: 2 });
  await assert.rejects(search(query), { status: 429, retryAfter: 2 });
  assert.equal(calls, 2);
  time += 2001;
  assert.deepEqual(await search(query), []);
  assert.equal(calls, 3);
});

test('LRCLIB ranking uses album and duration, accepts plain fallback, rejects invalid responses', async () => {
  const record = { trackName: 'Song', artistName: 'Artist', albumName: 'Record', duration: 180, plainLyrics: 'Lời' };
  const records = [
    { ...record, id: 1, albumName: 'Live', duration: 230, syncedLyrics: synced },
    { ...record, id: 2, syncedLyrics: '[00:80] Invalid', duration: 182 },
    { ...record, id: 3, syncedLyrics: synced },
    { ...record, id: 4, instrumental: true }
  ];
  const search = createLyricsSearch(async () => ({ statusCode: 200, records }));
  const result = await search(query);
  assert.deepEqual(result.map(item => item.id), [3, 2, 1]);
  assert.equal(result[1].synced, '');
  assert.equal(result[1].plain, 'Lời');
  assert.equal(result[0].albumMatches, true);
  assert.equal(result[0].durationDiff, 0);

  const corrupt = createLyricsSearch(async () => ({ statusCode: 200, records: [{ unexpected: true }] }));
  await assert.rejects(corrupt(query), { status: 502 });
  const offline = createLyricsSearch(async () => { throw new Error('ENOTFOUND'); });
  await assert.rejects(offline(query), { status: 502 });
});
