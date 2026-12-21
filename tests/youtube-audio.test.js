const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { videoId, resolveAudio } = require('../services/youtube-audio');
const router = require('../routes/youtube-audio');

test('accepts supported YouTube IDs and URLs', () => {
  const id = 'dQw4w9WgXcQ';
  for (const input of [id, 'https://youtu.be/' + id, 'https://www.youtube.com/watch?v=' + id,
    'https://music.youtube.com/watch?v=' + id, 'https://www.youtube.com/shorts/' + id]) {
    assert.equal(videoId(input), id);
  }
});

test('rejects unrelated URLs and malformed IDs', async () => {
  for (const input of ['https://youtube.com.example/watch?v=dQw4w9WgXcQ', 'https://example.com/', '', null, 'abc']) {
    assert.equal(videoId(input), null);
  }
  await assert.rejects(resolveAudio('invalid'));
});

test('API rejects invalid inputs before invoking extractor', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/youtube-audio', router);
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const response = await fetch(base + '/api/youtube-audio/resolve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com/' })
    });
    assert.equal(response.status, 400);
    assert.equal((await fetch(base + '/api/youtube-audio/stream/no')).status, 400);
  } finally {
    server.close();
  }
});
