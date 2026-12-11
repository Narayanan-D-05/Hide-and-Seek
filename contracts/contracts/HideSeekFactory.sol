// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {HideSeekRoom} from "./HideSeekRoom.sol";

/// @title HideSeekFactory — deploys HideSeekRoom EIP-1167 clones and keeps a registry.
contract HideSeekFactory {
    address public immutable implementation;
    address[] private _rooms;
    mapping(address => address[]) private _roomsByHost;

    event RoomDeployed(address indexed room, address indexed host);

    constructor() {
        implementation = address(new HideSeekRoom());
    }

    /// @notice Create a room; msg.value must equal cfg.stake (the host joins as seat 0).
    function createRoom(HideSeekRoom.Config calldata cfg) external payable returns (address room) {
        address impl = implementation;
        assembly {
            let p := mload(0x40)
            mstore(p, 0x3d602d80600a3d3981f3363d3d373d3d3d363d73000000000000000000000000)
            mstore(add(p, 0x14), shl(0x60, impl))
            mstore(add(p, 0x28), 0x5af43d82803e903d91602b57fd5bf30000000000000000000000000000000000)
            room := create(0, p, 0x37)
        }
        require(room != address(0), "clone failed");
        HideSeekRoom(room).initialize{value: msg.value}(msg.sender, cfg);
        _rooms.push(room);
        _roomsByHost[msg.sender].push(room);
        emit RoomDeployed(room, msg.sender);
    }

    /// @notice A sensible default config (3 boxes per hider, targeted + proximity every 3rd, stacking on).
    function defaultConfig(uint64 joinDeadline, uint256 stake) external pure returns (HideSeekRoom.Config memory c) {
        c.minPlayers = 3;
        c.maxPlayers = 8;
        c.boxMultiplier = 3;
        c.attemptMode = HideSeekRoom.AttemptMode.Formula;
        c.mode = HideSeekRoom.SearchMode.Targeted;
        c.seekerMode = HideSeekRoom.SeekerMode.Random;
        c.proximityHints = true;
        c.proximityEvery = 3;
        c.allowStacking = true;
        c.moveEvery = 0;
        c.rounds = 1;
        c.joinDeadline = joinDeadline;
        c.hideDuration = 300;
        c.turnTimeout = 300;
        c.moveWindow = 120;
        c.stake = stake;
    }

    function roomCount() external view returns (uint256) {
        return _rooms.length;
    }

    function rooms(uint256 from, uint256 count) external view returns (address[] memory out) {
        uint256 end = from + count > _rooms.length ? _rooms.length : from + count;
        out = new address[](end > from ? end - from : 0);
        for (uint256 i = from; i < end; i++) out[i - from] = _rooms[i];
    }

    function roomsOf(address host) external view returns (address[] memory) {
        return _roomsByHost[host];
    }
}
