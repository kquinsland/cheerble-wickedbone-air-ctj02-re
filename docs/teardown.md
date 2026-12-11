# Teardown

If the [app is bad](cheerble-app.md), at least the hardware isn't difficult to get into!

No glue or adhesives were used in the assembly and everything is standard philips screws.

Unscrew the outer casing to access the internal components and inspect the hardware inside.
That's it!

A few closeups of chips and other components as well.

![](_files/td01.webp)

![](_files/td02.webp)

![](_files/td03.webp)

![](_files/td04.webp)

![](_files/td05.webp)

![](_files/td06.webp)

![Antenna, Bluetooth MCU, crystal, and H1 header](_files/td07.webp)

![Switch and paired eight-pin ICs at the wheel end](_files/td08.webp)

## ICs

The main MCU is the Nations [Technologies N32WB031], a Bluetooth LE microcontroller in a QFN32 package.

I didn't bother probing the pin header.

`U11` looks like it could be an accelerometer or other motion sensor so the device knows if it's being moved or interacted with (no need to power the motors when dog has it in mouth) and since all movement is relative, it likely helps the toy determine orientation so "forward" command always corresponds to the correct direction.

## Firmware

If you _do_ manage to make an account and use their app, it's not difficult to extract the OTA/Firmware.

From a super quick look, the firmware isn't signed _but_ the manifest for both partitions (containing the CRC32) is signed with a `ECDSA P-256` key.

I didn't look closely at weather that signature/CRC happens on the device or just in the APK.

There are 5 other commands that can be sent to the device that are not documented in the official app or API but they all deal with factory test/provisioning functions rather than normal operation.
