import { appleMobile } from "./apple-mobile";
import { attachClip, type ClipState } from "./clip-player";
import {
  parseVideoManifest,
  itemHref,
  VIDEO_MANIFEST_MAX_BYTES,
  VIDEO_CDN_SRC,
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
  const feedback = dialog.querySelector<HTMLElement>(".clip-feedback")!;
  const action = feedback.querySelector<HTMLButtonElement>("button")!;
  const expand = dialog.querySelector<HTMLButtonElement>("#video-expand")!;
  const stage = dialog.querySelector<HTMLElement>(".clip-stage")!;
  const cover = stage.querySelector<HTMLImageElement>(".clip-poster")!;
  const current = stage.querySelector<HTMLVideoElement>("video")!;
  const enableAudio = stage.querySelector<HTMLButtonElement>("#enable-audio")!;
  current.preload = reduced ? "metadata" : "auto";
  current.crossOrigin = "anonymous";
  let wantsSound = true;
  let playbackState: ClipState = "paused";
  let player: ReturnType<typeof attachClip> | undefined;
  let active = -1;
  let captions = false;

  function timestamp(seconds: number) {
    const n = Math.floor(seconds);
    return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
  }

  function paintSound() {
    soundBtn.setAttribute("aria-pressed", String(!current.muted));
    soundBtn.title = current.muted ? "Unmute" : "Mute";
    enableAudio.hidden = !(
      wantsSound &&
      current.muted &&
      playbackState === "playing"
    );
  }

  function paintPlay(state: ClipState) {
    playbackState = state;
    const busy = state === "loading" || state === "backup";
    const failed = state === "failed";
    const playing = state === "playing" || busy;
    play.dataset.playing = String(playing);
    play.title = failed ? "Retry" : playing ? "Pause" : "Play";
    play.setAttribute("aria-label", play.title);
    if (state === "playing") cover.hidden = true;
    feedback.hidden = state === "playing";
    feedback.dataset.state = state;
    action.hidden = playing;
    action.setAttribute("aria-label", failed ? "Retry video" : "Play video");
    action.querySelector("span")!.textContent = failed ? "Retry" : "";
    message.textContent = failed
      ? "Couldn’t play this video."
      : state === "backup"
        ? "Loading backup…"
        : busy
          ? "Loading…"
          : "";
    paintSound();
  }

  function paintTime() {
    if (active < 0) return;
    const duration = current.duration || videos[swipe.getIndex()].duration;
    const time = current.currentTime;
    expand.disabled = seek.disabled = !current.duration;
    seek.max = String(duration || 1);
    seek.value = String(time);
    seek.style.setProperty("--played", `${(100 * time) / (duration || 1)}%`);
    clock.textContent = duration
      ? `${timestamp(time)} / ${timestamp(duration)}`
      : timestamp(time);
    seek.setAttribute("aria-valuetext", clock.textContent);
  }

  function togglePlayback() {
    player?.toggle();
  }

  function toggleSound() {
    wantsSound = current.muted;
    current.muted = !wantsSound;
    // Keep this inside the user gesture. Safari grants audio per player.
    if (wantsSound && playbackState !== "failed" && playbackState !== "backup")
      player?.play();
    paintSound();
  }

  function paintCaptions() {
    const track = current.textTracks[0];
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

  // Same-origin ranges avoid Safari's cross-site media request failures.
  // The worker revalidates the pinned path before fetching the MP4.
  function streamPath(src: string) {
    if (!appleMobile || !VIDEO_CDN_SRC.test(src)) return "";
    return (
      base.replace(/\/$/, "") +
      "/media/videos/stream/" +
      src.slice(src.indexOf("@") + 1)
    );
  }

  let warmedIndex = -1;
  function warmNext() {
    if (
      active < 0 ||
      active === warmedIndex ||
      document.hidden ||
      current.paused ||
      current.currentTime < 0.7 ||
      !navigator.serviceWorker?.controller
    )
      return;
    const nextClip = videos[active + 1];
    if (!nextClip) return;
    const url = streamPath(nextClip.src);
    if (!url) return;
    const connection = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    if (connection?.saveData || connection?.effectiveType?.includes("2g"))
      return;
    warmedIndex = active;
    void fetch(url, { method: "HEAD", credentials: "omit" }).catch(() => {});
  }

  function clearClip(switching = false) {
    if (switching) player?.detach();
    else player?.dispose();
    player = undefined;
    if (active < 0) return;
    for (let i = active - 1; i <= active + 1; i++)
      slots[i]?.replaceChildren();
    active = -1;
  }

  function syncPlayback(index: number) {
    if (dialog.hidden || index === active) return;
    clearClip(true);
    active = index;
    // Keep a single connected player; detaching it can revoke playback in Safari.
    stage.style.top = `${index * 100}%`;
    // The incoming story has a poster even before it reaches the snap point.
    for (const i of [index - 1, index + 1]) {
      if (!videos[i]?.poster) continue;
      const poster = el("img");
      poster.alt = "";
      poster.src = videos[i].poster;
      slots[i].append(poster);
    }
    const v = videos[index];
    const reel = slots[index];
    cover.hidden = !v.poster;
    if (v.poster) cover.src = v.poster;
    if (v.transcript) reel.append(el("p", "visually-hidden", v.transcript));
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
    paintKeep(v);
    setHash(v.id);

    current.replaceChildren();
    current.setAttribute("aria-label", v.title);
    if (v.captions) {
      const track = el("track");
      track.kind = "captions";
      track.srclang = "en";
      track.label = "English";
      track.src = v.captions;
      current.append(track);
    }
    paintTime();
    paintCaptions();
    player = attachClip(current, v.src, paintPlay, {
      stream: streamPath(v.src),
      wantsSound: () => wantsSound,
    });
    if (!reduced) player.play();
  }

  current.addEventListener("click", () => {
    if (current.controls) return;
    if (!enableAudio.hidden) toggleSound();
    else player?.toggle(true);
  });
  enableAudio.addEventListener("click", toggleSound);
  current.addEventListener("volumechange", paintSound);
  if (appleMobile) current.addEventListener("timeupdate", warmNext);
  current.addEventListener("seeked", () => {
    cover.hidden = true;
  });
  for (const event of ["loadedmetadata", "timeupdate", "emptied"])
    current.addEventListener(event, paintTime);
  action.addEventListener("click", togglePlayback);
  const nativeVideo = current as HTMLVideoElement & {
    webkitEnterFullscreen?: () => void;
  };
  expand.hidden =
    !document.fullscreenEnabled && !nativeVideo.webkitEnterFullscreen;
  expand.addEventListener("click", () => {
    if (document.fullscreenEnabled) {
      void current
        .requestFullscreen()
        .catch(() => nativeVideo.webkitEnterFullscreen?.());
    } else if (current.readyState) nativeVideo.webkitEnterFullscreen?.();
  });
  current.addEventListener("fullscreenchange", () => {
    current.controls = document.fullscreenElement === current;
  });

  play.addEventListener("click", togglePlayback);
  seek.addEventListener("input", () => {
    if (current.readyState) current.currentTime = Number(seek.value);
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
  const slots = videos.map((v) => {
    const slot = el("article", "news-reel video-reel");
    slot.dataset.id = v.id;
    slot.inert = true;
    scroller.append(slot);
    return slot;
  });

  scroller.append(stage);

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
    clearClip();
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
