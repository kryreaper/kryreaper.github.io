/*
 * Loaded synchronously in <head> so the saved theme is applied before first paint.
 * Possible values for localStorage["reaperchat.theme"]: "light", "dark" or "system".
 */
(function () {
  try {
    var saved = localStorage.getItem("reaperchat.theme");
    var mode = saved === "light" || saved === "dark" ? saved : "system";
    var prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    var effective = mode === "system" ? (prefersDark ? "dark" : "light") : mode;
    var root = document.documentElement;
    root.dataset.theme = effective;
    root.dataset.themeMode = mode;
    var themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) {
      themeColor.setAttribute("content", effective === "dark" ? "#0c0d10" : "#ffffff");
    }
  } catch (_error) {
    /* Storage can be unavailable in hardened privacy modes; fall back to CSS defaults. */
  }
})();
