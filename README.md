# TAPELIQUID · TapeOut

Spot, perpetuals, and staking. TAPE is issued on X Layer. Cap 21,000,000. Emission 7,200 a day. BSC TAPE is minted only against TAPE locked there. It is not a second supply.

BSC pools `0xc4422b59Cfa67FFD071058052d98fD627fF92aCf`: BNB/TAPE, DAGOU/TAPE, TAI/TAPE, UP/TAPE, BEM/TAPE, CBTC/TAPE, FAI/TAPE. The first deposit sets the ratio. Locks are 90, 180, 365 and 730 days. A swap leaves 0.20% in the pool and sends 0.20% to the BSC multisig. No administrator.

Rules: [app.tapeliquid.net/whitepaper](https://app.tapeliquid.net/whitepaper). If this file and the page disagree, the page and the chain win.

An ALPHA claim does not take a score from the caller. The score contract checks the holding and the trade. Only that chain's multisig can fund the pool or take the remainder. Contracts cannot be upgraded. A contract the page uses is deployed only by that chain's multisig.

X: https://x.com/TAPELIQUID
Telegram: https://t.me/+JN0c8XGQpIkxNTRh


## Token

X Layer TAPE is `TapeToken` in [contracts/TapeMine.sol](contracts/TapeMine.sol). The miner deploys it. `mint` accepts only that miner. Cap 21,000,000. 8 decimals. No owner, no pause, no second mint path.

| | |
| --- | --- |
| TAPE | `0x8f2d517D3d62019CD8D7F08ae178Be05BBb6EBE3` |
| Miner | `0x60b1B7cAE1BBD0e84AC3e1e43F933712F3ab67E8` |

BSC TAPE is [contracts/TapeBsc.sol](contracts/TapeBsc.sol), `0x0870792f4eab9973a2C22f47e8aA599121564bC7`. It is a LayerZero OFT. Only a message from the X Layer lock can mint. 8 decimals.

## Run

```bash
npm install
npm run dev
```
