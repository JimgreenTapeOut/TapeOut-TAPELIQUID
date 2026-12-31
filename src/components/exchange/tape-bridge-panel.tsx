import { useEffect, useState } from "react";
import { formatEther, parseUnits } from "viem";
import { BSC } from "@/lib/bsc";
import { BSC_SAFE, XLAYER_SAFE } from "@/lib/chain-marks";
import {
  armTapeSide,
  deployTapeSide,
  quoteTapeBridge,
  readTapeBridge,
  sendTapeBridge,
  tapeAmountText,
  tapeBalance,
  TAPE_ADAPTER,
  TAPE_BSC,
  wireTapeSide,
  type TapeBridgeQuote,
  type TapeBridgeStatus,
} from "@/lib/tape-bridge";
import { XLAYER } from "@/lib/xlayer";

function short(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function TapeBridgePanel({ account, zh }: { account: string | null; zh: boolean }) {
  const [open, setOpen] = useState(false);
  const [toBsc, setToBsc] = useState(true);
  const [amt, setAmt] = useState("");
  const [status, setStatus] = useState<TapeBridgeStatus | null>(null);
  const [bal, setBal] = useState<bigint | null>(null);
  const [quote, setQuote] = useState<TapeBridgeQuote | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const amount = /^[0-9]*\.?[0-9]+$/.test(amt.trim())
    ? (() => {
        try {
          return parseUnits(amt.trim(), 8);
        } catch {
          return null;
        }
      })()
    : null;
  const xSafe = account?.toLowerCase() === XLAYER_SAFE.toLowerCase();
  const bSafe = account?.toLowerCase() === BSC_SAFE.toLowerCase();

  useEffect(() => {
    let dead = false;
    readTapeBridge()
      .then((next) => {
        if (!dead) setStatus(next);
      })
      .catch(() => {
        if (!dead) setStatus(null);
      });
    return () => {
      dead = true;
    };
  }, [busy]);

  useEffect(() => {
    if (!open || !account || !status?.ready) {
      setBal(null);
      return;
    }
    let dead = false;
    tapeBalance(toBsc, account)
      .then((value) => {
        if (!dead) setBal(value);
      })
      .catch(() => {
        if (!dead) setBal(null);
      });
    return () => {
      dead = true;
    };
  }, [open, account, toBsc, status?.ready, busy]);

  useEffect(() => {
    if (!open || !account || !amount || !status?.ready) {
      setQuote(null);
      return;
    }
    let dead = false;
    quoteTapeBridge(toBsc, account, amount)
      .then((next) => {
        if (!dead) setQuote(next);
      })
      .catch(() => {
        if (!dead) setQuote(null);
      });
    return () => {
      dead = true;
    };
  }, [open, account, toBsc, amount, status?.ready]);

  const run = (task: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setBad(false);
    setNote(null);
    task()
      .then(() => setNote(ok))
      .catch((err) => {
        const code = err instanceof Error ? err.message : "";
        setBad(true);
        setNote(
          code === "safe"
            ? zh
              ? "这个钱包不是这条链的多签。"
              : "This wallet is not that chain's safe."
            : code === "closed"
              ? zh
                ? "还没配对，没有转出。"
                : "It is not paired, so nothing was sent."
              : code === "balance"
                ? zh
                  ? "这个地址上的 TAPE 不够。"
                  : "This address does not have enough TAPE."
                : /rejected|denied|cancel/i.test(code)
                  ? zh
                    ? "已取消。"
                    : "Cancelled."
                  : /insufficient|funds/i.test(code)
                    ? zh
                      ? toBsc
                        ? "OKB 不够付桥的消息费。"
                        : "BNB 不够付桥的消息费。"
                      : toBsc
                        ? "Not enough OKB for the bridge fee."
                        : "Not enough BNB for the bridge fee."
                    : zh
                      ? "没有完成。"
                      : "It did not finish.",
        );
      })
      .finally(() => setBusy(false));
  };

  return (
    <div className="border border-gold/40">
      <button
        type="button"
        className="flex min-h-11 w-full items-center justify-between px-3 text-left"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="text-sm">{zh ? "TAPE 跨链" : "TAPE bridge"}</span>
        <span className="text-xs text-ink/50">
          {status?.ready ? (zh ? "可转" : "Open") : status?.adapterPeer && status?.bscPeer ? (zh ? "通道未开" : "Path closed") : zh ? "未开放" : "Closed"} {open ? (zh ? "收起" : "Hide") : zh ? "打开" : "Open"}
        </span>
      </button>
      {open ? (
        <div className="grid gap-2 border-t border-gold/30 px-3 py-3">
          <p className="text-xs leading-5">
            {status?.ready
              ? zh
                ? "通道已开。X Layer 锁住现在这份 TAPE，BSC 上铸出 8 位小数的对应币。转回去就烧掉那边的币，这边解锁。只扣你签名的这一笔，授完就清掉。"
                : "The path is open. X Layer locks the existing TAPE and BSC mints the 8-decimal twin. The return trip burns that twin and unlocks here. Only the amount you sign is taken, and the approval is cleared after."
              : zh
                ? "X Layer 锁住现在这份 TAPE。BSC 上是 8 位小数的对应币，只有桥的消息能铸。验证通道打开之前，这里不转。"
                : "X Layer locks the existing TAPE. BSC holds an 8-decimal twin that only a bridge message can mint. Nothing moves until the verification path is open."}
          </p>
          {status?.ready ? (
            <>
              <div className="grid grid-cols-2 border border-gold text-sm">
                <button type="button" className={`min-h-11 ${toBsc ? "bg-ink text-paper" : ""}`} onClick={() => setToBsc(true)}>
                  X Layer → BSC
                </button>
                <button type="button" className={`min-h-11 ${!toBsc ? "bg-ink text-paper" : ""}`} onClick={() => setToBsc(false)}>
                  BSC → X Layer
                </button>
              </div>
              <input
                value={amt}
                onChange={(event) => setAmt(event.target.value)}
                inputMode="decimal"
                placeholder={zh ? "TAPE 数量" : "TAPE amount"}
                className="min-h-12 border border-gold/50 bg-transparent px-2 font-mono text-sm"
              />
              <button
                type="button"
                className="text-left text-xs text-ink/55"
                onClick={() => {
                  if (bal && bal > 0n) setAmt(tapeAmountText(bal));
                }}
              >
                {zh ? "可转" : "Available"} {bal == null ? "—" : tapeAmountText(bal)} TAPE
              </button>
              <p className="text-xs leading-5">
                {zh ? "这次到账" : "Arrives"} {quote ? tapeAmountText(quote.received) : "—"} TAPE ·{" "}
                {zh ? "尾数留下" : "Dust stays"} {quote ? tapeAmountText(quote.sent - quote.received) : "—"} ·{" "}
                {toBsc ? "OKB" : "BNB"} {quote ? formatEther(quote.nativeFee) : "—"}
              </p>
              <button
                type="button"
                disabled={busy || !account || !amount}
                className="min-h-12 bg-ink text-sm text-paper disabled:opacity-40"
                onClick={() => {
                  if (!account || !amount) return;
                  run(
                    () => sendTapeBridge(toBsc, account, amount),
                    zh ? "已提交。到账要等桥的消息。" : "Submitted. It arrives with the bridge message.",
                  );
                }}
              >
                {toBsc ? (zh ? "签名转到 BSC" : "Sign to BSC") : zh ? "签名转回 X Layer" : "Sign back to X Layer"}
              </button>
            </>
          ) : (
            <div className="grid gap-2">
              <p className="text-xs leading-5 text-ink/70">
                {zh ? "X Layer 多签" : "X Layer safe"} {short(XLAYER_SAFE)}
                {status?.adapterLive ? (status.pathX ? (zh ? " · 通道已开" : " · path open") : status.adapterPeer ? (zh ? " · 还差接收验证人" : " · receive DVNs missing") : zh ? " · 已部署" : " · deployed") : zh ? " · 未部署" : " · not deployed"}
                {" · "}
                {zh ? "BSC 多签" : "BSC safe"} {short(BSC_SAFE)}
                {status?.bscLive ? (status.pathB ? (zh ? " · 通道已开" : " · path open") : status.bscPeer ? (zh ? " · 还差接收验证人" : " · receive DVNs missing") : zh ? " · 已部署" : " · deployed") : zh ? " · 未部署" : " · not deployed"}
              </p>
              {xSafe && !status?.adapterLive ? (
                <button
                  type="button"
                  disabled={busy}
                  className="min-h-11 border border-gold text-sm disabled:opacity-40"
                  onClick={() => run(() => deployTapeSide("xlayer"), zh ? "X Layer 锁仓已部署。" : "The X Layer lock is deployed.")}
                >
                  {zh ? "部署 X Layer 锁仓" : "Deploy the X Layer lock"}
                </button>
              ) : null}
              {xSafe && status?.adapterLive && !status.adapterPeer ? (
                <button
                  type="button"
                  disabled={busy}
                  className="min-h-11 border border-gold text-sm disabled:opacity-40"
                  onClick={() => run(() => wireTapeSide("xlayer"), zh ? "X Layer 已配对到 BSC。" : "X Layer now trusts BSC.")}
                >
                  {zh ? "X Layer 多签配对" : "Pair from the X Layer safe"}
                </button>
              ) : null}
              {bSafe && !status?.bscLive ? (
                <button
                  type="button"
                  disabled={busy}
                  className="min-h-11 border border-gold text-sm disabled:opacity-40"
                  onClick={() => run(() => deployTapeSide("bsc"), zh ? "BSC 对应币已部署。" : "The BSC twin is deployed.")}
                >
                  {zh ? "部署 BSC 对应币" : "Deploy the BSC twin"}
                </button>
              ) : null}
              {bSafe && status?.bscLive && !status.bscPeer ? (
                <button
                  type="button"
                  disabled={busy}
                  className="min-h-11 border border-gold text-sm disabled:opacity-40"
                  onClick={() => run(() => wireTapeSide("bsc"), zh ? "BSC 已配对到 X Layer。" : "BSC now trusts X Layer.")}
                >
                  {zh ? "BSC 多签配对" : "Pair from the BSC safe"}
                </button>
              ) : null}
              {xSafe && status?.adapterPeer && !status.pathX ? (
                <button
                  type="button"
                  disabled={busy}
                  className="min-h-11 border border-gold text-sm disabled:opacity-40"
                  onClick={() => run(() => armTapeSide("xlayer"), zh ? "X Layer 验证通道已打开。" : "The X Layer path is open.")}
                >
                  {zh ? "写入 X Layer 接收验证人" : "Set the X Layer receive DVNs"}
                </button>
              ) : null}
              {bSafe && status?.bscPeer && !status.pathB ? (
                <button
                  type="button"
                  disabled={busy}
                  className="min-h-11 border border-gold text-sm disabled:opacity-40"
                  onClick={() => run(() => armTapeSide("bsc"), zh ? "BSC 验证通道已打开。" : "The BSC path is open.")}
                >
                  {zh ? "写入 BSC 接收验证人" : "Set the BSC receive DVNs"}
                </button>
              ) : null}
              {status?.adapterPeer && status.bscPeer && (!status.pathX || !status.pathB) && !xSafe && !bSafe ? (
                <p className="text-sm leading-6">
                  {zh
                    ? "发送验证人已经写上，报价也能过。接收验证人还是空的，币发过去对面收不到。两个多签各再签一笔。"
                    : "Send DVNs are set and quotes work. Receive DVNs are still empty, so the other side cannot take the tokens. One more signature on each safe."}
                </p>
              ) : null}
            </div>
          )}
          <p className="break-all font-mono text-[11px] text-ink/40">
            <a className="underline" href={`${XLAYER.explorer}/address/${TAPE_ADAPTER}`} target="_blank" rel="noreferrer">
              X Layer {short(TAPE_ADAPTER)}
            </a>
            {" · "}
            <a className="underline" href={`${BSC.explorer}/address/${TAPE_BSC}`} target="_blank" rel="noreferrer">
              BSC {short(TAPE_BSC)}
            </a>
          </p>
          {note ? <p className={`text-sm leading-6 ${bad ? "text-sell" : ""}`}>{note}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

