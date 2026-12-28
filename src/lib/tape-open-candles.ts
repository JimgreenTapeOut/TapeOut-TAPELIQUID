import { createPublicClient, formatUnits, http, parseAbiItem, type Hex } from "viem";
import type { Candle, CandleFrame } from "@/lib/bem-ohlcv";
import { quoteOkb } from "@/lib/okb";

const POOL = "0x58eaD5b41Cfd3627791D439402dd65571c286484" as const;
const OPEN_BLOCK = 73721116n;
const swapped = parseAbiItem("event Swapped(address indexed sender, uint8 quote, bool tapeIn, uint256 amountIn, uint256 amountOut)");
const poolAbi = [
  { type: "function", name: "bemPool", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }] },
  { type: "function", name: "okbPool", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }] },
] as const;

const SPAN: Record<CandleFrame, number> = {
  "15s": 15, "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400, "1w": 604800, "1M": 2592000, "3M": 7776000, "1y": 31536000,
};

const LOG_KEY = "tapeliquid-open-pool-log-v3";
const KEEP = 8_000;

type Print = { t: number; quote: 0 | 1; tapeIn: boolean; amountIn: string; amountOut: string; tx: Hex; sender?: string };

const drpc = createPublicClient({ transport: http("https://xlayer.drpc.org", { timeout: 12_000 }) });
const official = createPublicClient({ transport: http("https://rpc.xlayer.tech", { timeout: 12_000 }) });

let prints: Print[] = [];
const seenIds = new Set<string>();
let cursor = 0n;
let back = 0n;
let openAt = 0;
let loaded = false;
let scanning = false;
let dayReady = false;
let coverFlight: Promise<void> | null = null;
let clockTip = 0n;
let clockTime = 0;
let paced = false;
let secPerBlock = 1;

function blockTime(block: bigint): number {
  if (!(clockTime > 0) || clockTip <= 0n) return Math.floor(Date.now() / 1000);
  return clockTime - Number(clockTip - block);
}

const BOOK_EVENT = "tape-open-book";

function ping() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(BOOK_EVENT));
}

export function tapeBookReady(): boolean {
  return dayReady;
}

function printId(row: Print): string {
  return `${row.tx}:${row.quote}:${row.amountIn}:${row.amountOut}`;
}

function rebuildSeen() {
  seenIds.clear();
  for (const row of prints) seenIds.add(printId(row));
}

function store() {
  if (prints.length > KEEP) {
    prints.sort((a, b) => a.t - b.t);
    prints = prints.slice(-KEEP);
    rebuildSeen();
  }
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify({
      to: cursor.toString(),
      back: back.toString(),
      openAt,
      rows: prints.slice(-KEEP),
    }));
  } catch {
    /* The in-memory book still draws this session. */
  }
}

function restore() {
  if (loaded) return;
  loaded = true;
  if (typeof localStorage === "undefined") return;
  try {
    const raw = JSON.parse(localStorage.getItem(LOG_KEY) || "null") as { to?: string; back?: string; openAt?: number; rows?: Print[] } | null;
    if (!raw) return;
    if (raw.to && /^\d+$/.test(raw.to)) cursor = BigInt(raw.to);
    if (raw.back && /^\d+$/.test(raw.back)) back = BigInt(raw.back);
    if (raw.openAt && raw.openAt > 1e9) openAt = raw.openAt;
    if (Array.isArray(raw.rows)) {
      prints = raw.rows.filter((row) => row && row.t > 0 && (row.quote === 0 || row.quote === 1)).slice(-KEEP);
      rebuildSeen();
    }
  } catch {
    prints = [];
    seenIds.clear();
  }
}

function pushPrint(row: Print): boolean {
  if (!row.tx || !row.sender || !(row.t > 0)) return false;
  const id = printId(row);
  if (seenIds.has(id)) return false;
  seenIds.add(id);
  prints.push(row);
  return true;
}

export function rememberOpenPrint(row: Print) {
  restore();
  if (!pushPrint(row)) return;
  prints.sort((a, b) => a.t - b.t);
  store();
}

