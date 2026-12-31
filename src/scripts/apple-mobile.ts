// iPadOS can request desktop sites and identify itself as a Mac.
export const appleMobile =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
