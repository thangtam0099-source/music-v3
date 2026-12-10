/* ═══════════════════════════════════════════════════════════════════════
   TÂM MUSIC — SEARCH & AUTOCOMPLETE CONTROLLER (search.js v4.0)
   - Debounced server suggestions
   - Vietnamese diacritic-insensitive matching
   - Keyboard navigation (Arrow keys, Enter, Escape)
   - Global search shortcut (/ or Ctrl+K)
   - Clear input button
═══════════════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  const searchForm = document.getElementById('searchForm');
  const searchInput = document.getElementById('searchInput');
  const suggestionsPopover = document.getElementById('searchSuggestions');
  const suggestionsList = document.getElementById('suggestionsList');
  const suggestionsSource = document.getElementById('suggestionsSource');
  const searchClearBtn = document.getElementById('searchClearBtn');

  if (!searchInput || !suggestionsPopover) return;

  let debounceTimer = null;
  let abortController = null;
  let activeIndex = -1;

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function highlightMatch(text, query) {
    if (!query) return escapeHtml(text);
    const safeText = escapeHtml(text || '');
    const cleanQuery = escapeHtml(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      const regex = new RegExp(`(${cleanQuery})`, 'gi');
      return safeText.replace(regex, '<mark class="highlight">$1</mark>');
    } catch (e) {
      return safeText;
    }
  }

  function closeSuggestions() {
    clearTimeout(debounceTimer);
    abortController?.abort();
    suggestionsPopover.classList.remove('visible');
    if (suggestionsList) suggestionsList.innerHTML = '';
    searchInput.setAttribute('aria-expanded', 'false');
    searchInput.removeAttribute('aria-activedescendant');
    activeIndex = -1;
  }

  function updateActiveItem() {
    const items = suggestionsPopover.querySelectorAll('.suggestion-row-item');
    items.forEach((item, idx) => {
      const isActive = idx === activeIndex;
      item.classList.toggle('active', isActive);
      item.setAttribute('aria-selected', String(isActive));
    });

    if (activeIndex >= 0 && items[activeIndex]) {
      searchInput.setAttribute('aria-activedescendant', items[activeIndex].id);
      items[activeIndex].scrollIntoView({ block: 'nearest' });
    } else {
      searchInput.removeAttribute('aria-activedescendant');
    }
  }

  function selectItem(item) {
    if (item.dataset.youtubeId) {
      submitSearch(item.dataset.youtubeId);
      return;
    }
    const title = item.dataset.title || '';
    const songId = item.dataset.id;
    searchInput.value = title;
    closeSuggestions();

    // Check if song is in current window.SONGS array to play immediately
    if (window.SONGS && window.SONGS.length) {
      const songIdx = window.SONGS.findIndex(s => String(s.id) === String(songId));
      if (songIdx !== -1 && typeof window.playSong === 'function') {
        window.playSong(songIdx);
        return;
      }
    }

    if (searchForm) searchForm.submit();
  }

  function renderSuggestions(list, query, youtube = false) {
    activeIndex = -1;
    if (!suggestionsList) return;
    if (suggestionsSource) suggestionsSource.textContent = youtube ? 'Gợi ý từ YouTube' : 'Gợi ý tìm kiếm nhanh';

    if (!list || list.length === 0) {
      suggestionsList.innerHTML = `
        <div class="suggestion-empty-state">
          <span class="empty-icon">⌕</span>
          <span>Thư viện không có bài phù hợp cho “${escapeHtml(query)}”</span>
        </div>
      `;
    } else {
      suggestionsList.innerHTML = list.map((song, idx) => `
        <div class="suggestion-row-item" role="option" id="suggest-opt-${song.id}-${idx}"
             ${youtube ? 'data-youtube-id' : 'data-id'}="${escapeHtml(song.id)}" data-title="${escapeHtml(song.title)}" aria-selected="false">
          <div class="suggest-thumb">
            ${song.image ? `<img src="${escapeHtml(song.image)}" alt="">` : '<div class="suggest-thumb-placeholder">🎵</div>'}
          </div>
          <div class="suggest-meta">
            <span class="suggest-title">${youtube ? escapeHtml(song.title) : highlightMatch(song.title, query)}</span>
            <span class="suggest-subtitle">${youtube ? escapeHtml(song.artist) : highlightMatch(song.artist, query)}${song.album ? ' · ' + highlightMatch(song.album, query) : ''}</span>
          </div>
          <button type="button" class="suggest-play-btn" aria-label="Phát ngay">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
          </button>
        </div>
      `).join('');

      suggestionsList.querySelectorAll('.suggestion-row-item').forEach(item => {
        item.addEventListener('click', () => selectItem(item));
      });
    }

    suggestionsPopover.classList.add('visible');
    searchInput.setAttribute('aria-expanded', 'true');
  }

  function showSuggestionsLoading(message, youtube = false) {
    if (suggestionsSource) suggestionsSource.textContent = youtube ? 'Gợi ý từ YouTube' : 'Gợi ý tìm kiếm nhanh';
    if (suggestionsList) {
      suggestionsList.innerHTML = `
        <div class="suggestion-loading-state" role="status">
          <div class="loading-spinner"></div>
          <span>${message}</span>
        </div>
      `;
    }
    suggestionsPopover.classList.add('visible');
    searchInput.setAttribute('aria-expanded', 'true');
  }

  async function fetchSuggestions(query) {
    if (abortController) abortController.abort();
    const request = new AbortController();
    abortController = request;
    showSuggestionsLoading('Đang tìm kiếm…');

    try {
      const res = await fetch(`/api/search-suggestions?q=${encodeURIComponent(query)}`, {
        signal: request.signal,
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) throw new Error('Search failed');
      const data = await res.json();

      if (!request.signal.aborted && searchInput.value.trim() === query) {
        const songs = data.suggestions || [];
        renderSuggestions(songs, query);
        if (!songs.length && query.length >= 2 && query.length <= 160) {
          debounceTimer = setTimeout(() => fetchYouTubeSuggestions(query, request), 650);
        }
      }
    } catch (err) {
      if (!request.signal.aborted) {
        closeSuggestions();
      }
    }
  }

  async function fetchYouTubeSuggestions(query, request) {
    showSuggestionsLoading('Đang tìm gợi ý…', true);
    try {
      const response = await fetch('/api/youtube-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: query }),
        signal: request.signal
      });
      const { status, videos } = await response.json();
      if (request.signal.aborted || searchInput.value.trim() !== query) return;
      if (status !== 'ready' || !videos.length) {
        renderSuggestions([], query);
        return;
      }
      renderSuggestions(videos.map(video => ({
        id: video.id,
        title: video.title,
        artist: video.channel,
        image: video.thumbnail?.startsWith('https://i.ytimg.com/') ? video.thumbnail : ''
      })), query, true);
    } catch {
      // Keep the library search usable if YouTube suggestions are unavailable.
      if (!request.signal.aborted && searchInput.value.trim() === query) renderSuggestions([], query);
    }
  }

  function submitSearch(videoId) {
    const query = searchInput.value.trim();
    const section = document.getElementById('youtubeResults');
    closeSuggestions();
    if (query && section?.dataset.query === query && window.loadYouTubeResults) {
      window.loadYouTubeResults(videoId);
      return;
    }
    if (query) {
      try {
        sessionStorage.setItem('tam-music-youtube-search', JSON.stringify({ query, videoId }));
      } catch {
        // The local search still works when browser storage is blocked.
      }
    }
    searchForm.submit();
  }

  // ── INPUT LISTENERS ────────────────────────────────────────────
  searchInput.addEventListener('input', () => {
    const query = searchInput.value.trim();
    if (searchClearBtn) {
      searchClearBtn.style.display = query.length > 0 ? 'flex' : 'none';
    }

    closeSuggestions();

    if (!query) return;
    debounceTimer = setTimeout(() => fetchSuggestions(query), 220);
  });

  searchInput.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    const items = suggestionsPopover.querySelectorAll('.suggestion-row-item');
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      if (items[activeIndex]) {
        selectItem(items[activeIndex]);
        return;
      }

      submitSearch();
      return;
    }

    if (!suggestionsPopover.classList.contains('visible') || items.length === 0) {
      if (e.key === 'Escape') closeSuggestions();
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = (activeIndex + 1) % items.length;
      updateActiveItem();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = activeIndex <= 0 ? items.length - 1 : activeIndex - 1;
      updateActiveItem();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeSuggestions();
    }
  });

  // Clear button click
  if (searchClearBtn) {
    searchClearBtn.addEventListener('click', () => {
      searchInput.value = '';
      searchClearBtn.style.display = 'none';
      closeSuggestions();
      searchInput.focus();
    });
  }

  // Global Keyboard shortcut (/ or Ctrl+K)
  document.addEventListener('keydown', e => {
    if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;

    if (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });

  // Click outside to close
  document.addEventListener('click', e => {
    if (searchForm && !searchForm.contains(e.target)) {
      closeSuggestions();
    }
  });

  // Mobile search tab trigger
  window.focusMobileSearch = function () {
    if (searchInput) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      searchInput.focus();
      searchInput.select();
    }
  };

  // Consume the search request after navigation, including when local results exist.
  try {
    const pending = sessionStorage.getItem('tam-music-youtube-search');
    sessionStorage.removeItem('tam-music-youtube-search');
    const request = pending && JSON.parse(pending);
    if (request?.query && document.getElementById('youtubeResults')?.dataset.query === request.query) {
      window.loadYouTubeResults?.(request.videoId);
    }
  } catch {
    // An Enter press on the empty results page can still search without storage.
  } finally {
    document.documentElement.classList.remove('youtube-search-pending');
  }

})();
