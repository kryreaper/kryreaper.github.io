import {
  firebaseConfig,
  CHAT_SETTINGS,
  isFirebaseConfigured,
} from "./firebase-config.js";
import {
  PROFILES,
  PROFILE_LIST,
  resolveProfile,
  otherProfile,
} from "./js/profiles.js";
import { createPreviewBackend } from "./js/backend-preview.js";
import {
  toDate,
  formatSeparator,
  formatLastSeen,
  formatTime,
  formatDuration,
  isSameDay,
} from "./js/format.js";
import { icon, fillIconSlots } from "./js/icons.js";

const THEME_KEY = "reaperchat.theme";
const THEME_MODES = ["system", "light", "dark"];
// Keep this in sync with <meta name="reaper-chat-build"> and the ?v= query on
// styles.css/app.js in index.html. If a stale HTML shell pairs with this script,
// boot refreshes once with a cache-busting URL before doing anything else.
const APP_BUILD = "v1.4.1";
const SHELL_RELOAD_KEY = "reaperchat.shellReload";
const MAX_MESSAGE_LENGTH = 4000;
const CHAR_COUNT_THRESHOLD = 3600;
const GROUP_GAP_MINUTES = 5;
const SEPARATOR_GAP_MINUTES = 60;
const PRESENCE_STALE_MS = 70_000;
const TYPING_STALE_MS = 6_000;
const HEARTBEAT_MS = 20_000;
const STATUS_TICK_MS = 15_000;
const TYPING_IDLE_MS = 2_300;
const TYPING_REFRESH_MS = 1_400;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const EMOJI_OPTIONS = [
  { emoji: "❤️", label: "heart" },
  { emoji: "😂", label: "laugh" },
  { emoji: "👍", label: "thumbs up" },
  { emoji: "👎", label: "thumbs down" },
  { emoji: "😮", label: "surprised" },
  { emoji: "😢", label: "sad" },
];
const MEDIA_CHUNK_BYTES = 512 * 1024;
const MAX_MEDIA_BYTES = MEDIA_CHUNK_BYTES * 12; // 6 MiB raw, matches firestore.rules
const MAX_IMAGE_DIMENSION = 1600;
const IMAGE_TARGET_BYTES = 950 * 1024;
const IMAGE_QUALITY_START = 0.85;
const IMAGE_QUALITY_MIN = 0.48;
const MAX_IMAGE_FILE_BYTES = 45 * 1024 * 1024;
const MAX_VOICE_MS = 120_000;
const MIN_VOICE_MS = 400;
const SWIPE_REPLY_THRESHOLD = 56;
const SWIPE_REPLY_MAX = 88;
const NOTIFICATIONS_KEY = "reaperchat.notifications";
const APP_PANEL_SEEN_KEY = "reaperchat.appPanelSeen";
const VOICE_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/ogg",
];

const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const finePointerQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
const darkSchemeQuery = window.matchMedia("(prefers-color-scheme: dark)");
const isLocalHost =
  LOCAL_HOSTS.has(window.location.hostname) ||
  window.location.hostname.endsWith(".localhost");
const requestedPreview =
  isLocalHost && new URLSearchParams(window.location.search).get("preview") === "1";

const dom = {};
const state = {
  backend: null,
  mode: "boot", // boot | firebase | preview | unconfigured
  initError: null,
  authBusy: false,
  locking: false,

  themeMode: "system",

  me: null,
  other: null,

  messages: new Map(),
  pending: new Map(),
  failed: new Map(),
  inFlightSends: new Set(),
  seenIds: new Set(),
  animateIds: new Set(),
  localTimes: new Map(),

  messagesLoaded: false,
  initialLoaded: false,
  syncError: null,

  otherPresence: null,
  otherPresenceLoaded: false,
  otherReceipt: null,
  otherReceiptLoaded: false,

  readMarkedUpTo: 0,
  readMarkInFlight: false,

  atBottom: true,
  jumpReason: null,
  unreadWhileHidden: 0,

  typing: false,
  typingStopTimer: null,
  lastPresenceSentAt: 0,
  presenceInFlight: false,
  presenceQueued: false,
  heartbeatTimer: null,
  statusTickTimer: null,

  subscriptions: [],

  renderQueued: false,
  renderForceBottom: false,
  renderBehavior: "smooth",
  returnFocusMessageId: null,

  pickerMessageId: null,
  pickerTrigger: null,
  pickerAnchor: null,

  mediaCache: new Map(),
  attachment: null,
  recording: null,
  replyTo: null,
  swipe: null,
  suppressClickUntil: 0,
  voiceResume: null,
  lightboxReturnFocus: null,
  lightboxMessageId: null,
  installPrompt: null,
  notificationsWanted: true,
  appPanelSeen: false,
  appPanelReturnFocus: null,
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function $(id) {
  return document.getElementById(id);
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function makeId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function isFatalSyncCode(code) {
  return (
    code === "permission-denied" ||
    code === "unauthenticated" ||
    code === "failed-precondition" ||
    code === "invalid-argument"
  );
}

function truncate(text, max = 160) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// ---------------------------------------------------------------------------
// DOM cache and global setup
// ---------------------------------------------------------------------------

function cacheDom() {
  const ids = [
    "bootView",
    "authView",
    "chatView",
    "authTitle",
    "authSubtitle",
    "previewNotice",
    "loginForm",
    "nameField",
    "nameInput",
    "nameError",
    "passwordField",
    "passwordInput",
    "passwordError",
    "capsHint",
    "togglePassword",
    "rememberInput",
    "formError",
    "loginButton",
    "loginButtonLabel",
    "loginSpinner",
    "setupNotice",
    "setupNoticeText",
    "previewButton",
    "trustCopy",
    "otherAvatar",
    "otherName",
    "presenceText",
    "presenceLabel",
    "previewBadge",
    "lockButton",
    "connectionBanner",
    "thread",
    "chatLoading",
    "emptyState",
    "emptyOtherName",
    "messageList",
    "typingRow",
    "jumpLatest",
    "jumpLatestLabel",
    "composerForm",
    "composerInput",
    "charCount",
    "sendButton",
    "composerHint",
    "reactionPicker",
    "srAnnouncer",
    "toastRegion",
    "appButton",
    "appButtonDot",
    "appPanel",
    "appPanelClose",
    "installStatus",
    "installButton",
    "notificationStatus",
    "notificationToggle",
    "testNotificationButton",
    "notificationNote",
    "attachmentPreview",
    "attachmentThumb",
    "attachmentTypeIcon",
    "attachmentTitle",
    "attachmentDetail",
    "attachmentRemove",
    "replyPreview",
    "replyPreviewTypeIcon",
    "replyPreviewTitle",
    "replyPreviewText",
    "replyPreviewCancel",
    "recordingBar",
    "recordingTime",
    "cancelRecording",
    "finishRecording",
    "imageButton",
    "voiceButton",
    "imageInput",
    "lightbox",
    "lightboxImage",
    "lightboxCaption",
    "lightboxDownload",
    "lightboxClose",
  ];
  ids.forEach((id) => {
    dom[id] = $(id);
  });
  dom.themeButtons = Array.from(document.querySelectorAll("[data-theme-toggle]"));
  dom.themeColorMeta = document.querySelector('meta[name="theme-color"]');
  dom.sheetBackdrops = Array.from(document.querySelectorAll("[data-sheet-close]"));
  dom.lightboxBackdrops = Array.from(document.querySelectorAll("[data-lightbox-close]"));
}

function showOnly(view) {
  dom.bootView.hidden = view !== "boot";
  dom.authView.hidden = view !== "auth";
  dom.chatView.hidden = view !== "chat";
  document.body.dataset.view = view;
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

function storedThemeMode() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return THEME_MODES.includes(saved) ? saved : "system";
  } catch (_error) {
    return "system";
  }
}

function effectiveTheme(mode = state.themeMode) {
  if (mode === "system") return darkSchemeQuery.matches ? "dark" : "light";
  return mode;
}

function updateThemeUI() {
  const mode = state.themeMode;
  const effective = effectiveTheme(mode);
  const root = document.documentElement;
  root.dataset.theme = effective;
  root.dataset.themeMode = mode;
  if (dom.themeColorMeta) {
    dom.themeColorMeta.setAttribute("content", effective === "dark" ? "#0c0d10" : "#ffffff");
  }

  const iconName = mode === "system" ? "system" : mode === "light" ? "sun" : "moon";
  const next =
    THEME_MODES[(THEME_MODES.indexOf(mode) + 1) % THEME_MODES.length];
  const label = `Color theme: ${capitalize(mode)}. Switch to ${capitalize(next)}.`;
  dom.themeButtons.forEach((button) => {
    const slot = button.querySelector("[data-icon]");
    if (slot) slot.innerHTML = icon(iconName);
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
  });
}

function cycleTheme() {
  const next =
    THEME_MODES[(THEME_MODES.indexOf(state.themeMode) + 1) % THEME_MODES.length];
  state.themeMode = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch (_error) {
    /* Theme still applies for this page view when storage is blocked. */
  }
  updateThemeUI();
}

// ---------------------------------------------------------------------------
// Viewport, especially iOS Safari with the keyboard open
// ---------------------------------------------------------------------------

function syncViewportHeight() {
  const mobile = window.matchMedia("(max-width: 760px)").matches;
  const viewport = window.visualViewport;
  const rootStyle = document.documentElement.style;

  if (mobile && viewport) {
    rootStyle.setProperty("--app-height", `${Math.round(viewport.height)}px`);
    // When Safari pans the visual viewport instead of resizing the layout, keep
    // the app's fixed shell aligned to the part of the page the user can see.
    const top = viewport.scale === 1 ? Math.max(0, Math.round(viewport.offsetTop)) : 0;
    rootStyle.setProperty("--app-top", `${top}px`);
  } else {
    rootStyle.removeProperty("--app-height");
    rootStyle.removeProperty("--app-top");
  }

  if (!dom.reactionPicker.hidden) closeReactionPicker();
  if (state.me) {
    const stick = state.atBottom;
    requestAnimationFrame(() => {
      if (stick && state.me) scrollToBottom("auto", true);
    });
  }
}

// ---------------------------------------------------------------------------
// Auth screen
// ---------------------------------------------------------------------------

function configureAuthModeUI() {
  const mode = state.mode;
  dom.loginForm.hidden = mode === "unconfigured";
  dom.setupNotice.hidden = mode !== "unconfigured";
  dom.previewNotice.hidden = mode !== "preview";
  dom.previewButton.hidden = !(mode === "unconfigured" && isLocalHost);

  if (mode === "unconfigured") {
    dom.authTitle.textContent = "Connect your private room.";
    dom.authSubtitle.textContent = "Add your Firebase project keys to unlock the chat.";
    dom.setupNoticeText.textContent = isLocalHost
      ? "Paste your project keys into firebase-config.js and follow README.md, or open the local preview to try the interface first."
      : "Add your Firebase keys to firebase-config.js and publish the Firestore rules from README.md, then reload this page.";
    if (state.initError) {
      dom.setupNoticeText.textContent +=
        " Firebase could not initialize — double-check the keys and allowed domains.";
    }
    dom.trustCopy.textContent =
      "Only Keury and Róssely will be able to open this chat once Firebase Authentication and the Firestore rules are connected.";
  } else {
    dom.authTitle.textContent = "Just between us.";
    dom.authSubtitle.textContent =
      mode === "preview"
        ? "Preview the conversation with a local, two-tab demo."
        : "Sign in to your private conversation.";
    dom.trustCopy.textContent =
      mode === "preview"
        ? "Local preview only: messages stay in this browser, and the local password check is not a security boundary."
        : "Only Keury and Róssely can open this chat. Sign-in and data access are enforced by Firebase Authentication and Firestore rules.";
  }
}

function clearFieldError(field, errorElement) {
  field.classList.remove("has-error");
  errorElement.hidden = true;
  errorElement.textContent = "";
  const input = field.querySelector("input");
  if (input) input.removeAttribute("aria-invalid");
}

function clearAuthErrors() {
  clearFieldError(dom.nameField, dom.nameError);
  clearFieldError(dom.passwordField, dom.passwordError);
  dom.formError.hidden = true;
  dom.formError.textContent = "";
}

function setFieldError(field, errorElement, message) {
  field.classList.add("has-error");
  errorElement.textContent = message;
  errorElement.hidden = false;
  const input = field.querySelector("input");
  if (input) input.setAttribute("aria-invalid", "true");
}

function setFormError(message) {
  dom.formError.textContent = message;
  dom.formError.hidden = !message;
}

function setAuthBusy(busy) {
  state.authBusy = busy;
  dom.loginButton.disabled = busy;
  dom.nameInput.readOnly = busy;
  dom.passwordInput.readOnly = busy;
  dom.rememberInput.disabled = busy;
  dom.togglePassword.disabled = busy;
  dom.loginButtonLabel.textContent = busy ? "Signing in…" : "Unlock conversation";
  dom.loginSpinner.hidden = !busy;
  dom.loginForm.setAttribute("aria-busy", busy ? "true" : "false");
}

function showAuthScreen({ prefillName = "", message = "" } = {}) {
  closeReactionPicker();
  configureAuthModeUI();
  clearAuthErrors();
  setAuthBusy(false);
  dom.capsHint.hidden = true;
  dom.passwordInput.type = "password";
  dom.togglePassword.setAttribute("aria-pressed", "false");
  dom.togglePassword.setAttribute("aria-label", "Show password");
  const toggleSlot = dom.togglePassword.querySelector("[data-icon]");
  if (toggleSlot) toggleSlot.innerHTML = icon("eye");

  if (prefillName) dom.nameInput.value = prefillName;
  if (message) setFormError(message);
  state.unreadWhileHidden = 0;
  updateDocumentTitle();
  showOnly("auth");

  window.setTimeout(() => {
    if (state.mode === "unconfigured") {
      if (!dom.previewButton.hidden) dom.previewButton.focus({ preventScroll: true });
      return;
    }
    const target = dom.nameInput.value.trim() ? dom.passwordInput : dom.nameInput;
    target.focus({ preventScroll: true });
    if (typeof target.select === "function") target.select();
  }, 60);
}

function authErrorMessage(error) {
  const code = String(error?.code ?? "");
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
    case "auth/invalid-email":
    case "auth/invalid-login-credentials":
    case "auth/missing-password":
    case "auth/missing-email":
      return "That name and password don’t match. Check Caps Lock and try again.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a few minutes, then try again.";
    case "auth/network-request-failed":
      return "Couldn’t reach Firebase. Check your connection and try again.";
    case "auth/operation-not-allowed":
      return "Email/Password sign-in isn’t enabled in Firebase yet. Follow the setup steps in README.md.";
    case "auth/configuration-not-found":
      return "Firebase Authentication hasn’t been initialized for this project yet.";
    case "auth/user-disabled":
      return "This account has been disabled in Firebase.";
    case "auth/web-storage-unsupported":
    case "auth/invalid-persistence-type":
      return "Your browser is blocking storage for this site. Enable site data or leave private browsing, then try again.";
    case "auth/invalid-api-key":
    case "auth/api-key-not-valid.-please-pass-a-valid-api-key.":
      return "Firebase rejected the web API key. Check firebase-config.js and your API key restrictions.";
    case "preview/unsupported":
      return "The local preview needs a secure localhost page. Run it through the local server command in README.md.";
    default:
      if (code.startsWith("auth/")) {
        return "Couldn’t sign in. Check the Firebase setup in README.md and try again.";
      }
      return "Couldn’t sign in right now. Please try again.";
  }
}

