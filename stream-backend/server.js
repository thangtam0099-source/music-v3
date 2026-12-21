const express = require('express');
const streamRouter = require('./stream-router');

const app = express();
app.get('/health', (req, res) => res.json({ status: 'ok' }));
app.use(streamRouter);
app.listen(process.env.PORT || 10000, '0.0.0.0');
