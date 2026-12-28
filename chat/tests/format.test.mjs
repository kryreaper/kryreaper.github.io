import test from "node:test";
import assert from "node:assert/strict";
import {
  toDate,
  formatSeparator,
  formatLastSeen,
  formatTime,
  formatDuration,
  isSameDay,
} from "../js/format.js";

const NOW = new Date(2026, 11, 28, 15, 30, 0); // Dec 28, 2026 at 3:30 PM local time

test("toDate accepts Date, milliseconds, Firestore-like objects and toDate()", () => {
  const date = new Date(2026, 0, 2, 3, 4, 5);
  assert.equal(toDate(date).getTime(), date.getTime());
  assert.equal(toDate(date.getTime()).getTime(), date.getTime());
  assert.equal(toDate({ seconds: Math.floor(date.getTime() / 1000) }).getTime(), Math.floor(date.getTime() / 1000) * 1000);
  assert.equal(toDate({ toDate: () => date }).getTime(), date.getTime());
  assert.equal(toDate(null), null);
  assert.equal(toDate("not a date"), null);
});

test("separators use friendly Today/Yesterday labels and include the year when needed", () => {
  assert.equal(
    formatSeparator(new Date(2026, 11, 28, 10, 42), NOW),
    "Today 10:42 AM",
  );
  assert.equal(
    formatSeparator(new Date(2026, 11, 27, 21, 5), NOW),
    "Yesterday 9:05 PM",
  );
  assert.equal(
    formatSeparator(new Date(2026, 11, 20, 8, 0), NOW),
    "Dec 20, 8:00 AM",
  );
  assert.equal(
    formatSeparator(new Date(2025, 11, 27, 8, 0), NOW),
    "Dec 27, 2025, 8:00 AM",
  );
});

test("last-seen labels scale from just now to minutes, time and date", () => {
  assert.equal(formatLastSeen(new Date(NOW.getTime() - 20_000), NOW), "Last seen just now");
  assert.equal(formatLastSeen(new Date(NOW.getTime() - 5 * 60_000), NOW), "Last seen 5m ago");
  assert.equal(
    formatLastSeen(new Date(2026, 11, 28, 9, 15), NOW),
    "Last seen at 9:15 AM",
  );
  assert.equal(
    formatLastSeen(new Date(2026, 11, 27, 21, 5), NOW),
    "Last seen yesterday at 9:05 PM",
  );
  assert.equal(
    formatLastSeen(new Date(2026, 11, 20, 8, 0), NOW),
    "Last seen Dec 20 at 8:00 AM",
  );
});

test("calendar helpers handle day boundaries and time formatting", () => {
  assert.equal(isSameDay(new Date(2026, 11, 28, 0, 0), new Date(2026, 11, 28, 23, 59)), true);
  assert.equal(isSameDay(new Date(2026, 11, 28, 23, 59), new Date(2026, 11, 29, 0, 0)), false);
  assert.equal(formatTime(new Date(2026, 0, 1, 0, 5)), "12:05 AM");
});

test("voice-note durations format as m:ss", () => {
  assert.equal(formatDuration(0), "0:00");
  assert.equal(formatDuration(1000), "0:01");
  assert.equal(formatDuration(59_400), "0:59");
  assert.equal(formatDuration(60_000), "1:00");
  assert.equal(formatDuration(119_600), "2:00");
});
