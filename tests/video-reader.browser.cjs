const { chromium } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.DASHBOARD_BROWSER_EXECUTABLE,
    args: ["--no-sandbox"],
    ...(process.env.DASHBOARD_TEST_PROXY
      ? {
          proxy: {
            server: process.env.DASHBOARD_TEST_PROXY,
            bypass: "localhost,127.0.0.1",
          },
        }
      : {}),
  });
  const root = process.env.DASHBOARD_TEST_URL || "http://localhost:4322/news/";
  const videos = {
    version: 1,
    videos: [
      {
        id: "video:reader-one",
        feedId: "hn:reader-one",
        title: "First reader video",
        source: "Hacker News",
        topics: ["AI"],
        url: "https://example.com/one",
        src: "media/markdown-demo.mp4",
        poster: "media/technology.svg",
        captions: "media/test-captions.vtt",
        createdAt: "2026-11-20T18:00:00Z",
        pinned: false,
      },
      {
        id: "video:reader-two",
        feedId: "hn:reader-two",
        title: "Second reader video",
        source: "Hacker News",
        topics: ["Programming"],
        url: "https://example.com/two",
        src: "media/markdown-demo.mp4",
        poster: "media/web.svg",
        createdAt: "2026-11-20T17:00:00Z",
        pinned: true,
      },
      {
        id: "video:reader-three",
        feedId: "news:reader-three",
        title: "Third reader video",
        source: "Reading",
        topics: ["Math"],
        url: "https://example.com/three",
        src: "media/markdown-demo.mp4",
        createdAt: "2026-11-20T16:00:00Z",
      },
    ],
  };
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: "block",
    reducedMotion: "reduce",
    hasTouch: true,
  });
  await context.route(root + "videos.json", (route) =>
    route.fulfill({ json: videos }),
  );
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(root + "videos/");
  // Default entry goes straight to the swipe player.
  await page.locator("#news-swipe-dialog").waitFor();
  assert.equal(await page.locator("#news-swipe-dialog").isVisible(), true);
  assert.equal(
    await page.evaluate(() =>
      document.body.classList.contains("news-swipe-open"),
    ),
    true,
  );
  assert.equal(
    await page.locator("#news-swipe-position").textContent(),
    "1 / 3",
  );
  const first = page.locator(".clip-stage");
  assert.equal(await first.locator("video").count(), 1);
  assert.equal(
    await page.locator("a.reel-source").getAttribute("href"),
    "https://example.com/one",
  );
  assert.equal(
    await page.locator("a.reel-dash").getAttribute("href"),
    new URL(root).pathname + "news/?item=hn%3Areader-one",
  );
  assert.ok(await page.locator(".reel-keep").isVisible());
  assert.ok(await page.locator(".reels-navigation").isVisible());
  assert.equal(
    await first.locator("video").evaluate((v) => getComputedStyle(v).objectFit),
    "contain",
  );
  assert.equal(await page.locator("#news-swipe-scroller video").count(), 1);
  assert.ok(
    await first.locator("video").evaluate((v) => v.paused),
    "Reduced motion prevents autoplay",
  );
  await page.locator("#video-play").click();
  await page.waitForFunction(
    () => document.querySelector("video").currentTime > 0.1,
  );
  assert.ok(
    await first.locator("video").evaluate((v) => !v.muted),
    "Manual play starts with sound",
  );
  await page.locator("#video-news-sound").click();
  assert.ok(await first.locator("video").evaluate((v) => v.muted));
  await page.locator("#video-news-sound").click();
  assert.ok(await first.locator("video").evaluate((v) => !v.muted));
  await page.locator("#video-play").click();
  assert.ok(await first.locator("video").evaluate((v) => v.paused));

  // The burned-in kinetic captions already show the narration, so the plain
  // subtitle track stays hidden until the viewer asks for it with the CC
  // button; the button toggles it on and back off.
  await page.waitForFunction(() => {
    const v = document.querySelector("#news-swipe-scroller video");
    return v && v.textTracks[0] && v.textTracks[0].mode === "hidden";
  });
  const ccButton = page.locator("button.reel-cc");
  assert.equal(await ccButton.count(), 1);
  assert.equal(await ccButton.innerText(), "CC");
  assert.equal(await ccButton.getAttribute("aria-pressed"), "false");
  await ccButton.click();
  await page.waitForFunction(() => {
    const v = document.querySelector("#news-swipe-scroller video");
    return v && v.textTracks[0] && v.textTracks[0].mode === "showing";
  });
  assert.equal(await ccButton.getAttribute("aria-pressed"), "true");
  await ccButton.click();
  await page.waitForFunction(() => {
    const v = document.querySelector("#news-swipe-scroller video");
    return v && v.textTracks[0] && v.textTracks[0].mode === "hidden";
  });
  assert.equal(await ccButton.getAttribute("aria-pressed"), "false");

  await page.locator("#news-swipe-scroller").focus();
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(
    () =>
      document.querySelector("#news-swipe-position").textContent === "2 / 3",
  );
  assert.equal(
    await page.locator(".reel-dash").innerText(),
    "Second reader video",
  );
  assert.equal(
    await page.locator(".reel-keep").getAttribute("aria-label"),
    "Kept forever: Second reader video",
  );

  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => document.querySelector("#news-swipe-dialog").hidden,
  );
  assert.equal(
    await page.evaluate(() =>
      document.body.classList.contains("news-swipe-open"),
    ),
    false,
  );
  assert.equal(await page.locator("#video-news-feed").isVisible(), true);

  assert.equal(await page.locator(".video-card").count(), 3);
  await page.locator("#video-news-fullscreen").click();
  assert.equal(
    await page.locator("#news-swipe-position").textContent(),
    "2 / 3",
  );
  await page.locator("#video-news-close").click();
  await page.locator(".video-card").nth(2).click();
  await page.locator("#news-swipe-dialog").waitFor();
  await page.waitForFunction(
    () =>
      document.querySelector("#news-swipe-position").textContent === "3 / 3",
  );
  assert.equal(
    await page.locator(".reel-dash").innerText(),
    "Third reader video",
  );
  await page.locator("#video-news-close").click();
  await page.waitForFunction(
    () => document.querySelector("#news-swipe-dialog").hidden,
  );

  await page.goto(root + "videos/#video%3Areader-two");
  await page.locator("#news-swipe-dialog").waitFor();
  await page.waitForFunction(
    () =>
      document.querySelector("#news-swipe-position")?.textContent === "2 / 3",
  );

  fs.mkdirSync("test-output", { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: "test-output/video-reader-desktop.png" });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    "No horizontal overflow on a phone",
  );
  assert.equal(await page.locator(".section-switch").isVisible(), true);
  const nav = await page.locator(".section-switch").boundingBox();
  const reader = await page.locator("#news-swipe-dialog").boundingBox();
  assert.ok(
    reader.y + reader.height <= nav.y + 1,
    "Reader leaves space for section navigation",
  );
  assert.equal(
    await page.locator("#news-swipe-dialog > .reels-navigation").isVisible(),
    false,
    "Prev/next stay hidden on a phone; swipe is enough",
  );
  const video = await page.locator(".clip-stage video").boundingBox();
  const controls = await page.locator(".video-info").boundingBox();
  assert.ok(
    video.y + video.height <= controls.y + 1,
    "Controls leave the full clip visible",
  );
  const client = await context.newCDPSession(page);
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: 190, y: 510 }],
  });
  for (let y = 480; y >= 120; y -= 30)
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: 190, y }],
    });
  await client.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await page.waitForFunction(
    () =>
      document.querySelector("#news-swipe-position").textContent === "3 / 3",
  );
  assert.ok(
    await page
      .locator("video")
      .evaluateAll((nodes) => nodes.every((v) => v.paused)),
  );

  await page.screenshot({ path: "test-output/video-reader-mobile.png" });

  // Reading stays free of autoplay and links to the matching clip.
  const news = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  await news.route(root + "videos.json", (route) =>
    route.fulfill({ json: videos }),
  );
  await news.route(root + "feed.json", (route) =>
    route.fulfill({
      json: {
        version: 1,
        items: [
          {
            id: "hn:reader-one",
            section: "news",
            type: "news",
            title: "First reader video",
            description: "A story with a matching video.",
            content: "Full story",
            source: "Hacker News",
            topics: ["AI"],
            status: "inbox",
            url: "https://example.com/one",
            createdAt: "2026-11-20T18:00:00Z",
            updatedAt: "2026-11-20T18:00:00Z",
          },
        ],
      },
    }),
  );
  const newsPage = await news.newPage();
  newsPage.setDefaultTimeout(15000);
  newsPage.on("pageerror", (e) => errors.push(e.message));
  await newsPage.goto(root + "news/");
  await newsPage.locator("#news-swipe-dialog").waitFor();
  await newsPage.locator(".news-reel:not([inert]) .reel-video").waitFor();
  assert.equal(await newsPage.locator(".news-reel video").count(), 0);
  assert.equal(
    await newsPage
      .locator(".news-reel:not([inert]) .reel-video")
      .getAttribute("href"),
    new URL(root).pathname + "videos/#video%3Areader-one",
  );
  await newsPage.locator(".news-reel:not([inert]) .reel-video").click();
  await newsPage.locator(".reel-dash").waitFor();
  assert.equal(
    await newsPage.locator(".reel-dash").innerText(),
    "First reader video",
  );
  await news.close();

  // Simulate Safari's gesture requirement before metadata is available.
  const touch = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: "block",
  });
  const mobile = await touch.newPage();
  mobile.setDefaultTimeout(15000);
  mobile.on("pageerror", (e) => errors.push(e.message));
  await mobile.route(root + "videos.json", (route) =>
    route.fulfill({ json: videos }),
  );
  await mobile.addInitScript(() => {
    const native = HTMLMediaElement.prototype.play;
    let tapping = false;
    document.addEventListener(
      "click",
      () => {
        tapping = true;
      },
      true,
    );
    document.addEventListener("click", () => {
      tapping = false;
    });
    HTMLMediaElement.prototype.play = function () {
      if (!tapping)
        return Promise.reject(
          new DOMException("Tap required", "NotAllowedError"),
        );
      window.tapped = true;
      return native.call(this);
    };
  });
  let allowMedia;
  const pending = new Promise((resolve) => {
    allowMedia = resolve;
  });
  await mobile.route("**/markdown-demo.mp4", async (route) => {
    await pending;
    await route.continue();
  });
  await mobile.goto(root + "videos/", { waitUntil: "domcontentloaded" });
  await mobile.getByRole("button", { name: "Play video", exact: true }).tap();
  assert.ok(
    await mobile.evaluate(() => window.tapped),
    "Tap calls play synchronously",
  );
  allowMedia();
  const advancing = () => document.querySelector("video")?.currentTime > 0.15;
  await mobile.waitForFunction(advancing);
  await mobile.locator("video").tap();
  await mobile.locator("#clip-action").waitFor();
  await touch.close();

  // A stalled or failed stream gets exactly one same-commit fallback. No
  // callback from a previous clip can start playback after a swipe.
  const recovery = await browser.newPage({ serviceWorkers: "block" });
  recovery.setDefaultTimeout(15000);
  recovery.on("pageerror", (e) => errors.push(e.message));
  const pinned = "a".repeat(40);
  const cdn =
    "https://cdn.jsdelivr.net/gh/arafkt/dashboard-videos@" +
    pinned +
    "/one.mp4";
  const mirror =
    "https://raw.githubusercontent.com/arafkt/dashboard-videos/" +
    pinned +
    "/one.mp4";
  const remote = structuredClone(videos);
  remote.videos[0].src = cdn;
  await recovery.route(root + "videos.json", (route) =>
    route.fulfill({ json: remote }),
  );
  const demo = fs.readFileSync("public/media/markdown-demo.mp4");
  let attempts = 0;
  let mode = "fail";
  let unblock;
  const stall = new Promise((resolve) => {
    unblock = resolve;
  });
  await recovery.route(cdn, async (route) => {
    if (mode === "stall") await stall;
    await route.abort();
  });
  await recovery.route(mirror, async (route) => {
    attempts++;
    if (mode === "fail") return route.abort();
    return route.fulfill({
      body: demo,
      contentType: "application/octet-stream",
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await recovery.goto(root + "videos/");
  const retry = recovery.getByRole("button", { name: "Retry video" });
  await retry.waitFor();
  assert.equal(attempts, 1);
  assert.equal(await recovery.locator('a[href$=".mp4"]').count(), 0);
  mode = "stall";
  await retry.click();
  await recovery.waitForFunction(advancing);
  assert.equal(attempts, 2);
  assert.ok(
    await recovery
      .locator("video")
      .evaluate((v) => v.src.startsWith("data:video/mp4;base64,")),
  );
  await recovery.locator("#video-play").click();
  await recovery.locator("#clip-action").waitFor();
  await recovery.locator("#news-swipe-next").click();
  await recovery.waitForURL("**/#video%3Areader-two");
  unblock();
  await recovery.waitForFunction(advancing);
  assert.ok(
    await recovery
      .locator("video")
      .evaluate((v) => v.src.endsWith("/markdown-demo.mp4")),
  );
  assert.equal(attempts, 2);
  await recovery.close();

  // Exercise touch input, audible autoplay policy and the persistent player
  // on an iPhone and a tablet requesting the desktop site.
  for (const desktop of [false, true]) {
    const apple = await browser.newContext({
      viewport: desktop
        ? { width: 840, height: 1180 }
        : { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      serviceWorkers: "block",
      userAgent: desktop
        ? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15"
        : "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
    });
    if (desktop)
      await apple.addInitScript(() => {
        Object.defineProperty(navigator, "maxTouchPoints", { get: () => 5 });
      });
    await apple.addInitScript(() => {
      // Browser policy permits inline muted playback before the first tap.
      const play = HTMLMediaElement.prototype.play;
      let granted = false;
      document.addEventListener(
        "click",
        () => {
          granted = true;
        },
        true,
      );
      HTMLMediaElement.prototype.play = function () {
        if (!this.muted && !granted)
          return Promise.reject(
            new DOMException("Tap for sound", "NotAllowedError"),
          );
        return play.call(this);
      };
    });
    const clips = structuredClone(remote);
    clips.videos[0].duration = 37.58;
    await apple.route(root + "videos.json", (route) =>
      route.fulfill({ json: clips }),
    );
    await apple.route(cdn, (route) =>
      route.fulfill({
        body: demo,
        contentType: "video/mp4",
        headers: { "Access-Control-Allow-Origin": "*" },
      }),
    );
    const reader = await apple.newPage();
    reader.setDefaultTimeout(12000);
    reader.on("pageerror", (e) => errors.push(e.message));
    await reader.goto(root + "videos/#video%3Areader-one");
    await reader.waitForFunction(advancing);
    const inline = reader.locator(".clip-stage video");
    const initial = await inline.elementHandle();
    assert.ok(
      await inline.evaluate((v) => v.muted && v.playsInline && !v.paused),
    );
    await reader.getByRole("button", { name: "Tap for sound" }).tap();
    await reader.waitForFunction(() => !document.querySelector("video").muted);
    assert.equal(await reader.locator("#enable-audio").isVisible(), false);
    assert.equal(await reader.locator('a[href$=".mp4"]').count(), 0);
    const gestures = await apple.newCDPSession(reader);
    await gestures.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: 170, y: 540 }],
    });
    for (let y = 510; y >= 90; y -= 30)
      await gestures.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: 170, y }],
      });
    await gestures.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await reader.waitForURL("**/#video%3Areader-two");
    await reader.waitForFunction(advancing);
    assert.equal(apple.pages().length, 1);
    assert.ok(
      await inline.evaluate(
        (v, first) =>
          v === first &&
          !v.muted &&
          !v.paused &&
          v.src.endsWith("/markdown-demo.mp4"),
        initial,
      ),
    );
    await reader.locator("#video-news-sound").tap();
    await reader.locator("#news-swipe-scroller").focus();
    await reader.keyboard.press("ArrowDown");
    await reader.waitForURL("**/#video%3Areader-three");
    await reader.waitForFunction(advancing);
    assert.ok(
      await inline.evaluate((v) => v.muted && !v.paused),
      "Explicit mute survives swipes",
    );
    assert.equal(await reader.locator("#enable-audio").isVisible(), false);
    await reader.locator("#video-news-close").click();
    assert.ok(await inline.evaluate((v) => v.paused && !v.hasAttribute("src")));
    await reader.locator("#video-news-fullscreen").click();
    await reader.waitForFunction(advancing);
    assert.ok(reader.url().endsWith("#video%3Areader-three"));
    await apple.close();
  }

  assert.deepEqual(errors, []);
  await context.close();
  await browser.close();
  console.log(
    "Video reader checks passed: full-screen button, card and hash entry, swipe keys, Esc, links, keep, single-player swipes, gesture-only playback, bounded fallback, inline iPhone and iPad playback and sound, phone layout, real touch swipe and text-only news.",
  );
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
