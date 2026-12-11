from unittest import TestCase

from cheerble_wickedbone.protocol import (
    Command,
    Mode,
    Version,
    decode,
    encode,
    mode_settings,
    movement,
    parse_mode,
    parse_version,
)


class ProtocolTests(TestCase):
    def test_app_request_frames(self) -> None:
        self.assertEqual(encode(Command.BATTERY), bytes.fromhex("a7 02 07 05"))
        self.assertEqual(encode(Command.VERSION), bytes.fromhex("a7 02 41 43"))
        self.assertEqual(
            encode(Command.MOVE, movement(3, 0, 0)),
            bytes.fromhex("a7 07 01 03 00 00 00 00 05"),
        )
        self.assertEqual(
            mode_settings(2, True, 300, 1200, 1), bytes.fromhex("02 01 01 2c 04 b0 01")
        )

    def test_notification_accepts_trailing_bytes(self) -> None:
        self.assertEqual(
            decode(bytes.fromhex("a8 03 07 64 60 00")), (Command.BATTERY, b"d")
        )

    def test_notification_rejects_bad_header_length_and_checksum(self) -> None:
        for frame in ("a7 03 07 64 60", "a8 03 07 64", "a8 03 07 64 61", "a8 01 07 06"):
            with self.subTest(frame=frame), self.assertRaises(ValueError):
                decode(bytes.fromhex(frame))

    def test_version_formats(self) -> None:
        self.assertEqual(
            parse_version(Command.VERSION, b"\x01\x00\x01\x02"), Version(1, "0.258")
        )
        self.assertEqual(
            parse_version(Command.VERSION_LEGACY, b"\x01\x00\x02"), Version(1, "0.02")
        )

    def test_mode_accepts_short_reply_like_app(self) -> None:
        self.assertEqual(
            parse_mode(bytes.fromhex("02 01 2c 04 b0 01")), Mode(2, 300, 1200, 1)
        )
        self.assertEqual(parse_mode(bytes.fromhex("02 01")), Mode(2, 0, 0, 0))
