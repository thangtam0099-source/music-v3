(function () {
  'use strict';

  const MAX_LENGTH = 20_000;
  const timestamp = /^\[(\d{1,4}):([0-5]\d)(?:[.:](\d{1,3}))?\]/;
  const wordTimestamp = /<(\d{1,4}):([0-5]\d)(?:[.:](\d{1,3}))?>/g;

  function milliseconds(minutes, seconds, fraction = '') {
    return Number(minutes) * 60_000 + Number(seconds) * 1000 + Number(fraction.padEnd(3, '0'));
  }

  function parseWords(row, lineTime) {
    const markers = [...row.matchAll(wordTimestamp)];
    if (!markers.length) return null;
    const segments = [];
    let start = lineTime;
    let cursor = 0;
    for (const marker of markers) {
      const end = milliseconds(...marker.slice(1));
      if (end < start) return null;
      const text = row.slice(cursor, marker.index);
      if (text) segments.push({ text, start, end });
      start = end;
      cursor = marker.index + marker[0].length;
    }
    const trailing = row.slice(cursor).trimEnd();
    if (trailing) segments.push({ text: trailing, start, end: null });
    return segments.some(segment => segment.text.trim()) ? segments : null;
  }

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
        times.push(milliseconds(minutes, seconds, fraction));
        remaining = remaining.slice(match[0].length).trimStart();
      }
      if (!times.length || /^\[\d+:/.test(remaining)) {
        return { error: `Timestamp LRC không hợp lệ ở dòng ${index + 1}. Ví dụ [00:12.50].` };
      }
      const text = remaining.replace(wordTimestamp, '').trim();
      const words = parseWords(remaining, times[0]);
      for (const time of times) {
        const shift = time - times[0];
        entries.push({ time, text, words, shift });
      }
    }

    if (!entries.some(entry => entry.text)) return { error: 'LRC cần ít nhất một dòng lời có timestamp.' };

    // LRC offsets are in milliseconds. A positive offset displays lyrics earlier.
    const groups = new Map();
    const adjust = time => Math.max(0, time - offset) / 1000;
    for (const { time, text, words, shift } of entries) {
      const adjusted = adjust(time);
      const group = groups.get(adjusted) || new Map();
      if (text && (!group.has(text) || words)) {
        group.set(text, words?.map(word => ({
          text: word.text,
          start: adjust(word.start + shift),
          end: word.end === null ? null : adjust(word.end + shift)
        })));
      }
      groups.set(adjusted, group);
    }
    const lines = Array.from(groups, ([time, group]) => {
      const line = { time, text: [...group.keys()].join('\n') };
      const words = group.size === 1 && group.values().next().value;
      if (words) line.words = words;
      return line;
    });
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

  function parseTranslation(raw, originalLines) {
    const parsed = parseLrc(raw);
    if (parsed.error) return parsed;
    const cues = new Set(originalLines.filter(line => line.text).map(line => line.time));
    const unmatched = parsed.lines.find(line => line.text && !cues.has(line.time));
    if (unmatched) {
      return { error: `Mốc ${unmatched.time} giây trong bản dịch cần trùng với một câu lời gốc.` };
    }
    return parsed;
  }

  const format = { MAX_LENGTH, parseLrc, parseTranslation, activeLineAt };
  if (typeof module === 'object' && module.exports) module.exports = format;
  else window.TamLyricsFormat = format;
}());
