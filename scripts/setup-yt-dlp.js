const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

async function main() {
  if (process.argv.includes('--vercel') && process.env.VERCEL !== '1') return;
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error('Use a locally installed yt-dlp or set YT_DLP_PATH on this platform.');
  }
  const base = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
  const name = 'yt-dlp_linux';
  async function download(file) {
    const response = await fetch(base + file, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error('Download failed: ' + response.status);
    return Buffer.from(await response.arrayBuffer());
  }
  const [binary, sums] = await Promise.all([download(name), download('SHA2-256SUMS')]);
  const expected = sums.toString().split('\n').map(line => line.trim().split(/\s+/))
    .find(parts => parts[1]?.replace(/^\*/, '') === name)?.[0];
  if (!expected || crypto.createHash('sha256').update(binary).digest('hex') !== expected) {
    throw new Error('yt-dlp checksum mismatch');
  }
  const dir = path.join(__dirname, '..', '.bin');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'yt-dlp'), binary, { mode: 0o755 });
  fs.chmodSync(path.join(dir, 'yt-dlp'), 0o755);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