function isCredentialError(error) {
  return [
    "auth/invalid-credential",
    "auth/wrong-password",
    "auth/user-not-found",
    "auth/invalid-login-credentials",
    "auth/missing-password",
  ].includes(String(error?.code ?? ""));
}

async function handleLoginSubmit(event) {
  event.preventDefault();
  if (state.authBusy || !state.backend || state.mode === "unconfigured") return;

  clearAuthErrors();
  const rawName = dom.nameInput.value.trim();
  const password = dom.passwordInput.value;
  const profile = resolveProfile(rawName);
  let invalid = false;

  if (!rawName) {
    setFieldError(dom.nameField, dom.nameError, "Enter your name to continue.");
    invalid = true;
  } else if (!profile) {
    setFieldError(
      dom.nameField,
      dom.nameError,
      "That name isn’t part of this private chat. Use Keury or Róssely.",
    );
    invalid = true;
  }

  if (!password) {
    setFieldError(dom.passwordField, dom.passwordError, "Enter your shared password.");
    invalid = true;
  }

  if (invalid) {
    if (dom.nameField.classList.contains("has-error")) dom.nameInput.focus();
    else dom.passwordInput.focus();
    return;
  }

  setAuthBusy(true);
  try {
    const signedIn = await state.backend.signIn(
      profile.key,
      password,
      dom.rememberInput.checked,
    );
    dom.passwordInput.value = "";
    clearAuthErrors();
    await enterChat(signedIn);
  } catch (error) {
    console.error("[ReaperChat] Sign-in failed:", error?.code || error?.message || error);
    setFormError(authErrorMessage(error));
    if (isCredentialError(error)) {
      dom.passwordInput.focus();
      dom.passwordInput.select();
    }
  } finally {
    setAuthBusy(false);
  }
}

function handleNameInput() {
  if (dom.nameField.classList.contains("has-error")) {
    clearFieldError(dom.nameField, dom.nameError);
  }
  if (!dom.formError.hidden) setFormError("");
}

function handlePasswordInput() {
  if (dom.passwordField.classList.contains("has-error")) {
    clearFieldError(dom.passwordField, dom.passwordError);
  }
  if (!dom.formError.hidden) setFormError("");
}

function updateCapsHint(event) {
  const on = Boolean(event.getModifierState?.("CapsLock"));
  dom.capsHint.hidden = !(on && document.activeElement === dom.passwordInput);
}

function togglePasswordVisibility() {
  if (state.authBusy) return;
  const show = dom.passwordInput.type === "password";
  dom.passwordInput.type = show ? "text" : "password";
  dom.togglePassword.setAttribute("aria-pressed", show ? "true" : "false");
  dom.togglePassword.setAttribute("aria-label", show ? "Hide password" : "Show password");
  const slot = dom.togglePassword.querySelector("[data-icon]");
  if (slot) slot.innerHTML = icon(show ? "eye-off" : "eye");
  dom.passwordInput.focus({ preventScroll: true });
}

// ---------------------------------------------------------------------------
// Chat lifecycle and state reset
// ---------------------------------------------------------------------------

function resetChatState(profile) {
  state.me = profile;
  state.other = otherProfile(profile.key);
  state.messages = new Map();
  state.pending = new Map();
  state.failed = new Map();
  state.inFlightSends = new Set();
  state.seenIds = new Set();
  state.animateIds = new Set();
  state.localTimes = new Map();
  state.messagesLoaded = false;
  state.initialLoaded = false;
  state.syncError = null;
  state.otherPresence = null;
  state.otherPresenceLoaded = false;
  state.otherReceipt = null;
  state.otherReceiptLoaded = false;
  state.readMarkedUpTo = 0;
  state.readMarkInFlight = false;
  state.atBottom = true;
  state.jumpReason = null;
  state.unreadWhileHidden = 0;
  state.typing = false;
  state.lastPresenceSentAt = 0;
  state.presenceInFlight = false;
  state.presenceQueued = false;
  state.renderQueued = false;
  state.renderForceBottom = false;
  state.renderBehavior = "smooth";
  state.returnFocusMessageId = null;
  state.pickerMessageId = null;
  state.pickerTrigger = null;
  state.pickerAnchor = null;
  state.mediaCache = new Map();
  state.attachment = null;
  state.recording = null;
  state.replyTo = null;
  state.swipe = null;
  state.suppressClickUntil = 0;
  state.voiceResume = null;
  state.lightboxReturnFocus = null;
  state.lightboxMessageId = null;
  state.notificationsWanted = storedNotificationsWanted();
  state.appPanelSeen = storedPanelSeen();
}

function clearChatDom() {
  dom.messageList.replaceChildren();
  dom.emptyState.hidden = true;
  dom.chatLoading.hidden = false;
  dom.typingRow.hidden = true;
  dom.jumpLatest.hidden = true;
  dom.connectionBanner.hidden = true;
  dom.connectionBanner.textContent = "";
  dom.composerInput.value = "";
  dom.composerInput.style.height = "";
  dom.composerInput.style.overflowY = "";
  dom.charCount.hidden = true;
  dom.charCount.textContent = "";
  dom.sendButton.disabled = true;
  dom.srAnnouncer.textContent = "";
  resetAttachmentUI();
  updateReplyUI();
  updateRecordingUI();
  updateAppButtonDot();
}

function teardownSession() {
  state.subscriptions.forEach((unsubscribe) => {
    try {
      unsubscribe?.();
    } catch (error) {
      console.warn("[ReaperChat] Cleanup warning:", error?.message || error);
    }
  });
  state.subscriptions = [];
  if (state.typingStopTimer) {
    clearTimeout(state.typingStopTimer);
    state.typingStopTimer = null;
  }
  if (state.heartbeatTimer) {
    clearInterval(state.heartbeatTimer);
    state.heartbeatTimer = null;
  }
  if (state.statusTickTimer) {
    clearInterval(state.statusTickTimer);
    state.statusTickTimer = null;
  }
  state.typing = false;
  state.presenceInFlight = false;
  state.presenceQueued = false;
  state.readMarkInFlight = false;
  closeReactionPicker();
  cancelSwipeGesture();
  clearReply();
  stopRecordingSilently();
  clearAttachment();
  closeLightbox({ restoreFocus: false });
  releaseMediaCache();
  closeAppPanel({ restoreFocus: false });
}

function updateDocumentTitle() {
  if (state.me && document.hidden && state.unreadWhileHidden > 0) {
    document.title = `(${state.unreadWhileHidden}) Reaper Chat`;
  } else {
    document.title = "Reaper Chat — Private";
  }
}

async function enterChat(profile) {
  teardownSession();
  clearToasts();
  resetChatState(profile);

  dom.otherAvatar.dataset.profile = state.other.key;
  dom.otherAvatar.textContent = state.other.initials;
  dom.otherName.textContent = state.other.name;
  dom.emptyOtherName.textContent = state.other.name;
  dom.composerInput.placeholder = `Message ${state.other.name}…`;
  dom.previewBadge.hidden = state.mode !== "preview";
  dom.chatLoading.hidden = false;
  dom.emptyState.hidden = true;
  dom.messageList.replaceChildren();
  dom.typingRow.hidden = true;
  dom.jumpLatest.hidden = true;
  dom.connectionBanner.hidden = true;
  dom.connectionBanner.textContent = "";
  dom.composerInput.value = "";
  dom.recordingBar.hidden = true;
  resetAttachmentUI();
  updateReplyUI();
  updateComposerUI();
  updateComposerKeyboardHints();
  updateDocumentTitle();
  updateHeaderStatus();
  updateConnectionBanner();
  updateAppButtonDot();
  updateAppPanel();
  showOnly("chat");

  startSessionSubscriptions();
  startPresenceLoop();

  window.setTimeout(() => {
    if (state.me && finePointerQuery.matches) {
      dom.composerInput.focus({ preventScroll: true });
    }
  }, 120);
}

function startSessionSubscriptions() {
  const subscribe = (starter, source) => {
    try {
      const unsubscribe = starter();
      if (typeof unsubscribe === "function") state.subscriptions.push(unsubscribe);
    } catch (error) {
      handleSyncError(error, source);
    }
  };

  subscribe(
    () =>
      state.backend.subscribeMessages(
        handleMessagesSnapshot,
        (error) => handleSyncError(error, "messages"),
      ),
    "messages",
  );

  subscribe(
    () =>
      state.backend.subscribePresence(
        state.other.key,
        handlePresenceSnapshot,
        (error) => handleSyncError(error, "presence"),
      ),
    "presence",
  );

  subscribe(
    () =>
      state.backend.subscribeReceipt(
        state.other.key,
        handleReceiptSnapshot,
        (error) => handleSyncError(error, "receipt"),
      ),
    "receipt",
  );
}

async function lockChat({ sessionEnded = false, message = "" } = {}) {
  if (!state.backend || state.locking) return;
  state.locking = true;
  const previous = state.me;
  const leaving = Boolean(previous);

  try {
    if (state.typingStopTimer) {
      clearTimeout(state.typingStopTimer);
      state.typingStopTimer = null;
    }
    state.typing = false;

    // If a message was just tapped/Entered, give the write a brief chance to
    // reach the backend before the auth token is cleared. This avoids silently
    // losing an optimistic bubble when Lock is pressed immediately after Send.
    if (leaving && !sessionEnded && state.inFlightSends.size > 0) {
      const drain = Promise.allSettled(Array.from(state.inFlightSends));
      await Promise.race([
        drain,
        new Promise((resolve) => window.setTimeout(resolve, 2000)),
      ]);
    }
    teardownSession();

    if (leaving && !sessionEnded) {
      try {
        await state.backend.updatePresence({ active: false, isTyping: false });
      } catch (_error) {
        /* Signing out matters more than the final offline indicator. */
      }
      try {
        await state.backend.signOut();
      } catch (error) {
        console.error("[ReaperChat] Sign-out failed:", error?.code || error?.message || error);
        message = "Couldn’t fully sign out. Check your connection and try again.";
      }
    }
  } finally {
    state.me = null;
    state.other = null;
    state.messages = new Map();
    state.pending = new Map();
    state.failed = new Map();
    state.inFlightSends = new Set();
    state.seenIds = new Set();
    state.animateIds = new Set();
    state.localTimes = new Map();
    state.messagesLoaded = false;
    state.initialLoaded = false;
    state.syncError = null;
    state.otherPresence = null;
    state.otherPresenceLoaded = false;
    state.otherReceipt = null;
    state.otherReceiptLoaded = false;
    state.atBottom = true;
    state.jumpReason = null;
    state.unreadWhileHidden = 0;
    closeReactionPicker();
    cancelSwipeGesture();
    stopRecordingSilently();
    closeLightbox({ restoreFocus: false });
    releaseMediaCache();
    clearAttachment();
    closeAppPanel({ restoreFocus: false });
    state.mediaCache = new Map();
    state.attachment = null;
    state.recording = null;
    state.replyTo = null;
    state.swipe = null;
    state.suppressClickUntil = 0;
    clearToasts();
    clearChatDom();
    state.locking = false;
  }

  showAuthScreen({ prefillName: previous?.name ?? "", message });
}

function handleSessionLost() {
  if (!state.me || state.locking) return;
  void lockChat({
    sessionEnded: true,
    message: "Your session ended. Sign in again to continue.",
  });
}

// ---------------------------------------------------------------------------
// Messages snapshot handling
// ---------------------------------------------------------------------------

function normalizeIncomingMessage(raw) {
  const date = toDate(raw.createdAt);
  let createdAt = date;
  if (createdAt) {
    state.localTimes.delete(raw.id);
  } else {
    const fallback = state.localTimes.get(raw.id) ?? Date.now();
    createdAt = new Date(fallback);
  }
  return {
    id: raw.id,
    senderKey: raw.senderKey,
    senderName: raw.senderName,
    text: typeof raw.text === "string" ? raw.text : "",
    createdAt,
    createdAtMs: createdAt.getTime(),
    reactions: { ...(raw.reactions ?? {}) },
    media: raw.media && typeof raw.media === "object" ? { ...raw.media } : null,
    replyTo: raw.replyTo && typeof raw.replyTo === "object" ? { ...raw.replyTo } : null,
    pending: false,
    failed: false,
  };
}

function handleMessagesSnapshot(messages) {
  if (!state.me) return;

  const wasLoaded = state.messagesLoaded;
  const wasAtBottom = isNearBottom(100);
  const nextMessages = new Map();
  let newIncomingCount = 0;
  let newOutgoingCount = 0;
  let firstNewIncoming = null;
  let lastNewIncoming = null;

  for (const raw of messages) {
    if (!raw || !Object.prototype.hasOwnProperty.call(PROFILES, raw.senderKey)) continue;
    const message = normalizeIncomingMessage(raw);
    nextMessages.set(message.id, message);

    if (!state.seenIds.has(message.id)) {
      state.seenIds.add(message.id);
      if (wasLoaded) {
        state.animateIds.add(message.id);
        if (message.senderKey === state.other.key) {
          newIncomingCount += 1;
          firstNewIncoming = firstNewIncoming ?? message;
          lastNewIncoming = message;
        } else {
          newOutgoingCount += 1;
        }
      }
    }

    state.pending.delete(message.id);
    state.failed.delete(message.id);
  }

  state.messages = nextMessages;
  state.messagesLoaded = true;
  state.initialLoaded = true;
  if (state.syncError?.source === "messages") state.syncError = null;
  dom.chatLoading.hidden = true;

  if (!wasLoaded) {
    state.atBottom = true;
    queueRender({ forceBottom: true, behavior: "auto" });
    updateConnectionBanner();
    updateHeaderStatus();
    markReadIfNeeded();
    return;
  }

  if (newIncomingCount > 0) {
    if (document.visibilityState === "hidden") {
      state.unreadWhileHidden += newIncomingCount;
      updateDocumentTitle();
    }
    if (!wasAtBottom) {
      state.jumpReason = "new";
      state.atBottom = false;
    }
    if (firstNewIncoming) {
      announceNewMessage(firstNewIncoming);
    }
    maybeNotifyIncoming(newIncomingCount, lastNewIncoming);
  }

  if (!wasAtBottom && newIncomingCount > 0) {
    updateJumpButton();
  }

  const forceBottom = newOutgoingCount > 0 || wasAtBottom;
  queueRender({ forceBottom, behavior: "smooth" });
  updateConnectionBanner();
  updateHeaderStatus();
  markReadIfNeeded();
}

function handlePresenceSnapshot(presence) {
  if (!state.me) return;
  state.otherPresence = presence;
  state.otherPresenceLoaded = true;
  if (state.syncError?.source === "presence") state.syncError = null;
  updateHeaderStatus();
  updateConnectionBanner();
  refreshReceipts();
}

function handleReceiptSnapshot(receipt) {
  if (!state.me) return;
  state.otherReceipt = receipt;
  state.otherReceiptLoaded = true;
  if (state.syncError?.source === "receipt") state.syncError = null;
  updateConnectionBanner();
  refreshReceipts();
}

function announceNewMessage(message) {
  if (!dom.srAnnouncer) return;
  dom.srAnnouncer.textContent = "";
  const text = `New message from ${message.senderName || state.other.name}: ${notificationSummary(message)}`;
  window.setTimeout(() => {
    dom.srAnnouncer.textContent = text;
  }, 40);
}

// ---------------------------------------------------------------------------
// Presence, typing and receipts
// ---------------------------------------------------------------------------

