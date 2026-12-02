const DAY = 86_400_000;
const WEEK = 7 * DAY;
const calendar = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Istanbul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

// Represent a local calendar reading on the UTC axis for calendar arithmetic.
function localCalendarTime(at: number) {
  const parts = Object.fromEntries(calendar.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

function monday(day: number) {
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;
}

function firstMonday(year: number) {
  return monday(Date.UTC(year, 0, 4));
}

function weekId(start: number) {
  const year = new Date(start + 3 * DAY).getUTCFullYear();
  const number = (start - firstMonday(year)) / WEEK + 1;
  return `${year}-W${String(number).padStart(2, "0")}`;
}

function midnight(day: number) {
  const estimate = day - (localCalendarTime(day) - day);
  return estimate - (localCalendarTime(estimate) - day);
}

function period(start: number) {
  return { week: weekId(start), startAt: midnight(start), endAt: midnight(start + WEEK) };
}

export function leaderboardWeek(at: number) {
  return period(monday(Math.floor(localCalendarTime(at) / DAY) * DAY));
}

export function parseLeaderboardWeek(value: string) {
  const match = /^([1-9]\d{3})-W(0[1-9]|[1-4]\d|5[0-3])$/.exec(value);
  if (!match) return null;
  const start = firstMonday(Number(match[1])) + (Number(match[2]) - 1) * WEEK;
  return weekId(start) === value ? period(start) : null;
}

export function devLeaderboardTime(search: URLSearchParams) {
  if (process.env.NODE_ENV !== "development") return null;
  const value = search.get("now");
  if (!value) return null;
  const at = Date.parse(value);
  // Keep the time within the four-digit ISO week-year range.
  return at >= Date.UTC(1001, 0, 1) && at < Date.UTC(9999, 0, 1) ? at : null;
}
