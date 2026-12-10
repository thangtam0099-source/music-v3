(function () {
  'use strict';

  let apiRequest;

  function getYouTubeApi() {
    if (window.YT?.Player) return Promise.resolve(window.YT);
    if (apiRequest) return apiRequest;
    apiRequest = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const previous = window.onYouTubeIframeAPIReady;
      const timeout = setTimeout(fail, 10000);
      function fail() {
        clearTimeout(timeout);
        window.onYouTubeIframeAPIReady = previous;
        script.remove();
        reject(new Error('YouTube IFrame API did not load'));
      }
      window.onYouTubeIframeAPIReady = () => {
        clearTimeout(timeout);
        window.onYouTubeIframeAPIReady = previous;
        resolve(window.YT);
        previous?.();
      };
      script.src = 'https://www.youtube.com/iframe_api';
      script.onerror = fail;
      document.head.append(script);
    }).catch(error => {
      apiRequest = undefined;
      throw error;
    });
    return apiRequest;
  }

  window.createYouTubePlayer = function (host, callbacks) {
    let player;
    let ready = false;
    let timer;
    let frame;
    let wantsPlayback = false;
    let volume = 1;
    let muted = false;

    function read() {
      if (!ready) return { time: 0, duration: 0 };
      return { time: player.getCurrentTime() || 0, duration: player.getDuration() || 0 };
    }

    function sync() {
      if (ready && !document.hidden) {
        callbacks.progress(read(), player.getVolume() / 100, player.isMuted());
      }
    }

    function setVolume(value, mute) {
      volume = value;
      muted = mute;
      if (!ready) return;
      if (!mute || value > 0) player.setVolume(value * 100);
      if (mute) player.mute();
      else player.unMute();
    }

    function stop() {
      clearInterval(timer);
      ready = false;
      wantsPlayback = false;
      const previous = player;
      frame = undefined;
      player = undefined;
      previous?.destroy();
      host.replaceChildren();
    }

    async function load(video, shouldPlay) {
      if (ready) {
        frame.title = `YouTube — ${video.title}`;
        wantsPlayback = shouldPlay;
        if (shouldPlay && callbacks.canPlay()) player.loadVideoById(video.id);
        else player.cueVideoById(video.id);
        return;
      }

      stop();
      wantsPlayback = shouldPlay;
      const iframe = document.createElement('iframe');
      frame = iframe;
      iframe.title = `YouTube — ${video.title}`;
      iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      const params = new URLSearchParams({
        enablejsapi: '1', playsinline: '1', rel: '0', origin: location.origin
      });
      iframe.src = `https://www.youtube-nocookie.com/embed/${video.id}?${params}`;
      host.append(iframe);

      try {
        const yt = await getYouTubeApi();
        if (frame !== iframe) return;
        player = new yt.Player(iframe, {
          events: {
            onReady: ({ target }) => {
              if (frame !== iframe) return;
              player = target;
              ready = true;
              setVolume(volume, muted);
              sync();
              timer = setInterval(sync, 300);
              if (wantsPlayback && callbacks.canPlay()) player.playVideo();
            },
            onStateChange: ({ data, target }) => {
              if (frame !== iframe) return;
              if ((data === 1 || data === 3) && !callbacks.canPlay()) {
                target.pauseVideo();
                return;
              }
              callbacks.state(data === 1, data === 3);
              sync();
              if (data === 0) callbacks.ended();
            },
            onAutoplayBlocked: () => {
              if (frame !== iframe) return;
              callbacks.state(false, false);
              if (callbacks.canPlay()) callbacks.notice('Nhấn Phát để bắt đầu video YouTube.');
            },
            onError: () => {
              if (frame !== iframe) return;
              callbacks.state(false, false);
              callbacks.notice('YouTube chưa thể phát video này.');
            }
          }
        });
      } catch {
        if (frame !== iframe) return;
        stop();
        callbacks.state(false, false);
        callbacks.notice('Chưa tải được trình phát YouTube. Nhấn Phát để thử lại.');
      }
    }

    return {
      load,
      stop,
      read,
      setVolume,
      hasVideo: () => Boolean(frame),
      seek(seconds) { if (ready) player.seekTo(seconds, true); },
      play() {
        wantsPlayback = true;
        if (ready && callbacks.canPlay()) player.playVideo();
      },
      pause() {
        wantsPlayback = false;
        if (ready) player.pauseVideo();
      }
    };
  };
})();