function getOtherLivePresence() {
  const presence = state.otherPresence;
  const now = Date.now();
  if (!presence) return { online: false, typing: false, lastSeen: null };

  const lastSeen = presence.lastSeenAt;
  const typingAt = presence.typingUpdatedAt;
  const lastSeenAge = lastSeen ? now - lastSeen.getTime() : Infinity;
  const typingAge = typingAt ? now - typingAt.getTime() : Infinity;
  const fresh = lastSeenAge < PRESENCE_STALE_MS && lastSeenAge > -120_000;
  const online = Boolean(presence.active && fresh);
  const typing = Boolean(
    online &&
      presence.isTyping &&
      typingAge < TYPING_STALE_MS &&
      typingAge > -60_000,
  );
  return { online, typing, lastSeen };
}

function updateHeaderStatus() {
  if (!state.me) return;
  const live = getOtherLivePresence();
  let stateName = "connecting";
  let label = "Connecting…";

  if (!state.otherPresenceLoaded) {
    if (state.syncError) {
      stateName = "error";
      label = "Can’t connect";
    }
  } else if (live.typing) {
    stateName = "typing";
    label = "typing…";
  } else if (live.online) {
    stateName = "online";
    label = "Active now";
  } else if (live.lastSeen) {
    stateName = "offline";
    label = formatLastSeen(live.lastSeen);
  } else {
    stateName = "offline";
    label = "Offline";
  }

  dom.presenceText.dataset.state = stateName;
  dom.presenceLabel.textContent = label;

  const showTyping = Boolean(
    state.otherPresenceLoaded && live.typing && state.messagesLoaded,
  );
  const typingChanged = dom.typingRow.hidden === showTyping;
  if (typingChanged) {
    dom.typingRow.hidden = !showTyping;
    if (showTyping && state.atBottom) {
      requestAnimationFrame(() => {
        if (state.me) scrollToBottom("smooth", true);
      });
    }
  }
}

async function sendPresence() {
  if (!state.me) return;
  if (state.presenceInFlight) {
    state.presenceQueued = true;
    return;
  }
  state.presenceInFlight = true;
  const active = document.visibilityState === "visible";
  const isTyping = active && state.typing;
  try {
    await state.backend.updatePresence({ active, isTyping });
    state.lastPresenceSentAt = Date.now();
  } catch (error) {
    const code = String(error?.code ?? "");
    if (state.me && isFatalSyncCode(code)) {
      console.warn("[ReaperChat] Presence write rejected:", code);
      state.syncError = { code, source: "presence" };
      updateConnectionBanner();
      updateHeaderStatus();
    }
  } finally {
    state.presenceInFlight = false;
    if (state.presenceQueued && state.me) {
      state.presenceQueued = false;
      sendPresence();
    }
  }
}

function startPresenceLoop() {
  state.heartbeatTimer = window.setInterval(() => {
    if (state.me) sendPresence();
  }, HEARTBEAT_MS);
  state.statusTickTimer = window.setInterval(() => {
    if (state.me) updateHeaderStatus();
  }, STATUS_TICK_MS);
  sendPresence();
  updateHeaderStatus();
}

function noteTyping() {
  if (!state.me) return;
  const wasTyping = state.typing;
  state.typing = true;
  if (state.typingStopTimer) clearTimeout(state.typingStopTimer);
  state.typingStopTimer = window.setTimeout(stopTyping, TYPING_IDLE_MS);
  if (
    !wasTyping ||
    Date.now() - state.lastPresenceSentAt > TYPING_REFRESH_MS
  ) {
    sendPresence();
  }
}

function stopTyping() {
  if (state.typingStopTimer) {
    clearTimeout(state.typingStopTimer);
    state.typingStopTimer = null;
  }
  if (!state.typing) return;
  state.typing = false;
  sendPresence();
}

function handleVisibilityChange() {
  if (!state.me) return;
  if (document.visibilityState === "hidden") {
    stopTyping();
    state.typing = false;
    sendPresence();
  } else {
    state.unreadWhileHidden = 0;
    updateDocumentTitle();
    void state.backend.pollNow?.();
    sendPresence();
    markReadIfNeeded();
    updateHeaderStatus();
    if (state.atBottom) requestAnimationFrame(() => scrollToBottom("auto", true));
  }
}

async function markReadIfNeeded() {
  if (!state.me || !state.other || document.hidden || state.readMarkInFlight) return;
  // Only mark incoming messages as read when their newest message is actually
  // at the bottom of the thread (or the user has jumped back down to it).
  if (!state.atBottom && !isNearBottom(120)) return;

  let latestIncoming = 0;
  for (const message of state.messages.values()) {
    if (message.senderKey === state.other.key) {
      latestIncoming = Math.max(latestIncoming, message.createdAtMs);
    }
  }
  if (!latestIncoming || latestIncoming <= state.readMarkedUpTo) return;

  state.readMarkedUpTo = latestIncoming;
  state.readMarkInFlight = true;
  let succeeded = false;
  try {
    await state.backend.markRead();
    succeeded = true;
  } catch (error) {
    const code = String(error?.code ?? "");
    state.readMarkedUpTo = 0;
    if (isFatalSyncCode(code)) {
      console.warn("[ReaperChat] Read receipt rejected:", code);
      state.syncError = { code, source: "receipt" };
      updateConnectionBanner();
    }
  } finally {
    state.readMarkInFlight = false;
    if (succeeded && state.me) markReadIfNeeded();
  }
}

function handleOnline() {
  updateConnectionBanner();
  if (!state.me) return;
  void state.backend.pollNow?.();
  sendPresence();
  markReadIfNeeded();
}

function handleOffline() {
  updateConnectionBanner();
}

// ---------------------------------------------------------------------------
// Error banners
// ---------------------------------------------------------------------------

function handleSyncError(error, source) {
  const code = String(error?.code ?? "");
  console.error(
    `[ReaperChat] ${source} sync error:`,
    code || error?.message || error,
  );
  if (!isFatalSyncCode(code)) return;

  state.syncError = { code, source };
  if (source === "messages" && !state.messagesLoaded) {
    state.initialLoaded = true;
    dom.chatLoading.hidden = true;
    dom.emptyState.hidden = true;
  }
  if (source === "presence") {
    state.otherPresenceLoaded = true;
  }
  updateConnectionBanner();
  updateHeaderStatus();
  queueRender({});
}

function updateConnectionBanner() {
  let message = "";
  if (state.syncError) {
    switch (state.syncError.code) {
      case "permission-denied":
        message =
          "Firebase denied access. Publish firestore.rules from README.md, then reload this page.";
        break;
      case "failed-precondition":
        message = "Firestore needs a setup step. Check README.md, then reload.";
        break;
      case "unauthenticated":
        message = "Your Firebase session is no longer valid. Lock and sign in again.";
        break;
      default:
        message = "Firestore rejected a request. Check the Firebase setup in README.md.";
    }
  } else if (navigator.onLine === false) {
    message = "You’re offline. New messages will send when you reconnect.";
  }

  dom.connectionBanner.textContent = message;
  dom.connectionBanner.hidden = !message;
}

function handleSendError(error) {
  const code = String(error?.code ?? "");
  console.error("[ReaperChat] Message send failed:", code || error?.message || error);
  if (isFatalSyncCode(code)) {
    state.syncError = { code, source: "send" };
    updateConnectionBanner();
  }
  let message = "Message not sent. Check your connection and tap Retry.";
  if (code === "permission-denied") {
    message = "Firebase rejected that message. Check the Firestore rules from README.md.";
  } else if (code === "invalid-argument") {
    message =
      "That message couldn’t be sent. Check the text length and attachment, then try again.";
  }
  showToast(message, "error");
}

