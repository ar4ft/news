import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import config from '../astro.config.mjs';
import { VIDEO_CDN_SRC } from '../src/lib/videos.mjs';

const base = `${config.base.replace(/\/$/, '')}/`;
const manifest = {
  id: base, name: 'Personal Dashboard', short_name: 'Dashboard',
  description: 'News and short video briefings.',
  start_url: base, scope: base, display: 'standalone',
  lang: 'en', prefer_related_applications: false,
  background_color: '#126773', theme_color: '#126773',
  icons: [192, 512].map(size => ({src: `${base}icons/app-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any maskable'})),
  shortcuts: ['news', 'videos'].map((section, i) => ({name: ['News', 'Videos'][i], url: `${base}${section}/`}))
};
await writeFile('dist/manifest.webmanifest', JSON.stringify(manifest, null, 2));
async function files(dir, prefix = '') {
  const entries = await readdir(dir, {withFileTypes:true});
  const result = [];
  for (const entry of entries) {
    const path = `${prefix}${entry.name}`;
    if (entry.isDirectory()) result.push(...await files(join(dir, entry.name), `${path}/`));
    else result.push(path);
  }
  return result.sort();
}
// Video News media stays network-only: precaching every MP4 would bloat installs.
// feed.json/videos.json are runtime-cached in FEED_CACHE; precaching them made
// install atomic on multi-MB files and could trap clients on a stale bundle.
const paths = (await files('dist')).filter(path => path !== 'sw.js' && path !== 'feed.json' && path !== 'videos.json' && !/^media\/videos\//.test(path));
const hash = createHash('sha256');
for (const path of paths) { hash.update(path); hash.update(await readFile(`dist/${path}`)); }
const streamWorker = await readFile(new URL('./video-stream-worker.js', import.meta.url), 'utf8');
hash.update(streamWorker);
hash.update(String(VIDEO_CDN_SRC));
const version = hash.digest('hex').slice(0, 16);
const urls = paths.map(path => base + path.replace(/index\.html$/, ''));
const source = `// Generated from the complete static build. No user workspace data is stored here.
const BASE = ${JSON.stringify(base)};
const PREFIX = 'dashboard-' + encodeURIComponent(BASE) + '-';
const CACHE = PREFIX + ${JSON.stringify(version)};
const FEED_CACHE = PREFIX + 'feeds';
const ASSETS = ${JSON.stringify(urls)};
const VIDEO_CDN_SRC = ${VIDEO_CDN_SRC};
${streamWorker}
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE && key !== FEED_CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data?.type === 'ACTIVATE_UPDATE') self.skipWaiting();
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;
  if (url.pathname.startsWith(streamPrefix) && ['GET','HEAD'].includes(event.request.method)) {
    event.respondWith(streamResponse(event.request, url.pathname));
    return;
  }
  if (event.request.method !== 'GET') return;
  if (url.pathname === BASE + 'sw.js') return;
  const key = url.origin + url.pathname;
  if (url.pathname === BASE + 'feed.json' || url.pathname === BASE + 'videos.json') {
    event.respondWith((async () => {
      const cache = await caches.open(FEED_CACHE);
      try {
        const response = await fetch(event.request);
        if (response.ok) { await cache.put(key, response.clone()); return response; }
        return (await cache.match(key)) || (await caches.open(CACHE)).match(key) || response;
      } catch {
        return (await cache.match(key)) || (await caches.open(CACHE)).match(key) || Response.error();
      }
    })());
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (event.request.mode === 'navigate') {
      try { const response = await fetch(event.request); if (response.ok) return response; } catch {}
      return (await cache.match(key)) || new Response('This page is unavailable offline. Open a dashboard section.', {status:503, headers:{'Content-Type':'text/plain'}});
    }
    const cached = await cache.match(key);
    const range = event.request.headers.get('range');
    // Cached media must support byte ranges for playback and seeking offline.
    if (cached && range) return mediaResponse(await cached.blob(), new Headers(cached.headers), range);
    return cached || fetch(event.request);
  })());
});
`;
await writeFile('dist/sw.js', source);
console.log(`PWA: ${urls.length} offline assets, build ${version}, scope ${base}`);
