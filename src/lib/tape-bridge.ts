import {
  concat,
  createPublicClient,
  encodeAbiParameters,
  encodeFunctionData,
  formatUnits,
  getAddress,
  http,
  keccak256,
  pad,
  parseAbi,
  toHex,
  type Hex,
} from "viem";
import { BSC, connectBsc } from "@/lib/bsc";
import { BSC_SAFE, XLAYER_SAFE } from "@/lib/chain-marks";
import { TAPE_BSC_INIT, TAPE_ADAPTER_INIT } from "@/lib/tape-bridge-code";
import { TAPE_TOKEN } from "@/lib/tape-pool";
import { ensureProvider } from "@/lib/wallet";
import { connectXLayer, XLAYER } from "@/lib/xlayer";

export const TAPE_BRIDGE_FACTORY = "0x4e59b44847b379578588920cA78FbF26c0B4956C" as const;
export const TAPE_BRIDGE_SALT = keccak256(toHex("tapeliquid-tape-bridge-v1"));
export const X_EID = 30274;
export const BSC_EID = 30102;
const OPTIONS = "0x000301001101000000000000000000000000000249f0" as Hex;

const oftAbi = parseAbi([
  "function quoteOFT((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd) _sendParam) view returns ((uint256 minAmountLD, uint256 maxAmountLD) oftLimit, (int256 feeAmountLD, string description)[] oftFeeDetails, (uint256 amountSentLD, uint256 amountReceivedLD) oftReceipt)",
  "function quoteSend((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd) _sendParam, bool _payInLzToken) view returns ((uint256 nativeFee, uint256 lzTokenFee))",
  "function send((uint32 dstEid, bytes32 to, uint256 amountLD, uint256 minAmountLD, bytes extraOptions, bytes composeMsg, bytes oftCmd) _sendParam, (uint256 nativeFee, uint256 lzTokenFee) _fee, address _refundAddress) payable",
  "function peers(uint32) view returns (bytes32)",
  "function setPeer(uint32,bytes32)",
  "function owner() view returns (address)",
]);
const erc20 = parseAbi([
  "function approve(address,uint256) returns (bool)",
  "function allowance(address,address) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
]);

const xlayer = createPublicClient({ transport: http(XLAYER.rpc, { timeout: 12_000 }) });
const bsc = createPublicClient({ transport: http(BSC.rpc, { timeout: 12_000 }) });

function create2(init: Hex): Hex {
  const hash = keccak256(concat(["0xff", TAPE_BRIDGE_FACTORY, TAPE_BRIDGE_SALT, keccak256(init)]));
  return getAddress(`0x${hash.slice(-40)}`);
}

/** X Layer lock of the existing TAPE. Owner is the X Layer safe. */
export const TAPE_ADAPTER = create2(TAPE_ADAPTER_INIT);
/** BSC TAPE. It only mints when the X Layer lock sends a message. Owner is the BSC safe. */
export const TAPE_BSC = create2(TAPE_BSC_INIT);

export type TapeBridgeQuote = { sent: bigint; received: bigint; nativeFee: bigint };
export type TapeBridgeStatus = {
  adapterLive: boolean;
  bscLive: boolean;
  adapterPeer: boolean;
  bscPeer: boolean;
  pathX: boolean;
  pathB: boolean;
  ready: boolean;
};

const ENDPOINT = "0x1a44076050125825900e736c501f859c50fE728c" as const;
const X_SEND_LIB = "0xe1844c5D63a9543023008D332Bd3d2e6f1FE1043" as const;
const X_RECV_LIB = "0x2367325334447C5E1E0f1b3a6fB947b262F58312" as const;
const BSC_SEND_LIB = "0x9F8C645f2D0b2159767Bd6E0839DE4BE49e823DE" as const;
const BSC_RECV_LIB = "0xB217266c3A98C8B2709Ee26836C98cf12f6cCEC1" as const;
const X_EXEC =
  "0x0000000000000000000000000000000000000000000000000000000000002710000000000000000000000000cce466a522984415bc91338c232d98869193d46e" as Hex;
