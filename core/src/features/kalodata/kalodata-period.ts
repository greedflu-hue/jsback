const DAY = 86_400_000;

export function dailyKey(now = new Date()): string {
  // 06:00 Bangkok is 23:00 UTC on the preceding calendar date.
  return new Date(now.getTime() + 3_600_000).toISOString().slice(0, 10);
}

export function nextSyncAt(now = new Date()): string {
  return new Date(Date.parse(`${dailyKey(now)}T23:00:00Z`)).toISOString();
}

export function resolveRange(range: string, now = new Date()): string {
  if (!range.startsWith('last')) return range;
  const days =
    range === 'lastDay' ? 1 : Number(range.match(/^last(\d+)Day$/)?.[1]);
  if (!Number.isFinite(days) || days < 1)
    throw new Error('Invalid named range');
  const today = new Date(now.getTime() + 7 * 3_600_000)
    .toISOString()
    .slice(0, 10);
  const end = Date.parse(`${today}T00:00:00Z`) - DAY;
  return `${new Date(end - (days - 1) * DAY).toISOString().slice(0, 10)}~${new Date(end).toISOString().slice(0, 10)}`;
}
