import {
  concat,
  createPublicClient,
  encodeFunctionData,
  formatUnits,
  getAddress,
  http,
  keccak256,
  parseAbi,
  parseUnits,
  toHex,
  type Hex,
} from "viem";
import { BSC, BNB_GAS_RESERVE, connectBsc } from "@/lib/bsc";
import { BSC_SAFE } from "@/lib/chain-marks";
import { BSC_TAPE_POOLS_INIT } from "@/lib/bsc-tape-pools-code";
import { TAPE_BSC } from "@/lib/tape-bridge";
import { ensureProvider } from "@/lib/wallet";

export const BSC_TAPE_POOLS_FACTORY = "0x4e59b44847b379578588920cA78FbF26c0B4956C" as const;
export const BSC_TAPE_POOLS_SALT = keccak256(toHex("tapeliquid-bsc-tape-pools-v1"));

function create2(init: Hex): Hex {
  const hash = keccak256(concat(["0xff", BSC_TAPE_POOLS_FACTORY, BSC_TAPE_POOLS_SALT, keccak256(init)]));
  return getAddress(`0x${hash.slice(-40)}`);
}

/** No admin. Only the BSC safe can send the deploy from this page. */
export const BSC_TAPE_POOLS = create2(BSC_TAPE_POOLS_INIT);

export const BSC_POOL_TERMS = [
  { id: 0, zh: "三个月", en: "3 months", days: 90 },
  { id: 1, zh: "六个月", en: "6 months", days: 180 },
  { id: 2, zh: "一年", en: "1 year", days: 365 },
  { id: 3, zh: "两年", en: "2 years", days: 730 },
] as const;

const DAGOU = "0x39b58c3930d4352b2e4d8697ea6188c864455555" as const;
const FAI = "0x82d24443bfd28bc58a505f5fa75fbcb474e41111" as const;
const CBTC = "0x18d0e455b3491e09210292d3953157a4bf104444" as const;

export const BSC_POOL_META = [
  { id: 0, name: "BNB/TAPE", token0: null, token1: TAPE_BSC, symbol0: "BNB", symbol1: "TAPE", dec0: 18, dec1: 8 },
  { id: 1, name: "DAGOU/TAPE", token0: DAGOU, token1: TAPE_BSC, symbol0: "DAGOU", symbol1: "TAPE", dec0: 18, dec1: 8 },
  { id: 2, name: "TAI/TAPE", token0: BSC.tai, token1: TAPE_BSC, symbol0: "TAI", symbol1: "TAPE", dec0: 18, dec1: 8 },
  { id: 3, name: "UP/TAPE", token0: BSC.up, token1: TAPE_BSC, symbol0: "UP", symbol1: "TAPE", dec0: 18, dec1: 8 },
  { id: 4, name: "BEM/TAPE", token0: BSC.bem, token1: TAPE_BSC, symbol0: "BEM", symbol1: "TAPE", dec0: 8, dec1: 8 },
  { id: 5, name: "CBTC/TAPE", token0: CBTC, token1: TAPE_BSC, symbol0: "CBTC", symbol1: "TAPE", dec0: 18, dec1: 8 },
  { id: 6, name: "FAI/TAPE", token0: FAI, token1: TAPE_BSC, symbol0: "FAI", symbol1: "TAPE", dec0: 18, dec1: 8 },
] as const;

export type BscPoolSide = {
  id: number;
  token0: Hex;
  token1: Hex;
  r0: bigint;
  r1: bigint;
  shares: bigint;
  day0: bigint;
  day1: bigint;
  prev0: bigint;
  prev1: bigint;
  day: number;
};

export type BscPoolSeat = {
  id: string;
  pool: number;
  term: number;
  unlock: number;
  shares: bigint;
};

const abi = parseAbi([
  "function pools(uint256) view returns (address token0, address token1, uint8 dec0, uint8 dec1, uint256 r0, uint256 r1, uint256 shares, uint256 day0, uint256 day1, uint256 prev0, uint256 prev1, uint64 day)",
  "function seats(uint256) view returns (address owner, uint8 pool, uint8 term, uint64 unlock, uint256 shares)",
  "function ownedCount(address) view returns (uint256)",
  "function ownedId(address,uint256) view returns (uint256)",
  "function quoteAdd(uint8,uint256) view returns (uint256 amt1, uint256 sharesOut)",
  "function previewSwap(uint8,bool,uint256) view returns (uint256 fee, uint256 out)",
  "function add(uint8,uint8,uint256,uint256) payable returns (uint256)",
  "function remove(uint256)",
  "function swap(uint8,bool,uint256,uint256) payable returns (uint256)",
]);

