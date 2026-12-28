/*
 * LOCAL PREVIEW BACKEND — NOT A SECURITY BOUNDARY
 * ================================================
 * Used only on localhost when the URL contains ?preview=1. It makes the complete
 * interface testable before Firebase is connected:
 *   • messages, reactions, presence and receipts live in this browser's localStorage
 *   • open tabs on the same origin see updates through the browser's `storage` event
 *   • the password check below uses a salted SHA-256 digest, never a plaintext password
 *
 * A client-side password check can always be bypassed by someone with access to the
 * browser. Production sign-in and Firestore access are enforced by Firebase, not here.
 * Never enable this backend on the deployed GitHub Pages site.
 */
import { PROFILES, PROFILE_LIST } from "./profiles.js";

const DATA_KEY = "reaperchat.preview.data.v1";
const SESSION_KEY = "reaperchat.preview.session.v1";
const HASH_SALT = "reaperchat-preview:v1:";
// SHA-256(HASH_SALT + the shared preview password). The literal password is not shipped.
const PASSWORD_HASH =
  "848eabc34036ca63e04770fa22734525defcb74c68fefdfdde45dcd13e44faa7";

const REACTION_EMOJIS = new Set(["❤️", "😂", "👍", "👎", "😮", "😢"]);
const PROFILE_KEYS = PROFILE_LIST.map((profile) => profile.key);

function makeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function emptyState() {
  return {
    version: 1,
    messages: {},
    presence: {},
    receipts: {},
  };
}

function safeRead(storage, key) {
  try {
    return storage.getItem(key);
  } catch (_error) {
    return null;
  }
}

function safeWrite(storage, key, value) {
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
    return true;
  } catch (_error) {
    return false;
  }
}

function safeParse(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch (_error) {
    return null;
  }
}

function normalizeState(raw) {
  const base = emptyState();
  if (!raw || typeof raw !== "object") return base;
  if (raw.messages && typeof raw.messages === "object") {
    for (const [id, message] of Object.entries(raw.messages)) {
      if (
        !message ||
        typeof message !== "object" ||
        !PROFILE_KEYS.includes(message.senderKey) ||
        typeof message.text !== "string" ||
        typeof message.createdAtMs !== "number"
      ) {
        continue;
      }
      base.messages[id] = {
        id,
        senderKey: message.senderKey,
        senderName: PROFILES[message.senderKey].name,
        text: message.text,
        createdAtMs: message.createdAtMs,
        reactions: sanitizeReactions(message.reactions),
      };
    }
  }
  if (raw.presence && typeof raw.presence === "object") {
    for (const key of PROFILE_KEYS) {
      const presence = raw.presence[key];
      if (!presence || typeof presence !== "object") continue;
      base.presence[key] = {
        profileKey: key,
        name: PROFILES[key].name,
        active: Boolean(presence.active),
        isTyping: Boolean(presence.isTyping),
        lastSeenAtMs: Number(presence.lastSeenAtMs) || 0,
        typingUpdatedAtMs: Number(presence.typingUpdatedAtMs) || 0,
      };
    }
  }
  if (raw.receipts && typeof raw.receipts === "object") {
    for (const key of PROFILE_KEYS) {
      const receipt = raw.receipts[key];
      if (!receipt || typeof receipt !== "object") continue;
      base.receipts[key] = {
        profileKey: key,
        lastReadAtMs: Number(receipt.lastReadAtMs) || 0,
      };
    }
  }
  return base;
}

function sanitizeReactions(reactions) {
  const clean = {};
  if (!reactions || typeof reactions !== "object") return clean;
  for (const key of PROFILE_KEYS) {
    if (REACTION_EMOJIS.has(reactions[key])) clean[key] = reactions[key];
  }
  return clean;
}

function normalizeMessage(record) {
  return {
    id: record.id,
    senderKey: record.senderKey,
    senderName: record.senderName,
    text: record.text,
    createdAt: new Date(record.createdAtMs),
    reactions: { ...record.reactions },
  };
}

function normalizePresence(record) {
  if (!record) return null;
  return {
    profileKey: record.profileKey,
    name: record.name,
    active: record.active,
    isTyping: record.isTyping,
    lastSeenAt: record.lastSeenAtMs ? new Date(record.lastSeenAtMs) : null,
    typingUpdatedAt: record.typingUpdatedAtMs
      ? new Date(record.typingUpdatedAtMs)
      : null,
  };
}

function normalizeReceipt(record) {
  if (!record) return null;
  return {
    profileKey: record.profileKey,
    lastReadAt: record.lastReadAtMs ? new Date(record.lastReadAtMs) : null,
  };
}

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}

async function digestPassword(password) {
  if (!globalThis.crypto?.subtle) {
    throw makeError(
      "preview/unsupported",
      "This browser needs a secure localhost page for the preview password check.",
    );
  }
  const bytes = new TextEncoder().encode(`${HASH_SALT}${password}`);
  return toHex(await globalThis.crypto.subtle.digest("SHA-256", bytes));
}

function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const random = Math.random().toString(36).slice(2);
  return `m-${Date.now().toString(36)}-${random}`;
}

