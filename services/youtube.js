const youtubeApi = 'https://www.googleapis.com/youtube/v3/';
const videoIdPattern = /^[\w-]{11}$/;

async function youtubeRequest(resource, params, key, signal) {
  const url = new URL(resource, youtubeApi);
  url.search = new URLSearchParams(params);
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'X-Goog-Api-Key': key },
    signal
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const reason = data?.error?.errors?.[0]?.reason;
    const error = new Error(`YouTube API HTTP ${response.status}`);
    error.quotaExceeded = response.status === 429 ||
      ['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded'].includes(reason);
    throw error;
  }
  const { items } = await response.json();
  if (!Array.isArray(items)) throw new Error('Invalid YouTube response');
  return items;
}

async function searchYouTube(query) {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) return { status: 'unconfigured', videos: [] };

  try {
    const signal = AbortSignal.timeout(5000);
    const results = await youtubeRequest('search', {
      part: 'snippet',
      q: query,
      type: 'video',
      videoCategoryId: '10',
      videoEmbeddable: 'true',
      videoSyndicated: 'true',
      relevanceLanguage: 'vi',
      maxResults: '10',
      fields: 'items(id/videoId)'
    }, key, signal);
    const ids = [...new Set(results.map(item => item.id?.videoId)
      .filter(id => typeof id === 'string' && videoIdPattern.test(id)))];
    if (!ids.length) return { status: 'ready', videos: [] };

    const items = await youtubeRequest('videos', {
      part: 'status,snippet',
      id: ids.join(','),
      fields: 'items(id,status(embeddable,madeForKids),snippet(title,channelTitle,thumbnails/medium/url))'
    }, key, signal);
    const byId = new Map(items.map(item => [item.id, item]));
    const videos = ids.map(id => byId.get(id))
      .filter(item => item?.status?.embeddable && item.status.madeForKids === false && item.snippet?.title)
      .slice(0, 6)
      .map(({ id, snippet }) => ({
        id,
        title: snippet.title,
        channel: snippet.channelTitle,
        thumbnail: snippet.thumbnails?.medium?.url
      }));
    return { status: 'ready', videos };
  } catch (error) {
    console.warn('[YouTube]', error.name === 'TimeoutError' ? 'Request timed out' : error.message);
    return { status: error.quotaExceeded ? 'quota' : 'error', videos: [] };
  }
}

module.exports = { searchYouTube };