const BSC_EXEC =
  "0x00000000000000000000000000000000000000000000000000000000000027100000000000000000000000003ebd570ed38b1b3b4bc886999fcf507e9d584859" as Hex;
const ulnType = [
  {
    type: "tuple",
    components: [
      { name: "confirmations", type: "uint64" },
      { name: "requiredDVNCount", type: "uint8" },
      { name: "optionalDVNCount", type: "uint8" },
      { name: "optionalDVNThreshold", type: "uint8" },
      { name: "requiredDVNs", type: "address[]" },
      { name: "optionalDVNs", type: "address[]" },
    ],
  },
] as const;
function uln(confirmations: number, required: Hex[], optional: Hex[], threshold: number): Hex {
  return encodeAbiParameters(ulnType, [
    {
      confirmations: BigInt(confirmations),
      requiredDVNCount: required.length,
      optionalDVNCount: optional.length,
      optionalDVNThreshold: threshold,
      requiredDVNs: required,
      optionalDVNs: optional,
    },
  ]);
}
const X_SEND_ULN = uln(
  20,
  ["0x28af4dADbc5066e994986E8bb105240023dC44B6", "0x9C061c9A4782294eeF65ef28Cb88233A987F4bdD"],
  ["0x047d9DBe4fC6B5c916F37237F547f9F42809935a", "0xDd7B5E1dB4AaFd5C8EC3b764eFB8ed265Aa5445B"],
  1,
);
const X_RECV_ULN = uln(
  20,
  ["0x9C061c9A4782294eeF65ef28Cb88233A987F4bdD"],
  [
    "0x047d9DBe4fC6B5c916F37237F547f9F42809935a",
    "0x28af4dADbc5066e994986E8bb105240023dC44B6",
    "0xDd7B5E1dB4AaFd5C8EC3b764eFB8ed265Aa5445B",
  ],
  2,
);
const BSC_ULN = uln(
  20,
  ["0x31F748a368a893Bdb5aBB67ec95F232507601A73", "0xfD6865c841c2d64565562fCc7e05e619A30615f0"],
  ["0x247624e2143504730aeC22912ed41F092498bEf2", "0xfA9bA83C102283958B997Adc8B44ED3A3CdB5dDa"],
  1,
);
const libAbi = parseAbi([
  "function getAppUlnConfig(address oapp, uint32 eid) view returns ((uint64 confirmations, uint8 requiredDVNCount, uint8 optionalDVNCount, uint8 optionalDVNThreshold, address[] requiredDVNs, address[] optionalDVNs))",
]);
const epAbi = parseAbi([
  "function setSendLibrary(address oapp, uint32 eid, address lib)",
  "function setReceiveLibrary(address oapp, uint32 eid, address lib, uint256 grace)",
  "function setConfig(address oapp, address lib, (uint32 eid, uint32 configType, bytes config)[] params)",
  "function getConfig(address oapp, address lib, uint32 eid, uint32 configType) view returns (bytes)",
  "function isDefaultSendLibrary(address sender, uint32 dstEid) view returns (bool)",
  "function getReceiveLibrary(address receiver, uint32 srcEid) view returns (address lib, bool isDefault)",
]);

function same(peer: Hex, account: string): boolean {
  return peer.toLowerCase() === pad(account as Hex).toLowerCase();
}

function sameBytes(a: Hex, b: Hex): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

