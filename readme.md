# Cheerble Wickedbone Air (CTJ02)

I [bounced off of the Cheerble app so hard](docs/cheerble-app.md) that I vibe coded this replacement in anger/spite.

If you're curious about the internals [`docs/teardown.md`](docs/teardown.md) has a few photos.

If you're curious about the protocol details, see [`docs/wickedbone-air.md`](docs/wickedbone-air.md) for everything that was extracted from the android app.

If you just want a simple remote that doesn't make you sign up for any account or other crap, the `web-bt` remote interface in `dist/wickedbone-webbt.html` is what you need.

![Web Bluetooth interface](docs/_files/web02.webp)

Save this on your device then open it in a Web Bluetooth capable browser and you should be able to control the Wickedbone Air without needing any account.

There is also a local python CLI and web server for controlling the Wickedbone Air.

## Web Bluetooth controller

Start the Python web server.

```sh
uv run wickedbone serve
```

Open [localhost:8766](http://localhost:8766/) on the machine running the server.
Use a Web Bluetooth capable browser on a device within Bluetooth range of the toy. For access from another device, serve the page over HTTPS.
See [Chrome's Web Bluetooth guide](https://developer.chrome.com/docs/capabilities/bluetooth).

On the tested Linux machine, Chrome needed an experimental flag to expose
Web Bluetooth even on localhost.
Fully quit Chrome before launching it so the new process picks up the flag.

```sh
google-chrome-stable --enable-experimental-web-platform-features http://localhost:8766/
```

Disconnect the Cheerble app, then click **Choose toy**, select a Wickedbone Air
in the browser prompt, and click **Connect**. **Disconnect** releases the toy.

**Manual** offers a D-pad, a 360° joystick, and preset tricks. A quick D-pad tap
nudges the toy, and releasing a held direction stops it.

**Automatic** has Explore and Tricks timers.

The Bluetooth console shows connection and command activity.

To save a copy for offline use or serve it from a static host, export the same self-contained page.

```sh
uv run wickedbone export-web
```

The file is `dist/wickedbone-webbt.html`.
If your browser restricts Bluetooth for local files, load it via localhost or HTTPS.

## Local BLE control

This implementation targets the Wickedbone Air (CTJ02) used by `com.cheerble.pet`.
See [BLE protocol and firmware delivery](docs/wickedbone-air.md) for the APK findings and firmware archive location.

For one-shot commands, disconnect the toy from any browser or phone app.
With Python 3.15 and a working Bluetooth LE adapter, run:

```sh
uv sync
uv run wickedbone scan
uv run wickedbone status
uv run wickedbone sound show
uv run wickedbone trick spin
```

The CLI automatically selects a single advertising toy.
Use `wickedbone --serial SERIAL status` to choose by printed serial, or `wickedbone --address ADDRESS status` to use the address reported by the scan.

On macOS, the address is an OS-assigned peripheral UUID.
Use `--pair` if the platform requires pairing before access.

```python
from cheerble_wickedbone import WickedboneAir, discover


async def battery_percent() -> int:
    toys = await discover()
    if len(toys) != 1:
        raise RuntimeError("Expected exactly one advertising Wickedbone Air")
    async with WickedboneAir.connect(toys[0].device) as toy:
        return await toy.battery()
```
