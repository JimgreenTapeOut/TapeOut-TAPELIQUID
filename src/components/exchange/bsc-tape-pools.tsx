import { useEffect, useState } from "react";
import { formatUnits } from "viem";
import { bemPrice, bnbPrice, BSC, quoteExact, quoteTaiUsdt, quoteUpUsdt } from "@/lib/bsc";
import { BSC_SAFE } from "@/lib/chain-marks";
import {
  addBscTapePool,
  bscPoolApr,
  bscPoolPlain,
  bscPoolShare,
  bscPoolText,
  bscPoolUnits,
  BSC_POOL_META,
  BSC_POOL_TERMS,
  BSC_TAPE_POOLS,
  deployBscTapePools,
  previewBscSwap,
  quoteBscAdd,
  readBscTapePools,
  removeBscTapePool,
  swapBscTapePool,
  type BscPoolSeat,
  type BscPoolSide,
} from "@/lib/bsc-tape-pools";
import { readOpenBook } from "@/lib/tape-open-candles";

function sgt(ts: number): string {
  if (!Number.isFinite(ts) || ts < 1_000_000_000) return "—";
  try {
    return new Date(ts * 1000).toLocaleString("zh-CN", { timeZone: "Asia/Singapore", hour12: false });
  } catch {
    return "—";
  }
}

