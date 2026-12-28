import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

test("Firestore is forced onto HTTPS long polling and the adapter has no RTDB path", () => {
  const backend = read("js/backend-firebase.js");
  assert.match(backend, /experimentalForceLongPolling:\s*true/);
  assert.doesNotMatch(backend, /experimentalAutoDetectLongPolling/);
  assert.doesNotMatch(backend, /firebase\/database/);
  assert.doesNotMatch(backend, /["'`]wss:\/\//);
});

test("a 3-second incremental safety poll runs alongside the realtime listener", () => {
  const backend = read("js/backend-firebase.js");
  assert.match(backend, /const SAFETY_POLL_INTERVAL_MS = 3000;/);
  assert.match(backend, /setInterval\(\(\) => \{\s*void pollNow\(\);/);
  assert.match(backend, /getDocs\(effectiveQuery\)/);
  assert.match(backend, /where\("updatedAt", ">=", new Date\(newestUpdatedAt\)\)/);
  assert.match(backend, /createdAt: serverTimestamp\(\),\s*updatedAt: serverTimestamp\(\)/);
  assert.match(backend, /\[`reactions\.\$\{profile\.key\}`\][\s\S]*updatedAt: serverTimestamp\(\)/);
  assert.match(backend, /getDoc\(doc\(db, \.\.\.presencePath, profileKey\)\)/);
  assert.match(backend, /getDoc\(doc\(db, \.\.\.receiptsPath, profileKey\)\)/);
  assert.match(backend, /pollNow/);
});

test("the Content-Security-Policy contains no firebaseio.com or WebSocket schemes", () => {
  const html = read("index.html");
  const match = html.match(
    /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/,
  );
  assert.ok(match, "CSP meta tag present");
  const csp = match[1];
  assert.doesNotMatch(csp, /firebaseio\.com/i);
  assert.doesNotMatch(csp, /\bwss:\/\//i);
  assert.doesNotMatch(csp, /\bws:\/\//i);
  assert.doesNotMatch(csp, /\*\.googleapis\.com/);
  // Photos and voice notes are turned into in-memory blob: URLs after loading
  // from Firestore; both element types must be allowed to read those blobs.
  assert.match(csp, /img-src 'self' data: blob:/);
  assert.match(csp, /media-src 'self' blob:/);
  for (const host of [
    "https://firestore.googleapis.com",
    "https://identitytoolkit.googleapis.com",
    "https://securetoken.googleapis.com",
    "https://www.googleapis.com",
  ]) {
    assert.ok(csp.includes(host), `CSP allows ${host}`);
  }
});
