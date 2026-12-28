function compact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(2)}K`;
  return n.toLocaleString("en-US", { maximumFractionDigits: n >= 1 ? 2 : 4 });
}

export function showVol(n: number | null, unit: string, empty = "—"): string {
  if (n == null || !Number.isFinite(n)) return empty;
  if (n === 0) return `0 ${unit}`;
  return `${compact(n)} ${unit}`;
}

/** Market cap and traded volume. Default label stays 成交量 for desks that are not a finished 24h tape. */
export function SpotStats({
  zh,
  cap,
  vol,
  capUnit,
  volUnit,
  volName,
  base,
  baseUnit,
  baseName,
  volEmpty,
}: {
  zh: boolean;
  cap: number | null;
  vol: number | null;
  capUnit: string;
  volUnit: string;
  volName?: string;
  base?: number | null;
  baseUnit?: string;
  baseName?: string;
  volEmpty?: string;
}) {
  const empty = volEmpty ?? "—";
  return (
    <div className="hl-stats mv-stats">
      <p className="hl-stat">
        <span>{zh ? "市值" : "Market cap"}</span>
        <b>{showVol(cap, capUnit)}</b>
      </p>
      {baseUnit != null ? (
        <p className="hl-stat">
          <span>{baseName ?? (zh ? "成交量" : "Volume")}</span>
          <b>{showVol(base ?? null, baseUnit, empty)}</b>
        </p>
      ) : null}
      <p className="hl-stat">
        <span>{volName ?? (zh ? "成交量" : "Volume")}</span>
        <b>{showVol(vol, volUnit, empty)}</b>
      </p>
    </div>
  );
}

/** Quote volume on candles whose time falls in the last day. Null when the book has no volume. */
export function dayVolume(rows: { t?: number; v?: number }[]): number | null {
  if (rows.length === 0) return null;
  const cut = Math.floor(Date.now() / 1000) - 86_400;
  let sum = 0;
  let seen = false;
  for (const row of rows) {
    const raw = row.t ?? 0;
    const sec = raw > 1e12 ? raw / 1000 : raw;
    if (raw > 0 && sec < cut) continue;
    const v = row.v ?? 0;
    if (!(v > 0)) continue;
    sum += v;
    seen = true;
  }
  return seen ? sum : 0;
}
