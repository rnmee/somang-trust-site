// Times are stored in UTC. Screens show Mountain Time first, then Pacific Time.

const DENVER = "America/Denver";
const PACIFIC = "America/Los_Angeles";

export function denverLocalToUtc(local) {
  if (local == null || String(local).trim() === "") return null;
  const m = String(local).trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) {
    throw badTime();
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const hh = Number(m[4]);
  const mm = Number(m[5]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59) {
    throw badTime();
  }
  const want = Date.UTC(y, mo - 1, d, hh, mm, 0);
  let utc = want;
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: DENVER,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  for (let i = 0; i < 4; i++) {
    const parts = Object.fromEntries(fmt.formatToParts(new Date(utc)).map((p) => [p.type, p.value]));
    const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
    const diff = want - asUtc;
    utc += diff;
    if (diff === 0) break;
  }
  const back = Object.fromEntries(fmt.formatToParts(new Date(utc)).map((p) => [p.type, p.value]));
  if (+back.year !== y || +back.month !== mo || +back.day !== d || +back.hour !== hh || +back.minute !== mm) {
    throw badTime();
  }
  return new Date(utc).toISOString();
}

function badTime() {
  const err = new Error("Enter the time in Mountain Time.");
  err.status = 400;
  err.code = "TIME";
  return err;
}

export function formatWhen(iso, timeZone) {
  if (!iso) return null;
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h12",
  }).format(new Date(iso));
}

export function formatPair(iso) {
  if (!iso) return "not recorded";
  return `${formatWhen(iso, DENVER)} MT (${formatWhen(iso, PACIFIC)} PT)`;
}

export function formatMt(iso) {
  if (!iso) return "not recorded";
  return `${formatWhen(iso, DENVER)} MT`;
}
