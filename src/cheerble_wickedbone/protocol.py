"""The BONE_V1 application protocol used by the Wickedbone Air."""

from enum import IntEnum
from functools import reduce
from operator import xor
from struct import pack
from typing import NamedTuple


class Command(IntEnum):
    MOVE = 0x01
    TRICK = 0x02
    SET_MODE = 0x03
    GET_MODE = 0x04
    BATTERY = 0x07
    BARK = 0x08
    SET_SOUND = 0x09
    GET_SOUND = 0x0A
    VERSION_LEGACY = 0x21
    VERSION = 0x41


class Trick(IntEnum):
    SPIN = 1
    SWING = 2
    TURN = 3
    SNAKE = 4
    DRIFT = 5
    CIRCLE = 6


class Version(NamedTuple):
    hardware: int
    software: str


class Mode(NamedTuple):
    mode: int
    remaining_seconds: int
    total_seconds: int
    action: int


def encode(command: Command, payload: bytes = b"") -> bytes:
    """Frame one command for the toy."""
    if len(payload) > 253:
        raise ValueError("BONE_V1 payload exceeds 253 bytes")
    body = bytes((len(payload) + 2, command)) + payload
    return b"\xa7" + body + bytes((reduce(xor, body),))


def decode(notification: bytes | bytearray) -> tuple[int, bytes]:
    """Validate the first reply frame in a GATT notification."""
    if len(notification) < 4 or notification[0] != 0xA8:
        raise ValueError("Invalid BONE_V1 notification header")
    end = notification[1] + 2
    if end < 4 or len(notification) < end:
        raise ValueError("Invalid BONE_V1 notification length")
    if reduce(xor, notification[1:end]) != 0:
        raise ValueError("Invalid BONE_V1 notification checksum")
    return notification[2], bytes(notification[3 : end - 1])


def movement(direction: int, speed: int, angle: int, angle_flag: int = 0) -> bytes:
    if not (0 <= direction <= 3 and 0 <= speed <= 100):
        raise ValueError("Direction must be 0–3 and speed must be 0–100")
    if not (0 <= angle <= 239 and 0 <= angle_flag <= 15):
        raise ValueError("Angle must be 0–239 and angle flag must be 0–15")
    return bytes((direction, speed, angle_flag, 0, angle))


def mode_settings(
    mode: int, start: bool, remaining: int, total: int, action: int
) -> bytes:
    if mode not in (1, 2) or not (0 <= remaining <= 1200 and 0 <= total <= 1200):
        raise ValueError("Mode must be 1 or 2 and durations must be 0–1200 seconds")
    return pack(">BBHHB", mode, start, remaining, total, action)


def parse_version(command: Command, payload: bytes) -> Version:
    if command == Command.VERSION and len(payload) == 4:
        build = int.from_bytes(payload[2:], "big")
        return Version(payload[0], f"{payload[1]}.{build}")
    if command == Command.VERSION_LEGACY and len(payload) == 3:
        return Version(payload[0], f"{payload[1]}.{payload[2]:02d}")
    raise ValueError("Invalid BONE_V1 version reply")


def parse_mode(payload: bytes) -> Mode:
    if not payload:
        raise ValueError("Empty BONE_V1 mode reply")
    remaining = int.from_bytes(payload[1:3], "big") if len(payload) >= 3 else 0
    total = int.from_bytes(payload[3:5], "big") if len(payload) >= 5 else 0
    action = payload[5] if len(payload) >= 6 else 0
    return Mode(payload[0], remaining, total, action)
