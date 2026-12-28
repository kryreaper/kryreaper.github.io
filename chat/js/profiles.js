/**
 * The only two people allowed into the chat. Add a profile here only if you also
 * update firebase/firestore.rules and create the matching Firebase Auth user.
 *
 * Kept in one tiny module so it can be unit-tested without a browser.
 */
export const ACCOUNT_EMAIL_DOMAIN = "reaperchat.invalid";

export const PROFILES = Object.freeze({
  keury: Object.freeze({
    key: "keury",
    name: "Keury",
    email: `keury@${ACCOUNT_EMAIL_DOMAIN}`,
    device: "desktop",
    initials: "K",
  }),
  rossely: Object.freeze({
    key: "rossely",
    name: "Róssely",
    email: `rossely@${ACCOUNT_EMAIL_DOMAIN}`,
    device: "mobile",
    initials: "R",
  }),
});

export const PROFILE_LIST = Object.freeze([
  PROFILES.keury,
  PROFILES.rossely,
]);

/**
 * Case-insensitive, accent-insensitive and whitespace-trimmed name matching.
 * Examples: "Róssely", "rossely", "RÓSSELY", "  Keury  " → keury / rossely.
 */
export function normalizeName(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function resolveProfile(value) {
  const key = normalizeName(value);
  return Object.prototype.hasOwnProperty.call(PROFILES, key) ? PROFILES[key] : null;
}

export function profileForEmail(email) {
  const normalized = String(email ?? "").trim().toLowerCase();
  return (
    PROFILE_LIST.find((profile) => profile.email.toLowerCase() === normalized) ??
    null
  );
}

export function otherProfile(key) {
  if (!Object.prototype.hasOwnProperty.call(PROFILES, key)) return null;
  return PROFILE_LIST.find((profile) => profile.key !== key) ?? null;
}

export function isAllowedEmail(email) {
  return profileForEmail(email) !== null;
}
