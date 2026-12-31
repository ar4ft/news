import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { VIDEO_CDN_SRC } from "../src/lib/videos.mjs";

const worker = readFileSync(
  new URL("../scripts/video-stream-worker.js", import.meta.url),
  "utf8",
);
const demo = readFileSync(
  new URL("../public/media/markdown-demo.mp4", import.meta.url),
);
const sha = "a".repeat(40);
const prefix = "/news/media/videos/stream/";
const path = prefix + sha + "/one.mp4";

function createStream(fetch) {
  const serve = runInNewContext(worker + "\nstreamResponse", {
    BASE: "/news/",
    VIDEO_CDN_SRC,
    Headers,
    Response,
    AbortController,
    fetch,
    clearTimeout,
    setTimeout,
  });
  return (path, range, method = "GET") =>
    serve(
      new Request("https://example.com" + path, {
        method,
        headers: range ? { range } : {},
      }),
      path,
    );
}

test("Safari probes, seeks and preload share a single pinned MP4", async () => {
  const urls = [];
  const serve = createStream(async (url, options) => {
    urls.push(url);
    assert.equal(options.credentials, "omit");
    return new Response(demo);
  });
  const [head, probe, rest] = await Promise.all([
    serve(path, null, "HEAD"),
    serve(path, "bytes=0-1"),
    serve(path, "bytes=2-"),
  ]);
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("Content-Length"), String(demo.length));
  assert.equal(head.headers.get("Content-Type"), "video/mp4");
  assert.equal(head.body, null);
  assert.equal(probe.status, 206);
  assert.equal(probe.headers.get("Content-Range"), "bytes 0-1/" + demo.length);
  assert.equal(probe.headers.get("Accept-Ranges"), "bytes");
  assert.deepEqual(
    Buffer.concat([
      Buffer.from(await probe.arrayBuffer()),
      Buffer.from(await rest.arrayBuffer()),
    ]),
    demo,
  );
  const end = await serve(path, "bytes=-8");
  assert.deepEqual(Buffer.from(await end.arrayBuffer()), demo.subarray(-8));
  assert.equal((await serve(path, "bytes=99999999-")).status, 416);
  assert.deepEqual(urls, [
    "https://cdn.jsdelivr.net/gh/arafkt/dashboard-videos@" + sha + "/one.mp4",
  ]);
  await serve(path.replace("one", "two"));
  await serve(path.replace("one", "three"));
  await serve(path);
  assert.equal(urls.length, 4, "Old clips are released");
});

test("The stream endpoint rejects arbitrary paths and discards failed downloads", async () => {
  let requests = 0;
  const serve = createStream(
    async () => new Response(++requests === 1 ? "not an mp4" : demo),
  );
  for (const invalid of [
    "main/test.mp4",
    sha + "/../file.mp4",
    sha + "/sub/f.mp4",
    sha + "/a.html",
    sha + "/a%2Fb.mp4",
  ]) {
    assert.equal((await serve(prefix + invalid)).status, 404);
  }
  assert.equal(requests, 0);
  assert.equal((await serve(path)).status, 502);
  assert.equal((await serve(path)).status, 200);
  assert.equal(requests, 2);
});
