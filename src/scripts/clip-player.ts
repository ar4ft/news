import { VIDEO_CDN_SRC } from "../lib/videos.mjs";

export type ClipState = "paused" | "loading" | "backup" | "playing" | "failed";

// Keep the same media element (and its user-granted sound permission) across
// swipes. Each source gets its own lifetime, including outstanding play promises.
export function attachClip(
  video: HTMLVideoElement,
  src: string,
  render: (state: ClipState) => void,
  options: { stream: string; wantsSound: () => boolean },
) {
  let state: ClipState = "paused";
  let lifetime = new AbortController();
  let usingBackup = false;
  const tried = new Set<string>();
  function nextSource() {
    const local = options.stream;
    if (local && navigator.serviceWorker?.controller && !tried.has(local))
      return local;
    if (!tried.has(src)) return src;
    return "";
  }
  let timer = 0;
  let request = 0;
  let position = 0;

  function show(next: ClipState) {
    state = next;
    render(next);
  }

  function detach() {
    request++;
    lifetime.abort();
    clearTimeout(timer);
  }

  function release() {
    detach();
    video.removeAttribute("src");
    video.load();
  }

  function fail() {
    release();
    show("failed");
  }

  // WebKit can stall without ever dispatching an error. Watch *advancing*
  // media time, including after a seek, and never restart an intentional pause.
  function watch() {
    clearTimeout(timer);
    timer = window.setTimeout(recover, usingBackup ? 8000 : 5000);
  }

  async function recover(resumeAt = video.currentTime) {
    position = resumeAt || position;
    release();
    // A fresh install may have gained a worker since the first request.
    // Conversely, a stale worker may not support the local stream yet.
    const alternate = nextSource();
    if (alternate) {
      usingBackup = false;
      lifetime = new AbortController();
      load(alternate);
      play();
      return;
    }

    if (usingBackup) {
      show("failed");
      return;
    }

    // Avoid repeating the same failing byte-range request. Fetch one complete
    // MP4, using only the same pinned commit and filename for external clips.
    usingBackup = true;
    const url = VIDEO_CDN_SRC.test(src)
      ? src.replace(
          "https://cdn.jsdelivr.net/gh/arafkt/dashboard-videos@",
          "https://raw.githubusercontent.com/arafkt/dashboard-videos/",
        )
      : src;
    lifetime = new AbortController();
    const { signal } = lifetime;
    show("backup");
    const backupFailed = () => {
      if (!signal.aborted) void recover(position);
    };
    timer = window.setTimeout(backupFailed, 20000);
    try {
      const response = await fetch(url, { signal, credentials: "omit" });
      if (response.status !== 200) throw new Error("Incomplete video");
      const file = await response.blob();
      if (signal.aborted) return;
      // WebKit can fail range reads even on blob: URLs. Only inline a
      // single short fallback clip (the producer targets <6 MB per clip).
      if (!file.size || file.size > 12_000_000)
        throw new Error("Invalid clip size");
      const reader = new FileReader();
      signal.addEventListener("abort", () => reader.abort(), { once: true });
      reader.onerror = backupFailed;
      reader.onload = () => {
        if (signal.aborted) return;
        clearTimeout(timer);
        load(String(reader.result));
        play();
      };
      reader.readAsDataURL(file.slice(0, file.size, "video/mp4"));
    } catch {
      backupFailed();
    }
  }

  function pause() {
    request++;
    clearTimeout(timer);
    video.pause();
    show("paused");
  }

  function play(muted = !options.wantsSound()) {
    const id = ++request;
    video.defaultMuted = video.muted = muted;
    if (state !== "playing") show("loading");
    watch();
    // This call must stay inside the tap handler. Waiting for metadata first
    // can lose iOS user activation, especially when autoplay is restricted.
    video.play().catch((error) => {
      if (id !== request) return;
      if (error.name === "NotAllowedError" && !muted) {
        // Keep the user's sound preference; the restriction only applies
        // to this play request. An explicit tap can grant audio later.
        play(true);
      } else if (
        error.name === "NotAllowedError" ||
        error.name === "AbortError"
      ) {
        pause();
      } else {
        void recover();
      }
    });
  }

  function load(url: string) {
    if (!usingBackup) tried.add(url);
    const { signal } = lifetime;
    video.addEventListener(
      "error",
      () => {
        if (!video.error) return;
        if (state === "paused") fail();
        else void recover();
      },
      { signal },
    );
    video.addEventListener(
      "pause",
      () => {
        if (video.paused && !video.error && state !== "paused") pause();
      },
      { signal },
    );
    video.addEventListener(
      "loadedmetadata",
      () => {
        if (position > 0 && position < video.duration)
          video.currentTime = position;
      },
      { signal, once: true },
    );
    video.addEventListener(
      "waiting",
      () => {
        if (!video.paused && state === "playing") show("loading");
      },
      { signal },
    );
    let last = 0;
    // Both a normal loop and a user scrub dispatch seeking. A failed stream
    // can instead jump back to zero with no seek or error event in WebKit.
    video.addEventListener(
      "seeking",
      () => {
        last = 0;
      },
      { signal },
    );
    video.addEventListener(
      "timeupdate",
      () => {
        if (video.paused || video.seeking || video.currentTime === last) return;
        if (
          !usingBackup &&
          video.currentTime + 1 < last &&
          last < video.duration - 1
        ) {
          void recover(last);
          return;
        }
        last = video.currentTime;
        if (state !== "playing") show("playing");
        watch();
      },
      { signal },
    );
    video.src = url;
  }

  video.muted = !options.wantsSound();
  load(nextSource());
  show("paused");
  return {
    play,
    toggle(fromSurface = false) {
      if (fromSurface && state === "loading" && !video.currentTime) {
        // Some iOS power-saving modes leave autoplay pending instead of rejecting it.
        play();
        return;
      }
      if (state === "playing" || state === "loading") pause();
      else if (state === "backup") {
        release();
        show("paused");
      } else {
        if (!video.hasAttribute("src")) {
          usingBackup = false;
          lifetime = new AbortController();
          tried.clear();
          load(nextSource());
        }
        play();
      }
    },
    // Replacing src stops the previous clip. A separate synchronous pause
    // here can block the entire scroll while WebKit drains its decoder.
    detach,
    dispose: release,
  };
}
