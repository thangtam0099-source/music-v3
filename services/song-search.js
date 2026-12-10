function readSearchQuery(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// SQLite LIKE and NOCASE only fold ASCII. Normalize Vietnamese in both search paths.
function normalizeSearch(value) {
  return String(value ?? '').toLowerCase().normalize('NFD')
    .replace(/\p{M}/gu, '').replace(/đ/g, 'd').trim().replace(/\s+/g, ' ');
}

function songRelevance(song, query) {
  const title = normalizeSearch(song.title);
  const artist = normalizeSearch(song.artist);
  if ([title, artist].includes(query)) return 0;
  if ([title, artist].some(value => value.startsWith(query))) return 1;
  if ([title, artist].some(value => value.includes(query))) return 2;
  if ([song.album, song.description].some(value => normalizeSearch(value).includes(query))) return 3;
  return Infinity;
}

module.exports = { readSearchQuery, normalizeSearch, songRelevance };
