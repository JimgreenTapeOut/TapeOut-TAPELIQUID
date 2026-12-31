// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { OFT } from "@layerzerolabs/oft-evm/contracts/OFT.sol";

/// BSC representation of TAPE. 8 decimals, minted only by a message from the X Layer lock.
contract TapeBsc is OFT {
    constructor(address endpoint, address delegate) OFT("TAPELIQUID", "TAPE", endpoint, delegate) {
        if (decimalConversionRate != 100) revert InvalidLocalDecimals();
        _transferOwnership(delegate);
    }

    function decimals() public view override returns (uint8) {
        return 8;
    }
}
