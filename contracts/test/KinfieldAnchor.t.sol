// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {KinfieldAnchor} from "../src/KinfieldAnchor.sol";

interface Vm {
    function prank(address) external;
    function expectRevert(bytes calldata) external;
    function warp(uint256) external;
}

contract KinfieldAnchorTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    KinfieldAnchor anchor;
    bytes32 constant G1 = keccak256("g1");
    bytes32 constant G2 = keccak256("g2");

    function setUp() public {
        anchor = new KinfieldAnchor();
    }

    function one(bytes32 g, bytes32 h, uint64 n) internal {
        bytes32[] memory gs = new bytes32[](1);
        bytes32[] memory hs = new bytes32[](1);
        uint64[] memory ns = new uint64[](1);
        gs[0] = g;
        hs[0] = h;
        ns[0] = n;
        anchor.anchor(gs, hs, ns);
    }

    function read(bytes32 g) internal view returns (bytes32 h, uint64 n, uint64 at) {
        (h, n, at) = anchor.latest(g);
    }

    function test_ownerIsDeployer() public view {
        require(anchor.owner() == address(this), "owner");
    }

    function test_batchAnchors() public {
        vm.warp(1_800_000_000);
        bytes32[] memory gs = new bytes32[](2);
        bytes32[] memory hs = new bytes32[](2);
        uint64[] memory ns = new uint64[](2);
        (gs[0], gs[1]) = (G1, G2);
        (hs[0], hs[1]) = (keccak256("h1"), keccak256("h2"));
        (ns[0], ns[1]) = (3, 7);
        anchor.anchor(gs, hs, ns);
        (bytes32 h, uint64 n, uint64 at) = read(G2);
        require(h == keccak256("h2") && n == 7 && at == 1_800_000_000, "stored");
    }

    function test_grows() public {
        one(G1, keccak256("a"), 3);
        one(G1, keccak256("b"), 5);
        (bytes32 h, uint64 n,) = read(G1);
        require(h == keccak256("b") && n == 5, "grew");
    }

    function test_samePostTwiceIsFine() public {
        one(G1, keccak256("a"), 3);
        one(G1, keccak256("a"), 3);
    }

    function test_rejectsShrink() public {
        one(G1, keccak256("a"), 3);
        vm.expectRevert(abi.encodeWithSelector(KinfieldAnchor.Rewind.selector, G1));
        one(G1, keccak256("b"), 2);
    }

    function test_rejectsRewriteAtSameLength() public {
        one(G1, keccak256("a"), 3);
        vm.expectRevert(abi.encodeWithSelector(KinfieldAnchor.Rewind.selector, G1));
        one(G1, keccak256("b"), 3);
    }

    function test_rejectsStranger() public {
        vm.prank(address(0xBEEF));
        vm.expectRevert(abi.encodeWithSelector(KinfieldAnchor.NotOwner.selector));
        one(G1, keccak256("a"), 1);
    }

    function test_rejectsMismatchedLengths() public {
        bytes32[] memory gs = new bytes32[](2);
        bytes32[] memory hs = new bytes32[](1);
        uint64[] memory ns = new uint64[](2);
        vm.expectRevert(abi.encodeWithSelector(KinfieldAnchor.LengthMismatch.selector));
        anchor.anchor(gs, hs, ns);
    }

    function test_setOwner() public {
        anchor.setOwner(address(0xBEEF));
        require(anchor.owner() == address(0xBEEF), "moved");
        vm.expectRevert(abi.encodeWithSelector(KinfieldAnchor.NotOwner.selector));
        one(G1, keccak256("a"), 1);
    }
}
