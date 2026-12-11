"""Asynchronous local control of a Wickedbone Air over BLE."""

from asyncio import Lock, Queue
from asyncio import timeout as deadline
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from dataclasses import dataclass

from bleak import BleakClient, BleakScanner
from bleak.backends.characteristic import BleakGATTCharacteristic
from bleak.backends.device import BLEDevice
from bleak.backends.scanner import AdvertisementData

from .protocol import (
    Command,
    Mode,
    Trick,
    Version,
    decode,
    encode,
    mode_settings,
    movement,
    parse_mode,
    parse_version,
)

SERVICE_UUID = "dc05fae0-38af-5490-4a47-a05d0000f420"
WRITE_UUID = "dc05fae1-38af-5490-4a47-a05d0000f420"
NOTIFY_UUID = "dc05fae2-38af-5490-4a47-a05d0000f420"
PRODUCT_KEY = "CTJ02"


@dataclass(frozen=True)
class Advertisement:
    device: BLEDevice
    serial: str | None
    battery: int | None
    rssi: int


def _identify(device: BLEDevice, data: AdvertisementData) -> Advertisement | None:
    name = data.local_name or device.name or ""
    parts = name.split("_")
    if parts[:2] != ["Cheerble", PRODUCT_KEY]:
        return None
    for company, payload in data.manufacturer_data.items():
        if len(payload) >= 6:
            serial = company.to_bytes(2, "little") + payload[:6]
            if serial.isascii() and serial.isalnum():
                battery = payload[6] if len(payload) >= 7 else None
                return Advertisement(
                    device, f"CB{PRODUCT_KEY}{serial.decode()}", battery, data.rssi
                )
    return Advertisement(device, None, None, data.rssi)


async def discover(timeout: float = 5.0) -> list[Advertisement]:
    """Find nearby Wickedbone Air toys that are advertising."""
    devices = await BleakScanner.discover(timeout=timeout, return_adv=True)
    return [
        toy
        for device, data in devices.values()
        if (toy := _identify(device, data)) is not None
    ]


class WickedboneAir:
    """A connected toy. Open it with the connect() context manager."""

    def __init__(self, client: BleakClient, write: BleakGATTCharacteristic) -> None:
        self._client = client
        self._write = write
        self._request_lock = Lock()
        self._replies: Queue[tuple[int, bytes]] = Queue()
        self._expected: Command | None = None

    @classmethod
    @asynccontextmanager
    async def connect(
        cls, device: BLEDevice | str, *, pair: bool = False
    ) -> AsyncGenerator[WickedboneAir]:
        async with BleakClient(device, pair=pair) as client:
            service = client.services.get_service(SERVICE_UUID)
            if service is None:
                raise ValueError(
                    "The device is missing the Wickedbone Air GATT service"
                )
            write = service.get_characteristic(WRITE_UUID)
            notify = service.get_characteristic(NOTIFY_UUID)
            if write is None or notify is None:
                raise ValueError(
                    "The device is missing the Wickedbone Air GATT characteristics"
                )
            toy = cls(client, write)
            await client.start_notify(notify, toy._on_notification)
            yield toy

    @property
    def is_connected(self) -> bool:
        return self._client.is_connected

    def _on_notification(self, _: BleakGATTCharacteristic, data: bytearray) -> None:
        try:
            command, payload = decode(data)
        except ValueError:
            return
        if command == self._expected:
            self._replies.put_nowait((command, payload))

    async def _send(
        self, command: Command, payload: bytes = b"", *, response: bool = True
    ) -> None:
        await self._client.write_gatt_char(
            self._write, encode(command, payload), response=response
        )

    async def _query(self, command: Command, seconds: float) -> bytes:
        async with self._request_lock:
            while not self._replies.empty():
                self._replies.get_nowait()
            self._expected = command
            try:
                async with deadline(seconds):
                    await self._send(command)
                    _, payload = await self._replies.get()
            finally:
                self._expected = None
        return payload

    async def battery(self, *, timeout: float = 3.0) -> int:
        payload = await self._query(Command.BATTERY, timeout)
        if not payload:
            raise ValueError("Empty BONE_V1 battery reply")
        return min(payload[0], 100)

    async def version(self, *, timeout: float = 3.0) -> Version:
        try:
            payload = await self._query(Command.VERSION, min(timeout, 1.0))
        except TimeoutError:
            payload = await self._query(Command.VERSION_LEGACY, timeout)
            return parse_version(Command.VERSION_LEGACY, payload)
        return parse_version(Command.VERSION, payload)

    async def mode(self, *, timeout: float = 3.0) -> Mode:
        return parse_mode(await self._query(Command.GET_MODE, timeout))

    async def set_mode(
        self, mode: int, *, start: bool, remaining: int, total: int, action: int = 0
    ) -> None:
        await self._send(
            Command.SET_MODE,
            mode_settings(mode, start, remaining, total, action),
            response=False,
        )

    async def sound_enabled(self, *, timeout: float = 3.0) -> bool:
        payload = await self._query(Command.GET_SOUND, timeout)
        if not payload:
            raise ValueError("Empty BONE_V1 sound reply")
        return bool(payload[0])

    async def set_sound(self, enabled: bool) -> None:
        await self._send(Command.SET_SOUND, bytes((enabled,)))

    async def bark(self) -> None:
        await self._send(Command.BARK)

    async def trick(self, trick: Trick) -> None:
        await self._send(Command.TRICK, bytes((Trick(trick),)), response=False)

    async def move(
        self, direction: int, speed: int, angle: int = 0, angle_flag: int = 0
    ) -> None:
        await self._send(
            Command.MOVE, movement(direction, speed, angle, angle_flag), response=False
        )

    async def stop(self) -> None:
        await self.move(3, 0)