// ---------------------------------------------------------------------------
// Composer and sending
// ---------------------------------------------------------------------------

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${Math.max(0, Math.round(value))} B`;
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function storedNotificationsWanted() {
  try {
    return localStorage.getItem(NOTIFICATIONS_KEY) !== "off";
  } catch (_error) {
    return true;
  }
}

function persistNotificationsWanted(wanted) {
  try {
    localStorage.setItem(NOTIFICATIONS_KEY, wanted ? "on" : "off");
  } catch (_error) {
    /* Private mode can block storage; the choice still applies this session. */
  }
}

function storedPanelSeen() {
  try {
    return localStorage.getItem(APP_PANEL_SEEN_KEY) === "1";
  } catch (_error) {
    return false;
  }
}

function persistPanelSeen() {
  try {
    localStorage.setItem(APP_PANEL_SEEN_KEY, "1");
  } catch (_error) {
    /* Ignore storage denial. */
  }
}

function resetAttachmentUI() {
  if (!dom.attachmentPreview) return;
  dom.attachmentPreview.hidden = true;
  dom.attachmentThumb.hidden = false;
  dom.attachmentThumb.removeAttribute("src");
  dom.attachmentThumb.alt = "";
  dom.attachmentTypeIcon.hidden = true;
  dom.attachmentTitle.textContent = "Photo";
  dom.attachmentDetail.textContent = "";
}

function updateAttachmentPreview() {
  const attachment = state.attachment;
  if (!attachment) {
    resetAttachmentUI();
    return;
  }
  const recordingActive = Boolean(
    state.recording && (state.recording.active || state.recording.starting),
  );
  dom.attachmentPreview.hidden = recordingActive;
  const sizeLabel = formatBytes(attachment.blob.size);
  if (attachment.kind === "image") {
    dom.attachmentTitle.textContent = "Photo";
    dom.attachmentDetail.textContent = `${attachment.width} × ${attachment.height} · ${sizeLabel}`;
    dom.attachmentThumb.src = attachment.previewUrl;
    dom.attachmentThumb.alt = "Selected photo preview";
    dom.attachmentThumb.hidden = false;
    dom.attachmentTypeIcon.hidden = true;
  } else {
    dom.attachmentTitle.textContent = "Voice note";
    dom.attachmentDetail.textContent = `${formatDuration(attachment.durationMs)} · ${sizeLabel}`;
    dom.attachmentThumb.hidden = true;
    dom.attachmentThumb.removeAttribute("src");
    dom.attachmentThumb.alt = "";
    dom.attachmentTypeIcon.hidden = false;
  }
}

function clearAttachment() {
  const attachment = state.attachment;
  if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
  state.attachment = null;
  resetAttachmentUI();
  if (dom.sendButton) updateComposerUI();
}

function setAttachment(attachment) {
  if (state.attachment?.previewUrl && state.attachment.previewUrl !== attachment.previewUrl) {
    URL.revokeObjectURL(state.attachment.previewUrl);
  }
  state.attachment = attachment;
  updateRecordingUI();
  updateAttachmentPreview();
  updateComposerUI();
  if (finePointerQuery.matches) {
    dom.composerInput.focus({ preventScroll: true });
  }
}

function pickVoiceMime() {
  if (typeof MediaRecorder === "undefined") return "";
  if (typeof MediaRecorder.isTypeSupported !== "function") return "";
  for (const mime of VOICE_MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch (_error) {
      /* Try the next container. */
    }
  }
  return "";
}

function normalizeAudioMime(value) {
  const base = String(value || "").split(";")[0].trim().toLowerCase();
  if (base === "audio/webm" || base === "video/webm") return "audio/webm";
  if (
    base === "audio/mp4" ||
    base === "video/mp4" ||
    base === "audio/x-m4a" ||
    base === "audio/m4a"
  ) {
    return "audio/mp4";
  }
  if (base === "audio/ogg") return "audio/ogg";
  if (base === "audio/mpeg" || base === "audio/mp3") return "audio/mpeg";
  return "";
}

function updateRecordingUI() {
  if (!dom.recordingBar || !dom.voiceButton) return;
  const recording = state.recording;
  const active = Boolean(recording?.active);
  const elapsed = active ? Math.min(MAX_VOICE_MS, Date.now() - recording.startedAt) : 0;
  dom.recordingBar.hidden = !active;
  dom.recordingTime.textContent = active ? `${formatDuration(elapsed)} / 2:00` : "0:00";

  const iconName = active ? "stop" : "mic";
  if (dom.voiceButton.dataset.iconName !== iconName) {
    dom.voiceButton.dataset.iconName = iconName;
    dom.voiceButton.innerHTML = icon(iconName);
  }
  dom.voiceButton.classList.toggle("is-recording", active);
  dom.voiceButton.setAttribute(
    "aria-label",
    active ? "Stop recording voice note" : "Record voice note",
  );
  dom.voiceButton.title = active ? "Stop recording" : "Record voice note";
  dom.imageButton.disabled = Boolean(recording && (recording.active || recording.starting));
  if (dom.attachmentPreview) {
    dom.attachmentPreview.hidden = active || !state.attachment;
  }
}

function stopRecordingSilently() {
  const recording = state.recording;
  if (recording) {
    recording.cancelled = true;
    recording.discard = true;
    if (recording.timer) {
      clearInterval(recording.timer);
      recording.timer = null;
    }
    if (recording.stopTimer) {
      clearTimeout(recording.stopTimer);
      recording.stopTimer = null;
    }
    const recorder = recording.recorder;
    if (recorder && recorder.state && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch (_error) {
        /* The stream is torn down below either way. */
      }
    }
    if (recording.stream) {
      try {
        recording.stream.getTracks().forEach((track) => track.stop());
      } catch (_error) {
        /* Ignore track shutdown errors. */
      }
      recording.stream = null;
    }
    if (state.recording === recording) state.recording = null;
  }
  if (dom.recordingBar) updateRecordingUI();
  if (dom.composerForm) updateComposerUI();
}

function handleRecorderStop(recording) {
  if (recording.stream) {
    try {
      recording.stream.getTracks().forEach((track) => track.stop());
    } catch (_error) {
      /* Ignore track shutdown errors. */
    }
    recording.stream = null;
  }
  if (state.recording !== recording) return; // cancelled or session ended
  recording.active = false;
  state.recording = null;
  updateRecordingUI();
  updateComposerUI();

  if (recording.discard) return;
  const elapsed = Number.isFinite(recording.durationMs)
    ? recording.durationMs
    : Date.now() - recording.startedAt;
  const durationMs = Math.max(0, Math.min(MAX_VOICE_MS, Math.round(elapsed)));
  const rawMime = recording.mime || "";
  const mime = normalizeAudioMime(rawMime);
  if (!mime) {
    showToast("This browser recorded a format Reaper Chat can’t send. Try Chrome or Safari.", "error");
    return;
  }
  const rawBlob = new Blob(recording.chunks, { type: mime });
  if (rawBlob.size < 1 || durationMs < MIN_VOICE_MS) {
    showToast("That recording was too short. Try holding on for at least a second.", "error");
    return;
  }
  if (rawBlob.size > MAX_MEDIA_BYTES) {
    showToast("That voice note is too large. Keep recordings under two minutes.", "error");
    return;
  }
  const blob = rawBlob.type === mime ? rawBlob : new Blob([rawBlob], { type: mime });
  setAttachment({
    kind: "voice",
    blob,
    mime,
    width: 0,
    height: 0,
    durationMs,
    previewUrl: URL.createObjectURL(blob),
  });
}

async function startVoiceRecording() {
  if (!state.me || state.locking) return;
  const current = state.recording;
  if (current && (current.active || current.starting || current.finishing)) return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    showToast(
      "Voice notes aren’t supported in this browser. Try Safari, Chrome or the installed app.",
      "error",
    );
    return;
  }
  if (state.attachment) clearAttachment();

  const recording = {
    starting: true,
    active: false,
    recorder: null,
    stream: null,
    chunks: [],
    startedAt: 0,
    mime: "",
    timer: null,
    stopTimer: null,
    finishing: false,
    discard: false,
    cancelled: false,
  };
  state.recording = recording;
  updateRecordingUI();
  updateComposerUI();
  const sessionKey = state.me.key;

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (error) {
    if (state.recording === recording) {
      state.recording = null;
      updateRecordingUI();
      updateComposerUI();
    }
    const denied = error?.name === "NotAllowedError" || error?.name === "SecurityError";
    showToast(
      denied
        ? "Microphone permission is blocked. Allow the microphone for this site and try again."
        : "Couldn’t start the microphone. Check that it’s connected and try again.",
      "error",
    );
    return;
  }

  if (
    recording.cancelled ||
    !state.me ||
    state.me.key !== sessionKey ||
    state.recording !== recording
  ) {
    try {
      stream.getTracks().forEach((track) => track.stop());
    } catch (_error) {
      /* Ignore track shutdown errors. */
    }
    if (state.recording === recording) {
      state.recording = null;
      updateRecordingUI();
      updateComposerUI();
    }
    return;
  }

  recording.stream = stream;
  const preferredMime = pickVoiceMime();
  let recorder;
  try {
    recorder = preferredMime
      ? new MediaRecorder(stream, { mimeType: preferredMime })
      : new MediaRecorder(stream);
  } catch (_firstError) {
    try {
      recorder = new MediaRecorder(stream);
    } catch (_secondError) {
      stream.getTracks().forEach((track) => track.stop());
      if (state.recording === recording) {
        state.recording = null;
        updateRecordingUI();
        updateComposerUI();
      }
      showToast("Couldn’t start voice recording on this device. Try another browser.", "error");
      return;
    }
  }

  recording.recorder = recorder;
  recording.mime = normalizeAudioMime(recorder.mimeType || preferredMime) || "";
  recorder.addEventListener("dataavailable", (event) => {
    if (event.data && event.data.size > 0) recording.chunks.push(event.data);
  });
  recorder.addEventListener("error", (event) => {
    console.warn(
      "[ReaperChat] Voice recorder error:",
      event?.error?.name || event?.error?.message || "unknown",
    );
    recording.discard = true;
    if (state.recording === recording) {
      state.recording = null;
      updateRecordingUI();
      updateComposerUI();
    }
    showToast("Voice recording stopped unexpectedly. Try again.", "error");
  });
  recorder.addEventListener("stop", () => handleRecorderStop(recording));

  try {
    recorder.start();
  } catch (_error) {
    stream.getTracks().forEach((track) => track.stop());
    if (state.recording === recording) {
      state.recording = null;
      updateRecordingUI();
      updateComposerUI();
    }
    showToast("Couldn’t start voice recording on this device. Try another browser.", "error");
    return;
  }

  recording.starting = false;
  recording.active = true;
  recording.startedAt = Date.now();
  updateRecordingUI();
  updateComposerUI();
  recording.timer = window.setInterval(updateRecordingUI, 200);
  recording.stopTimer = window.setTimeout(() => finishVoiceRecording(), MAX_VOICE_MS);
}

function finishVoiceRecording() {
  const recording = state.recording;
  if (!recording) return;
  if (recording.starting) {
    recording.cancelled = true;
    recording.discard = true;
    return;
  }
  if (recording.finishing) return;
  if (!recording.recorder || recording.recorder.state === "inactive") {
    state.recording = null;
    updateRecordingUI();
    updateComposerUI();
    return;
  }
  recording.finishing = true;
  if (recording.timer) {
    clearInterval(recording.timer);
    recording.timer = null;
  }
  if (recording.stopTimer) {
    clearTimeout(recording.stopTimer);
    recording.stopTimer = null;
  }
  recording.durationMs = Math.max(
    0,
    Math.min(MAX_VOICE_MS, Date.now() - recording.startedAt),
  );
  updateComposerUI();
  try {
    recording.recorder.stop();
  } catch (_error) {
    handleRecorderStop(recording);
  }
}

function cancelVoiceRecording() {
  const recording = state.recording;
  if (!recording) return;
  recording.cancelled = true;
  recording.discard = true;
  if (recording.starting) {
    // getUserMedia may still resolve; startVoiceRecording checks cancelled.
    return;
  }
  recording.finishing = false;
  if (recording.timer) {
    clearInterval(recording.timer);
    recording.timer = null;
  }
  if (recording.stopTimer) {
    clearTimeout(recording.stopTimer);
    recording.stopTimer = null;
  }
  if (recording.recorder && recording.recorder.state !== "inactive") {
    try {
      recording.recorder.stop();
    } catch (_error) {
      handleRecorderStop(recording);
    }
  } else {
    if (recording.stream) {
      recording.stream.getTracks().forEach((track) => track.stop());
      recording.stream = null;
    }
    if (state.recording === recording) state.recording = null;
    updateRecordingUI();
    updateComposerUI();
  }
}

function loadImageSource(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("decode"));
    image.src = url;
  });
}

function encodeJpeg(image, width, height, quality) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("encode"))),
      "image/jpeg",
      quality,
    );
  });
}

async function prepareImageAttachment(file) {
  const reportType = String(file?.type || "").toLowerCase();
  if (!file) throw new Error("missing");
  if (reportType === "image/svg+xml") throw new Error("unsupported");
  if (reportType && !reportType.startsWith("image/")) throw new Error("type");
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImageSource(objectUrl);
    const sourceWidth = image.naturalWidth || image.width;
    const sourceHeight = image.naturalHeight || image.height;
    if (!sourceWidth || !sourceHeight) throw new Error("decode");

    const longest = Math.max(sourceWidth, sourceHeight);
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / longest);
    let width = Math.max(1, Math.round(sourceWidth * scale));
    let height = Math.max(1, Math.round(sourceHeight * scale));
    let quality = IMAGE_QUALITY_START;
    let blob = await encodeJpeg(image, width, height, quality);

    while (blob.size > IMAGE_TARGET_BYTES && quality > IMAGE_QUALITY_MIN) {
      quality = Math.max(IMAGE_QUALITY_MIN, quality - 0.07);
      blob = await encodeJpeg(image, width, height, quality);
    }
    for (let pass = 0; blob.size > IMAGE_TARGET_BYTES && pass < 6; pass += 1) {
      width = Math.max(1, Math.round(width * 0.82));
      height = Math.max(1, Math.round(height * 0.82));
      quality = Math.max(IMAGE_QUALITY_MIN, quality - 0.04);
      blob = await encodeJpeg(image, width, height, quality);
    }
    if (blob.size > MAX_MEDIA_BYTES) throw new Error("large");
    return {
      kind: "image",
      blob,
      mime: "image/jpeg",
      width,
      height,
      durationMs: 0,
      previewUrl: URL.createObjectURL(blob),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function handleImageSelection(event) {
  const input = event.target;
  const file = input.files?.[0] ?? null;
  try {
    input.value = "";
  } catch (_error) {
    /* Clearing the picker lets the same file be chosen twice. */
  }
  if (!file || !state.me) return;
  if (file.size > MAX_IMAGE_FILE_BYTES) {
    showToast("That photo is too large. Choose one under 45 MB.", "error");
    return;
  }
  const sessionKey = state.me.key;
  dom.imageButton.disabled = true;
  try {
    const prepared = await prepareImageAttachment(file);
    if (!state.me || state.me.key !== sessionKey) {
      URL.revokeObjectURL(prepared.previewUrl);
      return;
    }
    setAttachment(prepared);
  } catch (error) {
    console.warn("[ReaperChat] Photo preparation failed:", error?.message || error);
    showToast("Couldn’t prepare that photo. Try a JPEG, PNG or WebP image.", "error");
  } finally {
    updateRecordingUI();
    updateComposerUI();
  }
}

function handleImageButtonClick() {
  if (!state.me || state.recording?.active || state.recording?.starting) return;
  dom.imageInput.click();
}

function handleVoiceButtonClick() {
  if (!state.me) return;
  if (state.recording?.active) {
    finishVoiceRecording();
    return;
  }
  if (state.recording?.starting || state.recording?.finishing) return;
  void startVoiceRecording();
}

function replyPreviewFor(message) {
  const text = String(message.text || "").replace(/\s+/g, " ").trim();
  if (message.media) {
    return {
      kind: message.media.kind,
      preview: truncate(
        text || (message.media.kind === "image" ? "Photo" : "Voice note"),
        200,
      ),
    };
  }
  return { kind: "text", preview: truncate(text || "Message", 200) };
}

function replyIcon() {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9.4 7.1-4.9 4.7 4.9 4.7"/><path d="M4.9 11.8h8.3a5.6 5.6 0 0 1 5.6 5.6v1.2"/></svg>';
}

function repliesSupported() {
  return Boolean(
    dom.replyPreview &&
      dom.replyPreviewTitle &&
      dom.replyPreviewText &&
      dom.replyPreviewTypeIcon &&
      dom.replyPreviewCancel,
  );
}

function updateReplyUI() {
  if (!repliesSupported()) return;
  const reply = state.replyTo;
  if (!reply) {
    dom.replyPreview.hidden = true;
    dom.replyPreviewTitle.textContent = "Replying to…";
    dom.replyPreviewText.textContent = "";
    if (dom.replyPreviewTypeIcon.dataset.iconName !== "reply") {
      dom.replyPreviewTypeIcon.dataset.iconName = "reply";
      dom.replyPreviewTypeIcon.innerHTML = replyIcon();
    }
    return;
  }
  const replyingToSelf = reply.senderKey === state.me?.key;
  dom.replyPreviewTitle.textContent = `Replying to ${
    replyingToSelf ? "yourself" : reply.senderName || state.other?.name || "message"
  }`;
  dom.replyPreviewText.textContent = reply.preview || "Message";
  const iconName = reply.kind === "image" ? "image" : reply.kind === "voice" ? "mic" : "reply";
  if (dom.replyPreviewTypeIcon.dataset.iconName !== iconName) {
    dom.replyPreviewTypeIcon.dataset.iconName = iconName;
    dom.replyPreviewTypeIcon.innerHTML =
      iconName === "reply" ? replyIcon() : icon(iconName);
  }
  dom.replyPreview.hidden = false;
}

function clearReply() {
  if (!state.replyTo) {
    updateReplyUI();
    return;
  }
  state.replyTo = null;
  updateReplyUI();
}

function startReply(messageId) {
  if (!state.me || !repliesSupported()) return;
  const recording = state.recording;
  if (recording && (recording.active || recording.starting || recording.finishing)) return;
  const message = findRealMessage(messageId);
  if (!message) return;
  const info = replyPreviewFor(message);
  state.replyTo = {
    id: message.id,
    senderKey: message.senderKey,
    senderName: message.senderName,
    preview: info.preview,
    kind: info.kind,
  };
  updateReplyUI();
  if (dom.lightbox && !dom.lightbox.hidden) closeLightbox({ restoreFocus: false });
  dom.composerInput.focus({ preventScroll: true });
}

function jumpToMessage(messageId) {
  if (!messageId) return;
  const row = findRowElement(messageId);
  if (!row) {
    showToast("The original message isn’t available in this chat anymore.", "error");
    return;
  }
  row.scrollIntoView({
    block: "center",
    inline: "nearest",
    behavior: prefersReducedMotion.matches ? "auto" : "smooth",
  });
  row.classList.remove("is-highlighted");
  void row.offsetWidth;
  row.classList.add("is-highlighted");
  window.setTimeout(() => row.classList.remove("is-highlighted"), 1600);
}

function updateComposerUI() {
  const value = dom.composerInput.value;
  const hasText = value.trim().length > 0;
  const recording = state.recording;
  const recordingBusy = Boolean(recording && (recording.active || recording.starting));
  const finishing = Boolean(recording?.finishing);
  dom.sendButton.disabled =
    !state.me || (!hasText && !state.attachment) || recordingBusy || finishing;
  dom.imageButton.disabled = !state.me || recordingBusy;
  dom.voiceButton.disabled = !state.me || finishing;
  dom.imageInput.disabled = recordingBusy;
  const length = value.length;
  dom.charCount.hidden = length < CHAR_COUNT_THRESHOLD;
  dom.charCount.textContent = `${length}/${MAX_MESSAGE_LENGTH}`;
}

function autosizeComposer() {
  const input = dom.composerInput;
  input.style.height = "auto";
  const fullHeight = input.scrollHeight;
  const next = Math.min(Math.max(fullHeight, 30), 132);
  input.style.height = `${next}px`;
  input.style.overflowY = fullHeight > 132 ? "auto" : "hidden";
}

function resetComposer() {
  dom.composerInput.value = "";
  dom.composerInput.style.height = "";
  dom.composerInput.style.overflowY = "";
  updateComposerUI();
}

function updateComposerKeyboardHints() {
  dom.composerInput.setAttribute("enterkeyhint", finePointerQuery.matches ? "send" : "enter");
  dom.composerHint.hidden = !finePointerQuery.matches;
}

function handleComposerInput() {
  updateComposerUI();
  autosizeComposer();
  if (dom.composerInput.value.trim().length > 0) noteTyping();
  else stopTyping();
}

function handleComposerKeydown(event) {
  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
  const desktopSend = finePointerQuery.matches && !event.shiftKey;
  const modifiedSend = event.metaKey || event.ctrlKey;
  if (desktopSend || modifiedSend) {
    event.preventDefault();
    sendMessageFromComposer();
  }
}

function handleComposerFocus() {
  if (state.me && isNearBottom(180)) {
    window.setTimeout(() => {
      if (state.me) scrollToBottom("auto", true);
    }, 80);
  }
}

function sendMessageFromComposer() {
  if (!state.me || state.authBusy) return;
  if (state.recording?.active || state.recording?.starting || state.recording?.finishing) return;
  const text = dom.composerInput.value.replace(/\r\n/g, "\n").trim();
  const attachment = state.attachment;
  if (!text && !attachment) return;
  if (text.length > MAX_MESSAGE_LENGTH) {
    showToast("Messages can be at most 4000 characters.", "error");
    return;
  }
  if (attachment && attachment.blob.size > MAX_MEDIA_BYTES) {
    showToast("Attachments can be at most 6 MB.", "error");
    return;
  }

  const id = makeId();
  const now = Date.now();
  let media = null;
  let localBlob = null;
  let localMediaUrl = null;
  let uploadLabel = "Sending…";
  const replyTo = state.replyTo ? { ...state.replyTo } : null;
  if (attachment) {
    const mediaId = makeId();
    const chunkCount = Math.max(1, Math.ceil(attachment.blob.size / MEDIA_CHUNK_BYTES));
    media = {
      id: mediaId,
      kind: attachment.kind,
      mime: attachment.mime,
      size: attachment.blob.size,
      chunkCount,
      width: attachment.width,
      height: attachment.height,
      durationMs: attachment.durationMs,
    };
    localBlob = attachment.blob;
    localMediaUrl = attachment.previewUrl;
    uploadLabel =
      attachment.kind === "image" ? "Sending photo…" : "Sending voice note…";
    state.mediaCache.set(mediaId, {
      status: "ready",
      url: attachment.previewUrl,
      blob: attachment.blob,
      mime: attachment.mime,
    });
    state.attachment = null;
    resetAttachmentUI();
  }
  const localMessage = {
    id,
    senderKey: state.me.key,
    senderName: state.me.name,
    text,
    media,
    replyTo,
    localBlob,
    localMediaUrl,
    uploadLabel,
    createdAt: new Date(now),
    createdAtMs: now,
    reactions: {},
    pending: true,
    failed: false,
  };
  state.localTimes.set(id, now);
  state.pending.set(id, localMessage);
  state.seenIds.add(id);
  state.animateIds.add(id);
  resetComposer();
  clearReply();
  stopTyping();
  state.atBottom = true;
  state.jumpReason = null;
  dom.jumpLatest.hidden = true;
  queueRender({ forceBottom: true, behavior: "smooth" });
  void deliverMessage(id, text);
}

async function deliverMessage(id, text) {
  let request;
  try {
    const pending = state.pending.get(id);
    const media = pending?.media ?? null;
    const replyTo = pending?.replyTo ?? null;
    const blob = pending?.localBlob ?? null;
    const onProgress = media
      ? (done, total) => {
          const current = state.pending.get(id);
          if (!current) return;
          const percent = total > 0 ? Math.round((done / total) * 100) : 0;
          const label =
            current.media?.kind === "image"
              ? `Uploading photo… ${percent}%`
              : `Uploading voice note… ${percent}%`;
          current.uploadLabel = done >= total ? "Sending…" : label;
          updatePendingReceipt(id, current.uploadLabel);
        }
      : null;
    request = state.backend.sendMessage({
      id,
      text,
      media: media ? { ...media, blob } : null,
      replyTo,
      onProgress,
    });
    state.inFlightSends.add(request);
    await request;
  } catch (error) {
    // If a snapshot arrived with this id, the write actually succeeded.
    if (state.messages.has(id)) return;
    const pending = state.pending.get(id);
    if (!pending) return;
    state.pending.delete(id);
    state.failed.set(id, { ...pending, pending: false, failed: true });
    queueRender({});
    handleSendError(error);
  } finally {
    if (request) state.inFlightSends.delete(request);
  }
}

function retryFailedMessage(id) {
  if (!state.me) return;
  const failed = state.failed.get(id);
  if (!failed) return;
  state.failed.delete(id);
  const now = Date.now();
  let media = failed.media ?? null;
  if (media && failed.localBlob) {
    // Uploaded chunks are write-once, so a retry uses a fresh media id and
    // leaves any orphaned partial upload unreferenced.
    media = { ...media, id: makeId() };
    state.mediaCache.set(media.id, {
      status: "ready",
      url: failed.localMediaUrl,
      blob: failed.localBlob,
      mime: media.mime,
    });
  }
  const retry = {
    ...failed,
    media,
    uploadLabel: failed.media
      ? failed.media.kind === "image"
        ? "Sending photo…"
        : "Sending voice note…"
      : "Sending…",
    createdAt: new Date(now),
    createdAtMs: now,
    pending: true,
    failed: false,
  };
  state.localTimes.set(id, now);
  state.pending.set(id, retry);
  state.animateIds.add(id);
  state.atBottom = true;
  queueRender({ forceBottom: true, behavior: "smooth" });
  void deliverMessage(id, failed.text);
}

// ---------------------------------------------------------------------------
// Thread scrolling
// ---------------------------------------------------------------------------

function isNearBottom(threshold = 90) {
  return (
    dom.thread.scrollHeight - dom.thread.scrollTop - dom.thread.clientHeight <=
    threshold
  );
}

function scrollToBottom(behavior = "smooth", markAtBottom = true) {
  const actual =
    behavior === "smooth" && !prefersReducedMotion.matches ? "smooth" : "auto";
  if (actual === "auto") {
    dom.thread.scrollTop = dom.thread.scrollHeight;
  } else {
    dom.thread.scrollTo({ top: dom.thread.scrollHeight, behavior: "smooth" });
  }
  if (markAtBottom) {
    state.atBottom = true;
    state.jumpReason = null;
    dom.jumpLatest.hidden = true;
  }
}

function updateJumpButton() {
  if (!state.me) return;
  if (state.atBottom) {
    dom.jumpLatest.hidden = true;
    return;
  }
  dom.jumpLatestLabel.textContent = state.jumpReason === "new" ? "New message" : "Jump to latest";
  dom.jumpLatest.hidden = false;
}

function handleThreadScroll() {
  if (!state.me) return;
  const near = isNearBottom(90);
  state.atBottom = near;
  if (near) {
    state.jumpReason = null;
    markReadIfNeeded();
  }
  updateJumpButton();
  if (!dom.reactionPicker.hidden) closeReactionPicker();
}

function handleJumpLatest() {
  scrollToBottom("smooth", true);
}

// ---------------------------------------------------------------------------
// Message rendering
// ---------------------------------------------------------------------------

function queueRender({ forceBottom = false, behavior = "smooth" } = {}) {
  if (!state.me) return;
  if (forceBottom) state.renderForceBottom = true;
  if (behavior === "auto") state.renderBehavior = "auto";
  else if (!state.renderForceBottom && state.renderBehavior !== "auto") {
    state.renderBehavior = behavior;
  }
  if (state.renderQueued) return;
  state.renderQueued = true;
  requestAnimationFrame(() => {
    state.renderQueued = false;
    if (!state.me) return;
    const forceBottomNow = state.renderForceBottom;
    const behaviorNow = state.renderBehavior;
    state.renderForceBottom = false;
    state.renderBehavior = "smooth";
    renderMessages({ forceBottom: forceBottomNow, behavior: behaviorNow });
  });
}

function findRowElement(messageId) {
  for (const child of dom.messageList.children) {
    if (child.classList?.contains("message-row") && child.dataset.messageId === messageId) {
      return child;
    }
  }
  return null;
}

function receiptStatusFor(message) {
  const readAt = state.otherReceipt?.lastReadAt;
  if (readAt && readAt.getTime() >= message.createdAtMs) return "Read";
  const lastSeen = state.otherPresence?.lastSeenAt;
  if (lastSeen && lastSeen.getTime() >= message.createdAtMs) return "Delivered";
  return "Sent";
}

/**
 * Update only the Delivered/Read label when presence or a receipt changes.
 * Rebuilding the whole timeline every typing/heartbeat tick would be wasteful
 * and could disturb keyboard focus on long conversations.
 */
function refreshReceipts() {
  if (!state.me) return;
  let latest = null;
  for (const message of state.messages.values()) {
    if (
      message.senderKey === state.me.key &&
      (!latest || message.createdAtMs >= latest.createdAtMs)
    ) {
      latest = message;
    }
  }
  if (!latest) return;
  const receipt = findRowElement(latest.id)?.querySelector(".receipt");
  if (receipt) receipt.textContent = receiptStatusFor(latest);
}

function reactionSummary(reactions) {
  const grouped = new Map();
  for (const { emoji } of EMOJI_OPTIONS) {
    const people = [];
    for (const key of PROFILE_LIST) {
      if (reactions?.[key.key] === emoji) people.push(key.key);
    }
    if (people.length > 0) grouped.set(emoji, people);
  }
  return grouped;
}

function makeReactionBar(message) {
  const summary = reactionSummary(message.reactions);
  if (summary.size === 0) return null;

  const bar = makeElement("div", "reaction-bar");
  for (const { emoji, label } of EMOJI_OPTIONS) {
    const people = summary.get(emoji);
    if (!people) continue;
    const mine = people.includes(state.me.key);
    const chip = makeElement("button", `reaction-chip${mine ? " is-mine" : ""}`);
    chip.type = "button";
    chip.dataset.action = "chip";
    chip.dataset.emoji = emoji;
    chip.append(makeElement("span", "reaction-emoji", emoji));
    if (people.length > 1) {
      chip.append(makeElement("span", "reaction-count", String(people.length)));
    }
    let ariaLabel;
    if (mine) {
      ariaLabel = people.length > 1
        ? `Remove your ${label} reaction. ${people.length} people reacted.`
        : `Remove your ${label} reaction.`;
    } else {
      ariaLabel = people.length > 1
        ? `React with ${label}. ${people.length} people reacted.`
        : `React with ${label}.`;
    }
    chip.setAttribute("aria-label", ariaLabel);
    chip.title = ariaLabel;
    bar.append(chip);
  }
  return bar;
}

function makeReactTrigger(message) {
  const trigger = makeElement("button", "react-trigger");
  trigger.type = "button";
  trigger.dataset.action = "react";
  trigger.setAttribute("aria-haspopup", "dialog");
  const targetLabel =
    message.senderKey === state.me.key ? "your message" : `${state.other.name}’s message`;
  trigger.setAttribute("aria-label", `React to ${targetLabel}`);
  trigger.title = "React";
  trigger.innerHTML = icon("smile");
  return trigger;
}

function makeReceipt(message, isLastOutgoing) {
  if (message.senderKey !== state.me.key) return null;

  if (message.pending) {
    const receipt = makeElement("div", "receipt");
    receipt.dataset.role = "pending";
    receipt.textContent = message.uploadLabel || "Sending…";
    return receipt;
  }

  if (message.failed) {
    const receipt = makeElement("div", "receipt");
    const retry = makeElement("button", "retry-button", "Not sent · Retry");
    retry.type = "button";
    retry.dataset.action = "retry";
    retry.setAttribute("aria-label", "Message not sent. Retry sending.");
    receipt.append(retry);
    return receipt;
  }

  if (!isLastOutgoing) return null;
  const receipt = makeElement("div", "receipt", receiptStatusFor(message));
  return receipt;
}

function updatePendingReceipt(messageId, label) {
  const row = findRowElement(messageId);
  const receipt = row?.querySelector('.receipt[data-role="pending"]');
  if (!receipt) return;
  receipt.textContent = label;
}

function makeSeparator(date) {
  const separator = makeElement("div", "time-separator");
  separator.setAttribute("role", "separator");
  separator.append(makeElement("span", "", formatSeparator(date, new Date())));
  return separator;
}

function cleanupSwipeGesture({ snap = false } = {}) {
  const swipe = state.swipe;
  state.swipe = null;
  if (!swipe) return;
  const { row, bubble, indicator, pointerId, dragging } = swipe;
  if (dragging || swipe.axisLocked === "left") {
    try {
      window.getSelection()?.removeAllRanges();
    } catch (_error) {
      /* Selection API can be unavailable in embedded contexts. */
    }
  }
  if (dragging) {
    try {
      dom.messageList?.releasePointerCapture?.(pointerId);
    } catch (_error) {
      /* Pointer capture may already have been released. */
    }
  }
  if (row) row.classList.remove("is-swiping", "will-reply");
  if (bubble) {
    if (snap && dragging && row) {
      row.classList.add("is-snapping");
      bubble.style.transform = "";
      window.setTimeout(() => row.classList.remove("is-snapping"), 220);
    } else {
      bubble.style.transform = "";
    }
  }
  indicator?.remove();
}

function cancelSwipeGesture() {
  cleanupSwipeGesture({ snap: false });
}

function beginSwipeDrag(swipe, event) {
  swipe.dragging = true;
  closeReactionPicker();
  try {
    window.getSelection()?.removeAllRanges();
  } catch (_error) {
    /* Selection API can be unavailable in embedded contexts. */
  }
  swipe.row.classList.add("is-swiping");
  const bubbleRect = swipe.bubble.getBoundingClientRect();
  const rowRect = swipe.row.getBoundingClientRect();
  const indicator = makeElement("span", "swipe-reply-indicator");
  indicator.setAttribute("aria-hidden", "true");
  indicator.innerHTML = replyIcon();
  indicator.style.left = `${Math.max(4, Math.round(bubbleRect.left - rowRect.left - 36))}px`;
  indicator.style.top = `${Math.round(bubbleRect.top - rowRect.top + bubbleRect.height / 2)}px`;
  swipe.row.append(indicator);
  swipe.indicator = indicator;
  try {
    dom.messageList.setPointerCapture(event.pointerId);
  } catch (_error) {
    /* Synthetic or already-cancelled pointers can reject capture. */
  }
}

function handleMessagePointerDown(event) {
  if (!state.me || !repliesSupported()) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  if (event.isPrimary === false) return;
  if (state.swipe) cleanupSwipeGesture({ snap: false });
  if ((dom.lightbox && !dom.lightbox.hidden) || (dom.appPanel && !dom.appPanel.hidden)) {
    return;
  }
  const recording = state.recording;
  if (recording && (recording.active || recording.starting || recording.finishing)) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (
    target.closest(
      "a, audio, input, textarea, select, .react-trigger, .reaction-chip, .retry-button, .reply-trigger, .reply-quote, .voice-toggle, .media-retry",
    )
  ) {
    return;
  }
  const button = target.closest("button");
  if (button && !button.classList.contains("media-image-button")) return;
  const bubble = target.closest(".bubble");
  if (!bubble) return;
  const row = bubble.closest(".message-row");
  const messageId = row?.dataset.messageId;
  if (!messageId || !findRealMessage(messageId)) return;
  state.swipe = {
    messageId,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    bubble,
    row,
    dragging: false,
    axisLocked: null,
    offset: 0,
    indicator: null,
  };
}

function handleMessagePointerMove(event) {
  const swipe = state.swipe;
  if (!swipe || swipe.pointerId !== event.pointerId) return;
  if (swipe.axisLocked) return;
  const dx = event.clientX - swipe.startX;
  const dy = event.clientY - swipe.startY;
  if (!swipe.dragging) {
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    if (Math.abs(dy) >= Math.abs(dx)) {
      swipe.axisLocked = "vertical";
      return;
    }
    if (dx <= 0) {
      swipe.axisLocked = "left";
      return;
    }
    beginSwipeDrag(swipe, event);
  }
  if (event.cancelable) event.preventDefault();
  const offset = Math.min(SWIPE_REPLY_MAX, Math.max(0, dx));
  swipe.offset = offset;
  swipe.bubble.style.transform = `translateX(${offset}px)`;
  const ready = offset >= SWIPE_REPLY_THRESHOLD;
  swipe.row.classList.toggle("will-reply", ready);
  if (swipe.indicator) {
    swipe.indicator.style.opacity = String(Math.min(1, offset / 30));
    swipe.indicator.style.transform = `translateY(-50%) scale(${
      0.8 + 0.2 * Math.min(1, offset / SWIPE_REPLY_THRESHOLD)
    })`;
    swipe.indicator.classList.toggle("is-ready", ready);
  }
}

function handleMessagePointerUp(event) {
  const swipe = state.swipe;
  if (!swipe || swipe.pointerId !== event.pointerId) return;
  const dragged = Boolean(swipe.dragging);
  const shouldReply = dragged && swipe.offset >= SWIPE_REPLY_THRESHOLD;
  const messageId = swipe.messageId;
  if (dragged) state.suppressClickUntil = performance.now() + 350;
  cleanupSwipeGesture({ snap: dragged && !shouldReply });
  if (shouldReply) startReply(messageId);
}

function handleMessagePointerCancel(event) {
  const swipe = state.swipe;
  if (!swipe || swipe.pointerId !== event.pointerId) return;
  if (swipe.dragging) state.suppressClickUntil = performance.now() + 350;
  cleanupSwipeGesture({ snap: true });
}

function handleSwipeClickCapture(event) {
  if (!state.suppressClickUntil) return;
  if (performance.now() > state.suppressClickUntil) {
    state.suppressClickUntil = 0;
    return;
  }
  state.suppressClickUntil = 0;
  event.preventDefault();
  event.stopPropagation();
}

function findDisplayedMessage(messageId) {
  return (
    state.messages.get(messageId) ??
    state.pending.get(messageId) ??
    state.failed.get(messageId) ??
    null
  );
}

function makeMediaFrame(message) {
  const media = message.media;
  const frame = makeElement("div", "media-frame");
  frame.classList.add(
    media.kind === "image" ? "media-frame-image" : "media-frame-voice",
  );
  frame.dataset.mediaId = media.id;
  frame.dataset.kind = media.kind;
  if (media.kind === "image" && media.width > 0 && media.height > 0) {
    const ratio = Math.min(2.4, Math.max(0.6, media.width / media.height));
    frame.style.setProperty("--media-ratio", String(ratio));
  }
  return frame;
}

function getMediaState(media) {
  const cached = state.mediaCache.get(media.id);
  if (cached) return cached;
  const entry = { status: "loading", url: null, blob: null, mime: media.mime };
  state.mediaCache.set(media.id, entry);
  const sessionKey = state.me?.key ?? null;
  Promise.resolve()
    .then(() => state.backend.loadMedia(media))
    .then((blob) => {
      if (state.mediaCache.get(media.id) !== entry) return;
      if (!state.me || state.me.key !== sessionKey) return;
      entry.blob = blob;
      entry.mime = blob.type || media.mime;
      entry.url = URL.createObjectURL(blob);
      entry.status = "ready";
      paintMediaFrames(media.id);
    })
    .catch((error) => {
      if (state.mediaCache.get(media.id) !== entry) return;
      console.warn(
        "[ReaperChat] Attachment load failed:",
        error?.code || error?.message || error,
      );
      entry.status = "error";
      entry.error = error;
      paintMediaFrames(media.id);
    });
  return entry;
}

function paintMediaFrames(mediaId) {
  dom.messageList.querySelectorAll(".media-frame").forEach((frame) => {
    if (frame.dataset.mediaId !== mediaId) return;
    const row = frame.closest(".message-row");
    const message = findDisplayedMessage(row?.dataset.messageId);
    if (!message?.media || message.media.id !== mediaId) return;
    const entry = state.mediaCache.get(mediaId) ?? { status: "loading" };
    paintMediaFrame(frame, message, entry);
  });
}

function paintMediaFrame(frame, message, entry) {
  const media = message.media;
  if (!entry || entry.status === "loading") {
    const loading = makeElement("div", "media-loading");
    loading.append(makeElement("span", "spinner"));
    loading.append(
      makeElement("span", "", media.kind === "image" ? "Loading photo…" : "Loading voice note…"),
    );
    frame.replaceChildren(loading);
    return;
  }
  if (entry.status === "error") {
    const box = makeElement("div", "media-error");
    box.append(makeElement("span", "media-error-text", "Couldn’t load this attachment."));
    const retry = makeElement("button", "media-retry", "Retry");
    retry.type = "button";
    retry.dataset.action = "media-retry";
    retry.setAttribute(
      "aria-label",
      media.kind === "image" ? "Retry loading photo" : "Retry loading voice note",
    );
    box.append(retry);
    frame.replaceChildren(box);
    return;
  }
  if (media.kind === "image") {
    const button = makeElement("button", "media-image-button");
    button.type = "button";
    button.dataset.action = "media-image";
    button.setAttribute(
      "aria-label",
      message.text ? `Open photo: ${message.text}` : "Open photo",
    );
    button.title = "Open photo";
    const image = makeElement("img", "media-image-el");
    image.src = entry.url;
    image.alt = message.text ? `Photo: ${message.text}` : "Shared photo";
    image.decoding = "async";
    if (media.width > 0) image.width = media.width;
    if (media.height > 0) image.height = media.height;
    button.append(image);
    frame.replaceChildren(button);
    return;
  }
  frame.replaceChildren(makeVoicePlayer(media, entry));
}

function makeVoicePlayer(media, entry) {
  const player = makeElement("div", "voice-player");
  const toggle = makeElement("button", "voice-toggle");
  toggle.type = "button";
  toggle.dataset.action = "voice-toggle";
  toggle.setAttribute("aria-label", "Play voice note");
  toggle.title = "Play voice note";
  toggle.innerHTML = icon("play");

  const barsWrap = makeElement("div", "voice-bars");
  barsWrap.setAttribute("aria-hidden", "true");
  const bars = [];
  let seed = 0;
  for (let index = 0; index < media.id.length; index += 1) {
    seed = (seed * 31 + media.id.charCodeAt(index)) >>> 0;
  }
  for (let index = 0; index < 26; index += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const bar = makeElement("span", `voice-bar vh${1 + (seed % 5)}`);
    bars.push(bar);
    barsWrap.append(bar);
  }
  const duration = makeElement("span", "voice-duration", formatDuration(media.durationMs));
  const audio = makeElement("audio", "voice-audio");
  audio.preload = "metadata";
  audio.src = entry.url;
  audio.dataset.mediaId = media.id;
  let playbackFailed = false;

  const updateProgress = () => {
    const knownDuration =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : media.durationMs / 1000;
    const ratio =
      knownDuration > 0 ? Math.min(1, Math.max(0, audio.currentTime / knownDuration)) : 0;
    const played = Math.round(ratio * bars.length);
    bars.forEach((bar, index) => bar.classList.toggle("is-played", index < played));
  };
  const setPlaying = (playing) => {
    toggle.innerHTML = icon(playing ? "pause" : "play");
    const label = playing ? "Pause voice note" : "Play voice note";
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
    toggle.classList.toggle("is-playing", playing);
    player.classList.toggle("is-playing", playing);
  };

  toggle.addEventListener("click", () => {
    if (playbackFailed) {
      showToast("This voice note can’t be played in this browser.", "error");
      return;
    }
    if (audio.paused || audio.ended) {
      dom.messageList.querySelectorAll("audio.voice-audio").forEach((other) => {
        if (other !== audio && !other.paused) other.pause();
      });
      if (audio.ended) audio.currentTime = 0;
      const attempt = audio.play();
      if (attempt?.catch) {
        attempt.catch(() => {
          showToast("Couldn’t play this voice note. Tap play once more.", "error");
        });
      }
    } else {
      audio.pause();
    }
  });
  audio.addEventListener("play", () => setPlaying(true));
  audio.addEventListener("pause", () => {
    setPlaying(false);
    updateProgress();
  });
  audio.addEventListener("ended", () => {
    setPlaying(false);
    updateProgress();
  });
  audio.addEventListener("timeupdate", updateProgress);
  audio.addEventListener("loadedmetadata", () => {
    updateProgress();
  });
  audio.addEventListener("error", () => {
    playbackFailed = true;
    setPlaying(false);
  });

  player.append(toggle, barsWrap, duration, audio);
  return player;
}

function hydrateMediaElements() {
  dom.messageList.querySelectorAll(".media-frame").forEach((frame) => {
    const row = frame.closest(".message-row");
    const message = findDisplayedMessage(row?.dataset.messageId);
    if (!message?.media) return;
    const entry = getMediaState(message.media);
    paintMediaFrame(frame, message, entry);
  });
}

function retryMediaLoad(messageId) {
  const message = findDisplayedMessage(messageId);
  if (!message?.media) return;
  const cached = state.mediaCache.get(message.media.id);
  if (cached?.url) URL.revokeObjectURL(cached.url);
  state.mediaCache.delete(message.media.id);
  getMediaState(message.media);
  paintMediaFrames(message.media.id);
}

function releaseMediaCache() {
  if (dom.messageList) {
    dom.messageList.querySelectorAll("audio.voice-audio").forEach((audio) => {
      try {
        audio.pause();
        audio.removeAttribute("src");
      } catch (_error) {
        /* Ignore teardown errors. */
      }
    });
  }
  const urls = new Set();
  for (const entry of state.mediaCache.values()) {
    if (entry?.url) urls.add(entry.url);
  }
  urls.forEach((url) => URL.revokeObjectURL(url));
  state.mediaCache.clear();
}

function captureVoicePlayback() {
  const active = Array.from(dom.messageList.querySelectorAll("audio.voice-audio")).find(
    (audio) => !audio.paused && !audio.ended,
  );
  if (!active) return null;
  return { mediaId: active.dataset.mediaId, time: active.currentTime || 0 };
}

function restoreVoicePlayback(saved) {
  if (!saved) return;
  const frame = Array.from(dom.messageList.querySelectorAll(".media-frame")).find(
    (candidate) => candidate.dataset.mediaId === saved.mediaId,
  );
  const audio = frame?.querySelector("audio.voice-audio");
  if (!audio) return;
  const apply = () => {
    try {
      const max = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : saved.time;
      audio.currentTime = Math.min(saved.time, max);
    } catch (_error) {
      /* Seeking may be unavailable until metadata is ready. */
    }
    const attempt = audio.play();
    if (attempt?.catch) attempt.catch(() => {});
  };
  if (audio.readyState >= 1) apply();
  else audio.addEventListener("loadedmetadata", apply, { once: true });
}

function makeReplyTrigger(message) {
  if (!repliesSupported()) return null;
  const trigger = makeElement("button", "reply-trigger");
  trigger.type = "button";
  trigger.dataset.action = "reply";
  const targetLabel =
    message.senderKey === state.me.key ? "your message" : `${state.other.name}’s message`;
  trigger.setAttribute("aria-label", `Reply to ${targetLabel}`);
  trigger.title = "Reply";
  trigger.innerHTML = replyIcon();
  return trigger;
}

function makeReplyQuote(message) {
  const reply = message.replyTo;
  if (!reply) return null;
  const quote = makeElement("button", "reply-quote");
  quote.type = "button";
  quote.dataset.action = "reply-jump";
  quote.dataset.replyId = reply.id || "";
  const senderLabel =
    reply.senderKey === state.me?.key ? "You" : reply.senderName || state.other?.name || "Message";
  const preview = reply.preview || "Message";
  quote.setAttribute("aria-label", `Reply to ${senderLabel}: ${preview}. Show original message`);
  quote.title = "Show original message";
  quote.append(makeElement("span", "reply-quote-name", senderLabel));
  const previewRow = makeElement("span", "reply-quote-text");
  if (reply.kind === "image" || reply.kind === "voice") {
    const iconSlot = makeElement("span", "reply-quote-icon");
    iconSlot.innerHTML = icon(reply.kind === "image" ? "image" : "mic");
    previewRow.append(iconSlot);
  }
  previewRow.append(document.createTextNode(preview));
  quote.append(previewRow);
  return quote;
}

function makeMessageRow(message, { groupStart, groupEnd, isLastOutgoing }) {
  const mine = message.senderKey === state.me.key;
  const row = makeElement(
    "div",
    `message-row ${mine ? "sent" : "received"}${groupStart ? " group-start" : ""}${
      groupEnd ? " group-end" : ""
    }${state.animateIds.has(message.id) ? " animate-in" : ""}`,
  );
  row.dataset.messageId = message.id;

  const stack = makeElement("div", "bubble-stack");
  const bubble = makeElement("div", "bubble");
  bubble.dir = "auto";
  const senderLabel = mine ? "You" : message.senderName || state.other.name;
  const fullTimeLabel = formatSeparator(message.createdAt, new Date());
  bubble.title = `${senderLabel} · ${fullTimeLabel}`;
  const quote = makeReplyQuote(message);
  if (quote) bubble.append(quote);
  const replyDescription = message.replyTo
    ? `Replying to ${
        message.replyTo.senderKey === state.me?.key
          ? "yourself"
          : message.replyTo.senderName || state.other.name
      }: ${message.replyTo.preview || "message"}. `
    : "";
  if (message.media) {
    bubble.classList.add(
      "has-media",
      message.media.kind === "image" ? "has-image" : "has-voice",
    );
    bubble.append(makeMediaFrame(message));
    if (message.text) {
      const caption = makeElement("div", "media-caption", message.text);
      caption.dir = "auto";
      bubble.append(caption);
    }
    const description =
      message.media.kind === "image" ? "Photo" : "Voice note";
    bubble.setAttribute(
      "aria-label",
      `${senderLabel}, ${fullTimeLabel}: ${replyDescription}${description}${
        message.text ? `, ${message.text}` : ""
      }`,
    );
  } else if (message.replyTo) {
    const body = makeElement("div", "bubble-text", message.text);
    body.dir = "auto";
    bubble.append(body);
    bubble.setAttribute(
      "aria-label",
      `${senderLabel}, ${fullTimeLabel}: ${replyDescription}${message.text}`,
    );
  } else {
    bubble.textContent = message.text;
    bubble.setAttribute("aria-label", `${senderLabel}, ${fullTimeLabel}: ${message.text}`);
  }
  stack.append(bubble);

  const reactions = makeReactionBar(message);
  if (reactions) stack.append(reactions);

  const receipt = makeReceipt(message, isLastOutgoing);
  if (receipt) stack.append(receipt);

  const interactive = !message.pending && !message.failed;
  const reactTrigger = interactive ? makeReactTrigger(message) : null;
  const replyTrigger = interactive ? makeReplyTrigger(message) : null;
  const actions = makeElement("div", "message-actions");
  if (mine) {
    if (replyTrigger) actions.append(replyTrigger);
    if (reactTrigger) actions.append(reactTrigger);
  } else {
    if (reactTrigger) actions.append(reactTrigger);
    if (replyTrigger) actions.append(replyTrigger);
  }
  const hasActions = actions.childElementCount > 0;

  if (mine) {
    if (hasActions) row.append(actions);
    row.append(stack);
  } else {
    row.append(stack);
    if (hasActions) row.append(actions);
  }
  return row;
}

function renderMessages({ forceBottom = false, behavior = "smooth" } = {}) {
  if (!state.me) return;

  const previousTop = dom.thread.scrollTop;
  const stick = forceBottom || isNearBottom(100);

  const realMessages = Array.from(state.messages.values());
  const extraMessages = [...state.pending.values(), ...state.failed.values()].filter(
    (message) => !state.messages.has(message.id),
  );
  const allMessages = [...realMessages, ...extraMessages].sort(
    (a, b) => a.createdAtMs - b.createdAtMs,
  );

  dom.chatLoading.hidden = state.messagesLoaded || Boolean(state.syncError);
  dom.emptyState.hidden = !(
    state.messagesLoaded &&
    !state.syncError &&
    allMessages.length === 0
  );

  let lastOutgoingId = null;
  for (let index = allMessages.length - 1; index >= 0; index -= 1) {
    const candidate = allMessages[index];
    if (
      candidate.senderKey === state.me.key &&
      !candidate.pending &&
      !candidate.failed
    ) {
      lastOutgoingId = candidate.id;
      break;
    }
  }

  const fragment = document.createDocumentFragment();
  let previous = null;
  for (let index = 0; index < allMessages.length; index += 1) {
    const message = allMessages[index];
    const next = allMessages[index + 1] ?? null;
    const date = message.createdAt;
    const previousDate = previous?.createdAt ?? null;
    const nextDate = next?.createdAt ?? null;

    const gapPrevious = previousDate
      ? (date.getTime() - previousDate.getTime()) / 60_000
      : Infinity;
    const gapNext = nextDate ? (nextDate.getTime() - date.getTime()) / 60_000 : Infinity;
    const dayChanged = previousDate ? !isSameDay(date, previousDate) : true;
    const separatorBefore =
      !previous || dayChanged || gapPrevious > SEPARATOR_GAP_MINUTES;
    const nextDayChanged = nextDate ? !isSameDay(nextDate, date) : true;
    const nextSeparator = !next || nextDayChanged || gapNext > SEPARATOR_GAP_MINUTES;

    if (separatorBefore) fragment.append(makeSeparator(date));

    const groupStart =
      !previous ||
      previous.senderKey !== message.senderKey ||
      separatorBefore ||
      gapPrevious > GROUP_GAP_MINUTES;
    const groupEnd =
      !next ||
      next.senderKey !== message.senderKey ||
      nextSeparator ||
      gapNext > GROUP_GAP_MINUTES;

    fragment.append(
      makeMessageRow(message, {
        groupStart,
        groupEnd,
        isLastOutgoing: message.id === lastOutgoingId,
      }),
    );
    previous = message;
  }

  const playingVoice = captureVoicePlayback();
  dom.messageList.replaceChildren(fragment);
  state.animateIds.clear();
  hydrateMediaElements();
  restoreVoicePlayback(playingVoice);

  if (stick) {
    scrollToBottom(behavior, true);
  } else {
    dom.thread.scrollTop = previousTop;
    state.atBottom = isNearBottom(100);
    updateJumpButton();
  }

  if (!dom.reactionPicker.hidden && state.pickerMessageId) {
    const row = findRowElement(state.pickerMessageId);
    const newTrigger = row?.querySelector(".react-trigger");
    const newAnchor = row?.querySelector(".bubble");
    if (newTrigger && newAnchor) {
      state.pickerTrigger = newTrigger;
      state.pickerAnchor = newAnchor;
      positionReactionPicker();
    } else {
      closeReactionPicker();
    }
  }

  if (state.returnFocusMessageId) {
    const focusMessageId = state.returnFocusMessageId;
    state.returnFocusMessageId = null;
    // A dialog owns focus while it is open; don't pull focus back into the
    // timeline behind it when a reaction snapshot re-renders the rows.
    if (dom.lightbox.hidden && dom.appPanel.hidden) {
      const row = findRowElement(focusMessageId);
      const trigger = row?.querySelector(".react-trigger");
      if (trigger) {
        requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
      }
    }
  }

  // If a snapshot re-rendered the timeline while a dialog was open, keep focus
  // inside that dialog instead of letting it fall back to <body>.
  if (!dom.lightbox.hidden && !dom.lightbox.contains(document.activeElement)) {
    requestAnimationFrame(() => {
      if (!dom.lightbox.hidden && !dom.lightbox.contains(document.activeElement)) {
        dom.lightboxClose?.focus({ preventScroll: true });
      }
    });
  } else if (!dom.appPanel.hidden && !dom.appPanel.contains(document.activeElement)) {
    requestAnimationFrame(() => {
      if (!dom.appPanel.hidden && !dom.appPanel.contains(document.activeElement)) {
        dom.appPanelClose?.focus({ preventScroll: true });
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Reaction picker
// ---------------------------------------------------------------------------

function findRealMessage(messageId) {
  return state.messages.get(messageId) ?? null;
}

function positionReactionPicker() {
  if (dom.reactionPicker.hidden || !state.pickerAnchor) return;
  const picker = dom.reactionPicker;
  const anchor = state.pickerAnchor;
  const rect = anchor.getBoundingClientRect();
  const viewport = window.visualViewport;
  const viewTop = viewport?.offsetTop ?? 0;
  const viewHeight = viewport?.height ?? window.innerHeight;
  const viewBottom = viewTop + viewHeight;
  const pad = 8;
  const width = picker.offsetWidth;
  const height = picker.offsetHeight;

  let left = rect.left + rect.width / 2 - width / 2;
  left = Math.max(pad, Math.min(left, window.innerWidth - width - pad));

  let top = rect.top - height - 12;
  if (top < viewTop + pad) top = rect.bottom + 12;
  top = Math.max(viewTop + pad, Math.min(top, viewBottom - height - pad));

  picker.style.left = `${Math.round(left)}px`;
  picker.style.top = `${Math.round(top)}px`;
}

function openReactionPicker(messageId, trigger) {
  const message = findRealMessage(messageId);
  if (!message || !state.me) return;
  closeReactionPicker();

  const picker = dom.reactionPicker;
  picker.replaceChildren();
  const mine = message.reactions?.[state.me.key] ?? "";
  picker.setAttribute(
    "aria-label",
    `React to ${message.senderKey === state.me.key ? "your" : `${state.other.name}’s`} message`,
  );

  for (const option of EMOJI_OPTIONS) {
    const button = makeElement("button", `reaction-option${mine === option.emoji ? " is-selected" : ""}`, option.emoji);
    button.type = "button";
    button.dataset.emoji = option.emoji;
    const selected = mine === option.emoji;
    button.setAttribute("aria-label", `${selected ? "Remove" : "Add"} ${option.label} reaction`);
    button.setAttribute("aria-pressed", selected ? "true" : "false");
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      chooseReaction(messageId, option.emoji);
    });
    picker.append(button);
  }

  state.pickerMessageId = messageId;
  state.pickerTrigger = trigger ?? null;
  state.pickerAnchor = trigger?.closest(".message-row")?.querySelector(".bubble") ?? null;
  if (!state.pickerAnchor) {
    state.pickerMessageId = null;
    state.pickerTrigger = null;
    return;
  }

  picker.hidden = false;
  positionReactionPicker();
  const initial =
    picker.querySelector(".reaction-option.is-selected") ??
    picker.querySelector(".reaction-option");
  requestAnimationFrame(() => initial?.focus({ preventScroll: true }));
}

function closeReactionPicker({ restoreFocus = false } = {}) {
  const trigger = state.pickerTrigger;
  const wasOpen = !dom.reactionPicker.hidden;
  dom.reactionPicker.hidden = true;
  dom.reactionPicker.replaceChildren();
  dom.reactionPicker.style.left = "";
  dom.reactionPicker.style.top = "";
  state.pickerMessageId = null;
  state.pickerTrigger = null;
  state.pickerAnchor = null;
  if (wasOpen && restoreFocus && trigger?.isConnected) {
    trigger.focus({ preventScroll: true });
  }
}

async function chooseReaction(messageId, emoji) {
  const message = findRealMessage(messageId);
  if (!message || !state.me) {
    closeReactionPicker();
    return;
  }
  const current = message.reactions?.[state.me.key] ?? "";
  const next = current === emoji ? "" : emoji;
  closeReactionPicker();
  state.returnFocusMessageId = messageId;
  try {
    await state.backend.setReaction(messageId, next);
  } catch (error) {
    console.error("[ReaperChat] Reaction failed:", error?.code || error?.message || error);
    if (state.returnFocusMessageId === messageId) {
      state.returnFocusMessageId = null;
      const row = findRowElement(messageId);
      row?.querySelector(".react-trigger")?.focus({ preventScroll: true });
    }
    showToast("Couldn’t save that reaction. Try again.", "error");
  }
}

function handlePickerKeydown(event) {
  if (dom.reactionPicker.hidden) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeReactionPicker({ restoreFocus: true });
    return;
  }
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const options = Array.from(dom.reactionPicker.querySelectorAll(".reaction-option"));
  if (options.length === 0) return;
  const activeIndex = options.indexOf(document.activeElement);
  let nextIndex = activeIndex < 0 ? 0 : activeIndex;
  if (event.key === "ArrowRight") nextIndex = (nextIndex + 1) % options.length;
  if (event.key === "ArrowLeft") nextIndex = (nextIndex - 1 + options.length) % options.length;
  if (event.key === "Home") nextIndex = 0;
  if (event.key === "End") nextIndex = options.length - 1;
  event.preventDefault();
  options[nextIndex].focus({ preventScroll: true });
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

function showToast(message, tone = "info") {
  const toast = makeElement("div", `toast${tone === "error" ? " is-error" : ""}`, message);
  dom.toastRegion.append(toast);
  while (dom.toastRegion.children.length > 2) {
    dom.toastRegion.firstElementChild?.remove();
  }
  const remove = () => {
    if (!toast.isConnected) return;
    toast.classList.add("is-leaving");
    window.setTimeout(() => toast.remove(), 260);
  };
  window.setTimeout(remove, 3200);
}

function clearToasts() {
  dom.toastRegion.replaceChildren();
}

// ---------------------------------------------------------------------------
// Install panel, notifications and photo lightbox
// ---------------------------------------------------------------------------

function notificationSummary(message, max = 160) {
  if (!message) return "New message";
  const text = String(message.text || "").replace(/\s+/g, " ").trim();
  if (message.media) {
    const base = message.media.kind === "image" ? "Photo" : "Voice note";
    return text ? `${base}: ${truncate(text, max)}` : base;
  }
  return truncate(text || "New message", max);
}

function notificationsActive() {
  return (
    state.notificationsWanted &&
    "Notification" in window &&
    Notification.permission === "granted"
  );
}

function maybeNotifyIncoming(count, message) {
  if (!state.me || !message || !notificationsActive()) return;
  if (document.visibilityState !== "hidden" && document.hasFocus()) return;
  const sender = message.senderName || state.other.name;
  const title =
    count > 1
      ? `${count} new messages from ${state.other.name}`
      : `${sender} sent you a message`;
  const body =
    count > 1
      ? `Latest: ${notificationSummary(message, 140)}`
      : notificationSummary(message, 140);
  void showSystemNotification(title, {
    body,
    tag: "reaperchat-message",
    renotify: true,
    data: { url: new URL("./", window.location.href).href },
  });
}

function systemNotificationPayload(options = {}) {
  const iconUrl = new URL("./assets/icon-192.png", window.location.href).href;
  const payload = {
    icon: iconUrl,
    badge: iconUrl,
    ...options,
  };
  const target =
    typeof options.data?.url === "string" && options.data.url
      ? options.data.url
      : new URL("./", window.location.href).href;
  payload.data = { ...(options.data || {}), url: target };
  return payload;
}

async function showSystemNotification(title, options = {}) {
  const payload = systemNotificationPayload(options);
  if ("serviceWorker" in navigator) {
    try {
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((resolve) => window.setTimeout(() => resolve(null), 1800)),
      ]);
      if (registration?.showNotification) {
        await registration.showNotification(title, payload);
        return true;
      }
    } catch (error) {
      console.warn(
        "[ReaperChat] Service-worker notification failed:",
        error?.name || error?.message || error,
      );
    }
  }
  try {
    const notification = new Notification(title, payload);
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
    return true;
  } catch (error) {
    console.warn("[ReaperChat] Notification unavailable:", error?.name || error?.message || error);
    return false;
  }
}

function isStandaloneDisplay() {
  return (
    Boolean(window.matchMedia?.("(display-mode: standalone)")?.matches) ||
    window.navigator.standalone === true
  );
}

function isIOSDevice() {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent || "") ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function updateInstallUI() {
  if (!dom.installStatus || !dom.installButton) return;
  if (isStandaloneDisplay()) {
    dom.installStatus.textContent =
      "Reaper Chat is installed on this device. Open it from your home screen or app list.";
    dom.installButton.hidden = true;
    return;
  }
  if (state.installPrompt) {
    dom.installStatus.textContent =
      "Install Reaper Chat for a full-screen app icon and faster access.";
    dom.installButton.textContent = "Install app";
    dom.installButton.hidden = false;
    return;
  }
  dom.installButton.hidden = true;
  if (isIOSDevice()) {
    dom.installStatus.textContent =
      "On iPhone or iPad: open this page in Safari, tap Share, then choose Add to Home Screen.";
  } else {
    dom.installStatus.textContent =
      "Open your browser menu and choose Install app or Add to Home screen. Chrome and Edge also show an install icon in the address bar.";
  }
}

function updateNotificationUI() {
  if (!dom.notificationStatus || !dom.notificationToggle) return;
  const toggle = dom.notificationToggle;
  const test = dom.testNotificationButton;
  const ios = isIOSDevice();
  const standalone = isStandaloneDisplay();
  dom.notificationNote.textContent =
    "Notifications are generated while Reaper Chat is open or active in the background. Alerts while the app is completely closed need a push service, which is not set up yet. On iPhone and iPad, notifications work after installing the app to the Home Screen on iOS 16.4 or later.";

  if (!("Notification" in window)) {
    dom.notificationStatus.textContent = ios
      ? "On iPhone or iPad, notifications work after adding Reaper Chat to your Home Screen (iOS 16.4 or later) and opening the installed app."
      : "This browser doesn’t support notifications here. Try Chrome, Edge, Safari or the installed app.";
    toggle.hidden = true;
    test.hidden = true;
    updateAppButtonDot();
    return;
  }
  if (ios && !standalone) {
    dom.notificationStatus.textContent =
      "First add Reaper Chat to your Home Screen (Share → Add to Home Screen), open the installed app, then turn notifications on here (iOS 16.4 or later).";
    toggle.hidden = true;
    test.hidden = true;
    updateAppButtonDot();
    return;
  }

  const permission = Notification.permission;
  toggle.hidden = false;
  toggle.disabled = false;
  if (permission === "denied") {
    dom.notificationStatus.textContent =
      "Notifications are blocked for this site. Open your browser’s site settings (the lock or tune icon in the address bar), allow notifications, then come back.";
    toggle.hidden = true;
    test.hidden = true;
  } else if (permission === "granted" && state.notificationsWanted) {
    dom.notificationStatus.textContent =
      "On — new messages alert you while Reaper Chat is open or active in the background.";
    toggle.textContent = "Turn off";
    toggle.setAttribute("aria-pressed", "true");
    test.hidden = false;
  } else if (permission === "granted") {
    dom.notificationStatus.textContent =
      "Off. Turn notifications back on whenever you like.";
    toggle.textContent = "Turn on notifications";
    toggle.setAttribute("aria-pressed", "false");
    test.hidden = true;
  } else {
    dom.notificationStatus.textContent =
      "Get an alert when a new message arrives while Reaper Chat is open or active in the background.";
    toggle.textContent = "Enable notifications";
    toggle.setAttribute("aria-pressed", "false");
    test.hidden = true;
  }
  updateAppButtonDot();
}

function updateAppPanel() {
  if (!dom.appPanel) return;
  updateInstallUI();
  updateNotificationUI();
  updateAppButtonDot();
}

function updateAppButtonDot() {
  if (!dom.appButtonDot) return;
  const granted = "Notification" in window && Notification.permission === "granted";
  const show = Boolean(state.me) && !state.appPanelSeen && !(state.notificationsWanted && granted);
  dom.appButtonDot.hidden = !show;
}

function openAppPanel() {
  if (!state.me || !dom.appPanel) return;
  state.appPanelReturnFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  closeReactionPicker();
  dom.appPanel.hidden = false;
  state.appPanelSeen = true;
  persistPanelSeen();
  updateAppPanel();
  requestAnimationFrame(() => dom.appPanelClose?.focus({ preventScroll: true }));
}

function closeAppPanel({ restoreFocus = true } = {}) {
  if (!dom.appPanel) return;
  const wasOpen = !dom.appPanel.hidden;
  dom.appPanel.hidden = true;
  const target = state.appPanelReturnFocus;
  state.appPanelReturnFocus = null;
  if (wasOpen && restoreFocus && target?.isConnected) {
    requestAnimationFrame(() => target.focus({ preventScroll: true }));
  }
}

async function handleNotificationToggle() {
  if (!("Notification" in window)) return;
  const button = dom.notificationToggle;
  if (Notification.permission === "denied") {
    updateNotificationUI();
    return;
  }
  if (Notification.permission === "default") {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const permission = await Notification.requestPermission();
      if (permission === "granted") {
        state.notificationsWanted = true;
        persistNotificationsWanted(true);
        const shown = await showSystemNotification(
          "Reaper Chat notifications are on",
          {
            body: "You’ll get an alert when a new message arrives while the app is open or active in the background.",
            tag: "reaperchat-welcome",
          },
        );
        if (!shown) {
          showToast("Notifications are enabled, but your device didn’t display the confirmation.");
        }
      } else if (permission === "denied") {
        showToast(
          "Notifications are blocked. Allow them in your browser’s site settings.",
          "error",
        );
      }
    } catch (_error) {
      showToast(
        "Couldn’t request notification permission. Try again from the installed app.",
        "error",
      );
    } finally {
      button.disabled = false;
    }
  } else if (Notification.permission === "granted") {
    state.notificationsWanted = !state.notificationsWanted;
    persistNotificationsWanted(state.notificationsWanted);
    showToast(
      state.notificationsWanted
        ? "Notifications turned on."
        : "Notifications turned off on this device.",
    );
  }
  updateNotificationUI();
  updateAppButtonDot();
}

async function handleTestNotification() {
  if (!("Notification" in window) || Notification.permission !== "granted") {
    updateNotificationUI();
    return;
  }
  const ok = await showSystemNotification("Reaper Chat test notification", {
    body: `Hi ${state.me?.name || "there"} — notifications are working on this device.`,
    tag: "reaperchat-test",
  });
  showToast(
    ok ? "Test notification sent." : "Couldn’t show a notification on this device.",
    ok ? "info" : "error",
  );
}

function handleBeforeInstallPrompt(event) {
  event.preventDefault();
  state.installPrompt = event;
  updateInstallUI();
}

function handleAppInstalled() {
  state.installPrompt = null;
  updateInstallUI();
  showToast("Reaper Chat was installed on this device.");
}

async function handleInstallClick() {
  const prompt = state.installPrompt;
  if (!prompt) return;
  dom.installButton.disabled = true;
  try {
    const result = prompt.prompt();
    let outcome = "unknown";
    if (prompt.userChoice?.then) {
      outcome = (await prompt.userChoice)?.outcome ?? "unknown";
    } else if (result?.then) {
      outcome = (await result)?.outcome ?? "unknown";
    }
    if (outcome === "accepted") {
      showToast("Installing Reaper Chat…");
    }
    state.installPrompt = null;
  } catch (_error) {
    state.installPrompt = null;
    showToast(
      "Couldn’t open the install prompt. Use your browser menu to install Reaper Chat.",
      "error",
    );
  } finally {
    dom.installButton.disabled = false;
    updateInstallUI();
  }
}

function lightboxStamp(date) {
  const value = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const pad = (part) => String(part).padStart(2, "0");
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}-${pad(
    value.getHours(),
  )}-${pad(value.getMinutes())}`;
}