async function pathOpen(
  client: typeof xlayer,
  oapp: Hex,
  eid: number,
  sendLib: Hex,
  recvLib: Hex,
  exec: Hex,
  sendUln: Hex,
  recvUln: Hex,
): Promise<boolean> {
  try {
    const [sendDefault, recv, gotExec, gotSend, gotRecv] = await Promise.all([
      client.readContract({ address: ENDPOINT, abi: epAbi, functionName: "isDefaultSendLibrary", args: [oapp, eid] }),
      client.readContract({ address: ENDPOINT, abi: epAbi, functionName: "getReceiveLibrary", args: [oapp, eid] }),
      client.readContract({ address: ENDPOINT, abi: epAbi, functionName: "getConfig", args: [oapp, sendLib, eid, 1] }),
      client.readContract({ address: ENDPOINT, abi: epAbi, functionName: "getConfig", args: [oapp, sendLib, eid, 2] }),
      client.readContract({ address: ENDPOINT, abi: epAbi, functionName: "getConfig", args: [oapp, recvLib, eid, 2] }),
    ]);
    return !sendDefault && !recv[1] && sameBytes(gotExec, exec) && sameBytes(gotSend, sendUln) && sameBytes(gotRecv, recvUln);
  } catch {
    return false;
  }
}

export async function readTapeBridge(): Promise<TapeBridgeStatus> {
  const [adapterCode, bscCode, adapterPeer, bscPeer, pathX, pathB] = await Promise.all([
    xlayer.getBytecode({ address: TAPE_ADAPTER }),
    bsc.getBytecode({ address: TAPE_BSC }),
    xlayer.readContract({ address: TAPE_ADAPTER, abi: oftAbi, functionName: "peers", args: [BSC_EID] }).catch(() => "0x" as Hex),
    bsc.readContract({ address: TAPE_BSC, abi: oftAbi, functionName: "peers", args: [X_EID] }).catch(() => "0x" as Hex),
    pathOpen(xlayer, TAPE_ADAPTER, BSC_EID, X_SEND_LIB, X_RECV_LIB, X_EXEC, X_SEND_ULN, X_RECV_ULN),
    pathOpen(bsc, TAPE_BSC, X_EID, BSC_SEND_LIB, BSC_RECV_LIB, BSC_EXEC, BSC_ULN, BSC_ULN),
  ]);
  const adapterLive = Boolean(adapterCode && adapterCode !== "0x");
  const bscLive = Boolean(bscCode && bscCode !== "0x");
  const adapterOk = adapterLive && same(adapterPeer, TAPE_BSC);
  const bscOk = bscLive && same(bscPeer, TAPE_ADAPTER);
  return {
    adapterLive,
    bscLive,
    adapterPeer: adapterOk,
    bscPeer: bscOk,
    pathX,
    pathB,
    ready: adapterOk && bscOk && pathX && pathB,
  };
}

function param(toBsc: boolean, account: string, amount: bigint, min: bigint) {
  return {
    dstEid: toBsc ? BSC_EID : X_EID,
    to: pad(account as Hex),
    amountLD: amount,
    minAmountLD: min,
    extraOptions: OPTIONS,
    composeMsg: "0x" as Hex,
    oftCmd: "0x" as Hex,
  };
}

export async function quoteTapeBridge(toBsc: boolean, account: string, amount: bigint): Promise<TapeBridgeQuote> {
  const client = toBsc ? xlayer : bsc;
  const bridge = toBsc ? TAPE_ADAPTER : TAPE_BSC;
  const oft = await client.readContract({ address: bridge, abi: oftAbi, functionName: "quoteOFT", args: [param(toBsc, account, amount, 0n)] });
  const received = oft[2].amountReceivedLD;
  if (received <= 0n || received > amount) throw new Error("quote");
  const fee = await client.readContract({
    address: bridge,
    abi: oftAbi,
    functionName: "quoteSend",
    args: [param(toBsc, account, amount, received), false],
  });
  if (fee.nativeFee <= 0n) throw new Error("quote");
  return { sent: oft[2].amountSentLD, received, nativeFee: fee.nativeFee };
}

