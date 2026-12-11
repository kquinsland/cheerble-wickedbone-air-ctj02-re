# Wickedbone Air BLE protocol and firmware delivery

Cheerble lists the Wickedbone Air under the Cheerble app, whose Android package is `com.cheerble.pet`.

The original Wickedbone has a separate app and is not compatible with the current/second-generation device.

The Cheerble APK catalog identifies the Air as `BONE_AIR` with product key `CTJ02`.

Android reported the connected toy as `Cheerble_CTJ02`.

The app's firmware screen showed `1.0.20` and a pending update.

## APK examined

All work noted below was performed on version `2.2.0` (version code `72`), SHA-256
`a052c3e6f2b08639e3c10883f609f43ed864ee1bc3e2b82f1b006f5a51d5cc0b`.

JADX 1.5.7 produced Java for the relevant DEX classes.

To reproduce analysis from an authorized Android device, use `adb shell pm path com.cheerble.pet`, pull the reported `base.apk` to `android/work/`, and run `jadx --no-res -d android/work/decompiled android/work/base.apk`.

## Discovery and transport

`ToyConnectingActivity`, `zd3`, and `ToyProductCatalog` use the second underscore-delimited field in the advertised name as the product key.

For a matching manufacturer-specific data entry, prepend its two-byte little-endian company ID to the first six data bytes.

The eight resulting ASCII alphanumerics are the short serial. `QBBleDevice.fullSN()` prefixes it with `CBCTJ02`.

The following manufacturer-data byte, when present, is the advertised battery value.

| GATT attribute | UUID |
| --- | --- |
| Service | `dc05fae0-38af-5490-4a47-a05d0000f420` |
| App writes | `dc05fae1-38af-5490-4a47-a05d0000f420` |
| Device notifications | `dc05fae2-38af-5490-4a47-a05d0000f420` |

Enable notifications before querying.
These UUIDs come from `hq` and are shared with several other Cheerble toys.

Use the advertised name or serial to select the Air.
Android reported an encrypted LE connection during normal use.

## BONE_V1 frames

`QBBoneTxPacket` and `QBBoneRxPacket` define the application framing.

```text
app → toy   A7 LENGTH COMMAND PAYLOAD... XOR
toy → app   A8 LENGTH COMMAND PAYLOAD... XOR
```

`LENGTH` is the payload length plus two.
`XOR` covers the length, command and payload bytes.

The app verifies the first complete reply against its checksum.
For example, the battery query is `a7 02 07 05` and a reply reporting 100% is
`a8 03 07 64 60`.

| Command | GATT write | Payload or reply |
| --- | --- | --- |
| `01` joystick | Without response | Direction 0–3, speed 0–100, angle flag 0–15, zero, angle 0–239 in 1.5° increments. Release sends `03 00 00 00 00`. |
| `02` preset trick | Without response | One byte. 1 spin, 2 swing, 3 turn, 4 snake, 5 drift, 6 circle. |
| `03` set mode | Without response | Mode 1 or 2, start flag, remaining and total seconds as two big-endian 16-bit fields, action byte. Each duration is 0–1200 seconds. |
| `04` get mode | With response | Empty request. Notification contains mode, two big-endian durations, and action. |
| `05` set speed preset | With response | Six bytes from the stock app's preset table. The joystick's speed byte is sent separately in command `01`. |
| `06` get speed preset | With response | Empty request. The app maps the third payload byte (30, 50, 70, or 90) to presets 1–4. |
| `07` battery | With response | Empty request. First notification payload byte is the percentage, capped at 100 by the app. |
| `08` make sound | With response | Empty request. The toy emits a bark. |
| `09` set sound | With response | One byte, 0 or 1. |
| `0a` sound status | With response | Empty request. The first notification payload byte is zero for off. |
| `21` legacy version | With response | Empty request. Reply contains hardware, software major, and a two-digit decimal minor. |
| `41` version | With response | Empty request. Reply contains hardware, software major, and a big-endian 16-bit build. |

Write types and reply layouts are from `zc4`, `xc4`, `yc4`, `zj`, `wl1`, and `mf4`.

The app asks for both versions and prefers `41` when available.
The Python client tries `41` first and falls back to `21`.

On a physical CTJ02 running 1.0.20, the Linux client matched the advertised serial and read battery (94%), hardware (1), software (0.20), idle mode (0),
and sound status (on).

## Firmware download

The app sends `POST` to the [firmware metadata endpoint][metadata], with
`type=device`, `deviceId`, and `productKey` in the request body.

The response's `FirmwareVersion.location` is passed to `ToyFirmwareUpdatingActivity` as `extra_fw_url`.

