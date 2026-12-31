// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// Seven BSC pools. A swap pays 0.20% into the reserves and 0.20% to the BSC multisig.
/// A position can be removed only by its owner, and only after the lock.
/// There is no owner and no function that pays reserves to any other address.
contract BscTapePools {
    uint256 public constant FEE_BPS = 20;
    uint256 public constant DESK_BPS = 20;
    uint256 public constant BPS = 10_000;
    address public constant FEE_TO = 0xE51C19aE6E4261Ed329CC54F1120Cf0Ae09364Bd;
    uint256 internal constant MIN_LIQ = 1000;
    uint8 public constant POOLS = 7;

    struct Pool {
        address token0;
        address token1;
        uint8 dec0;
        uint8 dec1;
        uint256 r0;
        uint256 r1;
        uint256 shares;
        uint256 day0;
        uint256 day1;
        uint256 prev0;
        uint256 prev1;
        uint64 day;
    }

    struct Seat {
        address owner;
        uint8 pool;
        uint8 term;
        uint64 unlock;
        uint256 shares;
    }

    Pool[7] public pools;
    Seat[] public seats;
    mapping(address => uint256[]) internal owned;
    uint256 private entered;

    error Bad();

    constructor(
        address tape,
        address dagou,
        address tai,
        address up,
        address bem,
        address cbtc,
        address fai
    ) {
        if (
            tape == address(0) || dagou == address(0) || tai == address(0) || up == address(0)
                || bem == address(0) || cbtc == address(0) || fai == address(0)
        ) revert Bad();
        _set(0, address(0), tape, 18, 8);
        _set(1, dagou, tape, 18, 8);
        _set(2, tai, tape, 18, 8);
        _set(3, up, tape, 18, 8);
        _set(4, bem, tape, 8, 8);
        _set(5, cbtc, tape, 18, 8);
        _set(6, fai, tape, 18, 8);
    }

    function _set(uint8 id, address token0, address token1, uint8 dec0, uint8 dec1) internal {
        Pool storage p = pools[id];
        p.token0 = token0;
        p.token1 = token1;
        p.dec0 = dec0;
        p.dec1 = dec1;
    }

    modifier lock() {
        if (entered != 0) revert Bad();
        entered = 1;
        _;
        entered = 0;
    }

    function termSeconds(uint8 term) public pure returns (uint64) {
        if (term == 0) return 90 days;
        if (term == 1) return 180 days;
        if (term == 2) return 365 days;
        if (term == 3) return 730 days;
        revert Bad();
    }

    function ownedCount(address who) external view returns (uint256) {
        return owned[who].length;
    }

    function ownedId(address who, uint256 index) external view returns (uint256) {
        return owned[who][index];
    }

    function previewSwap(uint8 id, bool zeroIn, uint256 amountIn) external view returns (uint256 fee, uint256 out) {
        if (id >= POOLS || amountIn == 0) return (0, 0);
        Pool storage p = pools[id];
        if (p.shares == 0) return (0, 0);
        uint256 rin = zeroIn ? p.r0 : p.r1;
        uint256 rout = zeroIn ? p.r1 : p.r0;
        uint256 lpFee = amountIn * FEE_BPS / BPS;
        uint256 deskFee = amountIn * DESK_BPS / BPS;
        fee = lpFee;
        if (lpFee + deskFee >= amountIn) return (fee, 0);
        uint256 inWithFee = amountIn - lpFee - deskFee;
        out = rout * inWithFee / (rin + inWithFee);
        if (out == 0 || out >= rout) return (lpFee, 0);
    }

    /// First deposit sets the price. Later deposits must match the current reserve ratio exactly.
    function quoteAdd(uint8 id, uint256 amt0) external view returns (uint256 amt1, uint256 sharesOut) {
        if (id >= POOLS || amt0 == 0) return (0, 0);
        Pool storage p = pools[id];
        if (p.shares == 0 || p.r0 == 0) return (0, 0);
        amt1 = amt0 * p.r1 / p.r0;
        sharesOut = amt0 * p.shares / p.r0;
    }

    function add(uint8 id, uint8 term, uint256 amt0, uint256 amt1) external payable lock returns (uint256 seatId) {
        if (id >= POOLS || amt0 == 0 || amt1 == 0) revert Bad();
        Pool storage p = pools[id];
        uint256 got0;
        uint256 got1;
        if (p.token0 == address(0)) {
            if (msg.value != amt0) revert Bad();
            got0 = amt0;
            got1 = _take(p.token1, amt1);
        } else {
            if (msg.value != 0) revert Bad();
            got0 = _take(p.token0, amt0);
            got1 = _take(p.token1, amt1);
        }
        uint256 mint;
        if (p.shares == 0) {
            if (got0 <= MIN_LIQ || got1 == 0) revert Bad();
            mint = got0 - MIN_LIQ;
            p.shares = got0;
            p.r0 = got0;
            p.r1 = got1;
        } else {
            uint256 need1 = got0 * p.r1 / p.r0;
            if (need1 == 0 || got1 < need1) revert Bad();
            mint = got0 * p.shares / p.r0;
            if (mint == 0) revert Bad();
            p.shares += mint;
            p.r0 += got0;
            p.r1 += need1;
            uint256 extra = got1 - need1;
            if (extra > 0) _pay(p.token1, msg.sender, extra);
        }
        seatId = seats.length;
        seats.push(Seat(msg.sender, id, term, uint64(block.timestamp) + termSeconds(term), mint));
        owned[msg.sender].push(seatId);
    }

    function remove(uint256 seatId) external lock {
        if (seatId >= seats.length) revert Bad();
        Seat storage seat = seats[seatId];
        if (seat.owner != msg.sender || seat.shares == 0 || block.timestamp < seat.unlock) revert Bad();
        Pool storage p = pools[seat.pool];
        uint256 shares = seat.shares;
        uint256 out0 = shares * p.r0 / p.shares;
        uint256 out1 = shares * p.r1 / p.shares;
        if ((out0 == 0 && out1 == 0) || out0 > p.r0 || out1 > p.r1) revert Bad();
        seat.shares = 0;
        p.shares -= shares;
        p.r0 -= out0;
        p.r1 -= out1;
        if (out0 > 0) _pay(p.token0, msg.sender, out0);
        if (out1 > 0) _pay(p.token1, msg.sender, out1);
    }

    function swap(uint8 id, bool zeroIn, uint256 amountIn, uint256 minOut) external payable lock returns (uint256 out) {
        if (id >= POOLS || amountIn == 0) revert Bad();
        Pool storage p = pools[id];
        if (p.shares == 0) revert Bad();
        address tokenIn = zeroIn ? p.token0 : p.token1;
        address tokenOut = zeroIn ? p.token1 : p.token0;
        uint256 got;
        if (tokenIn == address(0)) {
            if (msg.value != amountIn) revert Bad();
            got = amountIn;
        } else {
            if (msg.value != 0) revert Bad();
            got = _take(tokenIn, amountIn);
        }
        uint256 rin = zeroIn ? p.r0 : p.r1;
        uint256 rout = zeroIn ? p.r1 : p.r0;
        uint256 lpFee = got * FEE_BPS / BPS;
        uint256 deskFee = got * DESK_BPS / BPS;
        if (lpFee + deskFee >= got) revert Bad();
        uint256 inWithFee = got - lpFee - deskFee;
        out = rout * inWithFee / (rin + inWithFee);
        if (out == 0 || out < minOut || out >= rout) revert Bad();
        _roll(p);
        if (zeroIn) {
            p.r0 += got - deskFee;
            p.r1 -= out;
            p.day0 += lpFee;
        } else {
            p.r1 += got - deskFee;
            p.r0 -= out;
            p.day1 += lpFee;
        }
        if (deskFee > 0) _pay(tokenIn, FEE_TO, deskFee);
        _pay(tokenOut, msg.sender, out);
    }

    function _roll(Pool storage p) internal {
        uint64 today = uint64(block.timestamp / 1 days);
        if (p.day == today) return;
        p.prev0 = p.day0;
        p.prev1 = p.day1;
        p.day0 = 0;
        p.day1 = 0;
        p.day = today;
    }

    function _bal(address token) internal view returns (uint256) {
        (bool ok, bytes memory data) = token.staticcall(abi.encodeWithSelector(0x70a08231, address(this)));
        if (!ok || data.length < 32) revert Bad();
        return abi.decode(data, (uint256));
    }

    function _take(address token, uint256 amt) internal returns (uint256 got) {
        uint256 beforeBal = _bal(token);
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(0x23b872dd, msg.sender, address(this), amt));
        if (!ok || (data.length != 0 && (data.length != 32 || !abi.decode(data, (bool))))) revert Bad();
        got = _bal(token) - beforeBal;
        if (got == 0) revert Bad();
    }

    function _pay(address token, address to, uint256 amt) internal {
        if (amt == 0) revert Bad();
        if (token == address(0)) {
            (bool sent,) = to.call{value: amt}("");
            if (!sent) revert Bad();
            return;
        }
        uint256 beforeBal = _bal(token);
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(0xa9059cbb, to, amt));
        if (!ok || (data.length != 0 && (data.length != 32 || !abi.decode(data, (bool))))) revert Bad();
        if (beforeBal - _bal(token) != amt) revert Bad();
    }
}