async function stamp(block: bigint): Promise<number> {
  try {
    const row = await official.getBlock({ blockNumber: block });
    return Number(row.timestamp);
  } catch {
    return 0;
  }
}

/** 24h is 86400 seconds of blocks, not a hardcoded 86400 blocks. */
async function dayHorizon(tip: bigint, tipTime: number): Promise<bigint> {
  if (!paced && tipTime > 0 && tip > 3_000n) {
    const old = await stamp(tip - 3_000n);
    if (old > 0 && tipTime > old) {
      const pace = (tipTime - old) / 3_000;
      if (pace > 0.25 && pace < 8) secPerBlock = pace;
      paced = true;
    }
  }
  const need = BigInt(Math.max(1, Math.ceil(86_400 / secPerBlock)));
  const raw = tip > need ? tip - need : OPEN_BLOCK;
  return raw > OPEN_BLOCK ? raw : OPEN_BLOCK;
}

async function logsBetween(from: bigint, to: bigint) {
  try {
    return await official.getLogs({ address: POOL, event: swapped, fromBlock: from, toBlock: to });
  } catch {
    return drpc.getLogs({ address: POOL, event: swapped, fromBlock: from, toBlock: to });
  }
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  if (!items.length) return;
  let index = 0;
  const width = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: width }, async () => {
    while (index < items.length) {
      const item = items[index];
      index += 1;
      await fn(item);
    }
  }));
}

/** Walk recent swaps in short windows. X Layer refuses a log range wider than 100 blocks. */
async function coverRecent() {
  restore();
  const tip = await official.getBlockNumber();
  const tipTime = await stamp(tip);
  if (tipTime > 0) {
    clockTip = tip;
    clockTime = tipTime;
  }
  const horizon = await dayHorizon(tip, tipTime);
  if (back === 0n || back > tip) back = tip;
  const newest: [bigint, bigint] = [tip > 89n ? tip - 89n : 0n, tip];
  const older: [bigint, bigint][] = [];
  let edge = back > newest[0] ? newest[0] : back;
  const nearTip = edge >= tip - 200n;
  const batch = dayReady ? 6 : nearTip ? 120 : 40;
  for (let n = 0; n < batch && edge > horizon; n += 1) {
    const to = edge;
    const from = to - 89n > horizon ? to - 89n : horizon;
    if (from >= to) break;
    older.push([from, to]);
    edge = from > 0n ? from - 1n : 0n;
    if (from <= horizon) break;
  }
  const ok = new Array(older.length).fill(false);
  await mapLimit(older.map((window, index) => ({ window, index })), 4, async (job) => {
    try {
      await ingest(await logsBetween(job.window[0], job.window[1]));
      ok[job.index] = true;
    } catch {
      ok[job.index] = false;
    }
  });
  try {
    await ingest(await logsBetween(newest[0], newest[1]));
  } catch {
    /* The next pass rereads the tip. */
  }
  let advanced = back;
  for (let i = 0; i < older.length; i += 1) {
    if (!ok[i]) break;
    const from = older[i][0];
    advanced = from > 0n ? from - 1n : 0n;
  }
  back = advanced;
  cursor = tip;
  dayReady = back <= horizon;
  store();
  ping();
}

function coverSoon() {
  if (!coverFlight) coverFlight = coverRecent().finally(() => {
    coverFlight = null;
  });
  return coverFlight;
}

function kick() {
  if (scanning) return;
  scanning = true;
  setTimeout(() => {
    void scanLogs();
  }, 0);
}

async function scanLogs() {
  restore();
  while (true) {
    try {
      await coverSoon();
      await new Promise((resolve) => setTimeout(resolve, dayReady ? 12_000 : 200));
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 4_000));
    }
  }
}

