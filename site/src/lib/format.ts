const CLOCK = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** The two largest units: "2h 05m", "4m 09s", "7s". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const two = (value: number): string => String(value).padStart(2, "0");
  if (hours > 0) return `${hours}h ${two(minutes % 60)}m`;
  if (minutes > 0) return `${minutes}m ${two(seconds % 60)}s`;
  return `${seconds}s`;
}

export function formatClock(ts: string): string {
  const time = Date.parse(ts);
  return Number.isNaN(time) ? "unknown time" : `${CLOCK.format(time)} IST`;
}

/** A cost that was never recorded is not zero. */
export function formatMoney(usd: number | null): string {
  if (usd === null) return "not recorded";
  if (usd > 0 && usd < 0.01) return "under $0.01";
  return `$${usd.toFixed(2)}`;
}