function openLightbox(messageId) {
  const message = findDisplayedMessage(messageId);
  const media = message?.media;
  if (!message || !media || media.kind !== "image") return;
  const entry = state.mediaCache.get(media.id);
  if (!entry || entry.status !== "ready" || !entry.url) return;
  state.lightboxReturnFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  state.lightboxMessageId = messageId;
  closeReactionPicker();
  dom.lightboxImage.src = entry.url;
  dom.lightboxImage.alt = message.text ? `Photo: ${message.text}` : "Shared photo";
  const sender =
    message.senderKey === state.me?.key
      ? "you"
      : message.senderName || state.other?.name || "your contact";
  dom.lightboxCaption.textContent = message.text || `Sent by ${sender}`;
  const extension =
    media.mime === "image/png" ? "png" : media.mime === "image/webp" ? "webp" : "jpg";
  dom.lightboxDownload.href = entry.url;
  dom.lightboxDownload.download = `reaper-chat-photo-${lightboxStamp(message.createdAt)}.${extension}`;
  dom.lightbox.hidden = false;
  requestAnimationFrame(() => dom.lightboxClose?.focus({ preventScroll: true }));
}

function closeLightbox({ restoreFocus = true } = {}) {
  if (!dom.lightbox || dom.lightbox.hidden) return;
  dom.lightbox.hidden = true;
  dom.lightboxImage.removeAttribute("src");
  dom.lightboxImage.alt = "";
  dom.lightboxCaption.textContent = "";
  dom.lightboxDownload.removeAttribute("href");
  dom.lightboxDownload.removeAttribute("download");
  const target = state.lightboxReturnFocus;
  const messageId = state.lightboxMessageId;
  state.lightboxReturnFocus = null;
  state.lightboxMessageId = null;
  if (restoreFocus) {
    const resolved = target?.isConnected
      ? target
      : messageId
        ? findRowElement(messageId)?.querySelector(".media-image-button")
        : null;
    if (resolved) {
      requestAnimationFrame(() => resolved.focus({ preventScroll: true }));
    }
  }
}

