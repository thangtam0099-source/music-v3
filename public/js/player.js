/* ═══════════════════════════════════════════════════════════════════════
   TÂM MUSIC — MASTER AUDIO ENGINE & APP CONTROLLER (player.js v4.0)
   - Continuous playback across page transitions (SPA / PJAX)
   - Responsive persistent desktop player & mobile mini-player
   - Full-screen Now Playing modal with ambient artwork lighting
   - Queue drawer, Lyrics drawer, Marquee animations
   - MediaSession API, keyboard shortcuts, volume & seek controls
   - Liked songs persistence
═══════════════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  // ── DOM ELEMENTS ────────────────────────────────────────────────
  const audio = document.getElementById('audioPlayer');
  const playerBar = document.getElementById('playerBar');
  const mobileMiniPlayer = document.getElementById('mobileMiniPlayer');
  const nowPlayingModal = document.getElementById('nowPlayingModal');
  const siteArtworkBackdrop = document.getElementById('siteArtworkBackdrop');
  const queueCurrentTrack = document.getElementById('queueCurrentTrack');

  // Desktop Controls
  const playPauseBtn = document.getElementById('playPauseBtn');
  const playIcon = document.getElementById('playIcon');
  const progressBar = document.getElementById('progressBar');
  const progressFillTrack = document.getElementById('progressFillTrack');
  const volumeBar = document.getElementById('volumeBar');
  const volumeFillTrack = document.getElementById('volumeFillTrack');
  const volumeIcon = document.getElementById('volumeIcon');
  const currentTimeEl = document.getElementById('currentTime');
  const totalTimeEl = document.getElementById('totalTime');
  const playerTitle = document.getElementById('playerTitle');
  const playerArtist = document.getElementById('playerArtist');
  const playerCoverWrap = document.getElementById('playerCoverWrap');
  const playerLikeBtn = document.getElementById('playerLikeBtn');

  // Mobile Mini Player
  const miniPlayerTitle = document.getElementById('miniPlayerTitle');
  const miniPlayerArtist = document.getElementById('miniPlayerArtist');
  const miniPlayerCover = document.getElementById('miniPlayerCover');
  const miniPlayIcon = document.getElementById('miniPlayIcon');
  const miniProgressLine = document.getElementById('miniPlayerProgressLine');

  // Modal Controls
  const modalPlayIcon = document.getElementById('modalPlayIcon');
  const modalProgressBar = document.getElementById('modalProgressBar');
  const modalProgressFill = document.getElementById('modalProgressFillTrack');
  const modalCurrentTime = document.getElementById('modalCurrentTime');
  const modalTotalTime = document.getElementById('modalTotalTime');
  const nowPlayingTitle = document.getElementById('nowPlayingTitle');
  const nowPlayingArtist = document.getElementById('nowPlayingArtist');
  const nowPlayingArtCard = document.getElementById('nowPlayingArtCard');
  const nowPlayingBackdrop = document.getElementById('nowPlayingBackdrop');
  const modalLikeBtn = document.getElementById('modalLikeBtn');
  const modalPlayPauseBtn = document.getElementById('modalPlayPauseBtn');
  const youtubeSection = document.getElementById('nowPlayingYouTube');
  const youtubeToggle = document.getElementById('nowPlayingVideoToggle');
  const libraryActions = document.querySelectorAll(
    '#playerLikeBtn, #playerAddPlBtn, #modalLikeBtn, #playerLyricsToggle, #nowPlayingModal .add-btn'
  );
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let requestedArtwork;
  let artworkRequest;
  let artworkLayers = [];
  let artworkAnimations = [];
  let nowPlayingTrigger;

  // ── PLAYBACK STATE ──────────────────────────────────────────────
  let currentIdx = -1;
  let equalizerStart = null;
  let isPlaying = false;
  let repeatMode = 0; // 0 = off, 1 = repeat one (bỏ lặp lại toàn bộ)
  let isShuffled = false;
  let previousVolume = 1;
  let isMuted = false;
  let currentTrackData = null;
  let youtubeQueue = [];
  let libraryQueue = [];
  let youtubeVisible = false;
  let usingIframe = false;
  let streamRequest;
  let streamSeek = 0;
  let youtubeBuffering = false;
  let pageRequest;
  const isYouTube = () => currentTrackData?.source === 'youtube';
  const playbackList = () => isYouTube() ? youtubeQueue : libraryQueue;
  const youtube = window.createYouTubePlayer(document.getElementById('nowPlayingYouTubeFrame'), {
    canPlay: () => usingIframe && youtubeVisible,
    progress(position, volume, muted) {
      updateProgressUI(position.time, position.duration);
      if (!Number.isFinite(volume)) return;
      volume = Math.max(0, Math.min(1, volume));
      if (volume > 0) previousVolume = volume;
      const nextVolume = muted ? 0 : volume;
      if (audio.volume === nextVolume && isMuted === muted) return;
      isMuted = muted;
      audio.volume = nextVolume;
      updateVolumeUI(nextVolume);
    },
    state(playing, buffering) {
      if (!usingIframe) return;
      isPlaying = playing;
      youtubeBuffering = buffering;
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
      }
      updatePlayIcons();
    },
    ended() {
      if (!usingIframe || !youtubeVisible) return;
      if (repeatMode === 1) {
        youtube.seek(0);
        youtube.play();
      } else if (currentIdx < youtubeQueue.length - 1 || (isShuffled && youtubeQueue.length > 1)) {
        nextSong();
      }
    },
    notice: message => showToast(message)
  });
  const lyrics = window.createPlayerLyrics?.(nowPlayingModal, audio, time => {
    if (!Number.isFinite(audio.duration) || audio.duration <= 0 || time >= audio.duration) return;
    seekTo(time / audio.duration * 100);
    if (audio.paused) togglePlay();
  });

  // Local likes set
  let likedSongIds = new Set();
  try {
    const savedLikes = JSON.parse(localStorage.getItem('tam_music_likes') || '[]');
    if (Array.isArray(savedLikes)) likedSongIds = new Set(savedLikes.map(Number));
  } catch (e) {
    likedSongIds = new Set();
  }

  // Icons
  const SVG_PLAY = '<path d="M8 5v14l11-7z"/>';
  const SVG_PAUSE = '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>';
  const SHUFFLE_ICON = '<path d="M3 7h3c4 0 5 10 10 10h5m-4-4 4 4-4 4M3 17h3c1.3 0 2.3-1 3.2-2.5m3.6-5C13.7 8 14.7 7 16 7h5m-4-4 4 4-4 4"/>';
  const SEQUENTIAL_ICON = '<path d="M3 6h14M3 12h14M3 18h8m4-2 3 3 4-4"/>';
  const REPEAT_ICON = '<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4m14-1v2a3 3 0 0 1-3 3H3"/>';

  // ── TOAST NOTIFICATION SYSTEM ──────────────────────────────────
  function showToast(message, isError = false, playbackIcon = '') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `app-toast ${isError ? 'toast-error' : 'toast-success'}`;
    const icon = document.createElement('span');
    icon.className = 'toast-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = isError ? '⚠️' : '✓';
    const text = document.createElement('span');
    text.className = 'toast-msg';
    text.textContent = message;

    if (playbackIcon) {
      container.querySelector('.playback-toast')?.remove();
      toast.classList.add('playback-toast');
      icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${playbackIcon}</svg>`;
    }
    toast.append(icon, text);

    container.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('show'));

    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 400);
    }, 2800);
  }
  window.showToast = showToast;

  // ── LIKED SONGS CONTROLLER ─────────────────────────────────────
  function saveLikes() {
    try {
      localStorage.setItem('tam_music_likes', JSON.stringify(Array.from(likedSongIds)));
    } catch (e) {}
    updateLikedBadge();
    if (renderFavorites()) syncPagePlayback();
    syncLikeButtons();
  }

  function updateLikedBadge() {
    const badge = document.getElementById('likedCountBadge');
    if (badge) badge.textContent = likedSongIds.size;
  }

  function toggleCardLike(btn, songId) {
    const id = Number(songId);
    if (likedSongIds.has(id)) {
      likedSongIds.delete(id);
      showToast('Đã xóa khỏi bài hát yêu thích');
    } else {
      likedSongIds.add(id);
      showToast('❤️ Đã thêm vào bài hát yêu thích');
      btn.classList.add('heart-pop');
      setTimeout(() => btn.classList.remove('heart-pop'), 400);
    }
    saveLikes();
  }
  window.toggleCardLike = toggleCardLike;

  function toggleCurrentSongLike() {
    if (!currentTrackData || isYouTube()) return;
    const id = Number(currentTrackData.id);
    if (likedSongIds.has(id)) {
      likedSongIds.delete(id);
      showToast('Đã xóa khỏi bài hát yêu thích');
    } else {
      likedSongIds.add(id);
      showToast('❤️ Đã thêm vào bài hát yêu thích');
    }
    saveLikes();
  }
  window.toggleCurrentSongLike = toggleCurrentSongLike;

  function syncLikeButtons() {
    const isCurrentLiked = currentTrackData && likedSongIds.has(Number(currentTrackData.id));

    if (playerLikeBtn) {
      playerLikeBtn.classList.toggle('active', !!isCurrentLiked);
      playerLikeBtn.setAttribute('aria-pressed', String(!!isCurrentLiked));
    }
    if (modalLikeBtn) {
      modalLikeBtn.classList.toggle('active', !!isCurrentLiked);
      modalLikeBtn.setAttribute('aria-pressed', String(!!isCurrentLiked));
    }

    document.querySelectorAll('.card-like-btn, .like-btn').forEach(btn => {
      const card = btn.closest('[data-song-id]');
      if (card) {
        const id = Number(card.dataset.songId);
        btn.classList.toggle('active', likedSongIds.has(id));
      }
    });
  }

  function filterLikedSongs() {
    navigateToUrl('/favorites');
  }
  window.filterLikedSongs = filterLikedSongs;

  function renderFavorites() {
    const catalog = document.getElementById('favoriteCatalog');
    if (!catalog) return false;

    const songs = JSON.parse(catalog.textContent).filter(song => likedSongIds.has(Number(song.id)));
    window.SONGS = songs;
    document.getElementById('favTotalCount').textContent = songs.length;
    document.getElementById('favActionButtons').style.display = songs.length ? 'flex' : 'none';
    document.getElementById('favSongsTable').style.display = songs.length ? 'flex' : 'none';
    document.getElementById('favEmptyState').style.display = songs.length ? 'none' : 'block';

    const template = document.getElementById('favoriteRowTemplate');
    const rows = songs.map((song, index) => {
      const row = template.content.firstElementChild.cloneNode(true);
      row.dataset.songId = song.id;
      row.dataset.idx = index;
      row.querySelector('.index-number').textContent = index + 1;
      for (const [selector, text] of [
        ['.row-title', song.title], ['.row-artist', song.artist], ['.row-album-text', song.album || '—']
      ]) {
        const label = row.querySelector(selector);
        label.textContent = text;
        label.title = text;
      }
      const image = row.querySelector('.row-thumb');
      if (song.image) {
        image.src = song.image;
        image.hidden = false;
        row.querySelector('.row-thumb-placeholder').remove();
      } else {
        image.remove();
      }
      row.addEventListener('click', () => playSong(index));
      const actions = row.querySelector('.col-actions');
      actions.addEventListener('click', event => event.stopPropagation());
      const likeButton = row.querySelector('.like-btn');
      likeButton.addEventListener('click', () => toggleCardLike(likeButton, song.id));
      const playlistButton = row.querySelector('.playlist-btn');
      playlistButton.addEventListener('click', () => window.togglePlaylistPopup(playlistButton, song.id, song.title));
      return row;
    });
    document.getElementById('favRowsList').replaceChildren(...rows);
    return true;
  }

  function syncPagePlayback() {
    const songs = window.SONGS || [];
    const pageIdx = !isYouTube() && currentTrackData ? songs.findIndex(song => Number(song.id) === Number(currentTrackData.id)) : -1;
    syncActiveCards(pageIdx);
    updatePlayIcons();
    if (document.getElementById('queueDrawer')?.classList.contains('open')) updateQueueDrawer();
  }

  // ── CORE PLAYBACK LOGIC ────────────────────────────────────────
  function playSong(idx, songList = window.SONGS || []) {
    if (!songList.length || idx < 0 || idx >= songList.length) return;

    libraryQueue = songList.slice();
    cancelStream();
    const switchingSource = isYouTube();
    if (switchingSource) {
      youtube.stop();
      usingIframe = false;
      youtubeQueue = [];
      youtubeVisible = false;
      youtubeBuffering = false;
      isPlaying = false;
      updateProgressUI(0, 0);
    }
    currentIdx = idx;
    const song = songList[idx];
    currentTrackData = song;

    // Load audio source
    if (audio.src !== song.src) {
      audio.src = song.src;
      audio.load();
    }
    lyrics?.trackChanged(song.id);
    if (switchingSource && nowPlayingModal.classList.contains('open')) lyrics?.open();

    audio.play().then(() => {
      if (currentTrackData !== song) return;
      isPlaying = true;
      updatePlayIcons();
    }).catch(err => {
      if (currentTrackData !== song) return;
      console.warn('[Audio] Autoplay blocked or load failed:', err);
      isPlaying = false;
      updatePlayIcons();
    });

    syncCurrentTrack();
  }
  window.playSong = playSong;
  window.playQueuedSong = idx => playSong(idx, libraryQueue);

  function syncCurrentTrack() {
    const song = currentTrackData;
    if (playerBar) playerBar.classList.add('visible');
    if (mobileMiniPlayer) mobileMiniPlayer.classList.add('visible');
    document.body.classList.add('has-current-track');
    for (const action of libraryActions) action.hidden = isYouTube();
    syncYouTubeSurface();
    updatePlayerMeta(song);
    updateCover(song.image);
    updatePlayIcons();
    syncLikeButtons();
    updateMediaSession(song);
    updateQueueDrawer();

    document.title = `▶ ${song.title} — ${song.artist} | Tâm Music`;
  }

  function syncYouTubeSurface() {
    const external = isYouTube();
    const visible = external && usingIframe && youtubeVisible;
    const expanded = nowPlayingModal.classList.contains('open');
    const docked = visible && !expanded;
    nowPlayingModal.classList.toggle('shows-youtube', visible);
    nowPlayingModal.classList.toggle('youtube-docked', docked);
    nowPlayingModal.classList.toggle('youtube-track', external);
    nowPlayingModal.setAttribute('role', docked ? 'region' : 'dialog');
    if (docked) nowPlayingModal.removeAttribute('aria-modal');
    else nowPlayingModal.setAttribute('aria-modal', 'true');
    youtubeSection.hidden = !visible;
    youtubeToggle.hidden = !external;
    youtubeToggle.querySelector('span').textContent = visible ? 'Thu nhỏ video' : 'Bật video';
  }

  function setYouTubeVisible(visible) {
    youtubeVisible = visible;
    if (!visible) pauseYouTube();
    syncYouTubeSurface();
  }

  function pauseYouTube() {
    youtube.pause();
    youtubeBuffering = false;
    isPlaying = false;
    updatePlayIcons();
  }

  function cancelStream() {
    streamRequest?.abort();
    streamRequest = undefined;
    streamSeek = 0;
  }

  function fallbackToYouTube(song) {
    if (currentTrackData !== song || usingIframe) return;
    cancelStream();
    usingIframe = true;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    youtubeVisible = true;
    youtubeBuffering = true;
    isPlaying = false;
    syncYouTubeSurface();
    updatePlayIcons();
    showToast('Không tải được âm thanh trực tiếp. Đang dùng trình phát YouTube.');
    youtube.setVolume(audio.volume, isMuted);
    youtube.load(song, true);
  }

  async function loadYouTubeAudio(song, seek = 0) {
    cancelStream();
    const request = new AbortController();
    streamRequest = request;
    usingIframe = false;
    youtubeVisible = false;
    youtube.stop();
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    youtubeBuffering = true;
    isPlaying = false;
    syncYouTubeSurface();
    updatePlayIcons();
    try {
      const response = await fetch('/api/youtube-audio/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId: song.id }),
        signal: request.signal
      });
      if (!response.ok) throw new Error('Audio unavailable');
      const data = await response.json();
      if (request.signal.aborted || currentTrackData !== song) return;
      if (!/^\/api\/youtube-audio\/stream\/[A-Za-z0-9_-]{11}$/.test(data.src)) throw new Error('Invalid stream');
      streamSeek = seek;
      audio.src = data.src;
      audio.load();
      await audio.play();
    } catch (error) {
      if (request.signal.aborted || currentTrackData !== song) return;
      if (error.name === 'NotAllowedError') {
        youtubeBuffering = false;
        updatePlayIcons();
        showToast('Nhấn Phát để bắt đầu nghe.');
      } else if (error.name !== 'AbortError') fallbackToYouTube(song);
    }
  }

  function playYouTubeIndex(idx) {
    const song = youtubeQueue[idx];
    if (!song) return;
    currentTrackData = song;
    currentIdx = idx;
    lyrics?.close();
    lyrics?.trackChanged(null);
    updateProgressUI(0, 0);
    syncCurrentTrack();
    loadYouTubeAudio(song);
  }

  window.playYouTubeSong = (videoId, videos) => {
    const idx = videos.findIndex(video => video.id === videoId);
    if (idx === -1) return;
    closeNowPlayingModal();
    if (isYouTube() && currentTrackData.id === videoId) {
      if (usingIframe) {
        setYouTubeVisible(true);
        youtube.play();
      } else if (audio.getAttribute('src')) {
        audio.play().catch(() => showToast('Nhấn Phát để bắt đầu nghe.'));
      }
      return;
    }
    youtubeQueue = videos.map(video => ({
      id: video.id,
      title: video.title,
      artist: video.channel || 'Tâm Music',
      image: video.thumbnail?.startsWith('https://i.ytimg.com/') ? video.thumbnail : '',
      source: 'youtube'
    }));
    playYouTubeIndex(idx);
  };

  window.toggleNowPlayingVideo = () => {
    if (!isYouTube()) return;
    if (usingIframe) {
      const time = youtube.read().time;
      loadYouTubeAudio(currentTrackData, time);
    } else {
      cancelStream();
      usingIframe = true;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      youtubeVisible = true;
      youtubeBuffering = true;
      syncYouTubeSurface();
      youtube.setVolume(audio.volume, isMuted);
      youtube.load(currentTrackData, true);
      updatePlayIcons();
    }
  };

  window.hideDockedYouTubeVideo = () => {
    if (!nowPlayingModal.classList.contains('youtube-docked')) return;
    window.toggleNowPlayingVideo();
    const trigger = mobileMiniPlayer.getClientRects().length ? mobileMiniPlayer : playerTitle;
    trigger?.focus({ preventScroll: true });
  };

  document.addEventListener('youtube-results-ready', updatePlayIcons);

  function togglePlay() {
    if (usingIframe && isYouTube()) {
      if (isPlaying || youtubeBuffering) pauseYouTube();
      else {
        setYouTubeVisible(true);
        if (youtube.hasVideo()) youtube.play();
        else youtube.load(currentTrackData, true);
      }
      return;
    }
    if (isYouTube() && youtubeBuffering && !audio.getAttribute('src')) {
      cancelStream();
      youtubeBuffering = false;
      updatePlayIcons();
      return;
    }
    if (isYouTube() && !audio.getAttribute('src')) {
      loadYouTubeAudio(currentTrackData);
      return;
    }
    const songList = window.SONGS || [];
    if (!currentTrackData && songList.length > 0) {
      playSong(0);
      return;
    }

    if (!audio.src && songList.length > 0) {
      playSong(currentIdx >= 0 ? currentIdx : 0);
      return;
    }

    if (audio.paused) {
      const song = currentTrackData;
      audio.play().then(() => {
        if (currentTrackData !== song) return;
        isPlaying = true;
        updatePlayIcons();
      }).catch(e => console.warn(e));
    } else {
      audio.pause();
      isPlaying = false;
      updatePlayIcons();
    }
  }
  window.togglePlay = togglePlay;

  function prevSong() {
    const songList = playbackList();
    if (!songList.length) return;

    // If played more than 3 seconds, restart current track
    if ((usingIframe ? youtube.read().time : audio.currentTime) > 3) {
      seekTo(0);
      return;
    }

    const nextIdx = currentIdx <= 0 ? songList.length - 1 : currentIdx - 1;
    if (isYouTube()) playYouTubeIndex(nextIdx);
    else playSong(nextIdx, songList);
  }
  window.prevSong = prevSong;

  function nextSong() {
    const songList = playbackList();
    if (!songList.length) return;

    let nextIdx = 0;
    if (isShuffled) {
      nextIdx = Math.floor(Math.random() * songList.length);
      if (nextIdx === currentIdx && songList.length > 1) {
        nextIdx = (nextIdx + 1) % songList.length;
      }
    } else {
      nextIdx = (currentIdx + 1) % songList.length;
    }

    if (isYouTube()) playYouTubeIndex(nextIdx);
    else playSong(nextIdx, songList);
  }
  window.nextSong = nextSong;

  function playAll() {
    const songList = window.SONGS || [];
    if (!songList.length) {
      showToast('Danh sách bài hát trống', true);
      return;
    }
    setShuffle(false);
    playSong(0);
  }
  window.playAll = playAll;

  function shufflePlay() {
    const songList = window.SONGS || [];
    if (!songList.length) {
      showToast('Danh sách bài hát trống', true);
      return;
    }
    setShuffle(true);
    const randIdx = Math.floor(Math.random() * songList.length);
    playSong(randIdx);
  }
  window.shufflePlay = shufflePlay;

  function seekTo(val) {
    if (usingIframe) {
      const { duration } = youtube.read();
      if (!duration) return;
      const time = Number(val) * duration / 100;
      youtube.seek(time);
      updateProgressUI(time, duration);
      return;
    }
    if (!audio.duration) return;
    const time = (val / 100) * audio.duration;
    audio.currentTime = time;
    updateProgressUI(time, audio.duration);
  }
  window.seekTo = seekTo;

  function setVolume(val) {
    const num = Math.max(0, Math.min(1, parseFloat(val)));
    audio.volume = num;
    isMuted = num === 0;
    if (num > 0) previousVolume = num;
    if (usingIframe) youtube.setVolume(num, isMuted);
    updateVolumeUI(num);
  }
  window.setVolume = setVolume;

  function toggleMute() {
    if (isMuted || audio.volume === 0) {
      isMuted = false;
      audio.volume = previousVolume > 0 ? previousVolume : 0.8;
    } else {
      previousVolume = audio.volume;
      isMuted = true;
      audio.volume = 0;
    }
    if (usingIframe) youtube.setVolume(audio.volume, isMuted);
    updateVolumeUI(audio.volume);
  }
  window.toggleMute = toggleMute;

  function toggleRepeat() {
    repeatMode = repeatMode === 0 ? 1 : 0; // 0: off, 1: repeat current song

    const desktopBtn = document.getElementById('repeatBtn');
    const modalBtn = document.getElementById('modalRepeatBtn');
    const badge = document.getElementById('repeatOneBadge');
    const modalBadge = document.getElementById('modalRepeatOneBadge');

    [desktopBtn, modalBtn].forEach(btn => {
      if (!btn) return;
      btn.classList.toggle('active', repeatMode === 1);
      btn.classList.toggle('repeat-one', repeatMode === 1);
      btn.setAttribute('aria-pressed', String(repeatMode === 1));
    });

    if (badge) {
      badge.style.display = repeatMode === 1 ? 'inline-flex' : 'none';
    }
    if (modalBadge) {
      modalBadge.style.display = repeatMode === 1 ? 'inline-flex' : 'none';
    }

    showToast(repeatMode === 1 ? 'Đã bật lặp lại bài hát' : 'Đã tắt lặp lại bài hát', false, REPEAT_ICON);
  }
  window.toggleRepeat = toggleRepeat;

  function setShuffle(enabled) {
    isShuffled = enabled;
    document.querySelectorAll('#shuffleBtn, #modalShuffleBtn, #queueShuffleBtn').forEach(btn => {
      btn.classList.toggle('active', enabled);
      btn.setAttribute('aria-pressed', String(enabled));
    });
  }

  function toggleShuffle() {
    setShuffle(!isShuffled);
    showToast(isShuffled ? 'Đã bật phát ngẫu nhiên' : 'Đang phát tuần tự', false, isShuffled ? SHUFFLE_ICON : SEQUENTIAL_ICON);
  }
  window.toggleShuffle = toggleShuffle;

  // ── UI SYNCHRONIZATION HELPERS ──────────────────────────────────
  function updatePlayIcons() {
    const pause = isPlaying || youtubeBuffering;
    const icon = pause ? SVG_PAUSE : SVG_PLAY;
    queueCurrentTrack?.classList.toggle('is-playing', isPlaying && !!currentTrackData);

    if (playIcon) playIcon.innerHTML = icon;
    if (miniPlayIcon) miniPlayIcon.innerHTML = icon;
    if (modalPlayIcon) modalPlayIcon.innerHTML = icon;
    for (const button of [playPauseBtn, modalPlayPauseBtn, document.getElementById('miniPlayPauseBtn')]) {
      button?.setAttribute('aria-label', pause ? 'Tạm dừng' : 'Phát nhạc');
    }

    // List and Grid Card icons
    document.querySelectorAll('.song-interactive-card, .track-list-row').forEach(card => {
      const cardIdx = Number(card.dataset.idx);
      const isCurrent = !isYouTube() && !!currentTrackData && Number((window.SONGS || [])[cardIdx]?.id) === Number(currentTrackData.id);
      card.classList.toggle('is-playing', isCurrent && isPlaying);
      card.classList.toggle('active', isCurrent);
    });
    document.querySelectorAll('.youtube-song-card').forEach(card => {
      const selected = isYouTube() && card.dataset.youtubeId === currentTrackData.id;
      card.classList.toggle('is-playing', selected && isPlaying);
      card.classList.toggle('active', selected);
      card.setAttribute('aria-pressed', String(selected));
    });

    if (!isPlaying) {
      equalizerStart = null;
      return;
    }
    // Keep newly rendered cards on the same timeline as the queue.
    equalizerStart ??= document.timeline?.currentTime;
    if (equalizerStart == null) return;
    document.querySelectorAll('.is-playing :is(.card-equalizer, .row-equalizer-anim, .song-playing-anim, .queue-playing-waves) > span').forEach(bar => {
      const animation = bar.getAnimations?.().find(item => item.animationName === 'equalizeBar');
      if (animation && animation.startTime !== equalizerStart) animation.startTime = equalizerStart;
    });
  }

  function syncActiveCards(idx) {
    document.querySelectorAll('.song-interactive-card, .track-list-row').forEach(card => {
      const cardIdx = Number(card.dataset.idx);
      card.classList.toggle('active', cardIdx === idx);
    });
  }

  function updatePlayerMeta(song) {
    if (!song) return;
    const title = song.title || '—';
    const artist = song.artist || '—';

    // Desktop Player Bar
    if (playerTitle) {
      playerTitle.textContent = title;
      playerTitle.setAttribute('title', title);
    }
    if (playerArtist) {
      playerArtist.textContent = artist;
      playerArtist.setAttribute('title', artist);
    }

    // Mobile Mini Player
    if (miniPlayerTitle) {
      miniPlayerTitle.textContent = title;
      miniPlayerTitle.setAttribute('title', title);
    }
    if (miniPlayerArtist) {
      miniPlayerArtist.textContent = artist;
      miniPlayerArtist.setAttribute('title', artist);
    }

    // Expanded Now Playing Modal
    if (nowPlayingTitle) {
      nowPlayingTitle.textContent = title;
      nowPlayingTitle.setAttribute('title', title);
    }
    if (nowPlayingArtist) {
      nowPlayingArtist.textContent = artist;
      nowPlayingArtist.setAttribute('title', artist);
    }
  }

  function updateCover(imgSrc) {
    const cover = document.createElement(imgSrc ? 'img' : 'div');
    cover.className = imgSrc ? 'player-cover-img' : 'player-cover-placeholder';
    if (imgSrc) {
      cover.src = imgSrc;
      cover.alt = 'Ảnh bài hát';
    } else {
      cover.textContent = '🎵';
    }
    playerCoverWrap?.replaceChildren(cover);
    miniPlayerCover?.replaceChildren(cover.cloneNode());

    updateTrackArtwork(imgSrc);
  }

  function finishArtworkTransition() {
    artworkAnimations.forEach(animation => animation.cancel());
    artworkAnimations = [];
    [nowPlayingArtCard, nowPlayingBackdrop, siteArtworkBackdrop].forEach(container => {
      container.querySelectorAll(':scope > .now-playing-large-art, :scope > .now-playing-ambient').forEach(layer => {
        if (!artworkLayers.includes(layer)) layer.remove();
      });
    });
  }

  function renderTrackArtwork(cover) {
    finishArtworkTransition();
    const previousLayers = artworkLayers;
    artworkLayers = [];
    nowPlayingModal.style.removeProperty('--np-haze');

    if (cover) {
      cover.className = 'now-playing-large-art';
      cover.alt = 'Bìa bài hát';
      const background = cover.cloneNode();
      background.className = '';
      background.alt = '';
      const ambient = document.createElement('div');
      ambient.className = 'now-playing-ambient';
      ambient.append(background);
      prepareAmbientArtwork(cover, ambient);
      nowPlayingArtCard.append(cover);
      nowPlayingBackdrop.append(ambient);
      const siteAmbient = ambient.cloneNode(true);
      siteArtworkBackdrop.append(siteAmbient);
      artworkLayers = [cover, ambient, siteAmbient];
    }

    if (reducedMotion.matches) {
      previousLayers.forEach(layer => layer.remove());
      return;
    }

    const modalOptions = { duration: 280, easing: 'ease-out' };
    const siteOptions = { duration: 750, easing: 'ease-in-out' };
    artworkAnimations = previousLayers.map(layer => {
      const isSite = layer.parentElement === siteArtworkBackdrop;
      // Keep the old site colors beneath the incoming opaque layer during the crossfade.
      const opacity = isSite && cover ? 1 : 0;
      const animation = layer.animate(
        [{ opacity: 1 }, { opacity }],
        { ...(isSite ? siteOptions : modalOptions), fill: 'forwards' }
      );
      animation.onfinish = () => {
        layer.remove();
        animation.cancel();
      };
      return animation;
    });
    artworkLayers.forEach((layer, index) => {
      const frames = index === 0
        ? [{ opacity: 0, transform: 'scale(1.035)' }, { opacity: 1, transform: 'scale(1)' }]
        : [{ opacity: 0 }, { opacity: 1 }];
      const options = layer.parentElement === siteArtworkBackdrop ? siteOptions : modalOptions;
      artworkAnimations.push(layer.animate(frames, options));
    });
  }

  function prepareAmbientArtwork(image, ambient) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 12;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return;

    try {
      context.drawImage(image, 0, 0, 12, 12);
      const pixels = context.getImageData(0, 0, 12, 12).data;
      const regions = [
        { name: 'left', x: 2, y: 3 },
        { name: 'right', x: 9, y: 4 },
        { name: 'base', x: 6, y: 9 }
      ];
      for (const { name, x, y } of regions) {
        let red = 0, green = 0, blue = 0, total = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const pixel = i / 4;
          const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
          const distance = (pixel % 12 - x) ** 2 + (Math.floor(pixel / 12) - y) ** 2;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          const weight = (28 + chroma) * pixels[i + 3] / (14 + distance);
          red += r * weight;
          green += g * weight;
          blue += b * weight;
          total += weight;
        }
        if (!total) continue;
        const color = [red, green, blue].map(channel => Math.round(channel / total)).join(' ');
        ambient.style.setProperty(`--np-color-${name}`, `rgb(${color})`);
        if (name === 'left') nowPlayingModal.style.setProperty('--np-haze', `rgb(${color} / 65%)`);
      }

      // Filter a small raster once so the animation can move it without a viewport-sized blur.
      if (typeof context.filter !== 'string') return;
      const scale = 56 / Math.max(image.naturalWidth, image.naturalHeight);
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.imageSmoothingQuality = 'high';
      context.filter = 'blur(2px) brightness(.74) saturate(1.16)';
      context.drawImage(image, -4, -4, canvas.width + 8, canvas.height + 8);
      ambient.querySelector('img').src = canvas.toDataURL('image/png');
      ambient.classList.add('has-blurred-artwork');
    } catch {
      // Artwork without CORS permission still supplies the backdrop.
    }
  }

  function updateTrackArtwork(src) {
    const url = src || '';
    if (url === requestedArtwork) return;
    requestedArtwork = url;
    if (artworkRequest) artworkRequest.abort();
    artworkRequest = null;
    if (!url) {
      renderTrackArtwork(null);
      return;
    }

    const request = new AbortController();
    artworkRequest = request;
    const load = useCors => {
      const cover = new Image();
      cover.decoding = 'async';
      if (useCors) cover.crossOrigin = 'anonymous';
      cover.addEventListener('load', () => {
        artworkRequest = null;
        renderTrackArtwork(cover);
      }, { once: true, signal: request.signal });
      cover.addEventListener('error', () => {
        if (useCors) {
          load(false);
        } else {
          artworkRequest = null;
          renderTrackArtwork(null);
        }
      }, { once: true, signal: request.signal });
      cover.src = url;
    };
    const isRemote = /^https?:\/\/|^\/\//i.test(url)
      && URL.canParse(url, location.href)
      && new URL(url, location.href).origin !== location.origin;
    load(isRemote);
  }

  function updateProgressUI(currentTime, duration) {
    const fraction = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
    const percent = fraction * 100;
    const current = formatTime(currentTime);
    const total = formatTime(duration);

    if (progressBar) progressBar.value = percent;
    if (modalProgressBar) modalProgressBar.value = percent;
    for (const fill of [progressFillTrack, miniProgressLine, modalProgressFill]) {
      fill?.style.setProperty('--progress-fraction', fraction);
    }
    for (const timer of [currentTimeEl, modalCurrentTime]) {
      if (timer && timer.textContent !== current) timer.textContent = current;
    }
    for (const timer of [totalTimeEl, modalTotalTime]) {
      if (timer && timer.textContent !== total) timer.textContent = total;
    }
  }

  function updateVolumeUI(val) {
    if (volumeBar) volumeBar.value = val;
    if (volumeFillTrack) volumeFillTrack.style.width = `${val * 100}%`;

    if (volumeIcon) {
      if (val === 0 || isMuted) {
        volumeIcon.innerHTML = `
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
          <line x1="23" y1="9" x2="17" y2="15"></line>
          <line x1="17" y1="9" x2="23" y2="15"></line>
        `;
      } else if (val < 0.5) {
        volumeIcon.innerHTML = `
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
        `;
      } else {
        volumeIcon.innerHTML = `
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path>
        `;
      }
    }
  }

  function formatTime(sec) {
    if (!sec || isNaN(sec)) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }

  // ── MEDIASESSION API (LOCK SCREEN & SYSTEM CONTROLS) ────────────
  function updateMediaSession(song) {
    if (!('mediaSession' in navigator)) return;

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: song.title || 'Tâm Music',
        artist: song.artist || '',
        album: song.album || 'Tâm Music Streaming',
        artwork: song.image ? [
          { src: song.image, sizes: '96x96', type: 'image/jpeg' },
          { src: song.image, sizes: '192x192', type: 'image/jpeg' },
          { src: song.image, sizes: '512x512', type: 'image/jpeg' }
        ] : []
      });
    } catch (e) {}
  }

  if ('mediaSession' in navigator) {
    const handlers = {
      play: () => {
        if (!isPlaying && !youtubeBuffering) togglePlay();
      },
      pause: () => {
        if (usingIframe) pauseYouTube();
        else if (youtubeBuffering && isYouTube()) togglePlay();
        else audio.pause();
      },
      previoustrack: () => prevSong(),
      nexttrack: () => nextSong(),
      seekto: details => {
        const duration = usingIframe ? youtube.read().duration : audio.duration;
        if (Number.isFinite(details.seekTime) && Number.isFinite(duration) && duration > 0) {
          seekTo(Math.max(0, Math.min(100, details.seekTime / duration * 100)));
        }
      }
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try { navigator.mediaSession.setActionHandler(action, handler); } catch {}
    }
  }

  // ── AUDIO ELEMENT EVENTS ───────────────────────────────────────
  audio.addEventListener('waiting', () => {
    if (!usingIframe && !audio.paused) {
      youtubeBuffering = true;
      updatePlayIcons();
    }
  });

  audio.addEventListener('playing', () => {
    if (!usingIframe) {
      youtubeBuffering = false;
      updatePlayIcons();
    }
  });

  audio.addEventListener('timeupdate', () => {
    if (usingIframe) return;
    updateProgressUI(audio.currentTime, audio.duration);
  });

  audio.addEventListener('loadedmetadata', () => {
    if (usingIframe) return;
    youtubeBuffering = false;
    updatePlayIcons();
    if (streamSeek && Number.isFinite(audio.duration)) {
      audio.currentTime = Math.min(streamSeek, audio.duration);
      streamSeek = 0;
    }
    updateProgressUI(audio.currentTime, audio.duration);
    if ('mediaSession' in navigator && audio.duration) {
      try {
        navigator.mediaSession.setPositionState({
          duration: audio.duration,
          playbackRate: audio.playbackRate,
          position: 0
        });
      } catch (e) {}
    }
  });

  audio.addEventListener('play', () => {
    if (usingIframe) {
      audio.pause();
      return;
    }
    youtubeBuffering = false;
    isPlaying = true;
    updatePlayIcons();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
  });

  audio.addEventListener('pause', () => {
    if (usingIframe) return;
    isPlaying = false;
    updatePlayIcons();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
  });

  audio.addEventListener('ended', () => {
    if (usingIframe) return;
    if (repeatMode === 1) {
      // Lặp lại bài hát hiện tại
      audio.currentTime = 0;
      audio.play().catch(e => console.warn(e));
    } else {
      // Off: phát tiếp nếu chưa đến cuối danh sách (không lặp lại toàn bộ)
      const songList = playbackList();
      if (currentIdx < songList.length - 1 || (isShuffled && songList.length > 1)) {
        nextSong();
      } else {
        isPlaying = false;
        updatePlayIcons();
      }
    }
  });

  audio.addEventListener('error', e => {
    if (usingIframe) return;
    if (isYouTube()) {
      fallbackToYouTube(currentTrackData);
      return;
    }
    console.warn('[Audio] Source playback error:', e);
    showToast('⚠️ Không thể phát file nhạc này. Đang chuyển bài tiếp theo...', true);
    const song = currentTrackData;
    setTimeout(() => { if (currentTrackData === song) nextSong(); }, 1500);
  });

  // ── MODAL & DRAWERS CONTROLS ───────────────────────────────────
  function openNowPlayingModal() {
    if (!nowPlayingModal || nowPlayingModal.classList.contains('open')) return;
    nowPlayingTrigger = document.activeElement;
    nowPlayingModal.classList.add('open');
    document.body.classList.add('modal-open');
    if (isYouTube()) syncYouTubeSurface();
    else lyrics?.open();
    nowPlayingModal.querySelector('.now-playing-dismiss-btn').focus({ preventScroll: true });
  }
  window.openNowPlayingModal = openNowPlayingModal;

  function closeNowPlayingModal() {
    if (!nowPlayingModal?.classList.contains('open')) return;
    lyrics?.close();
    nowPlayingModal.classList.remove('open');
    if (isYouTube()) syncYouTubeSurface();
    document.body.classList.remove('modal-open');
    window.closePlaylistPopup?.();
    nowPlayingTrigger?.focus({ preventScroll: true });
    nowPlayingTrigger = null;
  }
  window.closeNowPlayingModal = closeNowPlayingModal;

  window.openNowPlayingPlaylist = function (trigger) {
    if (isYouTube()) return;
    window.openAddToPlaylistFromPlayer?.(trigger, currentTrackData);
  };

  function toggleQueueDrawer() {
    const drawer = document.getElementById('queueDrawer');
    const backdrop = document.getElementById('drawerBackdrop');

    if (drawer) {
      const isOpen = drawer.classList.toggle('open');
      if (backdrop) backdrop.classList.toggle('open', isOpen);
      if (isOpen) {
        updateQueueDrawer();
      }
    }
  }
  window.toggleQueueDrawer = toggleQueueDrawer;

  function closeQueueDrawer() {
    const drawer = document.getElementById('queueDrawer');
    if (drawer) drawer.classList.remove('open');
    const backdrop = document.getElementById('drawerBackdrop');
    if (backdrop) backdrop.classList.remove('open');
  }
  window.closeQueueDrawer = closeQueueDrawer;

  function closeAllDrawers() {
    closeQueueDrawer();
  }
  window.closeAllDrawers = closeAllDrawers;

  function updateQueueDrawer() {
    const list = playbackList();
    const container = document.getElementById('queueListContainer');
    const countEl = document.getElementById('queueCount');
    const currTitle = document.getElementById('queueCurrentTitle');
    const currArtist = document.getElementById('queueCurrentArtist');

    if (countEl) countEl.textContent = `${list.length} bài hát`;

    if (currTitle) {
      currTitle.textContent = currentTrackData ? currentTrackData.title || '—' : 'Chưa có bài hát đang phát';
      currTitle.title = currentTrackData?.title || '';
    }
    if (currArtist) {
      currArtist.textContent = currentTrackData?.artist || '';
      currArtist.title = currArtist.textContent;
    }

    if (!container) return;

    if (!list.length) {
      container.innerHTML = '<div class="queue-empty">Danh sách phát trống</div>';
      return;
    }

    if (isYouTube()) {
      container.replaceChildren(...list.map((song, idx) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = idx === currentIdx ? 'queue-item-row active' : 'queue-item-row';
        // The structure mirrors library queue entries. External metadata stays text.
        row.innerHTML = '<span class="queue-item-num"></span><span class="queue-item-art"></span><span class="queue-item-details"><span class="queue-item-title"></span><span class="queue-item-artist"></span></span>';
        row.querySelector('.queue-item-num').textContent = idx + 1;
        const art = row.querySelector('.queue-item-art');
        if (song.image) {
          const image = document.createElement('img');
          image.src = song.image;
          image.alt = '';
          art.append(image);
        } else art.textContent = '🎵';
        row.querySelector('.queue-item-title').textContent = song.title;
        row.querySelector('.queue-item-artist').textContent = song.artist;
        row.onclick = () => {
          closeQueueDrawer();
          closeNowPlayingModal();
          playYouTubeIndex(idx);
        };
        return row;
      }));
      return;
    }

    container.innerHTML = list.map((song, idx) => `
      <div class="queue-item-row ${idx === currentIdx ? 'active' : ''}" onclick="playQueuedSong(${idx})">
        <span class="queue-item-num">${idx + 1}</span>
        <div class="queue-item-art">
          ${song.image ? `<img src="${song.image}" alt="">` : '🎵'}
        </div>
        <div class="queue-item-details">
          <span class="queue-item-title">${song.title}</span>
          <span class="queue-item-artist">${song.artist}</span>
        </div>
        ${idx === currentIdx ? '<span class="queue-active-dot">●</span>' : ''}
      </div>
    `).join('');
  }

  // ── KEYBOARD SHORTCUTS ─────────────────────────────────────────
  document.addEventListener('keydown', e => {
    if (e.code === 'Escape' && nowPlayingModal?.classList.contains('open')) {
      const popup = document.querySelector('.now-playing-playlist.open');
      if (popup) {
        window.closePlaylistPopup?.();
        nowPlayingModal.querySelector('.add-btn').focus();
      } else if (document.getElementById('queueDrawer')?.classList.contains('open')) {
        closeQueueDrawer();
      } else if (!lyrics?.close(true)) {
        closeNowPlayingModal();
      }
      return;
    }
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.target.closest?.('#playerLyrics') && ['Space', 'ArrowRight', 'ArrowLeft'].includes(e.code)) return;

    if (e.code === 'Space') {
      if (e.target.closest('#nowPlayingModal button')) return;
      e.preventDefault();
      togglePlay();
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      nextSong();
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      prevSong();
    } else if (e.code === 'KeyM') {
      toggleMute();
    } else if (e.code === 'KeyL') {
      toggleCurrentSongLike();
    } else if (e.code === 'Escape') {
      closeNowPlayingModal();
      closeAllDrawers();
    }
  });

  // ── UNINTERRUPTED AUDIO SPA / PJAX NAVIGATION ──────────────────
  function setupSpaNavigation() {
    document.addEventListener('submit', async e => {
      const form = e.target;
      if (e.defaultPrevented || !form.matches('.contact-form')) return;
      e.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      if (button.disabled) return;
      const field = form.elements.message;
      const status = form.querySelector('#contactStatus');
      button.disabled = true;
      field.removeAttribute('aria-invalid');
      field.removeAttribute('aria-errormessage');
      status.classList.remove('contact-error');
      status.textContent = 'Đang gửi góp ý…';
      try {
        const response = await fetch(form.action, {
          method: 'POST',
          headers: { Accept: 'application/json' },
          body: new URLSearchParams(new FormData(form))
        });
        if (!response.ok && response.status !== 422) throw new Error('Feedback request failed');
        const result = await response.json();
        if (response.ok) {
          form.reset();
          status.textContent = result.message;
        } else {
          status.classList.add('contact-error');
          status.textContent = result.error;
          field.setAttribute('aria-invalid', 'true');
          field.setAttribute('aria-errormessage', status.id);
          field.focus();
        }
      } catch {
        status.classList.add('contact-error');
        status.textContent = 'Chưa gửi được góp ý. Vui lòng thử lại.';
      } finally {
        button.disabled = false;
      }
    });

    document.addEventListener('click', e => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target.closest('a');
      if (!link) return;

      const href = link.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
      if (link.target === '_blank' || link.hasAttribute('download')) return;

      // Only handle internal app navigation
      const url = new URL(link.href, window.location.origin);
      if (url.origin !== window.location.origin) return;

      // Let auth and admin routes navigate normally
      if (
        url.pathname.startsWith('/admin') ||
        url.pathname === '/login' ||
        url.pathname === '/register' ||
        url.pathname === '/logout'
      ) {
        return;
      }

      e.preventDefault();
      document.getElementById('appSidebar')?.classList.remove('open');
      document.getElementById('sidebarBackdrop')?.classList.remove('open');
      navigateToUrl(url.pathname + url.search);
    });

    window.addEventListener('popstate', e => {
      loadPageContent(window.location.pathname + window.location.search, false);
    });
  }

  function navigateToUrl(path) {
    window.history.pushState(null, '', path);
    loadPageContent(path, true);
  }

  async function loadPageContent(urlPath, scrollToTop) {
    pageRequest?.abort();
    const request = new AbortController();
    pageRequest = request;
    try {
      const resp = await fetch(urlPath, {
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        signal: request.signal
      });
      if (!resp.ok) {
        window.location.href = urlPath;
        return;
      }

      const html = await resp.text();
      if (request.signal.aborted) return;
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');

      const newMain = doc.querySelector('#mainContent');
      const currentMain = document.querySelector('#mainContent');

      if (newMain && currentMain) {
        currentMain.innerHTML = newMain.innerHTML;
        window.initYouTubeResults?.();
        document.title = doc.title;

        if (urlPath.split('?')[0] !== '/contact' && !renderFavorites()) {
          window.SONGS = [];
          const playlistScript = doc.querySelector('script[data-playlist-page]');
          if (playlistScript) {
            const script = document.createElement('script');
            script.textContent = playlistScript.textContent;
            currentMain.append(script);
          } else {
            // Read the song list exported by the catalog and album pages.
            doc.querySelectorAll('script:not([src])').forEach(script => {
              if (script.textContent.includes('window.SONGS =')) eval(script.textContent);
            });
          }
        }

        // Update active navigation links
        updateNavPills(urlPath);
        syncLikeButtons();
        syncPagePlayback();

        if (scrollToTop) {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      } else {
        window.location.href = urlPath;
      }
    } catch (err) {
      if (!request.signal.aborted) window.location.href = urlPath;
    }
  }

  function updateNavPills(path) {
    const pathname = path.split('?')[0];

    document.querySelectorAll('[data-nav]').forEach(el => {
      const navTarget = el.dataset.nav;
      let isActive = false;
      if (navTarget === 'home' && pathname === '/') isActive = true;
      else if (navTarget === 'albums' && pathname.startsWith('/albums')) isActive = true;
      else if (navTarget === 'playlists' && pathname.startsWith('/playlists')) isActive = true;
      else if (navTarget === 'favorites' && pathname === '/favorites') isActive = true;
      else if (navTarget === 'contact' && pathname === '/contact') isActive = true;

      el.classList.toggle('active', isActive);
      if (navTarget === 'contact') {
        if (isActive) el.setAttribute('aria-current', 'page');
        else el.removeAttribute('aria-current');
      }
    });
  }

  // ── DYNAMIC TIME-OF-DAY GREETING ───────────────────────────────
  function updateTimeGreeting() {
    const el = document.getElementById('timeGreeting');
    if (!el) return;

    const hour = new Date().getHours();
    let greeting = 'Xin chào';
    if (hour >= 5 && hour < 11) greeting = 'Chào buổi sáng';
    else if (hour >= 11 && hour < 14) greeting = 'Chào buổi trưa';
    else if (hour >= 14 && hour < 18) greeting = 'Chào buổi chiều';
    else greeting = 'Chào buổi tối';

    el.textContent = greeting;
  }

  // ── VIEW MODE SWITCHER (GRID VS LIST) ──────────────────────────
  function switchViewMode(mode) {
    const container = document.getElementById('songsContainer');
    const gridBtn = document.getElementById('viewModeGridBtn');
    const listBtn = document.getElementById('viewModeListBtn');

    if (!container) return;

    if (mode === 'list') {
      container.classList.remove('view-grid');
      container.classList.add('view-list');
      if (gridBtn) gridBtn.classList.remove('active');
      if (listBtn) listBtn.classList.add('active');
      localStorage.setItem('tam_music_view', 'list');
    } else {
      container.classList.remove('view-list');
      container.classList.add('view-grid');
      if (gridBtn) gridBtn.classList.add('active');
      if (listBtn) listBtn.classList.remove('active');
      localStorage.setItem('tam_music_view', 'grid');
    }
  }
  window.switchViewMode = switchViewMode;

  // ── SIDEBAR DRAWER CONTROLLER ──────────────────────────────────
  function initSidebar() {
    const sidebar = document.getElementById('appSidebar');
    const openBtn = document.getElementById('sidebarOpenBtn');
    const closeBtn = document.getElementById('sidebarCloseBtn');
    const backdrop = document.getElementById('sidebarBackdrop');

    function openSidebar() {
      if (sidebar) sidebar.classList.add('open');
      if (backdrop) backdrop.classList.add('open');
    }

    function closeSidebar() {
      if (sidebar) sidebar.classList.remove('open');
      if (backdrop) backdrop.classList.remove('open');
    }

    if (openBtn) openBtn.addEventListener('click', openSidebar);
    if (closeBtn) closeBtn.addEventListener('click', closeSidebar);
    if (backdrop) backdrop.addEventListener('click', closeSidebar);
  }

  // ── USER DROPDOWN CONTROLLER ───────────────────────────────────
  function initUserMenu() {
    const userBtn = document.getElementById('headerUserBtn');
    const userDropdown = document.getElementById('headerUserDropdown');

    if (userBtn && userDropdown) {
      userBtn.addEventListener('click', e => {
        e.stopPropagation();
        const isOpen = userDropdown.classList.toggle('open');
        userBtn.setAttribute('aria-expanded', String(isOpen));
      });

      document.addEventListener('click', e => {
        if (!userBtn.contains(e.target) && !userDropdown.contains(e.target)) {
          userDropdown.classList.remove('open');
          userBtn.setAttribute('aria-expanded', 'false');
        }
      });
    }
  }

  // ── ON INITIAL LOAD ────────────────────────────────────────────
  window.addEventListener('DOMContentLoaded', () => {
    initSidebar();
    initUserMenu();
    setupSpaNavigation();
    updateTimeGreeting();
    updateLikedBadge();
    renderFavorites();
    syncLikeButtons();

    // Restore user view preference (default: 'list')
    const savedView = localStorage.getItem('tam_music_view');
    if (savedView === 'grid') {
      switchViewMode('grid');
    } else {
      switchViewMode('list');
    }
  });

})();