export function createPreviewBackend() {
  let memoryData = null;
  let profile = null;
  let destroyed = false;
  let channel = null;

  const messageListeners = new Set();
  const presenceListeners = new Map(PROFILE_KEYS.map((key) => [key, new Set()]));
  const receiptListeners = new Map(PROFILE_KEYS.map((key) => [key, new Set()]));

  try {
    channel =
      typeof BroadcastChannel === "function"
        ? new BroadcastChannel("reaperchat-preview-v1")
        : null;
  } catch (_error) {
    channel = null;
  }

  function isValidProfileKey(key) {
    return Object.prototype.hasOwnProperty.call(PROFILES, key);
  }

  // Messages, presence and receipts share one localStorage document. Browser
  // tabs run in separate processes, so a plain read → modify → write can lose
  // an update when, for example, Róssely marks a message read at the exact
  // moment Keury sends the next one. The Web Locks API gives every tab a single
  // ordered queue for preview writes. It is available in current Chrome, Edge,
  // Safari (15.4+) and Firefox; without it the preview falls back to the old
  // best-effort ordering, which is fine for a UI demo but not for production.
  const LOCK_NAME = "reaperchat-preview-state-v1";
  function withStateLock(task) {
    const locks = globalThis.navigator?.locks;
    if (locks?.request) return locks.request(LOCK_NAME, task);
    return Promise.resolve().then(task);
  }

  function readState() {
    const raw = safeParse(safeRead(localStorage, DATA_KEY));
    if (raw) return normalizeState(raw);
    if (memoryData) return normalizeState(memoryData);
    return emptyState();
  }

  function writeState(state, localNotification = "none") {
    memoryData = state;
    safeWrite(localStorage, DATA_KEY, JSON.stringify(state));
    try {
      channel?.postMessage({ type: "sync" });
    } catch (_error) {
      /* BroadcastChannel is only a fast-path; the storage event still works. */
    }
    // Remote tabs hear about the write through BroadcastChannel and/or `storage`.
    // The tab that made the change must notify its own subscribers explicitly:
    // browsers never deliver those events back to the originating tab.
    if (localNotification === "messages") emitMessages();
    else if (localNotification === "presence") emitPresence(profile?.key);
    else if (localNotification === "receipt") emitReceipt(profile?.key);
    else if (localNotification === "all") emitAll();
  }

  function callSafely(callback, value) {
    try {
      callback(value);
    } catch (error) {
      // Surface listener bugs without taking down other subscribers.
      setTimeout(() => {
        throw error;
      }, 0);
    }
  }

  function emitMessages() {
    if (messageListeners.size === 0) return;
    const messages = Object.values(readState().messages)
      .map(normalizeMessage)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    messageListeners.forEach((callback) => callSafely(callback, messages));
  }

  function emitPresence(key) {
    const listeners = presenceListeners.get(key);
    if (!listeners || listeners.size === 0) return;
    const value = normalizePresence(readState().presence[key]);
    listeners.forEach((callback) => callSafely(callback, value));
  }

  function emitReceipt(key) {
    const listeners = receiptListeners.get(key);
    if (!listeners || listeners.size === 0) return;
    const value = normalizeReceipt(readState().receipts[key]);
    listeners.forEach((callback) => callSafely(callback, value));
  }

  function emitAll() {
    emitMessages();
    PROFILE_KEYS.forEach((key) => {
      emitPresence(key);
      emitReceipt(key);
    });
  }

  let remoteEmitTimer = null;
  function scheduleRemoteEmit() {
    if (remoteEmitTimer) return;
    remoteEmitTimer = setTimeout(() => {
      remoteEmitTimer = null;
      emitAll();
    }, 0);
  }

  function onStorage(event) {
    if (event.key === DATA_KEY || event.key === null) scheduleRemoteEmit();
  }

  function onChannelMessage(event) {
    if (event.data?.type === "sync") scheduleRemoteEmit();
  }

  // LocalStorage `storage` events fire in every *other* tab of this origin.
  window.addEventListener("storage", onStorage);
  channel?.addEventListener("message", onChannelMessage);

  function restoreSession() {
    const remembered = safeRead(localStorage, SESSION_KEY);
    const tabOnly = safeRead(sessionStorage, SESSION_KEY);
    const key = tabOnly || remembered;
    profile = isValidProfileKey(key) ? PROFILES[key] : null;
    return profile;
  }

  restoreSession();

  async function signIn(profileKey, password, remember) {
    if (!isValidProfileKey(profileKey)) {
      throw makeError("auth/invalid-credential", "Unknown name or password.");
    }
    // A tiny delay makes the button/spinner states feel like the real service.
    await wait(180);
    const candidate = await digestPassword(String(password ?? ""));
    if (!timingSafeEqual(candidate, PASSWORD_HASH)) {
      throw makeError("auth/invalid-credential", "That name and password do not match.");
    }

    profile = PROFILES[profileKey];
    if (remember) {
      safeWrite(sessionStorage, SESSION_KEY, null);
      safeWrite(localStorage, SESSION_KEY, profile.key);
    } else {
      safeWrite(localStorage, SESSION_KEY, null);
      safeWrite(sessionStorage, SESSION_KEY, profile.key);
    }
    return profile;
  }

  async function signOut() {
    const current = profile;
    if (current) {
      await withStateLock(() => {
        const state = readState();
        if (state.presence[current.key]) {
          const now = Date.now();
          state.presence[current.key] = {
            ...state.presence[current.key],
            active: false,
            isTyping: false,
            lastSeenAtMs: now,
            typingUpdatedAtMs: now,
          };
          writeState(state, "presence");
        }
      });
    }
    safeWrite(localStorage, SESSION_KEY, null);
    safeWrite(sessionStorage, SESSION_KEY, null);
    profile = null;
  }

  function subscribeMessages(onMessages) {
    messageListeners.add(onMessages);
    queueMicrotask(() => {
      if (messageListeners.has(onMessages)) emitMessages();
    });
    return () => messageListeners.delete(onMessages);
  }

  function subscribePresence(profileKey, onPresence) {
    if (!isValidProfileKey(profileKey)) {
      throw makeError("invalid-argument", "Unknown chat profile.");
    }
    const listeners = presenceListeners.get(profileKey);
    listeners.add(onPresence);
    queueMicrotask(() => {
      if (listeners.has(onPresence)) emitPresence(profileKey);
    });
    return () => listeners.delete(onPresence);
  }

  function subscribeReceipt(profileKey, onReceipt) {
    if (!isValidProfileKey(profileKey)) {
      throw makeError("invalid-argument", "Unknown chat profile.");
    }
    const listeners = receiptListeners.get(profileKey);
    listeners.add(onReceipt);
    queueMicrotask(() => {
      if (listeners.has(onReceipt)) emitReceipt(profileKey);
    });
    return () => listeners.delete(onReceipt);
  }

  async function updatePresence({ active = false, isTyping = false } = {}) {
    const current = profile;
    if (!current) throw makeError("unauthenticated", "Not signed in.");
    await withStateLock(() => {
      const state = readState();
      const now = Date.now();
      state.presence[current.key] = {
        profileKey: current.key,
        name: current.name,
        active: Boolean(active),
        isTyping: Boolean(isTyping),
        lastSeenAtMs: now,
        typingUpdatedAtMs: now,
      };
      writeState(state, "presence");
    });
  }

  async function markRead() {
    const current = profile;
    if (!current) throw makeError("unauthenticated", "Not signed in.");
    await withStateLock(() => {
      const state = readState();
      state.receipts[current.key] = {
        profileKey: current.key,
        lastReadAtMs: Date.now(),
      };
      writeState(state, "receipt");
    });
  }

  async function sendMessage({ id, text }) {
    if (!profile) throw makeError("unauthenticated", "Not signed in.");
    if (typeof id !== "string" || id.length < 8 || id.length > 128) {
      throw makeError("invalid-argument", "Invalid message id.");
    }
    const cleanText = String(text ?? "");
    if (cleanText.length < 1 || cleanText.length > 4000) {
      throw makeError("invalid-argument", "Message must be between 1 and 4000 characters.");
    }

    // Keep the sender identity captured at call time; wait outside the lock so
    // twenty quick sends can still finish in roughly the same time.
    const sender = profile;
    await wait(90);
    if (!profile || profile.key !== sender.key) {
      throw makeError("unauthenticated", "Not signed in.");
    }

    return withStateLock(() => {
      if (!profile || profile.key !== sender.key) {
        throw makeError("unauthenticated", "Not signed in.");
      }
      const state = readState();
      if (state.messages[id]) return id;
      state.messages[id] = {
        id,
        senderKey: sender.key,
        senderName: sender.name,
        text: cleanText,
        createdAtMs: Date.now(),
        reactions: {},
      };
      writeState(state, "messages");
      return id;
    });
  }

  async function setReaction(messageId, emoji) {
    const current = profile;
    if (!current) throw makeError("unauthenticated", "Not signed in.");
    if (emoji !== "" && !REACTION_EMOJIS.has(emoji)) {
      throw makeError("invalid-argument", "Unsupported reaction.");
    }
    await withStateLock(() => {
      const state = readState();
      const message = state.messages[messageId];
      if (!message) throw makeError("not-found", "Message not found.");
      if (emoji === "") delete message.reactions[current.key];
      else message.reactions[current.key] = emoji;
      writeState(state, "messages");
    });
  }

  function disconnect() {
    if (destroyed) return;
    destroyed = true;
    window.removeEventListener("storage", onStorage);
    channel?.removeEventListener("message", onChannelMessage);
    channel?.close();
    if (remoteEmitTimer) clearTimeout(remoteEmitTimer);
    messageListeners.clear();
    presenceListeners.forEach((listeners) => listeners.clear());
    receiptListeners.forEach((listeners) => listeners.clear());
  }

  return {
    mode: "preview",
    waitForAuth: async () => restoreSession(),
    signIn,
    signOut,
    subscribeMessages,
    subscribePresence,
    subscribeReceipt,
    updatePresence,
    markRead,
    sendMessage,
    setReaction,
    disconnect,
  };
}
