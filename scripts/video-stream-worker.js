// Inlined into sw.js by build-pwa.mjs. Safari probes an MP4 with a small
// range before asking for larger spans. Keep at most two clips in worker
// memory so these reads and the next swipe don't repeat network requests.
const clips = new Map();
const streamPrefix = BASE + 'media/videos/stream/';

async function readClip(url, signal) {
  const response = await fetch(url, {
    credentials: 'omit', referrerPolicy: 'no-referrer', signal,
  });
  const limit = 12_000_000;
  if (response.status !== 200 || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('Invalid clip response');
  }
  const file = await response.blob();
  if (file.size > limit || await file.slice(4, 8).text() !== 'ftyp')
    throw new Error('Invalid MP4');
  return file;
}

function bufferClip(url) {
  const entry = clips.get(url);
  if (entry) {
    clips.delete(url);
    clips.set(url, entry);
    return entry.file;
  }
  if (clips.size === 2) {
    const [key, oldest] = clips.entries().next().value;
    oldest.controller.abort();
    clips.delete(key);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const file = readClip(url, controller.signal)
    .catch(error => {
      if (clips.get(url)?.controller === controller) clips.delete(url);
      throw error;
    })
    .finally(() => clearTimeout(timer));
  clips.set(url, { controller, file });
  return file;
}

async function streamResponse(request, path) {
  // Only the manifest's pinned repo and flat MP4 filenames are eligible.
  const url = 'https://cdn.jsdelivr.net/gh/arafkt/dashboard-videos@' +
    path.slice(streamPrefix.length);
  if (!VIDEO_CDN_SRC.test(url)) return new Response(null, {status:404});
  try {
    const file = await bufferClip(url);
    const headers = new Headers({
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(file.size),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    if (request.method === 'HEAD') return new Response(null, {headers});
    return mediaResponse(file, headers, request.headers.get('range'));
  } catch {
    return new Response(null, {status:502});
  }
}

function mediaResponse(file, headers, range) {
  const size = file.size;
  const match = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || !(match[1] || match[2])) return new Response(file, {headers});
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size)
    return new Response(null, {status:416, headers:{'Content-Range':'bytes */' + size}});
  headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  headers.set('Content-Length', String(end - start + 1));
  headers.set('Accept-Ranges', 'bytes');
  return new Response(file.slice(start, end + 1), {status:206, headers});
}
