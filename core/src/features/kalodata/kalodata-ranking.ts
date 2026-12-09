export function numeric(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !/^\d+(\.\d+)?$/.test(value.trim()))
    return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

type Data = Record<string, unknown>;
export function efficiency(data: Data): number | null {
  const values = [
    'video_revenue',
    'live_revenue',
    'video_views',
    'live_views',
  ].map((k) => numeric(data[k]));
  if (values.some((v) => v === null)) return null;
  const [vr, lr, vv, lv] = values as number[];
  if (vv + lv === 0) return vr + lr === 0 ? 0 : null;
  return (1000 * (vr + lr)) / (vv + lv);
}

export function percentile(value: number, values: number[]): number {
  if (value === 0) return 0;
  if (values.length <= 1) return 50;
  const below = values.filter((v) => v < value).length;
  const tied = values.filter((v) => v === value).length;
  return (100 * (below + (tied - 1) / 2)) / (values.length - 1);
}

export function grade(score: number): string {
  if (score >= 90) return 'S';
  if (score >= 75) return 'A';
  if (score >= 60) return 'B';
  if (score >= 40) return 'C';
  if (score >= 20) return 'D';
  return 'F';
}

export function analyse(
  rows: { id: string; data: unknown; eligible: boolean }[],
) {
  const current = rows.filter((r) => r.eligible);
  const metrics = current.map((row) => {
    const data = row.data as Data;
    return {
      id: row.id,
      revenue: numeric(data.revenue),
      sales: numeric(data.sales_volumn),
      efficiency: efficiency(data),
    };
  });
  const complete = metrics.filter(
    (m) => m.revenue !== null && m.sales !== null && m.efficiency !== null,
  );
  const rankings = new Map<
    string,
    {
      score: number;
      grade: string | null;
      rank: number | null;
      components: Record<string, number>;
      sampleSize: number;
    }
  >();
  for (const m of complete) {
    const revenue = percentile(
      m.revenue!,
      complete.map((v) => v.revenue!),
    );
    const sales = percentile(
      m.sales!,
      complete.map((v) => v.sales!),
    );
    const efficiency = percentile(
      m.efficiency!,
      complete.map((v) => v.efficiency!),
    );
    const score =
      m.revenue === 0 && m.sales === 0
        ? 0
        : Math.round((revenue * 0.5 + sales * 0.3 + efficiency * 0.2) * 10000) /
          10000;
    rankings.set(m.id, {
      score,
      grade: complete.length >= 5 ? grade(score) : null,
      rank: null,
      components: { revenue, sales, efficiency },
      sampleSize: complete.length,
    });
  }
  const sorted = [...rankings.values()].sort((a, b) => b.score - a.score);
  if (complete.length >= 5)
    for (const r of rankings.values())
      r.rank = sorted.findIndex((v) => v.score === r.score) + 1;
  function aggregate(read: (d: Data) => number | null) {
    const values = current
      .map((r) => read(r.data as Data))
      .filter((v): v is number => v !== null);
    const total = values.reduce((sum, n) => sum + n, 0);
    return {
      total,
      average: values.length ? total / values.length : null,
      count: values.length,
    };
  }
  const validEfficiency = current.filter(
    (r) => efficiency(r.data as Data) !== null,
  );
  let revenue = 0,
    views = 0;
  for (const r of validEfficiency) {
    const d = r.data as Data;
    revenue += numeric(d.video_revenue)! + numeric(d.live_revenue)!;
    views += numeric(d.video_views)! + numeric(d.live_views)!;
  }
  return {
    rankings,
    summary: {
      currentCount: current.length,
      staleCount: rows.length - current.length,
      rankingCount: complete.length,
      revenue: aggregate((d) => numeric(d.revenue)),
      sales: aggregate((d) => numeric(d.sales_volumn)),
      views: aggregate((d) => {
        const v = numeric(d.video_views),
          l = numeric(d.live_views);
        return v === null || l === null ? null : v + l;
      }),
      efficiency: {
        value: validEfficiency.length
          ? views
            ? (revenue * 1000) / views
            : 0
          : null,
        count: validEfficiency.length,
      },
    },
  };
}