async function ingest(logs: Awaited<ReturnType<typeof official.getLogs>>) {
  let added = false;
  for (const log of logs) {
    if (!("args" in log) || log.blockNumber == null || log.transactionHash == null) continue;
    const args = log.args as { sender?: string; quote?: number | bigint; tapeIn?: boolean; amountIn?: bigint; amountOut?: bigint };
    const topic = log.topics?.[1];
    const sender = args.sender || (typeof topic === "string" ? `0x${topic.slice(-40)}` : "");
    if (!sender || args.amountIn == null || args.amountOut == null || args.quote == null) continue;
    const t = blockTime(log.blockNumber);
    if (!(t > 1e9)) continue;
    if (pushPrint({
      t,
      quote: Number(args.quote) === 1 ? 1 : 0,
      tapeIn: Boolean(args.tapeIn),
      amountIn: args.amountIn.toString(),
      amountOut: args.amountOut.toString(),
      tx: log.transactionHash,
      sender,
    })) added = true;
  }
  if (added) {
    prints.sort((a, b) => a.t - b.t);
    store();
  }
}

function legs(row: Print): { tape: number; quote: number } | null {
  if (!/^\d+$/.test(row.amountIn) || !/^\d+$/.test(row.amountOut)) return null;
  const quoteDec = row.quote === 0 ? 8 : 18;
  const quote = Number(formatUnits(BigInt(row.tapeIn ? row.amountOut : row.amountIn), quoteDec));
  const tape = Number(formatUnits(BigInt(row.tapeIn ? row.amountIn : row.amountOut), 8));
  if (!(tape > 0) || !(quote > 0) || !Number.isFinite(tape) || !Number.isFinite(quote)) return null;
  return { tape, quote };
}

function quotePx(row: Print): number {
  const leg = legs(row);
  return leg ? leg.quote / leg.tape : 0;
}

function dollarMark(bem: readonly bigint[], okb: readonly bigint[], bemUsd: number, okbUsd: number): number {
  let tape = 0;
  let usd = 0;
  if (bemUsd > 0 && bem[0] > 0n && bem[1] > 0n) {
    tape += Number(formatUnits(bem[0], 8));
    usd += Number(formatUnits(bem[1], 8)) * bemUsd;
  }
  if (okbUsd > 0 && okb[0] > 0n && okb[1] > 0n) {
    tape += Number(formatUnits(okb[0], 8));
    usd += Number(formatUnits(okb[1], 18)) * okbUsd;
  }
  return tape > 0 && usd > 0 ? usd / tape : 0;
}

export type TapeSpot = "usdt" | "bem" | "okb";

function usdOf(row: Print, bemUsd: number, okbUsd: number): number {
  return pairPx(row, "usdt", bemUsd, okbUsd);
}

function pairPx(row: Print, pair: TapeSpot, bemUsd: number, okbUsd: number): number {
  const px = quotePx(row);
  if (!(px > 0)) return 0;
  if (pair === "bem") return row.quote === 0 ? px : 0;
  if (pair === "okb") return row.quote === 1 ? px : 0;
  const unit = row.quote === 0 ? bemUsd : okbUsd;
  return unit > 0 ? px * unit : 0;
}

/** Quote notional in USDT. Same figure for a candle and for the 24h turnover. */
function usdNotional(row: Print, bemUsd: number, okbUsd: number): number {
  const leg = legs(row);
  if (!leg) return 0;
  const rate = row.quote === 0 ? bemUsd : okbUsd;
  if (!(rate > 0)) return 0;
  const usd = leg.quote * rate;
  return Number.isFinite(usd) ? usd : 0;
}

