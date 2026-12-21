const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const router = require('../stream-backend/stream-router');

test('stream API validates requests and returns CORS headers', async () => {
  const app = express();
  app.use(router);
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/stream';
  try {
    const response = await fetch(url, { headers: { Origin: 'https://tammusic.vercel.app' } });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://tammusic.vercel.app');
    const local = await fetch(url, { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000' } });
    assert.equal(local.status, 204);
    const denied = await fetch(url, { headers: { Origin: 'https://example.com' } });
    assert.equal(denied.status, 403);
    const range = await fetch(url + '?videoId=dQw4w9WgXcQ', { headers: { Range: 'bytes=invalid' } });
    assert.equal(range.status, 400);
  } finally {
    server.close();
  }
});
