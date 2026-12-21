const express = require('express');
const streamRouter = require('./stream-router');
const { execFile } = require('node:child_process');

execFile(process.env.YT_DLP_PATH || 'yt-dlp', ['--version'], { timeout: 10000 }, (error, stdout) => {
  if (error) console.error('[startup] yt-dlp unavailable:', error.code);
  else console.log('[startup] yt-dlp', stdout.trim(), '| Node', process.version);
});

const app = express();
app.get('/health', (req, res) => res.json({ status: 'ok' }));
app.use(streamRouter);
app.listen(process.env.PORT || 10000, '0.0.0.0');
