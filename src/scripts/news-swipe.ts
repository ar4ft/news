import { videoHref, type Video } from "../lib/videos.mjs";
import { safeUrl } from "../lib/workspace.mjs";
import type { Item, Column } from "../lib/workspace.mjs";
import { installSwipeScroller } from "./swipe-scroller";
type Options = {
  items: () => Item[];
  find: (id: string) => Item | undefined;
  favorite: (item: Item) => void;
  move: (item: Item, column: string) => void;
  details: (id: string) => void;
  cover: (item: Item) => HTMLElement;
  video: (id: string) => Video | undefined;
  columns: () => Column[];
  base: string;
};
/** Native vertical scroll snapping supports touch gestures without blocking scrolling. */
export function installNewsSwipe(host: HTMLElement, options: Options) {
  const dialog = host.querySelector<HTMLElement>("#news-swipe-dialog");
  if (!dialog) return;
  const scroller = dialog.querySelector<HTMLElement>("#news-swipe-scroller")!;
  const counter = dialog.querySelector<HTMLElement>("#news-swipe-position")!;
  const message = dialog.querySelector<HTMLElement>("#news-swipe-status")!;
  const previous = dialog.querySelector<HTMLButtonElement>(
    "#news-swipe-previous",
  )!;
  const next = dialog.querySelector<HTMLButtonElement>("#news-swipe-next")!;
  let stories: Item[] = [],
    rendered = 0,
    fingerprint = "";
  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls = "",
    text = "",
  ) => {
    const n = document.createElement(tag);
    n.className = cls;
    n.textContent = text;
    return n;
  };
  const template = host.querySelector<HTMLTemplateElement>("#story-template")!;
  const teaser = dialog.querySelector<HTMLButtonElement>("#next-headline");
  teaser?.addEventListener("click", () => next.click());

  function paintControls(index: number) {
    const item = stories[index];
    if (teaser) {
      const following = stories[index + 1];
      teaser.hidden = !following;
      teaser.querySelector("strong")!.textContent = following?.title || "";
    }
    if (!item) return;
    // Keep deep links and End-key jumps cheap even on a long reading list.
    for (
      let i = Math.max(0, index - 1);
      i <= Math.min(index + 1, rendered - 1);
      i++
    ) {
      const slot = scroller.children[i] as HTMLElement;
      if (slot.childElementCount) continue;
      const cover = options.cover(stories[i]);
      cover.classList.add("reel-media");
      cover.querySelector("img")?.classList.add("reel-cover");
      renderStory(slot, stories[i], cover);
    }
    const reel = scroller.children[index];
    const favorite = reel.querySelector<HTMLButtonElement>(".reel-favorite")!;
    favorite.setAttribute("aria-pressed", String(!!item.favorite));
    favorite.setAttribute(
      "aria-label",
      `${item.favorite ? "Unfavorite" : "Favorite"} ${item.title}`,
    );

    favorite.querySelector("span")!.textContent = item.favorite
      ? "Saved"
      : "Save";
    const video = options.video(item.id);
    const watch = reel.querySelector<HTMLAnchorElement>(".reel-video")!;
    if (video) {
      watch.href = videoHref(video.id, options.base);
      watch.hidden = false;
      watch.setAttribute("aria-label", `Watch the video about ${item.title}`);
      if (video.duration > 0)
        watch.querySelector("span")!.textContent =
          `Watch ${Math.round(video.duration)}s`;
    }

    reel.querySelector<HTMLSelectElement>(".reel-column")!.value = item.status;
  }

  function track(item: Item) {
    const follow =
      options.columns().find((c) => c.id === "following") ||
      options.columns()[0];
    options.move(item, follow.id);
  }

  function setupColumns(select: HTMLSelectElement, item: Item) {
    select.setAttribute("aria-label", `Move ${item.title} to column`);
    options.columns().forEach((c) => {
      const option = el("option", "", c.title);
      option.value = c.id;
      select.append(option);
    });
    select.value = item.status;
    select.addEventListener("change", () => {
      const current = options.find(item.id);
      if (current) options.move(current, select.value);
    });
  }

  function renderStory(reel: HTMLElement, item: Item, cover: HTMLElement) {
    reel.append(template.content.cloneNode(true));
    const get = (selector: string) =>
      reel.querySelector<HTMLElement>(selector)!;
    get(".reel-source-clipping").textContent = item.source || "News";
    if (item.author && item.author !== item.source)
      get(".story-author").textContent = item.author;
    const date = reel.querySelector("time")!;
    date.dateTime = item.createdAt;
    date.textContent = new Date(item.createdAt).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
    get(".story-copy").prepend(cover);
    get(".story-topic").textContent = item.topics[0] || "";
    get(".reel-title").textContent = item.title;
    get(".reel-description").textContent =
      item.description || item.content.slice(0, 300);
    // Same pipeline as the videos: the narrated script ships in the video
    // manifest, so the story can show it as readable history text.
    const script = options.video(item.id)?.transcript?.trim();
    if (script) {
      const box = el("details", "story-script");
      box.append(el("summary", "", "Video script"), el("p", "", script));
      get(".story-copy").append(box);
    }
    const link = reel.querySelector<HTMLAnchorElement>(".reel-source")!;
    const source = safeUrl(item.url);
    if (source) link.href = source;
    else link.remove();
    get(".reel-read").addEventListener("click", () => options.details(item.id));
    get(".reel-share").addEventListener("click", () => void share(item));
    get(".reel-favorite").addEventListener("click", () =>
      options.favorite(stories[swipe.getIndex()]),
    );
    get(".reel-track").addEventListener("click", () =>
      track(stories[swipe.getIndex()]),
    );
    setupColumns(reel.querySelector("select")!, item);
  }
  function appendBatch(count = 20) {
    const end = Math.min(stories.length, rendered + count);
    for (let i = rendered; i < end; i++) {
      const item = stories[i];
      const reel = el("article", "news-reel");
      reel.dataset.id = item.id;
      reel.setAttribute("aria-label", `Story ${i + 1}: ${item.title}`);
      scroller.append(reel);
    }
    rendered = end;
  }
  async function share(item: Item) {
    const url = new URL(
      `${options.base}news/?item=${encodeURIComponent(item.id)}`,
      location.origin,
    ).href;
    try {
      if (navigator.share) {
        await navigator.share({
          title: item.title,
          text: item.description,
          url,
        });
        message.textContent = "Story shared.";
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        message.textContent = "Story link copied.";
      } else message.textContent = url;
    } catch (error) {
      if ((error as Error).name !== "AbortError")
        message.textContent = `Share this link: ${url}`;
    }
  }
  const swipe = installSwipeScroller({
    dialog,
    scroller,
    counter,
    previous,
    next,
    count: () => stories.length,
    emptyLabel: "No stories",
    ensureVisible: (target) => {
      if (target >= rendered) appendBatch(target - rendered + 20);
    },
    onNearEnd: (index) => {
      message.textContent = "";
      if (index >= rendered - 3 && rendered < stories.length) appendBatch();
    },
    onSync: paintControls,
  });
  function sync() {
    swipe.sync();
  }
  function refresh(active: boolean) {
    if (!active) return;
    const nextStories = options.items();
    // Board moves and favorites update controls in place; keep focus and swipe position.
    const nextFingerprint = JSON.stringify([
      options.columns(),
      nextStories.map(({ favorite, status, ...item }) => item),
    ]);
    if (nextFingerprint === fingerprint) {
      stories = nextStories;
      sync();
      return;
    }
    const currentId = swipe.getInteracted()
      ? stories[swipe.getIndex()]?.id
      : undefined;
    stories = nextStories;
    fingerprint = nextFingerprint;
    const nextIndex = Math.max(
      0,
      stories.findIndex((item) => item.id === currentId),
    );
    rendered = 0;
    scroller.replaceChildren();
    message.textContent = "";
    appendBatch(nextIndex + 20);
    if (!stories.length) {
      const empty = el("div", "reels-empty");
      empty.append(
        el("h2", "", "No matching items"),
        el(
          "p",
          "",
          "Use the menu to adjust your search, or add an item with +.",
        ),
      );
      scroller.append(empty);
    }
    swipe.scrollToIndex(nextIndex, "instant");
  }
  host.querySelector("#detail-dialog")?.addEventListener("close", sync);
  host.querySelector("#edit-dialog")?.addEventListener("close", sync);
  function showStory(id: string) {
    const index = stories.findIndex((item) => item.id === id);
    if (index >= 0 && index !== swipe.getIndex()) {
      swipe.markInteracted();
      if (index >= rendered - 2) appendBatch(index - rendered + 20);
      swipe.scrollToIndex(index);
      scroller.focus({ preventScroll: true });
    }
  }
  return { sync, refresh, showStory };
}