function pct(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value > 9999) return ">9999%";
  return `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
}

export function BscTapePools({ account, zh }: { account: string | null; zh: boolean }) {
  const [open, setOpen] = useState(false);
  const [live, setLive] = useState<boolean | null>(null);
  const [pools, setPools] = useState<BscPoolSide[]>([]);
  const [seats, setSeats] = useState<BscPoolSeat[]>([]);
  const [balances, setBalances] = useState<Record<string, bigint>>({});
  const [px, setPx] = useState<Record<string, number>>({});
  const [pick, setPick] = useState(0);
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const [term, setTerm] = useState(0);
  const [ack, setAck] = useState(false);
  const [zeroIn, setZeroIn] = useState(true);
  const [swapAmt, setSwapAmt] = useState("");
  const [swapOut, setSwapOut] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const safe = account?.toLowerCase() === BSC_SAFE.toLowerCase();
  const meta = BSC_POOL_META[pick] ?? BSC_POOL_META[0];
  const pool = pools.find((row) => row.id === pick);

  useEffect(() => {
    if (!open) return;
    let dead = false;
    const pull = () => {
      readBscTapePools(account)
        .then((next) => {
          if (dead) return;
          setLive(next.live);
          setPools(next.pools);
          setSeats(next.seats);
          setBalances(next.balances);
        })
        .catch(() => {
          if (!dead) setLive(null);
        });
      Promise.all([
        bnbPrice().catch(() => ""),
        bemPrice().catch(() => ""),
        readOpenBook().then((mark) => (mark && mark.price > 0 ? mark.price : 0)).catch(() => 0),
        quoteUpUsdt("sell", 10n ** 18n).then((out) => Number(formatUnits(out, 18))).catch(() => 0),
        quoteTaiUsdt("sell", 10n ** 18n).then((out) => Number(formatUnits(out, 18))).catch(() => 0),
        quoteExact(BSC_POOL_META[1].token0, BSC.usdt, 10n ** 18n).then((out) => Number(formatUnits(out, 18))).catch(() => 0),
        quoteExact(BSC_POOL_META[5].token0!, BSC.usdt, 10n ** 18n).then((out) => Number(formatUnits(out, 18))).catch(() => 0),
        quoteExact(BSC_POOL_META[6].token0!, BSC.usdt, 10n ** 18n).then((out) => Number(formatUnits(out, 18))).catch(() => 0),
      ]).then(([bnb, bem, tape, up, tai, dagou, cbtc, fai]) => {
        if (dead) return;
        const num = (value: string | number) => {
          const n = typeof value === "number" ? value : Number(value);
          return Number.isFinite(n) ? n : 0;
        };
        setPx({ BNB: num(bnb), BEM: num(bem), TAPE: num(tape), UP: num(up), TAI: num(tai), DAGOU: num(dagou), CBTC: num(cbtc), FAI: num(fai) });
      });
    };
    pull();
    const id = window.setInterval(pull, 20_000);
    return () => {
      dead = true;
      window.clearInterval(id);
    };
  }, [open, account, busy]);

  useEffect(() => {
    if (!open || !pool || pool.shares === 0n) {
      setSwapOut(null);
      return;
    }
    let amount = 0n;
    try {
      amount = bscPoolUnits(swapAmt, zeroIn ? meta.dec0 : meta.dec1);
    } catch {
      setSwapOut(null);
      return;
    }
    if (amount <= 0n) {
      setSwapOut(null);
      return;
    }
    let dead = false;
    previewBscSwap(pick, zeroIn, amount)
      .then((row) => {
        if (!dead) setSwapOut(row.out > 0n ? bscPoolText(row.out, zeroIn ? meta.dec1 : meta.dec0) : null);
      })
      .catch(() => {
        if (!dead) setSwapOut(null);
      });
    return () => {
      dead = true;
    };
  }, [open, pool, swapAmt, zeroIn, pick, meta.dec0, meta.dec1]);

  const say = (text: string, fail = false) => {
    setBad(fail);
    setNote(text);
  };
  const fail = (error: unknown) => {
    const message = error instanceof Error ? error.message : "";
    if (/rejected|denied|4001/i.test(message)) {
      say(zh ? "你取消了。" : "You cancelled.", true);
      return;
    }
    if (message === "safe") {
      say(zh ? "这个钱包不是 BSC 多签。" : "This wallet is not the BSC safe.", true);
      return;
    }
    if (message === "more") {
      say(zh ? "旧授权不够这一笔。先到授权页取消，再回来。" : "The old allowance is too small. Cancel it on Allowances, then come back.", true);
      return;
    }
    if (message === "gas") {
      say(zh ? "BNB 不够，还要留一点 gas。" : "Not enough BNB. Leave some for gas.", true);
      return;
    }
    if (message === "amount") {
      say(zh ? "数量不对。" : "That amount is not valid.", true);
      return;
    }
    say(zh ? "没有完成。资产还在原处。" : "It did not finish. The assets stayed put.", true);
  };
  const balOf = (token: string | null) => (token ? (balances[token.toLowerCase()] ?? 0n) : (balances.bnb ?? 0n));
  const priceOf = (symbol: string) => px[symbol] ?? 0;
  const apr = pool ? bscPoolApr(pool, priceOf(meta.symbol0), priceOf(meta.symbol1), meta.dec0, meta.dec1) : null;
  const mine = seats.filter((row) => row.pool === pick);

  return (
    <details className="stake-bsc border p-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-display text-2xl italic">
        <span className="stake-pip" style={{ background: "#e0b15a" }} />
        <span className="stake-mark">BSC</span>
        {zh ? "TAPE 质押池" : "TAPE pools"}
      </summary>
      <details className="mt-1 text-xs leading-5 text-ink/60">
        <summary className="min-h-8 cursor-pointer">{zh ? "说明" : "Note"}</summary>
        <p className="mt-1">
          {zh
            ? "BNB/TAPE、DAGOU/TAPE、TAI/TAPE、UP/TAPE、BEM/TAPE、CBTC/TAPE、FAI/TAPE。首笔确定比例，其后按储备比例加入。期限 90、180、365、730 天，到期前不能取出。兑换费 0.20% 留在池内，另 0.20% 进 BSC 多签。年化只算留在池内的那一笔。合约没有管理员。仓位只能由本人到期后取出。"
            : "BNB/TAPE, DAGOU/TAPE, TAI/TAPE, UP/TAPE, BEM/TAPE, CBTC/TAPE, FAI/TAPE. The first deposit sets the ratio. Later deposits match reserves. Locks are 90, 180, 365 and 730 days. Nothing leaves early. A swap leaves 0.20% in the pool and sends 0.20% to the BSC multisig. APR counts only the amount left in the pool. No administrator. Only the owner can withdraw, and only after the lock."}
        </p>
      </details>
      {live === false ? (
        <div className="mt-3 grid gap-2">
          <p className="text-sm">{zh ? "池子还没部署。" : "The pools are not deployed."}</p>
          <p className="break-all font-mono text-[11px] text-ink/45">{BSC_TAPE_POOLS}</p>
          {safe ? (
            <button
              type="button"
              disabled={busy}
              className="min-h-11 bg-ink text-sm text-paper disabled:opacity-40"
              onClick={() => {
                if (!account) return;
                setBusy(true);
                deployBscTapePools(account)
                  .then(() => say(zh ? "BSC 质押池已部署。" : "The BSC pools are deployed."))
                  .catch(fail)
                  .finally(() => setBusy(false));
              }}
            >
              {zh ? "用多签部署" : "Deploy with the safe"}
            </button>
          ) : (
            <p className="text-xs text-ink/60">
              {zh ? "换成 BSC 多签再部署。" : "Switch to the BSC safe to deploy."} {BSC_SAFE}
            </p>
          )}
        </div>
      ) : null}
      {live ? (
        <div className="mt-3 grid gap-3">
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
            {BSC_POOL_META.map((row) => {
              const side = pools.find((item) => item.id === row.id);
              const rate = side ? bscPoolApr(side, priceOf(row.symbol0), priceOf(row.symbol1), row.dec0, row.dec1) : null;
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => {
                    setPick(row.id);
                    setAck(false);
                    setLeft("");
                    setRight("");
                  }}
                  className={`min-h-12 border px-2 text-left text-xs ${pick === row.id ? "border-ink bg-ink text-paper" : "border-gold"}`}
                >
                  <span className="block">{row.name}</span>
                  <span className={`block ${pick === row.id ? "text-paper/70" : "text-ink/45"}`}>
                    {zh ? "年化" : "APR"} {pct(rate)}
                  </span>
                </button>
              );
            })}
          </div>
          {pool && meta.token0 && pool.token0.toLowerCase() !== meta.token0.toLowerCase() ? (
            <p className="text-xs text-sell">{zh ? "池子合约和页面不一致。" : "The pool contract does not match this page."}</p>
          ) : pool ? (
            <>
              <p className="break-all font-mono text-[11px] text-ink/45">
                <a className="underline" href={`${BSC.explorer}/address/${BSC_TAPE_POOLS}`} target="_blank" rel="noreferrer">
                  {BSC_TAPE_POOLS}
                </a>
              </p>
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div>
                  <dt className="text-xs text-ink/50">{meta.symbol0}</dt>
                  <dd className="font-mono">{bscPoolText(pool.r0, meta.dec0)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink/50">{meta.symbol1}</dt>
                  <dd className="font-mono">{bscPoolText(pool.r1, meta.dec1)}</dd>
                </div>
              </dl>
              <p className="text-xs leading-5">
                {zh ? "年化" : "APR"} {pct(apr)}
                {apr == null ? (zh ? "。要等满一个整天，并且两边都有价格。" : ". It needs a full day and a price on both sides.") : null}
                {pool.prev0 > 0n || pool.prev1 > 0n
                  ? zh
                    ? ` 昨日手续费 ${bscPoolText(pool.prev0, meta.dec0)} ${meta.symbol0}、${bscPoolText(pool.prev1, meta.dec1)} ${meta.symbol1}。`
                    : ` Yesterday ${bscPoolText(pool.prev0, meta.dec0)} ${meta.symbol0} and ${bscPoolText(pool.prev1, meta.dec1)} ${meta.symbol1}.`
                  : zh
                    ? " 今天的手续费要过完这一天才会记进年化。"
                    : " Today's fee joins the APR after the day closes."}
              </p>
              <ul className="max-h-64 overflow-auto border border-gold/40">
                {mine.map((row) => {
                  const due = row.unlock * 1000 <= Date.now();
                  const label = BSC_POOL_TERMS[row.term];
                  const part = bscPoolShare(row.shares, pool);
                  const mineApr = apr;
                  return (
                    <li key={row.id} className="grid gap-2 border-t border-gold/30 px-2 py-2 text-xs sm:grid-cols-[1fr_auto] sm:items-center">
                      <span>
                        <span className="block">
                          #{row.id} {meta.name} · {label ? (zh ? label.zh : label.en) : "—"} · {zh ? "年化" : "APR"} {pct(mineApr)}
                        </span>
                        <span className="mt-1 block font-mono">
                          {bscPoolText(part.out0, meta.dec0)} {meta.symbol0} · {bscPoolText(part.out1, meta.dec1)} {meta.symbol1}
                        </span>
                        <span className="mt-1 block font-mono text-ink/50">{sgt(row.unlock)}</span>
                      </span>
                      <button
                        type="button"
                        disabled={busy || !due || !account}
                        className="min-h-8 border border-gold px-2 disabled:opacity-40"
                        onClick={() => {
                          if (!account) return;
                          setBusy(true);
                          removeBscTapePool(account, BigInt(row.id))
                            .then(() => say(zh ? "这笔已撤回。" : "That position is out."))
                            .catch(fail)
                            .finally(() => setBusy(false));
                        }}
                      >
                        {due ? (zh ? "撤回" : "Remove") : zh ? "未到期" : "Locked"}
                      </button>
                    </li>
                  );
                })}
                {mine.length === 0 ? (
                  <li className="px-2 py-3 text-sm text-ink/60">{zh ? "这个地址在这口池子里还没有仓。" : "This address has nothing in this pool."}</li>
                ) : null}
              </ul>
              <form
                className="grid gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!account) return;
                  setBusy(true);
                  addBscTapePool(account, pick, term, bscPoolUnits(left, meta.dec0), bscPoolUnits(right, meta.dec1))
                    .then(() => {
                      setLeft("");
                      setRight("");
                      setAck(false);
                      say(zh ? "已加进池子。到期才能撤回。" : "Added. It stays until the date.");
                    })
                    .catch(fail)
                    .finally(() => setBusy(false));
                }}
              >
                <label className="text-xs text-ink/55">
                  {meta.symbol0} · {zh ? "可用" : "Available"} {bscPoolText(balOf(meta.token0), meta.dec0)}
                  <input
                    value={left}
                    onChange={(event) => {
                      setLeft(event.target.value.replace(/[^\d.]/g, ""));
                      setAck(false);
                    }}
                    inputMode="decimal"
                    className="mt-1 min-h-11 w-full border border-gold bg-transparent px-2 font-mono text-sm text-ink outline-none"
                  />
                </label>
                <label className="text-xs text-ink/55">
                  {meta.symbol1} · {zh ? "可用" : "Available"} {bscPoolText(balOf(meta.token1), meta.dec1)}
                  <input
                    value={right}
                    onChange={(event) => {
                      setRight(event.target.value.replace(/[^\d.]/g, ""));
                      setAck(false);
                    }}
                    inputMode="decimal"
                    className="mt-1 min-h-11 w-full border border-gold bg-transparent px-2 font-mono text-sm text-ink outline-none"
                  />
                </label>
                <button
                  type="button"
                  className="min-h-11 justify-self-start text-left text-xs underline"
                  onClick={() => {
                    if (!pool || pool.shares === 0n || pool.r0 === 0n) {
                      say(zh ? "这是第一笔，两边自己填，这一笔定下比例。" : "This is the first deposit. Enter both sides. It sets the ratio.", true);
                      return;
                    }
                    try {
                      const amt0 = bscPoolUnits(left, meta.dec0);
                      quoteBscAdd(pick, amt0)
                        .then((amt1) => {
                          if (amt1 <= 0n) {
                            say(zh ? "按比例算出来是 0。" : "The ratio rounds to zero.", true);
                            return;
                          }
                          setRight(bscPoolPlain(amt1, meta.dec1));
                          setAck(false);
                          say(zh ? "已按池子比例填上另一边。" : "Filled the other side at the pool ratio.");
                        })
                        .catch(fail);
                    } catch {
                      say(zh ? "先填左边的数量。" : "Enter the left amount first.", true);
                    }
                  }}
                >
                  {zh ? "按池子比例填" : "Fill at the pool ratio"}
                </button>
                <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
                  {BSC_POOL_TERMS.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => {
                        setTerm(row.id);
                        setAck(false);
                      }}
                      className={`min-h-10 border px-1 text-xs ${term === row.id ? "border-ink bg-ink text-paper" : "border-gold"}`}
                    >
                      {zh ? row.zh : row.en}
                    </button>
                  ))}
                </div>
                <p className="border border-sell/40 px-2 py-2 text-xs leading-5">
                  {zh
                    ? `锁到 ${sgt(Math.floor(Date.now() / 1000) + (BSC_POOL_TERMS[term]?.days ?? 0) * 86400)}（新加坡）。到期前不能取。`
                    : `Locked until ${sgt(Math.floor(Date.now() / 1000) + (BSC_POOL_TERMS[term]?.days ?? 0) * 86400)} Singapore time. Nothing comes out early.`}
                </p>
                <label className="flex gap-2 text-xs">
                  <input type="checkbox" checked={ack} onChange={(event) => setAck(event.target.checked)} />
                  {zh ? "我知道到期前不能取" : "I know this cannot come out early"}
                </label>
                <button type="submit" disabled={busy || !account || !ack} className="min-h-11 bg-ink text-paper disabled:opacity-40">
                  {zh ? "加进这口池" : "Add to this pool"}
                </button>
              </form>
              <form
                className="grid gap-2 border-t border-gold/30 pt-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!account) return;
                  setBusy(true);
                  swapBscTapePool(account, pick, zeroIn, bscPoolUnits(swapAmt, zeroIn ? meta.dec0 : meta.dec1))
                    .then(() => {
                      setSwapAmt("");
                      say(zh ? "已兑换。千分之二留在池内，千分之二已进多签。" : "Swapped. 0.20% stayed in the pool. 0.20% went to the multisig.");
                    })
                    .catch(fail)
                    .finally(() => setBusy(false));
                }}
              >
                <div className="grid grid-cols-2 border border-gold text-xs">
                  <button type="button" className={`min-h-10 ${zeroIn ? "bg-ink text-paper" : ""}`} onClick={() => setZeroIn(true)}>
                    {meta.symbol0} → {meta.symbol1}
                  </button>
                  <button type="button" className={`min-h-10 ${!zeroIn ? "bg-ink text-paper" : ""}`} onClick={() => setZeroIn(false)}>
                    {meta.symbol1} → {meta.symbol0}
                  </button>
                </div>
                <label className="text-xs text-ink/55">
                  {zh ? "兑换数量" : "Swap amount"}
                  <input
                    value={swapAmt}
                    onChange={(event) => setSwapAmt(event.target.value.replace(/[^\d.]/g, ""))}
                    inputMode="decimal"
                    className="mt-1 min-h-11 w-full border border-gold bg-transparent px-2 font-mono text-sm text-ink outline-none"
                  />
                </label>
                <p className="text-xs text-ink/60">
                  {zh ? "大约到账" : "About"} {swapOut ?? "—"} {zeroIn ? meta.symbol1 : meta.symbol0}
                  {zh ? "。池内千分之二，多签千分之二。" : ". 0.20% stays in the pool. 0.20% goes to the multisig."}
                </p>
                <button type="submit" disabled={busy || !account || !swapOut} className="min-h-11 border border-gold text-sm disabled:opacity-40">
                  {zh ? "兑换" : "Swap"}
                </button>
              </form>
            </>
          ) : (
            <p className="text-xs text-ink/60">{zh ? "正在读池子。" : "Reading the pools."}</p>
          )}
        </div>
      ) : null}
      {live == null && open ? <p className="mt-2 text-xs text-ink/60">{zh ? "正在读。" : "Reading."}</p> : null}
      {note ? <p className={`mt-2 text-xs leading-5 ${bad ? "text-sell" : ""}`}>{note}</p> : null}
    </details>
  );
}
