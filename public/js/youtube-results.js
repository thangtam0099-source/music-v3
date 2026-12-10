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
    const catalog = document.getElementById('allSongsSection');
    const cardTemplate = document.getElementById('youtubeSongCard');
    const status = document.getElementById('youtubeResultsStatus');
    const localEmpty = document.getElementById('localSearchEmpty');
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
        button.querySelector('.song-card-media').replaceChildren(thumb);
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
      section.hidden = false;
      status.textContent = 'Đang tìm trên YouTube…';
      status.hidden = false;
      try {
        const response = await fetch('/api/youtube-search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: section.dataset.query })
        });
        const data = await response.json();
        if (!section.isConnected) return;
        if (data.status !== 'ready') {
          status.textContent = messages[data.status] || messages.error;
          return;
        }
        const videos = currentVideos = data.videos.filter(video => /^[\w-]{11}$/.test(video.id));
        const cards = videos.map(videoCard);
        list.replaceChildren(...cards);
        document.dispatchEvent(new Event('youtube-results-ready'));
        list.setAttribute('aria-labelledby', 'youtubeResultsTitle');
        catalog.classList.toggle('showing-youtube', videos.length > 0);
        localEmpty.hidden = videos.length > 0;
        status.hidden = videos.length > 0;
        if (!videos.length) status.textContent = 'YouTube chưa trả về video nhạc phù hợp có thể nhúng.';
        showResults(requestedId);
      } catch {
        status.textContent = messages.error;
      } finally {
        loading = false;
        requestedId = undefined;
      }
    };
  }

  window.initYouTubeResults = initYouTubeResults;
  initYouTubeResults();
})();
