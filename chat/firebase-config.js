/**
 * Reaper Chat — Firebase web configuration
 * =======================================
 * This copy is already wired to the live Firebase project "kryreaper-chat".
 * To rebuild in a different project, replace the values below with those from:
 *   Firebase console → Project settings → Your apps → Web app → SDK setup and configuration
 *
 * These values are public identifiers, not server secrets. Access to the chat is
 * enforced by Firebase Authentication and the Firestore rules in firebase/firestore.rules.
 *
 * Do NOT put a password, a service-account JSON file, or any Admin SDK credential here.
 */
export const firebaseConfig = {
  apiKey: "AIzaSyDSw96zhhdEtkOIAydEv5QIPwrhBgh8QV8",
  authDomain: "kryreaper-chat.firebaseapp.com",
  projectId: "kryreaper-chat",
  storageBucket: "kryreaper-chat.firebasestorage.app",
  messagingSenderId: "1028827545326",
  appId: "1:1028827545326:web:19428dee552d35c0c7fdff",
};

/**
 * Fixed identifiers used by the app and mirrored in firebase/firestore.rules.
 * Keep these in sync with that rules file if you ever change them.
 *
 * The two Firebase Authentication users are:
 *   keury@reaperchat.invalid
 *   rossely@reaperchat.invalid
 *
 * They are non-routable, email-shaped login IDs; no email is ever sent to them.
 */
export const CHAT_SETTINGS = Object.freeze({
  accountEmailDomain: "reaperchat.invalid",
  conversationId: "keury-rossely",
});

/**
 * True only when every essential Firebase web key has been replaced.
 */
export function isFirebaseConfigured(config = firebaseConfig) {
  const required = ["apiKey", "authDomain", "projectId", "appId"];
  return required.every((key) => {
    const value = config?.[key];
    return (
      typeof value === "string" &&
      value.trim().length > 0 &&
      !/^(PASTE_|YOUR_)/i.test(value.trim())
    );
  });
}