function fold(frame: CandleFrame, price: number, pair: TapeSpot, bemUsd: number, okbUsd: number): Candle[] {
  const span = SPAN[frame] || 3600;
  const now = Math.floor(Date.now() / 1000);
  const groups = new Map<number, Candle>();
  for (const row of prints) {
    const px = pairPx(row, pair, bemUsd, okbUsd);
    if (!(px > 0) || !(row.t > 0)) continue;
    const bucket = Math.floor(row.t / span) * span;
    const vol = usdNotional(row, bemUsd, okbUsd);
    const prev = groups.get(bucket);
    if (!prev) groups.set(bucket, { t: bucket, o: px, h: px, l: px, c: px, v: vol });
    else groups.set(bucket, { t: bucket, o: prev.o, c: px, h: Math.max(prev.h, px), l: Math.min(prev.l, px), v: (prev.v ?? 0) + vol });
  }
  if (price > 0 && groups.size > 0) {
    const bucket = Math.floor(now / span) * span;
    const prev = groups.get(bucket);
    if (!prev) {
      const open = [...groups.values()].at(-1)?.c ?? price;
      groups.set(bucket, { t: bucket, o: open, h: Math.max(open, price), l: Math.min(open, price), c: price, v: 0 });
    } else groups.set(bucket, { t: bucket, o: prev.o, c: price, h: Math.max(prev.h, price), l: Math.min(prev.l, price), v: prev.v ?? 0 });
  }
  return [...groups.values()].sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
}

export type OpenPrint = {
  t: number;
  quote: 0 | 1;
  tapeIn: boolean;
  tape: number;
  usd: number;
  tx: string;
  sender: string;
};

export type OpenBook = {
  price: number;
  change: number;
  /** Rolling 24h USDT turnover of both books. Null until the window is complete and priced. */
  volume: number | null;
  volumeBem: number | null;
  volumeOkb: number | null;
  /** Rolling 24h TAPE base size. */
  baseVolume: number | null;
  baseBem: number | null;
  baseOkb: number | null;
  bemUsd: number;
  okbUsd: number;
  bemTape: bigint;
  bemQuote: bigint;
  okbTape: bigint;
  okbQuote: bigint;
  prints: OpenPrint[];
};

type DaySums = {
  open: number;
  volume: number | null;
  volumeBem: number | null;
  volumeOkb: number | null;
  baseVolume: number | null;
  baseBem: number | null;
  baseOkb: number | null;
};

function daySums(bemUsd: number, okbUsd: number, now: number): DaySums {
  const cut = now - 86_400;
  let volume = 0;
  let volumeBem = 0;
  let volumeOkb = 0;
  let baseVolume = 0;
  let baseBem = 0;
  let baseOkb = 0;
  let open = 0;
  let needBem = false;
  let needOkb = false;
  for (const row of prints) {
    if (!(row.t >= cut)) continue;
    const leg = legs(row);
    if (!leg) continue;
    const rate = row.quote === 0 ? bemUsd : okbUsd;
    if (!(rate > 0)) {
      if (row.quote === 0) needBem = true;
      else needOkb = true;
      continue;
    }
    const usd = leg.quote * rate;
    if (!Number.isFinite(usd)) continue;
    volume += usd;
    baseVolume += leg.tape;
    if (row.quote === 0) {
      volumeBem += usd;
      baseBem += leg.tape;
    } else {
      volumeOkb += usd;
      baseOkb += leg.tape;
    }
    if (!(open > 0)) open = usd / leg.tape;
  }
  const bemOk = dayReady && !needBem;
  const okbOk = dayReady && !needOkb;
  const allOk = bemOk && okbOk;
  const n = (ok: boolean, x: number) => (ok && Number.isFinite(x) ? x : null);
  return {
    open,
    volume: n(allOk, volume),
    volumeBem: n(bemOk, volumeBem),
    volumeOkb: n(okbOk, volumeOkb),
    baseVolume: n(allOk, baseVolume),
    baseBem: n(bemOk, baseBem),
    baseOkb: n(okbOk, baseOkb),
  };
}

type Snap = { bem: readonly [bigint, bigint, bigint]; okb: readonly [bigint, bigint, bigint]; bemPx: number; okbPx: number; at: number };
let snap: Snap | null = null;
let snapFlight: Promise<Snap> | null = null;