For the Air, the updater chooses `IUS_IMAGE_UPDATE` and downloads the URL to the app-specific external files directory as `ota/bone_fw.zip` before beginning the BLE transfer.

[metadata]: https://us-west-api.cheerble.net/api/base/getVersion

If the normal app update has downloaded the archive and it is still present,
ADB can copy it for offline analysis:

```sh
adb pull /sdcard/Android/data/com.cheerble.pet/files/ota/bone_fw.zip android/work/
sha256sum android/work/bone_fw.zip
unzip -l android/work/bone_fw.zip
```

The signed-in app offered firmware `1.0.2101` to the toy running `1.0.20`.
A diagnostic build saved the version and download URL from the metadata response with the updater disabled.

The download URL was an S3 presigned URL.

A direct download passed ZIP integrity validation.

The exact URL is saved in the local analysis directory as `diagnostic/firmware-offer.txt` and the verified archive as `diagnostic/bone_fw.zip`.

The archive contains `APP1.bin`, `APP2.bin`, `ImageUpdate.bin`,
`dfu_setting.dat`, and `config.txt`.

Its SHA-256 is `1c50b19764b658569fd284078424fe18e9295f40768f63d408a0ecb4e4e6b3c0`.

## OTA image format and verification

The stock update capture and the independently downloaded archive for `1.0.2101` have the same SHA-256.
All three binaries contain readable Cortex-M Thumb code and interrupt vector tables at the addresses in `config.txt`. The archive images are plaintext.

| Image | Load address | Bytes | CRC-32 |
| --- | --- | ---: | --- |
| `APP1.bin` | `0x01004000` | 61,316 | `b56ef951` |
| `APP2.bin` | `0x01020000` | 61,628 | `e02849ef` |
| `ImageUpdate.bin` | `0x0103c000` | 14,992 | `377e51ea` |

The 116-byte `dfu_setting.dat` has a 4-byte little-endian CRC, three 16-byte image records, and a 64-byte signature field. Each record contains a load address, byte count, CRC, and version. All three records have version `2`, distinct from the app-facing firmware version. The record CRCs match the extracted images, and the settings CRC `9553d74a` matches the last 112 bytes. All four matches use CRC-32/MPEG-2. [NSING firmware update guide, §3.3][nsing-dfu-format]

The updater actually calls signature verification. In `ImageUpdate.bin`, the metadata receive path checks the settings CRC at `0x0103da96`, hashes the 48 bytes of image records with SHA-256 at `0x0103dac0`, and passes the digest, 64-byte signature, and a public key from the device's boot settings to the verifier at `0x0103dad0`. It reports an error if verification fails. The guide identifies the curve as NIST P-256. The updater also compares image CRCs after writing to flash.

The signature covers the image records, including their CRCs. The signed data contains no per-image cryptographic digest. The boot settings and bootloader are absent from the archive, so the installed public key, the validity of this particular signature against that key, and verification at boot remain unconfirmed. [NSING firmware update guide, §8][nsing-dfu-verification]

[nsing-dfu-format]: https://www.nationstech.com/uploads/Microcontrollers/N32WB03x_V2.0.0/7-User_Guide/EN_UG_N32WB03x_Firmware_Update_User_Guide_V1.3.pdf#page=17
[nsing-dfu-verification]: https://www.nationstech.com/uploads/Microcontrollers/N32WB03x_V2.0.0/7-User_Guide/EN_UG_N32WB03x_Firmware_Update_User_Guide_V1.3.pdf#page=40

## Additional BLE command handlers

Both application banks contain the same BONE_V1 command dispatch at `0x0100db44` in APP1 and `0x01029c7c` in APP2. In APP1, the GATT write callback at `0x0100eb4a` passes the write to the `A7` frame checksum routine before dispatch. Comparing both dispatch tables with the Android app's BONE_V1 send paths found five command IDs with no sender in the examined app version.

| Command | APP1 handler | Behavior inferred from the firmware |
| --- | --- | --- |
| `22` | `0x0100dee0` | Returns the six-byte BLE address in reverse order from the firmware's address buffer. |
| `23` | `0x0100df14` | Returns an eight-byte flash-backed serial number. The log labels it `SN:`. |
| `31` | `0x0100e16a` | Dispatches hardware diagnostics, including battery and version replies, GPIO and motor tests, test exit, and a factory activation path that writes a serial number to flash. |
| `32` | `0x0100e1c8` | Starts a timed factory burn-in routine. The log calls it `Start Agingtime`. |
| `33` | `0x0100e200` | Returns the one-byte burn-in flag. |

The preset-trick handler has the same six trick selectors (`1–6`) as the app. The extra commands appear to serve identification and factory testing. Their behavior was traced statically in the `1.0.2101` images. Hardware behavior and the commands available on `1.0.20` remain unverified.
