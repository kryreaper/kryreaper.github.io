import test from "node:test";
import assert from "node:assert/strict";
import {
  firebaseConfig,
  CHAT_SETTINGS,
  isFirebaseConfigured,
} from "../firebase-config.js";

test("the shipped Firebase config is wired to the Reaper Chat project", () => {
  assert.equal(isFirebaseConfigured(firebaseConfig), true);
  assert.equal(firebaseConfig.projectId, "kryreaper-chat");
  assert.equal(firebaseConfig.authDomain, "kryreaper-chat.firebaseapp.com");
  assert.match(firebaseConfig.apiKey, /^AIza/);
  assert.equal(JSON.stringify(firebaseConfig).includes("PASTE_"), false);
});

test("isFirebaseConfigured requires the four essential web keys", () => {
  const valid = {
    apiKey: "AIza-example-key",
    authDomain: "example.firebaseapp.com",
    projectId: "example",
    storageBucket: "example.firebasestorage.app",
    messagingSenderId: "1234567890",
    appId: "1:1234567890:web:abcdef123456",
  };
  assert.equal(isFirebaseConfigured(valid), true);
  for (const key of ["apiKey", "authDomain", "projectId", "appId"]) {
    assert.equal(isFirebaseConfigured({ ...valid, [key]: "" }), false);
    assert.equal(isFirebaseConfigured({ ...valid, [key]: "PASTE_YOUR_VALUE" }), false);
  }
  assert.equal(isFirebaseConfigured({ ...valid, projectId: "YOUR_PROJECT" }), false);
  assert.equal(isFirebaseConfigured(null), false);
});

test("conversation identifiers stay aligned with the rules and profiles", () => {
  assert.equal(CHAT_SETTINGS.conversationId, "keury-rossely");
  assert.equal(CHAT_SETTINGS.accountEmailDomain, "reaperchat.invalid");
});
