(function () {
  'use strict';

  let initializedSection;

  function initYouTubeResults() {
    const section = document.getElementById('youtubeResults');
    if (section === initializedSection) return;
    initializedSection = section;
    window.loadYouTubeResults = undefined;
    if (!section) return;

    const list = document.getElementById('songsContainer');
    const catalog = section.closest('.music-catalog-section');
    const hero = section.closest('main').querySelector('.home-hero-section');
    const cardTemplate = document.getElementById('youtubeSongCard');
    const status = document.getElementById('youtubeResultsStatus');
    const retry = document.getElementById('youtubeResultsRetry');
    const messages = {
      invalid: 'Hãy tìm bằng tên bài hát dài tối đa 160 ký tự.',
      unconfigured: 'Tìm kiếm YouTube chưa được cấu hình.',
      library: 'Thư viện đã có bài phù hợp. Tải lại trang để xem.',
      quota: 'YouTube đã hết hạn mức tìm kiếm. Hãy thử lại sau.',
      error: 'Chưa thể tìm bài hát trên YouTube. Hãy thử lại sau.'
    };
    let loading = false;
    let requestedId;
    let currentVideos = [];

    function showState(state, message = '') {
      catalog.classList.add('youtube-search-catalog');
      hero.hidden = true;
      section.hidden = false;
      section.dataset.state = state;
      list.setAttribute('aria-busy', String(state === 'loading'));
      status.textContent = message;
      retry.hidden = state !== 'error';
    }

    function videoCard(video) {
      const button = cardTemplate.content.firstElementChild.cloneNode(true);
      button.dataset.youtubeId = video.id;
      button.setAttribute('aria-label', `Phát ${video.title} trên YouTube`);
      if (video.thumbnail?.startsWith('https://i.ytimg.com/')) {
        const thumb = document.createElement('img');
        thumb.className = 'song-card-thumb';
        thumb.src = video.thumbnail;
        thumb.alt = '';
        thumb.loading = 'lazy';
        thumb.decoding = 'async';
        button.querySelector('.song-card-placeholder').replaceWith(thumb);
      }

      const title = button.querySelector('.song-card-name');
      const channel = button.querySelector('.song-card-artist');
      title.title = video.title;
      title.textContent = video.title;
      channel.title = video.channel || '';
      channel.textContent = video.channel || '';
      button.addEventListener('click', () => window.playYouTubeSong?.(video.id, currentVideos));
      return button;
    }

    function showResults(videoId) {
      const card = videoId && [...list.children].find(item => item.dataset.youtubeId === videoId);
      if (card) card.click();
      else section.querySelector('h3').scrollIntoView({ block: 'nearest' });
    }

    window.loadYouTubeResults = async function (videoId) {
      if (videoId) requestedId = videoId;
      if (loading) return;
      if (list.childElementCount) {
        showResults(requestedId);
        requestedId = undefined;
        return;
      }
      loading = true;
      showState('loading', 'Đang tìm trên YouTube…');
      try {
        const response = await fetch('/api/youtube-search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: section.dataset.query })
        });
        const data = await response.json();
        if (!section.isConnected) return;
        if (data.status !== 'ready') {
          showState(data.status === 'error' ? 'error' : 'unavailable', messages[data.status] || messages.error);
          return;
        }
        const videos = currentVideos = data.videos.filter(video => /^[\w-]{11}$/.test(video.id));
        const cards = videos.map(videoCard);
        list.replaceChildren(...cards);
        document.dispatchEvent(new Event('youtube-results-ready'));
        list.setAttribute('aria-labelledby', 'youtubeResultsTitle');
        if (videos.length) {
          showState('ready');
          showResults(requestedId);
        } else {
          showState('empty', 'Không tìm thấy video nhạc phù hợp trên YouTube.');
        }
      } catch {
        if (section.isConnected) showState('error', messages.error);
      } finally {
        loading = false;
        if (section.dataset.state !== 'error') requestedId = undefined;
      }
    };
    retry.addEventListener('click', () => window.loadYouTubeResults?.(requestedId));
  }

  window.initYouTubeResults = initYouTubeResults;
  initYouTubeResults();
})();
