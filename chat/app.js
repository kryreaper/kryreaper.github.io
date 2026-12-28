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
  isSameDay,
} from "./js/format.js";
import { icon, fillIconSlots } from "./js/icons.js";

const THEME_KEY = "reaperchat.theme";
const THEME_MODES = ["system", "light", "dark"];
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
  ];
  ids.forEach((id) => {
    dom[id] = $(id);
  });
  dom.themeButtons = Array.from(document.querySelectorAll("[data-theme-toggle]"));
  dom.themeColorMeta = document.querySelector('meta[name="theme-color"]');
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
  updateComposerUI();
  updateComposerKeyboardHints();
  updateDocumentTitle();
  updateHeaderStatus();
  updateConnectionBanner();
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
  const text = `New message from ${message.senderName || state.other.name}: ${truncate(message.text, 160)}`;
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
    message = "That message couldn’t be sent. Keep it between 1 and 4000 characters.";
  }
  showToast(message, "error");
}

// ---------------------------------------------------------------------------
// Composer and sending
// ---------------------------------------------------------------------------

function updateComposerUI() {
  const value = dom.composerInput.value;
  const hasText = value.trim().length > 0;
  dom.sendButton.disabled = !state.me || !hasText;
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
  const text = dom.composerInput.value.replace(/\r\n/g, "\n").trim();
  if (!text) return;
  if (text.length > MAX_MESSAGE_LENGTH) {
    showToast("Messages can be at most 4000 characters.", "error");
    return;
  }

  const id = makeId();
  const now = Date.now();
  const localMessage = {
    id,
    senderKey: state.me.key,
    senderName: state.me.name,
    text,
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
    request = state.backend.sendMessage({ id, text });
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
  const retry = {
    ...failed,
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
    receipt.textContent = "Sending…";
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

function makeSeparator(date) {
  const separator = makeElement("div", "time-separator");
  separator.setAttribute("role", "separator");
  separator.append(makeElement("span", "", formatSeparator(date, new Date())));
  return separator;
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
  bubble.textContent = message.text;
  bubble.dir = "auto";
  const senderLabel = mine ? "You" : message.senderName || state.other.name;
  const fullTimeLabel = formatSeparator(message.createdAt, new Date());
  bubble.title = `${senderLabel} · ${fullTimeLabel}`;
  bubble.setAttribute("aria-label", `${senderLabel}, ${fullTimeLabel}: ${message.text}`);
  stack.append(bubble);

  const reactions = makeReactionBar(message);
  if (reactions) stack.append(reactions);

  const receipt = makeReceipt(message, isLastOutgoing);
  if (receipt) stack.append(receipt);

  const interactive = !message.pending && !message.failed;
  const trigger = interactive ? makeReactTrigger(message) : null;

  if (mine) {
    if (trigger) row.append(trigger);
    row.append(stack);
  } else {
    row.append(stack);
    if (trigger) row.append(trigger);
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

  dom.messageList.replaceChildren(fragment);
  state.animateIds.clear();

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
    const row = findRowElement(state.returnFocusMessageId);
    const trigger = row?.querySelector(".react-trigger");
    state.returnFocusMessageId = null;
    if (trigger) {
      requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
    }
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

  dom.messageList.addEventListener("click", (event) => {
    const actionElement = event.target.closest?.("[data-action]");
    if (!actionElement) return;
    const row = actionElement.closest(".message-row");
    const messageId = row?.dataset.messageId;
    if (!messageId) return;
    if (actionElement.dataset.action === "react") {
      openReactionPicker(messageId, actionElement);
    } else if (actionElement.dataset.action === "chip") {
      chooseReaction(messageId, actionElement.dataset.emoji ?? "");
    } else if (actionElement.dataset.action === "retry") {
      retryFailedMessage(messageId);
    }
  });

  // Double-click / double-tap a bubble to open the same reaction picker.
  dom.messageList.addEventListener("dblclick", (event) => {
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

async function boot() {
  cacheDom();
  fillIconSlots();
  state.themeMode = storedThemeMode();
  updateThemeUI();
  updateComposerKeyboardHints();
  bindEvents();
  syncViewportHeight();

  if (requestedPreview) {
    state.mode = "preview";
    state.backend = createPreviewBackend();
    await finishBoot();
  } else if (isFirebaseConfigured(firebaseConfig)) {
    state.mode = "firebase";
    try {
      const { createFirebaseBackend } = await import("./js/backend-firebase.js");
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
