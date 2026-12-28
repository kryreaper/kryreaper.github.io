/*
 * Small, self-hosted line icons. Everything is inline SVG so the app has no icon
 * font, no external sprite and no CDN dependency.
 */
const OPEN =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">';
const CLOSE = "</svg>";

const PATHS = {
  lock: '<rect x="4.8" y="10.5" width="14.4" height="10.2" rx="2.6"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5"/><circle cx="12" cy="15.4" r="1.05" fill="currentColor" stroke="none"/><path d="M12 15.6v1.8"/>',
  "eye": '<path d="M2.5 12s3.5-6.2 9.5-6.2S21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
  "eye-off": '<path d="M3 3l18 18"/><path d="M10.6 6.1A10 10 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-2.5 3.2M6.4 7.3A17 17 0 0 0 2.5 12s3.5 6 9.5 6a9.7 9.7 0 0 0 3.8-.8"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.2v2.1M12 19.7v2.1M4.2 4.2l1.5 1.5M18.3 18.3l1.5 1.5M2.2 12h2.1M19.7 12h2.1M4.2 19.8l1.5-1.5M18.3 5.7l1.5-1.5"/>',
  moon: '<path d="M20.5 14.2A8.6 8.6 0 0 1 9.8 3.5a8.6 8.6 0 1 0 10.7 10.7Z"/>',
  system: '<circle cx="12" cy="12" r="8.6"/><path d="M12 3.4v17.2"/><path d="M12 3.4a8.6 8.6 0 0 1 0 17.2Z" fill="currentColor" stroke="none"/>',
  "arrow-up": '<path d="M12 19V5.3"/><path d="M6.2 11.1 12 5.3l5.8 5.8"/>',
  smile: '<circle cx="12" cy="12" r="8.7"/><path d="M8.3 14.1c.9 1.5 2.1 2.2 3.7 2.2s2.8-.7 3.7-2.2"/><path d="M8.8 9.6h.01M15.2 9.6h.01" stroke-width="2.6"/>',
  "chevron-down": '<path d="m6.5 9.3 5.5 5.4 5.5-5.4"/>',
  "message-empty": '<path d="M4.2 7.6A3.8 3.8 0 0 1 8 3.8h6.8a3.8 3.8 0 0 1 3.8 3.8v4.2a3.8 3.8 0 0 1-3.8 3.8h-4.6L6 19.2v-4.2a3.8 3.8 0 0 1-1.8-3.2V7.6Z"/><path d="M8.3 8.1h6.2M8.3 11.1h4.2"/>',
  image: '<rect x="3.3" y="4.4" width="17.4" height="15.2" rx="3.1"/><circle cx="8.5" cy="9.4" r="1.4"/><path d="m4.2 16.6 4.5-4.2 3.1 2.8 2.7-2.2 5.2 4.4"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.4a6.5 6.5 0 0 0 13 0"/><path d="M12 17.9v3.1M8.5 21h7"/>',
  stop: '<rect x="6.2" y="6.2" width="11.6" height="11.6" rx="2.4" fill="currentColor" stroke="none"/>',
  play: '<path d="M8 5.3v13.4L19.2 12 8 5.3Z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6.6" y="5" width="3.8" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.6" y="5" width="3.8" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
  bell: '<path d="M18 9.3a6 6 0 0 0-12 0c0 6.7-2.7 6.7-2.7 8.1h17.4c0-1.4-2.7-1.4-2.7-8.1Z"/><path d="M9.8 20.3a2.4 2.4 0 0 0 4.4 0"/>',
  download: '<path d="M12 3.5v11.2"/><path d="m7.4 10.3 4.6 4.6 4.6-4.6"/><path d="M4.5 20.3h15"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  reply: '<path d="m9.4 7.1-4.9 4.7 4.9 4.7"/><path d="M4.9 11.8h8.3a5.6 5.6 0 0 1 5.6 5.6v1.2"/>',
};

export function icon(name) {
  const path = PATHS[name] ?? "";
  return `${OPEN}${path}${CLOSE}`;
}

export function fillIconSlots(root = document) {
  root.querySelectorAll("[data-icon]").forEach((slot) => {
    const name = slot.getAttribute("data-icon");
    if (name && PATHS[name]) slot.innerHTML = icon(name);
  });
}
