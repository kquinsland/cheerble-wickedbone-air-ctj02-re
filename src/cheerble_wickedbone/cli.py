"""Command-line interface for the Wickedbone Air."""

import argparse
import asyncio
import json
import math
import sys
from pathlib import Path

from bleak.exc import BleakError

from .client import WickedboneAir, discover
from .protocol import Trick, movement


def _duration(value: str) -> float:
    seconds = float(value)
    if not math.isfinite(seconds) or seconds <= 0:
        raise argparse.ArgumentTypeError("duration must be a positive finite number")
    return seconds


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="wickedbone", description=__doc__)
    parser.add_argument("--address", help="Bluetooth address or macOS peripheral UUID")
    parser.add_argument(
        "--serial", help="Choose a toy by its full printed serial number"
    )
    parser.add_argument("--scan-time", type=_duration, default=5.0)
    parser.add_argument(
        "--pair", action="store_true", help="Request OS pairing on connection"
    )
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("scan", help="List nearby Wickedbone Air toys")
    commands.add_parser("status", help="Read battery and firmware version")
    commands.add_parser("stop", help="Stop joystick movement")
    commands.add_parser("mode", help="Read the current activity mode")
    trick = commands.add_parser("trick", help="Play a preset trick")
    trick.add_argument("name", choices=[trick.name.lower() for trick in Trick])
    sound = commands.add_parser("sound", help="Read or set the sound switch")
    sound.add_argument("setting", choices=("show", "on", "off"))
    move = commands.add_parser(
        "move", help="Send a timed joystick command and then stop"
    )
    move.add_argument("direction", type=int, choices=(0, 1, 2))
    move.add_argument("speed", type=int, metavar="0–100")
    move.add_argument("--angle", type=int, default=0, metavar="0–239")
    move.add_argument("--seconds", type=_duration, default=0.5)
    serve = commands.add_parser("serve", help="Serve the Web Bluetooth page")
    serve.add_argument("--host", default="127.0.0.1", help="Listen address")
    serve.add_argument(
        "--port", type=int, default=8766, help="Listen port (default: 8766)"
    )
    export = commands.add_parser(
        "export-web", help="Build a standalone Web Bluetooth HTML file"
    )
    export.add_argument(
        "--output", type=Path, default=Path("dist/wickedbone-webbt.html")
    )
    return parser


async def _run(args: argparse.Namespace) -> None:
    if args.command == "move":
        movement(args.direction, args.speed, args.angle)
    if args.address and args.serial:
        raise ValueError("Choose either --address or --serial")
    if args.command == "scan" or not args.address:
        toys = await discover(args.scan_time)
        if args.serial:
            toys = [toy for toy in toys if toy.serial == args.serial.upper()]
        if args.command == "scan":
            if args.address:
                toys = [
                    toy
                    for toy in toys
                    if toy.device.address.upper() == args.address.upper()
                ]
            print(
                json.dumps(
                    [
                        {
                            "address": toy.device.address,
                            "serial": toy.serial,
                            "battery": toy.battery,
                            "rssi": toy.rssi,
                        }
                        for toy in toys
                    ],
                    indent=2,
                )
            )
            return
        if not toys:
            raise ValueError("No matching Wickedbone Air is advertising")
        if len(toys) > 1:
            raise ValueError(
                "Multiple Wickedbone Air toys found. Choose --address or --serial."
            )
        device = toys[0].device
    else:
        device = args.address

    async with WickedboneAir.connect(device, pair=args.pair) as toy:
        match args.command:
            case "status":
                battery = await toy.battery()
                version = await toy.version()
                print(json.dumps({"battery": battery, **version._asdict()}))
            case "mode":
                print(json.dumps((await toy.mode())._asdict()))
            case "trick":
                await toy.trick(Trick[args.name.upper()])
            case "sound":
                if args.setting == "show":
                    print("on" if await toy.sound_enabled() else "off")
                else:
                    await toy.set_sound(args.setting == "on")
            case "move":
                try:
                    await toy.move(args.direction, args.speed, args.angle)
                    await asyncio.sleep(args.seconds)
                finally:
                    await toy.stop()
            case "stop":
                await toy.stop()


def main() -> int:
    parser = _parser()
    args = parser.parse_args()
    try:
        if args.command == "serve":
            from .web_server import serve

            if not 1 <= args.port <= 65535:
                parser.error("--port must be between 1 and 65535")
            serve(args.host, args.port)
        elif args.command == "export-web":
            from .web_export import export_web

            export_web(args.output)
            print(args.output.resolve())
        else:
            asyncio.run(_run(args))
    except TimeoutError:
        print("wickedbone: Bluetooth operation timed out", file=sys.stderr)
        return 1
    except (ValueError, BleakError, OSError) as exc:
        print(f"wickedbone: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130
    return 0