function handleModalTab(event, container) {
  if (event.key !== "Tab") return;
  const focusable = Array.from(
    container.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => !element.hidden && element.getClientRects().length > 0);
  if (focusable.length === 0) {
    event.preventDefault();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (event.shiftKey) {
    if (active === first || !container.contains(active)) {
      event.preventDefault();
      last.focus();
    }
  } else if (active === last || !container.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}

// ---------------------------------------------------------------------------
// Event binding
// ---------------------------------------------------------------------------

function bindEvents() {
  dom.themeButtons.forEach((button) => {
    button.addEventListener("click", cycleTheme);
  });

  dom.loginForm.addEventListener("submit", handleLoginSubmit);
  dom.nameInput.addEventListener("input", handleNameInput);
  dom.passwordInput.addEventListener("input", handlePasswordInput);
  dom.passwordInput.addEventListener("keydown", updateCapsHint);
  dom.passwordInput.addEventListener("keyup", updateCapsHint);
  dom.passwordInput.addEventListener("blur", () => {
    dom.capsHint.hidden = true;
  });
  dom.togglePassword.addEventListener("click", togglePasswordVisibility);
  dom.previewButton.addEventListener("click", () => {
    const url = new URL(window.location.href);
    url.searchParams.set("preview", "1");
    window.location.assign(url.toString());
  });

  dom.lockButton.addEventListener("click", () => {
    void lockChat();
  });

  dom.appButton.addEventListener("click", openAppPanel);
  dom.appPanelClose.addEventListener("click", () => closeAppPanel());
  dom.sheetBackdrops.forEach((backdrop) => {
    backdrop.addEventListener("click", () => closeAppPanel());
  });
  dom.installButton.addEventListener("click", () => {
    void handleInstallClick();
  });
  dom.notificationToggle.addEventListener("click", () => {
    void handleNotificationToggle();
  });
  dom.testNotificationButton.addEventListener("click", () => {
    void handleTestNotification();
  });
  dom.lightboxClose.addEventListener("click", () => closeLightbox());
  dom.lightboxBackdrops.forEach((backdrop) => {
    backdrop.addEventListener("click", () => closeLightbox());
  });

  dom.imageButton.addEventListener("click", handleImageButtonClick);
  dom.voiceButton.addEventListener("click", handleVoiceButtonClick);
  dom.imageInput.addEventListener("change", (event) => {
    void handleImageSelection(event);
  });
  dom.attachmentRemove.addEventListener("click", () => {
    clearAttachment();
    if (finePointerQuery.matches) dom.composerInput.focus({ preventScroll: true });
  });
  dom.replyPreviewCancel?.addEventListener("click", () => {
    clearReply();
    if (finePointerQuery.matches) dom.composerInput.focus({ preventScroll: true });
  });
  dom.cancelRecording.addEventListener("click", cancelVoiceRecording);
  dom.finishRecording.addEventListener("click", finishVoiceRecording);

  dom.composerForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessageFromComposer();
  });
  dom.composerInput.addEventListener("input", handleComposerInput);
  dom.composerInput.addEventListener("keydown", handleComposerKeydown);
  dom.composerInput.addEventListener("focus", handleComposerFocus);
  dom.composerInput.addEventListener("blur", () => {
    if (state.me) stopTyping();
  });

  // Swipe-to-reply uses pointer events so it works with touch, pen and a mouse
  // drag. A capture-phase click guard swallows the synthetic click on a photo
  // button or voice bar when a drag ends on it.
  dom.messageList.addEventListener("click", handleSwipeClickCapture, true);
  dom.messageList.addEventListener("pointerdown", handleMessagePointerDown);
  window.addEventListener("pointermove", handleMessagePointerMove, { passive: false });
  window.addEventListener("pointerup", handleMessagePointerUp);
  window.addEventListener("pointercancel", handleMessagePointerCancel);

  dom.messageList.addEventListener("click", (event) => {
    const actionElement = event.target.closest?.("[data-action]");
    if (!actionElement) return;
    const row = actionElement.closest(".message-row");
    const messageId = row?.dataset.messageId;
    if (!messageId) return;
    if (actionElement.dataset.action === "reply") {
      startReply(messageId);
    } else if (actionElement.dataset.action === "reply-jump") {
      jumpToMessage(actionElement.dataset.replyId ?? "");
    } else if (actionElement.dataset.action === "react") {
      openReactionPicker(messageId, actionElement);
    } else if (actionElement.dataset.action === "chip") {
      chooseReaction(messageId, actionElement.dataset.emoji ?? "");
    } else if (actionElement.dataset.action === "retry") {
      retryFailedMessage(messageId);
    } else if (actionElement.dataset.action === "media-image") {
      openLightbox(messageId);
    } else if (actionElement.dataset.action === "media-retry") {
      retryMediaLoad(messageId);
    }
  });

  // Double-click / double-tap a bubble to open the same reaction picker.
  dom.messageList.addEventListener("dblclick", (event) => {
    if (event.target.closest?.(".reply-quote")) return;
    const bubble = event.target.closest?.(".bubble");
    if (!bubble) return;
    const row = bubble.closest(".message-row");
    const messageId = row?.dataset.messageId;
    if (!messageId || !findRealMessage(messageId)) return;
    openReactionPicker(messageId, row.querySelector(".react-trigger"));
  });

  // Avoid leaving a word selected as a side effect of double-clicking to react.
  dom.messageList.addEventListener("mousedown", (event) => {
    if (event.detail > 1 && event.target.closest?.(".bubble")) {
      event.preventDefault();
    }
  });

  dom.thread.addEventListener("scroll", handleThreadScroll, { passive: true });
  dom.jumpLatest.addEventListener("click", handleJumpLatest);

  document.addEventListener("pointerdown", (event) => {
    if (dom.reactionPicker.hidden) return;
    const target = event.target;
    if (dom.reactionPicker.contains(target)) return;
    if (target.closest?.(".react-trigger")) return;
    closeReactionPicker();
  });

  document.addEventListener("keydown", (event) => {
    handlePickerKeydown(event);
    if (event.defaultPrevented) return;
    if (event.key === "Escape") {
      if (dom.lightbox && !dom.lightbox.hidden) {
        event.preventDefault();
        closeLightbox();
        return;
      }
      if (dom.appPanel && !dom.appPanel.hidden) {
        event.preventDefault();
        closeAppPanel();
        return;
      }
      if (state.replyTo && document.activeElement === dom.composerInput) {
        event.preventDefault();
        clearReply();
        return;
      }
    }
    if (dom.lightbox && !dom.lightbox.hidden) handleModalTab(event, dom.lightbox);
    else if (dom.appPanel && !dom.appPanel.hidden) handleModalTab(event, dom.appPanel);
    if (
      state.me &&
      event.key.toLowerCase() === "l" &&
      (event.metaKey || event.ctrlKey) &&
      event.shiftKey
    ) {
      event.preventDefault();
      void lockChat();
    }
  });

  window.addEventListener("resize", syncViewportHeight);
  window.visualViewport?.addEventListener("resize", syncViewportHeight);
  window.visualViewport?.addEventListener("scroll", syncViewportHeight);

  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener("pagehide", () => {
    if (!state.me) return;
    state.typing = false;
    if (state.typingStopTimer) clearTimeout(state.typingStopTimer);
    void state.backend.updatePresence({ active: false, isTyping: false }).catch(() => {});
  });
  window.addEventListener("online", handleOnline);
  window.addEventListener("offline", handleOffline);
  window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
  window.addEventListener("appinstalled", handleAppInstalled);
  window.addEventListener("focus", () => {
    if (state.me && !document.hidden) {
      state.unreadWhileHidden = 0;
      updateDocumentTitle();
      void state.backend.pollNow?.();
      markReadIfNeeded();
    }
  });

  darkSchemeQuery.addEventListener("change", () => {
    if (state.themeMode === "system") updateThemeUI();
  });
  finePointerQuery.addEventListener("change", updateComposerKeyboardHints);
  window.addEventListener("storage", (event) => {
    if (event.key === THEME_KEY) {
      state.themeMode = storedThemeMode();
      updateThemeUI();
    } else if (event.key === NOTIFICATIONS_KEY) {
      state.notificationsWanted = storedNotificationsWanted();
      updateNotificationUI();
      updateAppButtonDot();
    } else if (event.key === APP_PANEL_SEEN_KEY) {
      state.appPanelSeen = storedPanelSeen();
      updateAppButtonDot();
    }
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (window.location.protocol !== "https:" && !isLocalHost) return;
  window.setTimeout(() => {
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch((error) => {
      console.warn("[ReaperChat] Offline shell unavailable:", error?.message || error);
    });
  }, 600);
}

async function finishBoot() {
  if (!state.backend) {
    showAuthScreen();
    return;
  }
  let restored = null;
  try {
    restored = await state.backend.waitForAuth();
  } catch (error) {
    console.error("[ReaperChat] Session restore failed:", error?.code || error?.message || error);
    showAuthScreen({
      message: "Couldn’t restore your previous session. Sign in again to continue.",
    });
    return;
  }
  if (restored) await enterChat(restored);
  else showAuthScreen();
}

function repairStaleShell() {
  const shellBuild =
    document
      .querySelector('meta[name="reaper-chat-build"]')
      ?.getAttribute("content") || "";
  if (shellBuild === APP_BUILD) {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get("v") === APP_BUILD) {
        url.searchParams.delete("v");
        window.history.replaceState(null, "", url.toString());
      }
    } catch (_error) {
      /* History replacement is cosmetic. */
    }
    return false;
  }
  let attempted = "";
  try {
    attempted = sessionStorage.getItem(SHELL_RELOAD_KEY) || "";
  } catch (_error) {
    /* Storage can be blocked; the guards below still keep boot working. */
  }
  if (attempted === APP_BUILD) {
    console.warn(
      "[ReaperChat] Shell and script versions still differ after one refresh; continuing with the features this shell supports.",
      shellBuild || "unknown",
      APP_BUILD,
    );
    return false;
  }
  try {
    sessionStorage.setItem(SHELL_RELOAD_KEY, APP_BUILD);
  } catch (_error) {
    /* If storage fails, the URL cache-buster below still gets a fresh shell. */
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("v", APP_BUILD);
    window.location.replace(url.toString());
    return true;
  } catch (_error) {
    console.warn("[ReaperChat] Couldn’t refresh the app shell automatically.");
    return false;
  }
}

