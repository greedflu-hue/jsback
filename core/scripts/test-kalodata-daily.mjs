import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailyKey, nextSyncAt, resolveRange } from '../dist/features/kalodata/kalodata-period.js';
import { analyse, percentile, efficiency, grade, numeric } from '../dist/features/kalodata/kalodata-ranking.js';
import { avatarMimeType } from '../dist/features/kalodata/kalodata-avatar.store.js';

test('Bangkok 06:00 boundary, leap dates and all relative periods', () => {
  const before = new Date('2026-11-15T22:59:59Z');
  const after = new Date('2026-11-15T23:00:00Z');
  assert.equal(dailyKey(before), '2026-11-15');
  assert.equal(dailyKey(after), '2026-11-16');
  assert.equal(nextSyncAt(before), '2026-11-15T23:00:00.000Z');
  assert.equal(nextSyncAt(after), '2026-11-16T23:00:00.000Z');
  assert.equal(resolveRange('lastDay', new Date('2024-03-01T00:00:00Z')), '2024-02-29~2024-02-29');
  for (const n of [7, 30, 60, 90, 180, 365]) {
    const [start, end] = resolveRange(`last${n}Day`, after).split('~');
    assert.equal((Date.parse(end) - Date.parse(start)) / 86400000 + 1, n);
    assert.equal(end, '2026-11-15');
  }
  assert.equal(resolveRange('2026-10', after), '2026-10');
});

test('ranking ties, zero, thresholds, missing data, small cohorts and sample counts', () => {
  assert.equal(numeric('0'), 0);
  assert.equal(numeric(''), null);
  assert.equal(numeric(null), null);
  assert.equal(percentile(3, [1,3,3,5]), 50);
  assert.equal(percentile(2, [2,2,2]), 50);
  assert.equal(percentile(0, [0,0,0]), 0);
  assert.deepEqual([90,75,60,40,20,19.99].map(grade), ['S','A','B','C','D','F']);
  assert.equal(efficiency({video_revenue: 0, live_revenue: 0, video_views: 0, live_views: 0}), 0);
  assert.equal(efficiency({video_revenue: 1, live_revenue: 0, video_views: 0, live_views: 0}), null);
  const rows = Array.from({length: 5}, (_, i) => ({ id: String(i), eligible: true, data: { revenue: i * 100, sales_volumn: String(i), video_revenue: i * 10, live_revenue: 0, video_views: 100, live_views: 0 } }));
  const a = analyse(rows);
  assert.equal(a.rankings.get('4').grade, 'S');
  assert.equal(a.rankings.get('0').grade, 'F');
  assert.equal(a.summary.revenue.average, 200);
  assert.equal(a.summary.efficiency.value, 200);
  assert.equal(analyse(rows.slice(0,4)).rankings.get('3').grade, null);
  rows[0].eligible = false;
  rows[1].data.revenue = null;
  const b = analyse(rows);
  assert.equal(b.summary.staleCount, 1);
  assert.equal(b.summary.revenue.count, 3);
  assert.equal(b.rankings.has('1'), false);
});

test('avatar type and size are determined by the uploaded bytes', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1h8AAAAASUVORK5CYII=', 'base64');
  assert.equal(avatarMimeType(png), 'image/png');
  assert.throws(() => avatarMimeType(png.subarray(0, 8)));
  assert.throws(() => avatarMimeType(Buffer.from('<svg/>')));
  assert.throws(() => avatarMimeType(Buffer.alloc(2 * 1024 * 1024 + 1)));
});