async function poolSnap(): Promise<Snap> {
  if (snap && Date.now() - snap.at < 3_500) return snap;
  if (snapFlight) return snapFlight;
  snapFlight = (async () => {
    const bemUsdSoon = Promise.race([
      bemUsd(),
      new Promise<number>((resolve) => setTimeout(() => resolve(snap?.bemPx ?? 0), 450)),
    ]);
    const [bem, okb, okbRaw, bemPx] = await Promise.all([
      official.readContract({ address: POOL, abi: poolAbi, functionName: "bemPool" }),
      official.readContract({ address: POOL, abi: poolAbi, functionName: "okbPool" }),
      quoteOkb("sell", 10n ** 18n).catch(() => 0n),
      bemUsdSoon,
    ]);
    const okbNow = Number(formatUnits(okbRaw, 6));
    const next: Snap = {
      bem,
      okb,
      bemPx: bemPx > 0 ? bemPx : snap?.bemPx ?? 0,
      okbPx: okbNow > 0 ? okbNow : snap?.okbPx ?? 0,
      at: Date.now(),
    };
    snap = next;
    if (!(bemPx > 0)) {
      void bemUsd().then((n) => {
        if (n > 0 && snap) {
          snap = { ...snap, bemPx: n, at: Date.now() };
          ping();
        }
      });
    }
    return next;
  })().finally(() => {
    snapFlight = null;
  });
  return snapFlight;
}

/** Reserves, dollar mid, and a finished 24h tape. Partial scans stay null. */
export async function readOpenBook(): Promise<OpenBook> {
  kick();
  restore();
  const { bem, okb, bemPx, okbPx } = await poolSnap();
  const bemQuote = bemPx > 0 ? bemPx : 0;
  const price = dollarMark(bem, okb, bemQuote, okbPx);
  const now = Math.floor(Date.now() / 1000);
  const day = daySums(bemQuote, okbPx, now);
  const shown: OpenPrint[] = [];
  for (const row of prints) {
    const leg = legs(row);
    if (!leg) continue;
    const px = usdOf(row, bemQuote, okbPx);
    const shownPx = px > 0 ? px : leg.quote / leg.tape;
    if (!(shownPx > 0)) continue;
    shown.push({ t: row.t, quote: row.quote, tapeIn: row.tapeIn, tape: leg.tape, usd: shownPx, tx: row.tx, sender: row.sender ?? "" });
  }
  return {
    price,
    change: day.open > 0 && price > 0 ? (price - day.open) / day.open : 0,
    volume: day.volume,
    volumeBem: day.volumeBem,
    volumeOkb: day.volumeOkb,
    baseVolume: day.baseVolume,
    baseBem: day.baseBem,
    baseOkb: day.baseOkb,
    bemUsd: bemQuote,
    okbUsd: okbPx,
    bemTape: bem[0],
    bemQuote: bem[1],
    okbTape: okb[0],
    okbQuote: okb[1],
    prints: shown.slice(-40).reverse(),
  };
}

async function bemUsd(): Promise<number> {
  try {
    const { geckoFetch } = await import("@/lib/gecko-pace");
    const res = await geckoFetch("https://api.geckoterminal.com/api/v2/networks/x-layer/tokens/0x60e62Efa9405d6873C5deaBD4E6CC91c25363952");
    if (!res.ok) return 0;
    const body = (await res.json()) as { data?: { attributes?: { price_usd?: string } } };
    const n = Number(body.data?.attributes?.price_usd);
    return n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** Candles from the open TAPE pool. Candle volume is the same USDT notional as the header. */
export async function tapePoolCandles(frame: CandleFrame, pair: TapeSpot = "usdt"): Promise<Candle[]> {
  kick();
  await coverSoon();
  const { bem, okb, bemPx, okbPx } = await poolSnap();
  const bemQuote = bemPx > 0 ? bemPx : 0;
  const price = dollarMark(bem, okb, bemQuote, okbPx);
  const bemMid = bem[0] > 0n && bem[1] > 0n ? Number(formatUnits(bem[1], 8)) / Number(formatUnits(bem[0], 8)) : 0;
  const okbMid = okb[0] > 0n && okb[1] > 0n ? Number(formatUnits(okb[1], 18)) / Number(formatUnits(okb[0], 8)) : 0;
  return fold(frame, pair === "bem" ? bemMid : pair === "okb" ? okbMid : price, pair, bemQuote, okbPx);
}
