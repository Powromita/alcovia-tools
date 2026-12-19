// All time handling lives here. "now" always comes from meta.json, never the system clock.
const IST_OFFSET_MIN = 330;
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** Format epoch ms as an IST ISO string, e.g. 2026-12-22T18:00:00+05:30. */
export function fmtIST(ms: number): string {
  const d = new Date(ms + IST_OFFSET_MIN * 60_000);
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+05:30`
  );
}

/** Calendar parts of an instant as seen in IST. */
export function istParts(ms: number) {
  const d = new Date(ms + IST_OFFSET_MIN * 60_000);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

const WITH_OFFSET = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const TIME_NO_OFFSET = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

export type ParsedInstant =
  | { kind: "ok"; ms: number }
  | { kind: "ambiguous"; reason: string }
  | { kind: "invalid" };

/** Strict parser for tool input: only a full ISO instant WITH an offset is accepted as-is. */
export function parseInstant(input: string): ParsedInstant {
  const s = input.trim();
  if (DATE_ONLY.test(s)) return { kind: "ambiguous", reason: "a date without a time of day" };
  if (TIME_NO_OFFSET.test(s)) return { kind: "ambiguous", reason: "a time without a timezone" };
  const m = WITH_OFFSET.exec(s);
  if (!m) return { kind: "invalid" };
  const [, y, mo, d, h, mi, sec = "0", off] = m;
  const [Y, MO, D, H, MI, S] = [y, mo, d, h, mi, sec].map(Number);
  if (H > 23 || MI > 59 || S > 59) return { kind: "invalid" };
  const utc = Date.UTC(Y, MO - 1, D, H, MI, S);
  const check = new Date(utc);
  if (check.getUTCMonth() !== MO - 1 || check.getUTCDate() !== D) return { kind: "invalid" }; // e.g. 30 Feb
  let offMin = 0;
  if (off !== "Z") {
    const sign = off[0] === "-" ? -1 : 1;
    offMin = sign * (Number(off.slice(1, 3)) * 60 + Number(off.slice(4, 6)));
  }
  return { kind: "ok", ms: utc - offMin * 60_000 };
}

/** YYYY-MM-DD → true if it is a real calendar date. */
export function isIsoDate(s: string): boolean {
  if (!DATE_ONLY.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
