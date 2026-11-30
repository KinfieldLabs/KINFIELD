// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Kinfield ledger anchors
/// @notice Every Kinfield simulated account keeps an append-only, hash-chained ledger
/// of its fills. The chain starts from genesis = sha256("kinfield:" + accountId) and
/// each entry's hash commits to the one before it. Once a day Kinfield posts each
/// shared account's latest head hash and entry count here, so a published track
/// record can be checked against a public, timestamped record that can't be backdated.
/// @dev A ledger only grows: an update may never lower the entry count, and the same
/// count must always come with the same head. Re-posting an unchanged head is allowed.
contract KinfieldAnchor {
    struct Anchor {
        bytes32 head;
        uint64 entries;
        uint64 anchoredAt;
    }

    address public owner;
    /// @notice The latest anchor of each ledger, keyed by the ledger's genesis hash.
    mapping(bytes32 genesis => Anchor) public latest;

    event Anchored(bytes32 indexed genesis, bytes32 head, uint64 entries);
    event OwnerChanged(address indexed owner);

    error NotOwner();
    error LengthMismatch();
    error Rewind(bytes32 genesis);

    constructor() {
        owner = msg.sender;
        emit OwnerChanged(msg.sender);
    }

    /// @notice Post the latest head of several ledgers in one transaction.
    function anchor(bytes32[] calldata genesis, bytes32[] calldata heads, uint64[] calldata entries) external {
        if (msg.sender != owner) revert NotOwner();
        uint256 n = genesis.length;
        if (heads.length != n || entries.length != n) revert LengthMismatch();
        for (uint256 i; i < n; ++i) {
            Anchor storage a = latest[genesis[i]];
            if (entries[i] < a.entries || (entries[i] == a.entries && a.entries != 0 && heads[i] != a.head)) {
                revert Rewind(genesis[i]);
            }
            a.head = heads[i];
            a.entries = entries[i];
            a.anchoredAt = uint64(block.timestamp);
            emit Anchored(genesis[i], heads[i], entries[i]);
        }
    }

    /// @notice Hand the contract to a new key, for example after rotating the posting wallet.
    function setOwner(address next) external {
        if (msg.sender != owner) revert NotOwner();
        owner = next;
        emit OwnerChanged(next);
    }
}