export async function tapeBalance(toBsc: boolean, account: string): Promise<bigint> {
  const client = toBsc ? xlayer : bsc;
  const token = toBsc ? TAPE_TOKEN : TAPE_BSC;
  return client.readContract({ address: token, abi: erc20, functionName: "balanceOf", args: [account as Hex] });
}

export function tapeAmountText(amount: bigint): string {
  return formatUnits(amount, 8).replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
}

export async function deployTapeSide(side: "xlayer" | "bsc"): Promise<Hex> {
  const x = side === "xlayer";
  const who = (x ? await connectXLayer() : await connectBsc()) as Hex;
  const safe = x ? XLAYER_SAFE : BSC_SAFE;
  if (who.toLowerCase() !== safe.toLowerCase()) throw new Error("safe");
  const init = x ? TAPE_ADAPTER_INIT : TAPE_BSC_INIT;
  return tx(who, TAPE_BRIDGE_FACTORY, concat([TAPE_BRIDGE_SALT, init]), 0n, x ? xlayer : bsc);
}

export async function wireTapeSide(side: "xlayer" | "bsc"): Promise<Hex> {
  const x = side === "xlayer";
  const who = (x ? await connectXLayer() : await connectBsc()) as Hex;
  const safe = x ? XLAYER_SAFE : BSC_SAFE;
  if (who.toLowerCase() !== safe.toLowerCase()) throw new Error("safe");
  const data = encodeFunctionData({
    abi: oftAbi,
    functionName: "setPeer",
    args: [x ? BSC_EID : X_EID, pad((x ? TAPE_BSC : TAPE_ADAPTER) as Hex)],
  });
  return tx(who, x ? TAPE_ADAPTER : TAPE_BSC, data, 0n, x ? xlayer : bsc);
}

/** Pins the same DVNs and executor the live BEM bridge uses. Only that chain's safe can sign it. */
export async function armTapeSide(side: "xlayer" | "bsc"): Promise<void> {
  const x = side === "xlayer";
  const who = (x ? await connectXLayer() : await connectBsc()) as Hex;
  const safe = x ? XLAYER_SAFE : BSC_SAFE;
  if (who.toLowerCase() !== safe.toLowerCase()) throw new Error("safe");
  const client = x ? xlayer : bsc;
  const oapp = (x ? TAPE_ADAPTER : TAPE_BSC) as Hex;
  const eid = x ? BSC_EID : X_EID;
  const sendLib = x ? X_SEND_LIB : BSC_SEND_LIB;
  const recvLib = x ? X_RECV_LIB : BSC_RECV_LIB;
  const exec = x ? X_EXEC : BSC_EXEC;
  const sendUln = x ? X_SEND_ULN : BSC_ULN;
  const recvUln = x ? X_RECV_ULN : BSC_ULN;
  const [sendDefault, recv, gotExec, gotSend, gotRecv] = await Promise.all([
    client.readContract({ address: ENDPOINT, abi: epAbi, functionName: "isDefaultSendLibrary", args: [oapp, eid] }),
    client.readContract({ address: ENDPOINT, abi: epAbi, functionName: "getReceiveLibrary", args: [oapp, eid] }),
    client.readContract({ address: ENDPOINT, abi: epAbi, functionName: "getConfig", args: [oapp, sendLib, eid, 1] }),
    client.readContract({ address: ENDPOINT, abi: epAbi, functionName: "getConfig", args: [oapp, sendLib, eid, 2] }),
    client.readContract({ address: ENDPOINT, abi: epAbi, functionName: "getConfig", args: [oapp, recvLib, eid, 2] }),
  ]);
  if (sendDefault) {
    await tx(
      who,
      ENDPOINT,
      encodeFunctionData({ abi: epAbi, functionName: "setSendLibrary", args: [oapp, eid, sendLib] }),
      0n,
      client,
    );
  }
  if (recv[1]) {
    await tx(
      who,
      ENDPOINT,
      encodeFunctionData({ abi: epAbi, functionName: "setReceiveLibrary", args: [oapp, eid, recvLib, 0n] }),
      0n,
      client,
    );
  }
  if (!sameBytes(gotExec, exec) || !sameBytes(gotSend, sendUln)) {
    await tx(
      who,
      ENDPOINT,
      encodeFunctionData({
        abi: epAbi,
        functionName: "setConfig",
        args: [
          oapp,
          sendLib,
          [
            { eid, configType: 1, config: exec },
            { eid, configType: 2, config: sendUln },
          ],
        ],
      }),
      0n,
      client,
    );
  }
  if (!sameBytes(gotRecv, recvUln)) {
    await tx(
      who,
      ENDPOINT,
      encodeFunctionData({
        abi: epAbi,
        functionName: "setConfig",
        args: [oapp, recvLib, [{ eid, configType: 2, config: recvUln }]],
      }),
      0n,
      client,
    );
  }
}

