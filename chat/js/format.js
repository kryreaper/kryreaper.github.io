const TIME_FORMAT = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
});

const MONTH_DAY_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

const MONTH_DAY_YEAR_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

export function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value?.toDate === "function") {
    try {
      const date = value.toDate();
      return date instanceof Date && !Number.isNaN(date.getTime()) ? date : null;
    } catch (_error) {
      return null;
    }
  }
  if (typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value === "object" && typeof value.seconds === "number") {
    return new Date(value.seconds * 1000);
  }
  return null;
}

export function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function isSameDay(a, b) {
  if (!a || !b) return false;
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function formatTime(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  return TIME_FORMAT.format(date);
}

export function formatDuration(milliseconds) {
  const totalSeconds = Math.max(0, Math.round((Number(milliseconds) || 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

/**
 * "Today 10:42 AM", "Yesterday 9:15 PM", "Dec 27, 10:42 AM" or
 * "Dec 27, 2025, 10:42 AM".
 */
export function formatSeparator(date, now = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  const time = formatTime(date);
  if (isSameDay(date, now)) return `Today ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (isSameDay(date, yesterday)) return `Yesterday ${time}`;
  if (date.getFullYear() === now.getFullYear()) {
    return `${MONTH_DAY_FORMAT.format(date)}, ${time}`;
  }
  return `${MONTH_DAY_YEAR_FORMAT.format(date)}, ${time}`;
}

/**
 * A compact, friendly last-seen label for the chat header.
 */
export function formatLastSeen(date, now = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "Offline";
  const diff = Math.max(0, now.getTime() - date.getTime());
  if (diff < 60_000) return "Last seen just now";
  if (diff < 3_600_000) {
    return `Last seen ${Math.max(1, Math.floor(diff / 60_000))}m ago`;
  }
  if (isSameDay(date, now)) return `Last seen at ${formatTime(date)}`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (isSameDay(date, yesterday)) {
    return `Last seen yesterday at ${formatTime(date)}`;
  }
  const day =
    date.getFullYear() === now.getFullYear()
      ? MONTH_DAY_FORMAT.format(date)
      : MONTH_DAY_YEAR_FORMAT.format(date);
  return `Last seen ${day} at ${formatTime(date)}`;
}

/**
 * Used for deciding whether two consecutive messages belong to the same visual group.
 */
export function minutesBetween(earlier, later) {
  if (!(earlier instanceof Date) || !(later instanceof Date)) return Infinity;
  return (later.getTime() - earlier.getTime()) / 60_000;
}
