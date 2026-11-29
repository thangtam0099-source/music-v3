(function () {
  'use strict';

  const MAX_LENGTH = 20_000;
  const timestamp = /^\[(\d{1,4}):([0-5]\d)(?:[.:](\d{1,3}))?\]/;
  const wordTimestamp = /<\d{1,4}:[0-5]\d(?:[.:]\d{1,3})?>/g;

  function parseLrc(raw) {
    if (!raw.trim()) return { lines: [] };
    if (raw.length > MAX_LENGTH) return { error: 'Lời LRC vượt quá 20.000 ký tự.' };

    let offset = 0;
    const entries = [];
    const rows = raw.split(/\r\n?|\n/);
    for (const [index, row] of rows.entries()) {
      let remaining = row.trim();
      if (!remaining) continue;
      const offsetTag = /^\[offset:\s*([+-]?\d{1,8})\s*\]$/i.exec(remaining);
      if (offsetTag) {
        offset = Number(offsetTag[1]);
        continue;
      }
      if (/^\[(?:ar|al|ti|au|by|re|ve|length|la|id|tool|#):[^\]]*\]$/i.test(remaining)) continue;

      const times = [];
      let match;
      while ((match = timestamp.exec(remaining))) {
        const [, minutes, seconds, fraction = ''] = match;
        times.push(Number(minutes) * 60_000 + Number(seconds) * 1000 + Number(fraction.padEnd(3, '0')));
        remaining = remaining.slice(match[0].length).trimStart();
      }
      if (!times.length || /^\[\d+:/.test(remaining)) {
        return { error: `Timestamp LRC không hợp lệ ở dòng ${index + 1}. Ví dụ [00:12.50].` };
      }
      const text = remaining.replace(wordTimestamp, '').trim();
      for (const time of times) entries.push({ time, text });
    }

    if (!entries.some(entry => entry.text)) return { error: 'LRC cần ít nhất một dòng lời có timestamp.' };

    // LRC offsets are in milliseconds. A positive offset displays lyrics earlier.
    const groups = new Map();
    for (const { time, text } of entries) {
      const adjusted = Math.max(0, time - offset) / 1000;
      const group = groups.get(adjusted) || new Set();
      if (text) group.add(text);
      groups.set(adjusted, group);
    }
    const lines = Array.from(groups, ([time, group]) => ({ time, text: Array.from(group).join('\n') }));
    return { lines: lines.sort((a, b) => a.time - b.time) };
  }

  function activeLineAt(lines, currentTime) {
    let low = 0;
    let high = lines.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (lines[middle].time <= currentTime) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  }

  const format = { MAX_LENGTH, parseLrc, activeLineAt };
  if (typeof module === 'object' && module.exports) module.exports = format;
  else window.TamLyricsFormat = format;
}());
