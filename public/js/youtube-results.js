(function () {
  'use strict';

  const section = document.getElementById('youtubeResults');
  if (!section) return;

  const list = document.getElementById('youtubeVideoList');
  const player = document.getElementById('youtubePlayer');
  const status = document.getElementById('youtubeResultsStatus');
  const localEmpty = document.getElementById('localSearchEmpty');
  const audio = document.getElementById('audioPlayer');
  const messages = {
    invalid: 'Hãy tìm bằng tên bài hát dài tối đa 160 ký tự.',
    unconfigured: 'Tìm kiếm YouTube chưa được cấu hình.',
    library: 'Thư viện đã có bài phù hợp. Tải lại trang để xem.',
    quota: 'YouTube đã hết hạn mức tìm kiếm. Hãy thử lại sau.',
    error: 'Chưa thể tìm bài hát trên YouTube. Hãy thử lại sau.'
  };
  let loading = false;
  let selected;

  function closeVideo() {
    player.replaceChildren();
    selected?.setAttribute('aria-pressed', 'false');
    selected = undefined;
  }

  function playVideo(video, button) {
    if (selected === button) {
      player.scrollIntoView({ block: 'nearest' });
      return;
    }
    audio?.pause();
    closeVideo();
    selected = button;
    button.setAttribute('aria-pressed', 'true');

    const iframe = document.createElement('iframe');
    iframe.title = `YouTube — ${video.title}`;
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    player.append(iframe);
    player.scrollIntoView({ block: 'center' });
    iframe.src = `https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1&playsinline=1`;
  }

  function videoRow(video) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'youtube-video-choice';
    button.setAttribute('aria-controls', player.id);
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-label', `Phát ${video.title} trên YouTube`);
    if (video.thumbnail?.startsWith('https://i.ytimg.com/')) {
      const thumb = document.createElement('img');
      thumb.src = video.thumbnail;
      thumb.alt = '';
      thumb.loading = 'lazy';
      button.append(thumb);
    }

    const text = document.createElement('span');
    const title = document.createElement('strong');
    const channel = document.createElement('span');
    title.textContent = video.title;
    channel.textContent = video.channel || '';
    text.append(title, channel);
    button.append(text);
    button.addEventListener('click', () => playVideo(video, button));
    row.append(button);
    return row;
  }

  audio?.addEventListener('play', closeVideo);

  window.loadYouTubeResults = async function () {
    if (loading) return;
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
      if (data.status !== 'ready') {
        status.textContent = messages[data.status] || messages.error;
        return;
      }
      const videos = data.videos.filter(video => /^[\w-]{11}$/.test(video.id));
      closeVideo();
      list.replaceChildren(...videos.map(videoRow));
      localEmpty.hidden = videos.length > 0;
      status.hidden = videos.length > 0;
      if (!videos.length) status.textContent = 'YouTube chưa trả về video nhạc phù hợp có thể nhúng.';
      section.querySelector('h3').scrollIntoView({ block: 'nearest' });
    } catch {
      status.textContent = messages.error;
    } finally {
      loading = false;
    }
  };
})();
