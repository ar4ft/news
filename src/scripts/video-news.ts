import {
  parseVideoManifest,
  itemHref,
  VIDEO_MANIFEST_MAX_BYTES,
} from "../lib/videos.mjs";
import type { Video } from "../lib/videos.mjs";
import { installSwipeScroller } from "./swipe-scroller";

const root = document.querySelector<HTMLElement>("#video-news");
if (root) void init(root);

async function init(root: HTMLElement) {
  const base = root.dataset.base || "/";
  const repo = /^[\w.-]+\/[\w.-]+$/.test(root.dataset.repo || "")
    ? root.dataset.repo!
    : "arafkt/news";
  const KEEP_KEY = "personal-dashboard:video-keep-requests:v1";
  const requested = new Set<string>(
    (() => {
      try {
        return JSON.parse(localStorage.getItem(KEEP_KEY) || "[]");
      } catch {
        return [];
      }
    })(),
  );
  const feed = root.querySelector<HTMLElement>("#video-news-feed")!;
  const cards = root.querySelector<HTMLElement>("#video-news-cards")!;
  const countEl = root.querySelector<HTMLElement>("#video-news-count")!;
  const status = root.querySelector<HTMLElement>("#video-news-status")!;
  const openBtn = root.querySelector<HTMLButtonElement>(
    "#video-news-fullscreen",
  )!;
  const dialog = root.querySelector<HTMLElement>("#news-swipe-dialog")!;
  const scroller = dialog.querySelector<HTMLElement>("#news-swipe-scroller")!;
  const counter = dialog.querySelector<HTMLElement>("#news-swipe-position")!;
  const message = dialog.querySelector<HTMLElement>("#news-swipe-status")!;
  const previous = dialog.querySelector<HTMLButtonElement>(
    "#news-swipe-previous",
  )!;
  const next = dialog.querySelector<HTMLButtonElement>("#news-swipe-next")!;
  const soundBtn =
    dialog.querySelector<HTMLButtonElement>("#video-news-sound")!;
  const closeBtn =
    dialog.querySelector<HTMLButtonElement>("#video-news-close")!;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let muted = true;
  let videos: Video[] = [];
  let lastFocus: HTMLElement | null = null;

  try {
    const res = await fetch(base.replace(/\/$/, "") + "/videos.json", {
      credentials: "omit",
      cache: "no-cache",
    });
    const text = await res.text();
    if (text.length > VIDEO_MANIFEST_MAX_BYTES)
      throw new Error("Video manifest is too large.");
    videos = parseVideoManifest(JSON.parse(text), base);
  } catch (e) {
    status.textContent = `Videos could not load. ${(e as Error).message}`;
    openBtn.disabled = true;
    return;
  }
  if (!videos.length) {
    status.textContent = "No videos yet. New ones arrive with each news run.";
    openBtn.disabled = true;
    return;
  }
  status.textContent = "";
  countEl.textContent = `${videos.length} ${videos.length === 1 ? "video" : "videos"}`;

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls = "",
    text = "",
  ) => {
    const n = document.createElement(tag);
    n.className = cls;
    if (text) n.textContent = text;
    return n;
  };

  openBtn.disabled = false;

  function hashId() {
    try {
      return decodeURIComponent(location.hash.slice(1));
    } catch {
      return location.hash.slice(1);
    }
  }

  function setHash(id: string | null) {
    if (id) {
      const next = `#${encodeURIComponent(id)}`;
      if (location.hash !== next) history.replaceState(null, "", next);
    } else if (location.hash) {
      history.replaceState(null, "", location.pathname + location.search);
    }
  }

  const play = dialog.querySelector<HTMLButtonElement>("#video-play")!;
  const cc = dialog.querySelector<HTMLButtonElement>(".reel-cc")!;
  const keep = dialog.querySelector<HTMLButtonElement>(".reel-keep")!;
  const seek = dialog.querySelector<HTMLInputElement>("input[type=range]")!;
  const clock = dialog.querySelector<HTMLElement>("#video-time")!;
  const title = dialog.querySelector<HTMLAnchorElement>(".reel-dash")!;
  const source = dialog.querySelector<HTMLAnchorElement>(".reel-source")!;
  const date = dialog.querySelector<HTMLTimeElement>("time")!;
  const players = new Map<number, HTMLVideoElement>();
  const stallRetried = new Set<number>();
  let current: HTMLVideoElement | undefined;
  let captions = false;

  function timestamp(seconds: number) {
    const n = Math.floor(seconds);
    return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
  }

  function paintSound() {
    soundBtn.setAttribute("aria-pressed", String(!muted));
    soundBtn.title = muted ? "Unmute" : "Mute";
  }

  function paintPlay() {
    const playing = current && !current.paused;
    play.dataset.playing = String(!!playing);
    play.title = current?.error ? "Retry" : playing ? "Pause" : "Play";
    play.setAttribute("aria-label", play.title);
  }

  function paintTime() {
    if (!current) return;
    const duration = current.duration || videos[swipe.getIndex()].duration;
    const time = current.currentTime;
    seek.disabled = !current.duration;
    seek.max = String(duration || 1);
    seek.value = String(time);
    seek.style.setProperty("--played", `${(100 * time) / (duration || 1)}%`);
    clock.textContent = duration
      ? `${timestamp(time)} / ${timestamp(duration)}`
      : timestamp(time);
    seek.setAttribute("aria-valuetext", clock.textContent);
  }

  async function startVideo(video: HTMLVideoElement) {
    // Safari errors the first clip when play() races the initial layout /
    // metadata load on a fresh page open; wait until it can actually play.
    if (video.readyState < 3) {
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.addEventListener("canplay", done, { once: true });
        video.addEventListener("error", done, { once: true });
        setTimeout(done, 4000);
      });
      if (video !== current) return;
    }
    try {
      await video.play();
    } catch (error) {
      // A fast swipe can abort a pending play request. Never restart an old clip.
      if (
        video !== current ||
        (error as Error).name !== "NotAllowedError" ||
        muted
      )
        return;
      // Autoplay-with-sound was rejected for this clip (common on the
      // second clip after unmuting the first). Start muted just to get
      // playback going, then restore the user's sound choice — do not
      // flip the global muted state, or every next clip stays silent.
      video.muted = true;
      video.addEventListener(
        "playing",
        () => {
          if (video === current && !muted) video.muted = false;
        },
        { once: true },
      );
      video.play().catch(() => {});
    }
  }

  function togglePlayback() {
    if (!current) return;
    if (current.error) {
      message.textContent = "";
      current.load();
    }
    if (current.paused) void startVideo(current);
    else current.pause();
  }

  function toggleSound() {
    muted = !muted;
    if (current) current.muted = muted;
    paintSound();
  }

  function paintCaptions() {
    const track = current?.textTracks[0];
    cc.hidden = !track;
    if (track) track.mode = captions ? "showing" : "hidden";
    cc.setAttribute("aria-pressed", String(captions));
    cc.title = captions ? "Hide subtitles" : "Show subtitles";
  }

  function paintKeep(v: Video) {
    keep.disabled = v.pinned;
    const pending = requested.has(v.id);
    const label = v.pinned
      ? "Kept forever"
      : pending
        ? "Keep requested"
        : "Keep forever";
    keep.setAttribute("aria-label", `${label}: ${v.title}`);
    keep.title = v.pinned ? label : "Request permanent storage on GitHub";
    keep.querySelector("span")!.textContent = v.pinned
      ? "Kept"
      : pending
        ? "Sent"
        : "Keep";
  }

  function mount(index: number, eager = false) {
    const v = videos[index];
    if (!v || players.has(index)) return;
    const video = el("video");
    video.muted = muted;
    video.loop = true;
    video.playsInline = true;
    // Safari still wants the attributes, not just the IDL properties.
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    if (muted) video.setAttribute("muted", "");
    // Neighbors sit in inert slots; loading media there errors on Safari and
    // the error sticks when the slot becomes current. Only the current
    // clip preloads.
    video.preload = eager ? "auto" : "metadata";
    if (v.poster) video.poster = v.poster;
    video.setAttribute("aria-label", v.title);
    if (v.captions) {
      const track = el("track");
      track.kind = "captions";
      track.srclang = "en";
      track.label = "English";
      track.src = v.captions;
      video.append(track);
    }
    video.addEventListener("click", togglePlayback);
    for (const event of ["play", "pause", "loadedmetadata", "timeupdate"]) {
      video.addEventListener(event, () => {
        if (current !== video) return;
        if (event === "play" || event === "pause") paintPlay();
        else paintTime();
      });
    }
    let retried = false;
    video.addEventListener("error", () => {
      if (current !== video) return;
      // One automatic reload: transient Safari media errors are common when
      // a clip was mounted as a neighbor before becoming current.
      if (!retried) {
        retried = true;
        setTimeout(() => {
          if (current !== video) return;
          // Recreate the element: a Safari media error on first load does
          // not reliably clear with load() on the same element.
          players.delete(index);
          scroller.children[index].replaceChildren();
          mount(index, true);
          current = players.get(index)!;
          current.muted = muted;
          paintCaptions();
          if (!reduced) void startVideo(current);
        }, 400);
        return;
      }
      message.textContent = "Video unavailable. Tap play to retry.";
      paintPlay();
    });
    const reel = scroller.children[index];
    reel.append(video);
    // Set src only once attached, with the track already in place (Safari).
    video.src = v.src;
    if (v.transcript) reel.append(el("p", "visually-hidden", v.transcript));
    players.set(index, video);
  }

  function syncPlayback(index: number) {
    if (dialog.hidden) return;
    current?.pause();
    // The feed has thousands of videos. Keep only the current clip and its
    // neighbors mounted, even when opening a deep link near the end.
    for (const [i, video] of players) {
      if (Math.abs(i - index) <= 1) continue;
      players.delete(i);
      scroller.children[i].replaceChildren();
      video.removeAttribute("src");
      video.load();
    }
    mount(index, true);
    mount(index + 1);
    current = players.get(index)!;
    if (current.preload !== "auto") current.preload = "auto";
    // A neighbor mounted earlier may carry a stale error; reload it now
    // that its slot is current and no longer inert.
    if (current.error) current.load();
    const v = videos[index];
    current.muted = muted;
    title.textContent = v.title;
    title.href = itemHref(v.feedId, base);
    title.title = "Read story";
    if (!v.feedId) title.removeAttribute("href");
    source.querySelector("span")!.textContent =
      v.source === "Twitter / X" ? "X" : v.source || "Source";
    source.href = v.url;
    if (!v.url) source.removeAttribute("href");
    date.dateTime = v.createdAt;
    date.textContent = new Date(v.createdAt).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
    message.textContent = current.error
      ? "Video unavailable. Tap play to retry."
      : "";
    paintKeep(v);
    paintTime();
    paintCaptions();
    paintPlay();
    setHash(v.id);
    if (!reduced && !current.error) {
      void startVideo(current);
      // Stall watchdog: Safari can leave the first clip at 0:00 with no
      // error and no metadata, so the error retry never fires. Recreate
      // the element once, same recovery as the error path.
      const watched = current;
      setTimeout(() => {
        if (current !== watched || watched.currentTime > 0.1 || watched.error || stallRetried.has(index)) return;
        stallRetried.add(index);
        players.delete(index);
        scroller.children[index].replaceChildren();
        mount(index, true);
        current = players.get(index)!;
        current.muted = muted;
        paintCaptions();
        paintPlay();
        void startVideo(current);
      }, 6000);
    }
  }

  play.addEventListener("click", togglePlayback);
  seek.addEventListener("input", () => {
    if (current) current.currentTime = Number(seek.value);
  });
  cc.addEventListener("click", () => {
    captions = !captions;
    paintCaptions();
  });
  keep.addEventListener("click", () => {
    const v = videos[swipe.getIndex()];
    if (v.pinned) return;
    requested.add(v.id);
    try {
      localStorage.setItem(KEEP_KEY, JSON.stringify([...requested]));
    } catch {}
    paintKeep(v);
    const q = new URLSearchParams({
      title: `Keep video: ${v.id}`,
      body: `Please keep this video forever (pinned: true).\n\n${v.title}\n${v.feedId}`,
      labels: "keep-video",
    });
    window.open(
      `https://github.com/${repo}/issues/new?${q}`,
      "_blank",
      "noopener",
    );
  });

  // Each lightweight slot provides a native snap point for touch and wheel input.
  videos.forEach((v) => {
    const slot = el("article", "news-reel video-reel");
    slot.dataset.id = v.id;
    slot.inert = true;
    scroller.append(slot);
  });

  function buildLibrary() {
    if (cards.childElementCount) return;
    videos.forEach((v) => {
      const card = el("button", "video-card");
      card.type = "button";
      card.dataset.id = v.id;
      card.setAttribute("aria-label", `Watch ${v.title} full screen`);
      if (v.poster) {
        const img = el("img", "video-card-poster");
        img.src = v.poster;
        img.alt = "";
        img.loading = "lazy";
        card.append(img);
      } else {
        card.append(el("div", "video-card-poster video-card-fallback"));
      }
      const meta = el("div", "video-card-body");
      meta.append(
        el(
          "p",
          "video-card-meta",
          [
            v.source === "Twitter / X" ? "X" : v.source,
            v.duration ? timestamp(v.duration) : "",
          ]
            .filter(Boolean)
            .join(" · "),
        ),
        el("h2", "video-card-title", v.title),
      );
      card.append(meta);
      card.addEventListener("click", () => openReader(v.id, card));
      cards.append(card);
    });
  }

  const swipe = installSwipeScroller({
    dialog,
    scroller,
    counter,
    previous,
    next,
    count: () => videos.length,
    emptyLabel: "No videos",
    onSync: syncPlayback,
    onEscape: () => closeReader(),
  });

  function openReader(id?: string, from?: HTMLElement) {
    if (!videos.length) return;
    lastFocus = from || openBtn;
    const found = id ? videos.findIndex((v) => v.id === id) : swipe.getIndex();
    const target = found < 0 ? 0 : found;
    dialog.hidden = false;
    feed.hidden = true;
    document.body.classList.add("news-swipe-open");
    swipe.scrollToIndex(target, "instant");

    scroller.focus({ preventScroll: true });
  }

  function closeReader() {
    if (dialog.hidden) return;
    current?.pause();
    current = undefined;
    buildLibrary();
    dialog.hidden = true;
    feed.hidden = false;
    document.body.classList.remove("news-swipe-open");
    setHash(null);
    (lastFocus || openBtn).focus();
  }

  openBtn.addEventListener("click", () => openReader(undefined, openBtn));
  closeBtn.addEventListener("click", () => closeReader());
  soundBtn.addEventListener("click", toggleSound);
  paintSound();
  document.addEventListener("keydown", (event) => {
    if (dialog.hidden || event.key !== "Escape") return;
    if ((event.target as HTMLElement).closest("input,select,textarea")) return;
    event.preventDefault();
    closeReader();
  });

  dialog.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key.toLowerCase() === "m") toggleSound();
    if (event.key === " " && event.target === scroller) {
      event.preventDefault();
      togglePlayback();
    }
  });

  // Defer the first mount until after first paint: Safari stalls media
  // loaded into a just-unhidden scroller during initial page setup, which
  // left the first-opened clip stuck at 0:00 while later clips played.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => openReader(hashId(), openBtn)),
  );
  window.addEventListener("hashchange", () => {
    const id = hashId();
    if (id && videos.some((v) => v.id === id)) openReader(id);
    else closeReader();
  });
}
