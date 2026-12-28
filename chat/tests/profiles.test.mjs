import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeName,
  resolveProfile,
  profileForEmail,
  otherProfile,
  PROFILES,
} from "../js/profiles.js";

test("normalizes names case-insensitively and accent-insensitively", () => {
  for (const value of ["Róssely", "rossely", "RÓSSELY", "  Rossely  ", "RÓSSELY"]) {
    assert.equal(normalizeName(value), "rossely");
    assert.equal(resolveProfile(value), PROFILES.rossely);
  }
  for (const value of ["Keury", "keury", "KEURY", "  kEuRy "]) {
    assert.equal(resolveProfile(value), PROFILES.keury);
  }
});

test("rejects names outside the two-person allow-list", () => {
  for (const value of ["", "   ", "Keury2", "Róssely Silva", "admin", "Rosselyy", null]) {
    assert.equal(resolveProfile(value), null);
  }
});

test("maps only the two exact account emails to profiles", () => {
  assert.equal(profileForEmail("keury@reaperchat.invalid"), PROFILES.keury);
  assert.equal(profileForEmail("ROSSELY@REAPERCHAT.INVALID"), PROFILES.rossely);
  assert.equal(profileForEmail("rossely@gmail.com"), null);
  assert.equal(profileForEmail("keury@reaperchat.invalid.evil.com"), null);
  assert.equal(profileForEmail(""), null);
});

test("always resolves the conversation partner", () => {
  assert.equal(otherProfile("keury"), PROFILES.rossely);
  assert.equal(otherProfile("rossely"), PROFILES.keury);
  assert.equal(otherProfile("someone-else"), null);
});

test("profile display names are exactly Keury and Róssely", () => {
  assert.equal(PROFILES.keury.name, "Keury");
  assert.equal(PROFILES.rossely.name, "Róssely");
});