export async function sendTapeBridge(toBsc: boolean, from: string, amount: bigint): Promise<Hex> {
  const status = await readTapeBridge();
  if (!status.ready) throw new Error("closed");
  const who = ((toBsc ? await connectXLayer() : await connectBsc()) || from) as Hex;
  if (amount <= 0n) throw new Error("amount");
  const client = toBsc ? xlayer : bsc;
  const token = (toBsc ? TAPE_TOKEN : TAPE_BSC) as Hex;
  const bridge = (toBsc ? TAPE_ADAPTER : TAPE_BSC) as Hex;
  const fresh = await quoteTapeBridge(toBsc, who, amount);
  const held = await client.readContract({ address: token, abi: erc20, functionName: "balanceOf", args: [who] });
  if (held < fresh.sent) throw new Error("balance");
  let approved = false;
  if (toBsc) {
    await setExactAllowance(who, token, bridge, fresh.sent, client);
    approved = true;
  }
  try {
    const data = encodeFunctionData({
      abi: oftAbi,
      functionName: "send",
      args: [param(toBsc, who, fresh.sent, fresh.received), { nativeFee: fresh.nativeFee, lzTokenFee: 0n }, who],
    });
    const hash = await tx(who, bridge, data, fresh.nativeFee, client);
    if (approved) await clearAllowance(who, token, bridge, client);
    return hash;
  } catch (err) {
    if (approved) {
      try {
        await clearAllowance(who, token, bridge, client);
      } catch {
        /* The allowance can still only be spent by this wallet calling send. */
      }
    }
    throw err;
  }
}

async function setExactAllowance(from: Hex, token: Hex, spender: Hex, amount: bigint, client: typeof xlayer) {
  const allowance = await client.readContract({
    address: token,
    abi: erc20,
    functionName: "allowance",
    args: [from, spender],
  });
  if (allowance === amount) return;
  if (allowance > 0n) {
    await tx(from, token, encodeFunctionData({ abi: erc20, functionName: "approve", args: [spender, 0n] }), 0n, client);
  }
  if (amount > 0n) {
    await tx(from, token, encodeFunctionData({ abi: erc20, functionName: "approve", args: [spender, amount] }), 0n, client);
  }
}

async function clearAllowance(from: Hex, token: Hex, spender: Hex, client: typeof xlayer) {
  const allowance = await client.readContract({
    address: token,
    abi: erc20,
    functionName: "allowance",
    args: [from, spender],
  });
  if (allowance === 0n) return;
  await tx(from, token, encodeFunctionData({ abi: erc20, functionName: "approve", args: [spender, 0n] }), 0n, client);
}

async function tx(from: string, to: Hex, data: Hex, value: bigint, client: typeof xlayer): Promise<Hex> {
  const eth = await ensureProvider();
  const hash = (await eth.request({
    method: "eth_sendTransaction",
    params: [{ from, to, data, value: `0x${value.toString(16)}` }],
  })) as Hex;
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error("revert");
  return hash;
}
