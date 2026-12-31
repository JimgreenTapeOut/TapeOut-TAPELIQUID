// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { OFTAdapter } from "@layerzerolabs/oft-evm/contracts/OFTAdapter.sol";

/// Locks the existing X Layer TAPE. The safe is the owner, not the deployer.
contract TapeAdapter is OFTAdapter {
    constructor(address token, address endpoint, address delegate) OFTAdapter(token, endpoint, delegate) {
        if (decimalConversionRate != 100) revert InvalidLocalDecimals();
        _transferOwnership(delegate);
    }
}