const erc20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
]);

const client = createPublicClient({ transport: http(BSC.rpc, { timeout: 12_000 }) });

export function bscPoolUnits(text: string, decimals: number): bigint {
  const clean = text.trim();
  if (!clean || !/^\d+(\.\d+)?$/.test(clean)) throw new Error("amount");
  return parseUnits(clean, decimals);
}

export function bscPoolText(amount: bigint, decimals: number, digits = 4): string {
  const n = Number(formatUnits(amount, decimals));
  if (!Number.isFinite(n)) return formatUnits(amount, decimals);
  return n.toLocaleString("en-US", { maximumFractionDigits: digits });
}

export function bscPoolPlain(amount: bigint, decimals: number): string {
  const [whole, frac = ""] = formatUnits(amount, decimals).split(".");
  const trimmed = frac.replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

export async function bscPoolsLive(): Promise<boolean> {
  const code = await client.getBytecode({ address: BSC_TAPE_POOLS });
  return Boolean(code && code !== "0x");
}

export async function readBscTapePools(account: string | null): Promise<{ live: boolean; pools: BscPoolSide[]; seats: BscPoolSeat[]; balances: Record<string, bigint> }> {
  const live = await bscPoolsLive();
  if (!live) return { live: false, pools: [], seats: [], balances: {} };
  const pools = await Promise.all(
    BSC_POOL_META.map(async (meta) => {
      const row = await client.readContract({ address: BSC_TAPE_POOLS, abi, functionName: "pools", args: [BigInt(meta.id)] });
      return {
        id: meta.id,
        token0: row[0],
        token1: row[1],
        r0: row[4],
        r1: row[5],
        shares: row[6],
        day0: row[7],
        day1: row[8],
        prev0: row[9],
        prev1: row[10],
        day: Number(row[11]),
      } satisfies BscPoolSide;
    }),
  );
  const who = account as Hex | null;
  const tokens = [...new Set(BSC_POOL_META.flatMap((meta) => [meta.token0, meta.token1].filter((token): token is Hex => Boolean(token))))];
  const balances: Record<string, bigint> = {};
  if (who) {
    const [bnb, ...rest] = await Promise.all([
      client.getBalance({ address: who }),
      ...tokens.map((token) => client.readContract({ address: token, abi: erc20, functionName: "balanceOf", args: [who] })),
    ]);
    balances.bnb = bnb;
    tokens.forEach((token, index) => {
      balances[token.toLowerCase()] = rest[index] ?? 0n;
    });
  }
  const seats: BscPoolSeat[] = [];
  if (who) {
    const count = Number(await client.readContract({ address: BSC_TAPE_POOLS, abi, functionName: "ownedCount", args: [who] }));
    const start = Math.max(0, count - 30);
    const ids = await Promise.all(
      Array.from({ length: count - start }, (_, i) =>
        client.readContract({ address: BSC_TAPE_POOLS, abi, functionName: "ownedId", args: [who, BigInt(start + i)] }),
      ),
    );
    const rows = await Promise.all(ids.map((id) => client.readContract({ address: BSC_TAPE_POOLS, abi, functionName: "seats", args: [id] })));
    rows.forEach((row, index) => {
      if (row[4] === 0n) return;
      if (row[0].toLowerCase() !== who.toLowerCase()) return;
      seats.push({ id: ids[index].toString(), pool: Number(row[1]), term: Number(row[2]), unlock: Number(row[3]), shares: row[4] });
    });
  }
  return { live: true, pools, seats, balances };
}

export async function quoteBscAdd(id: number, amt0: bigint): Promise<bigint> {
  const row = await client.readContract({ address: BSC_TAPE_POOLS, abi, functionName: "quoteAdd", args: [id, amt0] });
  return row[0];
}

export async function previewBscSwap(id: number, zeroIn: boolean, amountIn: bigint): Promise<{ fee: bigint; out: bigint }> {
  const row = await client.readContract({
    address: BSC_TAPE_POOLS,
    abi,
    functionName: "previewSwap",
    args: [id, zeroIn, amountIn],
  });
  return { fee: row[0], out: row[1] };
}

async function tx(from: string, to: Hex, data: Hex, value = 0n): Promise<Hex> {
  await connectBsc();
  const eth = await ensureProvider();
  const params: { from: string; to: Hex; data: Hex; chainId: Hex; value?: Hex } = { from, to, data, chainId: "0x38" };
  if (value > 0n) params.value = `0x${value.toString(16)}`;
  const hash = (await eth.request({ method: "eth_sendTransaction", params: [params] })) as Hex;
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error("revert");
  return hash;
}

async function allow(from: string, token: Hex, need: bigint) {
  const allowance = await client.readContract({
    address: token,
    abi: erc20,
    functionName: "allowance",
    args: [from as Hex, BSC_TAPE_POOLS],
  });
  if (allowance >= need) return;
  if (allowance > 0n) throw new Error("more");
  await tx(from, token, encodeFunctionData({ abi: erc20, functionName: "approve", args: [BSC_TAPE_POOLS, need] }));
}

export async function deployBscTapePools(from: string): Promise<Hex> {
  if (from.toLowerCase() !== BSC_SAFE.toLowerCase()) throw new Error("safe");
  if (await bscPoolsLive()) throw new Error("live");
  return tx(from, BSC_TAPE_POOLS_FACTORY, concat([BSC_TAPE_POOLS_SALT, BSC_TAPE_POOLS_INIT]));
}

export async function addBscTapePool(from: string, id: number, term: number, amt0: bigint, amt1: bigint): Promise<Hex> {
  const meta = BSC_POOL_META[id];
  if (!meta || term < 0 || term > 3 || amt0 <= 0n || amt1 <= 0n) throw new Error("amount");
  if (meta.token0) await allow(from, meta.token0, amt0);
  else {
    const held = await client.getBalance({ address: from as Hex });
    if (held < amt0 + BNB_GAS_RESERVE) throw new Error("gas");
  }
  await allow(from, meta.token1, amt1);
  const data = encodeFunctionData({ abi, functionName: "add", args: [id, term, amt0, amt1] });
  await client.call({ account: from as Hex, to: BSC_TAPE_POOLS, data, value: meta.token0 ? 0n : amt0 });
  return tx(from, BSC_TAPE_POOLS, data, meta.token0 ? 0n : amt0);
}

export async function removeBscTapePool(from: string, id: bigint): Promise<Hex> {
  const data = encodeFunctionData({ abi, functionName: "remove", args: [id] });
  await client.call({ account: from as Hex, to: BSC_TAPE_POOLS, data });
  return tx(from, BSC_TAPE_POOLS, data);
}

export async function swapBscTapePool(from: string, id: number, zeroIn: boolean, amountIn: bigint): Promise<Hex> {
  const meta = BSC_POOL_META[id];
  if (!meta || amountIn <= 0n) throw new Error("amount");
  const tokenIn = zeroIn ? meta.token0 : meta.token1;
  if (tokenIn) await allow(from, tokenIn, amountIn);
  else {
    const held = await client.getBalance({ address: from as Hex });
    if (held < amountIn + BNB_GAS_RESERVE) throw new Error("gas");
  }
  const preview = await previewBscSwap(id, zeroIn, amountIn);
  if (preview.out <= 0n) throw new Error("empty");
  const minOut = (preview.out * 99n) / 100n;
  const data = encodeFunctionData({ abi, functionName: "swap", args: [id, zeroIn, amountIn, minOut] });
  const value = tokenIn ? 0n : amountIn;
  await client.call({ account: from as Hex, to: BSC_TAPE_POOLS, data, value });
  return tx(from, BSC_TAPE_POOLS, data, value);
}

export function bscPoolShare(shares: bigint, pool: BscPoolSide | undefined): { out0: bigint; out1: bigint } {
  if (!pool || pool.shares === 0n || shares === 0n) return { out0: 0n, out1: 0n };
  return { out0: (shares * pool.r0) / pool.shares, out1: (shares * pool.r1) / pool.shares };
}

/** Yesterday's fee over today's reserves, times 365. Null until a full day has closed or a price is missing. */
export function bscPoolApr(pool: BscPoolSide, px0: number, px1: number, dec0: number, dec1: number): number | null {
  if (!(px0 > 0) || !(px1 > 0) || pool.shares === 0n) return null;
  const usd = (amount: bigint, dec: number, px: number) => Number(formatUnits(amount, dec)) * px;
  const tvl = usd(pool.r0, dec0, px0) + usd(pool.r1, dec1, px1);
  const fee = usd(pool.prev0, dec0, px0) + usd(pool.prev1, dec1, px1);
  if (!(tvl > 0) || !(fee > 0)) return null;
  return (fee / tvl) * 365 * 100;
}
