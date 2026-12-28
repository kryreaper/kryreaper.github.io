/*
 * Firebase backend adapter.
 *
 * Loaded lazily by app.js only when real Firebase keys are present, so the local
 * preview never downloads the vendored SDK.
 */
import {
  initializeApp,
  initializeAuth,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  onAuthStateChanged,
  initializeFirestore,
  collection,
  doc,
  query,
  orderBy,
  where,
  getDocs,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  deleteField,
} from "../vendor/firebase.js";
import { toDate } from "./format.js";
import { PROFILES, profileForEmail } from "./profiles.js";

const REACTION_EMOJIS = new Set(["❤️", "😂", "👍", "👎", "😮", "😢"]);
const MEDIA_CHUNK_BYTES = 512 * 1024;
const MAX_MEDIA_CHUNKS = 12;
const MAX_MEDIA_BYTES = MEDIA_CHUNK_BYTES * MAX_MEDIA_CHUNKS; // 6 MiB raw
const MEDIA_ID_PATTERN = /^[A-Za-z0-9-]{8,128}$/;
const IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const VOICE_MIMES = new Set(["audio/webm", "audio/mp4", "audio/ogg", "audio/mpeg"]);
const REPLY_KINDS = new Set(["text", "image", "voice"]);
const REPLY_ID_PATTERN = /^[A-Za-z0-9-]{8,128}$/;
// A short HTTPS safety poll runs alongside Firestore's forced long-polling stream.
// It is incremental (only messages at/after the newest cached timestamp), so a
// healthy conversation costs a handful of reads per tick rather than the whole
// history. 3 seconds keeps delivery responsive if a proxy kills long-lived streams.
const SAFETY_POLL_INTERVAL_MS = 3000;
const SAFETY_POLL_TIMEOUT_MS = 5000;
const FATAL_SYNC_CODES = new Set([
  "permission-denied",
  "unauthenticated",
  "failed-precondition",
  "invalid-argument",
]);

function isFatalSyncError(error) {
  return FATAL_SYNC_CODES.has(String(error?.code ?? ""));
}

function makeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function bytesToBase64(bytes) {
  let binary = "";
  const step = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += step) {
    binary += String.fromCharCode.apply(
      null,
      bytes.subarray(offset, offset + step),
    );
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function normalizeMedia(media) {
  if (!media || typeof media !== "object") return null;
  const kind = media.kind === "image" || media.kind === "voice" ? media.kind : null;
  const id = typeof media.id === "string" ? media.id : "";
  if (!kind || !MEDIA_ID_PATTERN.test(id)) return null;
  return {
    id,
    kind,
    mime: typeof media.mime === "string" ? media.mime : "",
    size: Math.max(0, Math.floor(Number(media.size) || 0)),
    chunkCount: Math.max(0, Math.floor(Number(media.chunkCount) || 0)),
    width: Math.max(0, Math.floor(Number(media.width) || 0)),
    height: Math.max(0, Math.floor(Number(media.height) || 0)),
    durationMs: Math.max(0, Math.floor(Number(media.durationMs) || 0)),
  };
}

function normalizeReplyTo(replyTo) {
  if (!replyTo || typeof replyTo !== "object") return null;
  const id = typeof replyTo.id === "string" ? replyTo.id : "";
  const senderKey = replyTo.senderKey;
  if (!REPLY_ID_PATTERN.test(id) || !Object.prototype.hasOwnProperty.call(PROFILES, senderKey)) {
    return null;
  }
  const kind = REPLY_KINDS.has(replyTo.kind) ? replyTo.kind : "";
  if (!kind) return null;
  const preview = typeof replyTo.preview === "string" ? replyTo.preview.trim().slice(0, 240) : "";
  if (!preview) return null;
  return {
    id,
    senderKey,
    senderName: PROFILES[senderKey].name,
    preview,
    kind,
  };
}

function validateOutgoingMedia(media) {
  if (!media || typeof media !== "object") {
    throw makeError("invalid-argument", "Invalid attachment.");
  }
  const id = media.id;
  if (typeof id !== "string" || !MEDIA_ID_PATTERN.test(id)) {
    throw makeError("invalid-argument", "Invalid attachment id.");
  }
  if (media.kind !== "image" && media.kind !== "voice") {
    throw makeError("invalid-argument", "Unsupported attachment type.");
  }
  if (typeof media.mime !== "string") {
    throw makeError("invalid-argument", "Invalid attachment type.");
  }
  const blob = media.blob;
  if (!blob || typeof blob.arrayBuffer !== "function" || blob.size < 1) {
    throw makeError("invalid-argument", "The attachment is empty.");
  }
  if (blob.size > MAX_MEDIA_BYTES) {
    throw makeError(
      "invalid-argument",
      "Attachments can be at most 6 MB. Try a smaller photo or a shorter voice note.",
    );
  }
  const chunkCount = Math.ceil(blob.size / MEDIA_CHUNK_BYTES);
  if (chunkCount < 1 || chunkCount > MAX_MEDIA_CHUNKS) {
    throw makeError("invalid-argument", "Attachment is too large.");
  }
  const width = Math.max(0, Math.floor(Number(media.width) || 0));
  const height = Math.max(0, Math.floor(Number(media.height) || 0));
  const durationMs = Math.max(0, Math.floor(Number(media.durationMs) || 0));
  if (media.kind === "image") {
    if (!IMAGE_MIMES.has(media.mime) || width < 1 || width > 6000 || height < 1 || height > 6000) {
      throw makeError("invalid-argument", "Unsupported image attachment.");
    }
  } else if (
    !VOICE_MIMES.has(media.mime) ||
    width !== 0 ||
    height !== 0 ||
    durationMs < 1 ||
    durationMs > 120000
  ) {
    throw makeError("invalid-argument", "Voice notes can be at most 2 minutes long.");
  }
  return {
    id,
    kind: media.kind,
    mime: media.mime,
    size: blob.size,
    chunkCount,
    width: media.kind === "image" ? width : 0,
    height: media.kind === "image" ? height : 0,
    durationMs: media.kind === "voice" ? durationMs : 0,
  };
}

function normalizeMessage(snapshot) {
  const data = snapshot.data() ?? {};
  const createdAt = toDate(data.createdAt);
  const reactions = {};
  if (data.reactions && typeof data.reactions === "object") {
    for (const key of ["keury", "rossely"]) {
      if (typeof data.reactions[key] === "string") reactions[key] = data.reactions[key];
    }
  }
  return {
    id: snapshot.id,
    senderKey: data.senderKey,
    senderName: data.senderName,
    text: typeof data.text === "string" ? data.text : "",
    createdAt,
    // updatedAt moves whenever a reaction changes, so the safety poll can find
    // both new messages and reaction edits without re-reading the full history.
    // Messages from older deployments may not have it; fall back to createdAt.
    updatedAt: toDate(data.updatedAt) ?? createdAt,
    reactions,
    media: normalizeMedia(data.media),
    replyTo: normalizeReplyTo(data.replyTo),
  };
}

function normalizePresence(data) {
  if (!data) return null;
  return {
    profileKey: data.profileKey,
    name: data.name,
    active: Boolean(data.active),
    isTyping: Boolean(data.isTyping),
    lastSeenAt: toDate(data.lastSeenAt),
    typingUpdatedAt: toDate(data.typingUpdatedAt),
  };
}

function normalizeReceipt(data) {
  if (!data) return null;
  return {
    profileKey: data.profileKey,
    lastReadAt: toDate(data.lastReadAt),
  };
}

function assertProfileKey(profileKey) {
  if (!Object.prototype.hasOwnProperty.call(PROFILES, profileKey)) {
    throw makeError("invalid-argument", "Unknown chat profile.");
  }
}

export function createFirebaseBackend(firebaseConfig, chatSettings, options = {}) {
  const { onSessionLost } = options;
  const conversationId = chatSettings.conversationId;

  const app = initializeApp(firebaseConfig, "reaper-chat");
  // Email/password only: initializeAuth without a popup/redirect resolver avoids
  // Firebase loading its unused mobile OAuth iframe helper from apis.google.com.
  const auth = initializeAuth(app, {
    persistence: [browserLocalPersistence, browserSessionPersistence],
  });
  // FORCED HTTPS long polling. Do not auto-detect or attempt WebChannel streaming:
  // some workplace proxies silently drop/buffer long-lived streams or WebSockets.
  // This option makes the Firestore SDK use its XMLHttpRequest/fetch long-poll
  // transport against firestore.googleapis.com only. The app does NOT use Firebase
  // Realtime Database and no code path connects to firebaseio.com or any wss:// URL.
  const db = initializeFirestore(app, {
    experimentalForceLongPolling: true,
  });

  let profile = null;
  let authSettled = false;
  let suppressSessionLost = false;
  let sessionLostNotified = false;
  let resolveReady;
  const ready = new Promise((resolve) => {
    resolveReady = resolve;
  });

  const messagesPath = ["conversations", conversationId, "messages"];
  const presencePath = ["conversations", conversationId, "presence"];
  const receiptsPath = ["conversations", conversationId, "receipts"];
  const mediaPath = ["conversations", conversationId, "media"];
  const messagesCollection = collection(db, ...messagesPath);
  const messagesQuery = query(messagesCollection, orderBy("createdAt", "asc"));

  // Canonical in-memory view shared by the realtime listener and the safety poll.
  // Both sources merge by document id, so whichever arrives first (or again later)
  // produces the same ordered message list for the UI.
  const messageCache = new Map();
  let messageSequence = 0;
  let messagesHydrated = false;
  const messageSubscribers = new Set();
  const presenceSubscribers = new Map();
  const receiptSubscribers = new Map();
  let messagesUnsubscribe = null;
  const presenceUnsubscribes = new Map();
  const receiptUnsubscribes = new Map();
  let pollTimer = null;
  let pollInFlight = null;
  let authEpoch = 0;

  function callSubscriber(callback) {
    try {
      callback();
    } catch (error) {
      setTimeout(() => {
        throw error;
      }, 0);
    }
  }

  function orderedMessages() {
    return Array.from(messageCache.values())
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() || a._order - b._order,
      )
      .map(({ _order, updatedAt, ...message }) => message);
  }

  function rememberMessage(message) {
    // A local serverTimestamp placeholder has createdAt === null until the server
    // acknowledges the write. The UI already shows its optimistic pending bubble;
    // keeping null-timestamp records out of the cache avoids showing it twice.
    if (!message.createdAt) return false;
    const existing = messageCache.get(message.id);
    if (!existing) {
      messageCache.set(message.id, {
        ...message,
        _order: messageSequence,
      });
      messageSequence += 1;
      return true;
    }
    const changed =
      existing.createdAt.getTime() !== message.createdAt.getTime() ||
      (existing.updatedAt?.getTime() ?? 0) !==
        (message.updatedAt?.getTime() ?? 0) ||
      existing.senderKey !== message.senderKey ||
      existing.senderName !== message.senderName ||
      existing.text !== message.text ||
      JSON.stringify(existing.reactions) !== JSON.stringify(message.reactions);
    messageCache.set(message.id, { ...message, _order: existing._order });
    return changed;
  }

  function emitMessages() {
    if (messageSubscribers.size === 0) return;
    const messages = orderedMessages();
    for (const subscriber of Array.from(messageSubscribers)) {
      callSubscriber(() => subscriber.onMessages(messages));
    }
  }

  function notifyMessageError(error) {
    for (const subscriber of Array.from(messageSubscribers)) {
      callSubscriber(() => subscriber.onError?.(error));
    }
  }

  function deliverPresence(profileKey, value) {
    const subscribers = presenceSubscribers.get(profileKey);
    if (!subscribers) return;
    for (const subscriber of Array.from(subscribers)) {
      callSubscriber(() => subscriber.onPresence(value));
    }
  }

  function notifyPresenceError(profileKey, error) {
    const subscribers = presenceSubscribers.get(profileKey);
    if (!subscribers) return;
    for (const subscriber of Array.from(subscribers)) {
      callSubscriber(() => subscriber.onError?.(error));
    }
  }

  function deliverReceipt(profileKey, value) {
    const subscribers = receiptSubscribers.get(profileKey);
    if (!subscribers) return;
    for (const subscriber of Array.from(subscribers)) {
      callSubscriber(() => subscriber.onReceipt(value));
    }
  }

  function notifyReceiptError(profileKey, error) {
    const subscribers = receiptSubscribers.get(profileKey);
    if (!subscribers) return;
    for (const subscriber of Array.from(subscribers)) {
      callSubscriber(() => subscriber.onError?.(error));
    }
  }

  function presenceValue(snapshot) {
    return snapshot.exists() ? normalizePresence(snapshot.data()) : null;
  }

  function receiptValue(snapshot) {
    return snapshot.exists() ? normalizeReceipt(snapshot.data()) : null;
  }

  function withTimeout(promise, milliseconds) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(makeError("poll/timeout", "Firestore polling request timed out."));
      }, milliseconds);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  function stopRealtimeListeners() {
    if (messagesUnsubscribe) {
      messagesUnsubscribe();
      messagesUnsubscribe = null;
    }
    for (const unsubscribe of presenceUnsubscribes.values()) unsubscribe?.();
    presenceUnsubscribes.clear();
    for (const unsubscribe of receiptUnsubscribes.values()) unsubscribe?.();
    receiptUnsubscribes.clear();
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function resetRealtimeData() {
    authEpoch += 1;
    stopRealtimeListeners();
    stopPolling();
    messageCache.clear();
    messageSequence = 0;
    messagesHydrated = false;
    pollInFlight = null;
  }

  function updatePolling() {
    const hasSubscribers =
      messageSubscribers.size > 0 ||
      presenceSubscribers.size > 0 ||
      receiptSubscribers.size > 0;
    if (profile && hasSubscribers) {
      if (!pollTimer) {
        pollTimer = setInterval(() => {
          void pollNow();
        }, SAFETY_POLL_INTERVAL_MS);
      }
    } else {
      stopPolling();
    }
  }

  async function pollMessages(epoch) {
    let newestUpdatedAt = 0;
    for (const message of messageCache.values()) {
      const time = message.updatedAt?.getTime() ?? 0;
      if (time > newestUpdatedAt) newestUpdatedAt = time;
    }
    // After the first hydration only fetch messages at/after the newest cached
    // server updatedAt timestamp. That picks up new messages and reactions on
    // older bubbles alike. This uses the automatic single-field updatedAt index
    // and keeps the 3-second safety poll cheap even with a long history.
    const effectiveQuery =
      messagesHydrated && newestUpdatedAt > 0
        ? query(
            messagesCollection,
            where("updatedAt", ">=", new Date(newestUpdatedAt)),
            orderBy("updatedAt", "asc"),
          )
        : messagesQuery;

    try {
      const snapshot = await withTimeout(
        getDocs(effectiveQuery),
        SAFETY_POLL_TIMEOUT_MS,
      );
      if (epoch !== authEpoch || !profile) return;
      let changed = false;
      for (const docSnapshot of snapshot.docs) {
        if (rememberMessage(normalizeMessage(docSnapshot))) changed = true;
      }
      const wasHydrated = messagesHydrated;
      messagesHydrated = true;
      if (changed || !wasHydrated) emitMessages();
    } catch (error) {
      // Transient offline/timeout errors are expected and recover on the next tick;
      // only notify the UI for authorization/config errors that need user action.
      if (epoch === authEpoch && isFatalSyncError(error)) notifyMessageError(error);
    }
  }

  async function pollPresence(profileKey, epoch) {
    try {
      const snapshot = await withTimeout(
        getDoc(doc(db, ...presencePath, profileKey)),
        SAFETY_POLL_TIMEOUT_MS,
      );
      if (epoch !== authEpoch || !profile) return;
      deliverPresence(profileKey, presenceValue(snapshot));
    } catch (error) {
      if (epoch === authEpoch && isFatalSyncError(error)) {
        notifyPresenceError(profileKey, error);
      }
    }
  }

  async function pollReceipt(profileKey, epoch) {
    try {
      const snapshot = await withTimeout(
        getDoc(doc(db, ...receiptsPath, profileKey)),
        SAFETY_POLL_TIMEOUT_MS,
      );
      if (epoch !== authEpoch || !profile) return;
      deliverReceipt(profileKey, receiptValue(snapshot));
    } catch (error) {
      if (epoch === authEpoch && isFatalSyncError(error)) {
        notifyReceiptError(profileKey, error);
      }
    }
  }

  async function runPoll(epoch) {
    const tasks = [];
    if (messageSubscribers.size > 0) tasks.push(pollMessages(epoch));
    for (const profileKey of Array.from(presenceSubscribers.keys())) {
      tasks.push(pollPresence(profileKey, epoch));
    }
    for (const profileKey of Array.from(receiptSubscribers.keys())) {
      tasks.push(pollReceipt(profileKey, epoch));
    }
    await Promise.all(tasks);
  }

  function pollNow() {
    if (!profile) return Promise.resolve();
    if (pollInFlight) return pollInFlight;
    const epoch = authEpoch;
    pollInFlight = runPoll(epoch)
      .catch(() => {})
      .finally(() => {
        pollInFlight = null;
      });
    return pollInFlight;
  }

  function onMessagesSnapshot(snapshot) {
    let changed = false;
    for (const docSnapshot of snapshot.docs) {
      if (rememberMessage(normalizeMessage(docSnapshot))) changed = true;
    }
    const wasHydrated = messagesHydrated;
    messagesHydrated = true;
    if (changed || !wasHydrated) emitMessages();
  }

  function startMessagesListener() {
    if (messagesUnsubscribe) return;
    messagesUnsubscribe = onSnapshot(
      messagesQuery,
      onMessagesSnapshot,
      (error) => notifyMessageError(error),
    );
  }

  function startPresenceListener(profileKey) {
    if (presenceUnsubscribes.has(profileKey)) return;
    const unsubscribe = onSnapshot(
      doc(db, ...presencePath, profileKey),
      (snapshot) => deliverPresence(profileKey, presenceValue(snapshot)),
      (error) => notifyPresenceError(profileKey, error),
    );
    presenceUnsubscribes.set(profileKey, unsubscribe);
  }

  function startReceiptListener(profileKey) {
    if (receiptUnsubscribes.has(profileKey)) return;
    const unsubscribe = onSnapshot(
      doc(db, ...receiptsPath, profileKey),
      (snapshot) => deliverReceipt(profileKey, receiptValue(snapshot)),
      (error) => notifyReceiptError(profileKey, error),
    );
    receiptUnsubscribes.set(profileKey, unsubscribe);
  }

  async function signOutSafely() {
    suppressSessionLost = true;
    try {
      await firebaseSignOut(auth);
    } finally {
      // Let Firebase deliver its final auth-state callback before listening again.
      setTimeout(() => {
        suppressSessionLost = false;
      }, 0);
    }
  }

  onAuthStateChanged(
    auth,
    (user) => {
      const nextProfile = user ? profileForEmail(user.email) : null;
      const previousProfile = profile;

      if (user && !nextProfile) {
        // A different Firebase account is signed in on this browser. Never let it
        // into the UI and clear it so the two allowed accounts can sign in.
        if (previousProfile) {
          resetRealtimeData();
          profile = null;
        }
        if (!authSettled) {
          authSettled = true;
          profile = null;
          resolveReady(null);
        }
        signOutSafely().catch(() => {});
        return;
      }

      const sessionChanged =
        (previousProfile?.key ?? null) !== (nextProfile?.key ?? null);
      if (sessionChanged) resetRealtimeData();
      profile = nextProfile;
      sessionLostNotified = false;
      updatePolling();

      if (!authSettled) {
        authSettled = true;
        resolveReady(nextProfile);
        return;
      }

      if (!nextProfile && !suppressSessionLost && !sessionLostNotified) {
        sessionLostNotified = true;
        onSessionLost?.();
      }
    },
    () => {
      resetRealtimeData();
      profile = null;
      if (!authSettled) {
        authSettled = true;
        resolveReady(null);
      }
    },
  );

  async function signIn(profileKey, password, remember) {
    assertProfileKey(profileKey);
    const target = PROFILES[profileKey];

    await setPersistence(
      auth,
      remember ? browserLocalPersistence : browserSessionPersistence,
    );
    const credential = await signInWithEmailAndPassword(auth, target.email, password);
    const signedIn = profileForEmail(credential.user.email);
    if (!signedIn) {
      await signOutSafely();
      throw makeError("auth/invalid-credential", "This account is not a chat member.");
    }

    profile = signedIn;
    sessionLostNotified = false;
    updatePolling();
    return signedIn;
  }

  async function signOut() {
    await signOutSafely();
    profile = null;
    updatePolling();
  }

  function subscribeMessages(onMessages, onError) {
    const subscriber = { onMessages, onError };
    messageSubscribers.add(subscriber);
    startMessagesListener();
    updatePolling();
    // Hydrate immediately even if the long-lived listener is still stalled.
    void pollNow();
    return () => {
      messageSubscribers.delete(subscriber);
      if (messageSubscribers.size === 0 && messagesUnsubscribe) {
        messagesUnsubscribe();
        messagesUnsubscribe = null;
      }
      updatePolling();
    };
  }

  function subscribePresence(profileKey, onPresence, onError) {
    assertProfileKey(profileKey);
    let subscribers = presenceSubscribers.get(profileKey);
    if (!subscribers) {
      subscribers = new Set();
      presenceSubscribers.set(profileKey, subscribers);
    }
    const subscriber = { onPresence, onError };
    subscribers.add(subscriber);
    startPresenceListener(profileKey);
    updatePolling();
    void pollNow();
    return () => {
      const current = presenceSubscribers.get(profileKey);
      if (!current) return;
      current.delete(subscriber);
      if (current.size === 0) {
        const unsubscribe = presenceUnsubscribes.get(profileKey);
        unsubscribe?.();
        presenceUnsubscribes.delete(profileKey);
        presenceSubscribers.delete(profileKey);
      }
      updatePolling();
    };
  }

  function subscribeReceipt(profileKey, onReceipt, onError) {
    assertProfileKey(profileKey);
    let subscribers = receiptSubscribers.get(profileKey);
    if (!subscribers) {
      subscribers = new Set();
      receiptSubscribers.set(profileKey, subscribers);
    }
    const subscriber = { onReceipt, onError };
    subscribers.add(subscriber);
    startReceiptListener(profileKey);
    updatePolling();
    void pollNow();
    return () => {
      const current = receiptSubscribers.get(profileKey);
      if (!current) return;
      current.delete(subscriber);
      if (current.size === 0) {
        const unsubscribe = receiptUnsubscribes.get(profileKey);
        unsubscribe?.();
        receiptUnsubscribes.delete(profileKey);
        receiptSubscribers.delete(profileKey);
      }
      updatePolling();
    };
  }

  async function updatePresence({ active = false, isTyping = false } = {}) {
    if (!profile) throw makeError("unauthenticated", "Not signed in.");
    await setDoc(doc(db, ...presencePath, profile.key), {
      profileKey: profile.key,
      name: profile.name,
      active: Boolean(active),
      isTyping: Boolean(isTyping),
      lastSeenAt: serverTimestamp(),
      typingUpdatedAt: serverTimestamp(),
    });
  }

  async function markRead() {
    if (!profile) throw makeError("unauthenticated", "Not signed in.");
    await setDoc(doc(db, ...receiptsPath, profile.key), {
      profileKey: profile.key,
      lastReadAt: serverTimestamp(),
    });
  }

  function reportProgress(callback, done, total) {
    if (typeof callback !== "function") return;
    try {
      callback(done, total);
    } catch (_error) {
      /* A UI progress callback must never break an upload. */
    }
  }

  async function uploadMedia(media, onProgress) {
    const sender = profile;
    if (!sender) throw makeError("unauthenticated", "Not signed in.");
    const metadata = validateOutgoingMedia(media);
    const bytes = new Uint8Array(await media.blob.arrayBuffer());
    const chunkCount = Math.ceil(bytes.length / MEDIA_CHUNK_BYTES);
    if (chunkCount !== metadata.chunkCount) {
      throw makeError("invalid-argument", "Attachment chunk count changed during upload.");
    }
    reportProgress(onProgress, 0, chunkCount);
    for (let index = 0; index < chunkCount; index += 1) {
      const start = index * MEDIA_CHUNK_BYTES;
      const part = bytes.subarray(start, Math.min(start + MEDIA_CHUNK_BYTES, bytes.length));
      await setDoc(
        doc(db, ...mediaPath, metadata.id, "chunks", String(index)),
        {
          senderKey: sender.key,
          index,
          data: bytesToBase64(part),
        },
      );
      reportProgress(onProgress, index + 1, chunkCount);
    }
    return metadata;
  }

  async function sendMessage({ id, text, media = null, replyTo = null, onProgress = null }) {
    const sender = profile;
    if (!sender) throw makeError("unauthenticated", "Not signed in.");
    if (typeof id !== "string" || id.length < 8 || id.length > 128) {
      throw makeError("invalid-argument", "Invalid message id.");
    }
    const cleanText = String(text ?? "");
    if (cleanText.length > 4000) {
      throw makeError("invalid-argument", "Message captions can be at most 4000 characters.");
    }
    if (!media && cleanText.length < 1) {
      throw makeError("invalid-argument", "A message needs text or an attachment.");
    }
    let storedReplyTo = null;
    if (replyTo) {
      storedReplyTo = normalizeReplyTo(replyTo);
      if (!storedReplyTo || storedReplyTo.id === id) {
        throw makeError("invalid-argument", "Invalid reply target.");
      }
    }

    // Chunks are uploaded first (write-once by the sender), then the message
    // document points at them. If the message write fails, the safety poll never
    // shows an attachment that is still uploading; a retry simply uses a fresh
    // media id and leaves any partial chunks unreferenced.
    const storedMedia = media ? await uploadMedia(media, onProgress) : null;
    const payload = {
      senderKey: sender.key,
      senderName: sender.name,
      text: cleanText,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      reactions: {},
    };
    if (storedMedia) payload.media = storedMedia;
    if (storedReplyTo) payload.replyTo = storedReplyTo;
    await setDoc(doc(db, ...messagesPath, id), payload);
    return id;
  }

  async function loadMedia(media) {
    if (!profile) throw makeError("unauthenticated", "Not signed in.");
    const metadata = normalizeMedia(media);
    if (!metadata || metadata.chunkCount < 1 || metadata.chunkCount > MAX_MEDIA_CHUNKS) {
      throw makeError("invalid-argument", "Invalid attachment metadata.");
    }
    const snapshot = await getDocs(
      query(
        collection(db, ...mediaPath, metadata.id, "chunks"),
        orderBy("index", "asc"),
      ),
    );
    if (snapshot.docs.length !== metadata.chunkCount) {
      throw makeError("media/incomplete", "This attachment is incomplete.");
    }
    const parts = snapshot.docs.map((chunkSnapshot) => {
      const value = chunkSnapshot.data()?.data;
      if (typeof value !== "string") {
        throw makeError("media/incomplete", "This attachment is damaged.");
      }
      return base64ToBytes(value);
    });
    const totalBytes = parts.reduce((sum, part) => sum + part.length, 0);
    if (totalBytes !== metadata.size) {
      throw makeError("media/incomplete", "This attachment is incomplete.");
    }
    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const part of parts) {
      combined.set(part, offset);
      offset += part.length;
    }
    return new Blob([combined], { type: metadata.mime });
  }

  async function setReaction(messageId, emoji) {
    if (!profile) throw makeError("unauthenticated", "Not signed in.");
    if (typeof messageId !== "string" || messageId.length === 0) {
      throw makeError("invalid-argument", "Invalid message id.");
    }
    if (emoji !== "" && !REACTION_EMOJIS.has(emoji)) {
      throw makeError("invalid-argument", "Unsupported reaction.");
    }

    await updateDoc(doc(db, ...messagesPath, messageId), {
      [`reactions.${profile.key}`]: emoji === "" ? deleteField() : emoji,
      updatedAt: serverTimestamp(),
    });
  }

  return {
    mode: "firebase",
    waitForAuth: () => ready,
    signIn,
    signOut,
    subscribeMessages,
    subscribePresence,
    subscribeReceipt,
    pollNow,
    updatePresence,
    markRead,
    sendMessage,
    loadMedia,
    setReaction,
    disconnect() {
      authEpoch += 1;
      stopRealtimeListeners();
      stopPolling();
      messageSubscribers.clear();
      presenceSubscribers.clear();
      receiptSubscribers.clear();
      messageCache.clear();
      messagesHydrated = false;
      pollInFlight = null;
    },
  };
}