async function boot() {
  if (repairStaleShell()) return;
  cacheDom();
  fillIconSlots();
  state.themeMode = storedThemeMode();
  state.notificationsWanted = storedNotificationsWanted();
  state.appPanelSeen = storedPanelSeen();
  updateThemeUI();
  updateComposerKeyboardHints();
  updateAppPanel();
  bindEvents();
  syncViewportHeight();

  if (requestedPreview) {
    state.mode = "preview";
    state.backend = createPreviewBackend();
    await finishBoot();
  } else if (isFirebaseConfigured(firebaseConfig)) {
    state.mode = "firebase";
    try {
      const { createFirebaseBackend } = await import(
        `./js/backend-firebase.js?v=${encodeURIComponent(APP_BUILD)}`
      );
      state.backend = createFirebaseBackend(firebaseConfig, CHAT_SETTINGS, {
        onSessionLost: handleSessionLost,
      });
      await finishBoot();
    } catch (error) {
      console.error("[ReaperChat] Firebase initialization failed:", error?.code || error?.message || error);
      state.mode = "unconfigured";
      state.initError = error;
      state.backend = null;
      showAuthScreen();
    }
  } else {
    state.mode = "unconfigured";
    showAuthScreen();
  }

  registerServiceWorker();
}

void boot();
