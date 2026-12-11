import {BoneBluetooth, BoneCommand, chooseWickedbone, delay} from "./bluetooth.js";

const FRAME_MS = 1000 / 30;
const LEASE_MS = 400;
const TAP_MS = 1000;
const HEADINGS = {forward: 0, back: 120, left: 180, right: 60};
const TRICKS = ["spin", "swing", "turn", "snake", "drift", "circle"];

function autoTimer(total = 0, action = 0, end = null, paused = 0) {
  return {total, action, end, paused};
}

export class StandaloneController {
  constructor(receive, bluetooth = globalThis.navigator?.bluetooth) {
    this.receive = receive;
    this.bluetooth = bluetooth;
    this.devices = new Map();
    this.target = null;
    this.link = null;
    this.mode = null;
    this.manual = false;
    this.automatic = autoTimer();
    this.battery = this.firmware = this.sound = null;
    this.drive = null;
    this.queue = Promise.resolve();
    this.timer = null;
    this.tickPending = false;
    this.nextBattery = Infinity;
    this.epoch = 0;
    this.logs = [];
    this.sequence = 0;
    this.connecting = false;
    this.scanning = false;
    this.error = null;
    if (!bluetooth) {
      this.error = globalThis.isSecureContext === false
        ? "Web Bluetooth requires HTTPS or localhost. Open the page on the server device via localhost, or serve it over HTTPS."
        : "This browser or platform does not expose Web Bluetooth. Open this page in a Web Bluetooth capable browser.";
    }
  }

  log(message, level = "INFO") {
    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "+00:00");
    this.logs.push({sequence: ++this.sequence, timestamp, level, message});
    if (this.logs.length > 100) this.logs.shift();
  }

  autoStatus() {
    const timer = this.automatic;
    const remaining = timer.end === null ? timer.paused : Math.max(0, Math.ceil((timer.end - performance.now()) / 1000));
    const state = remaining ? timer.end === null ? "paused" : "running" : "idle";
    return {remaining, state, total: timer.total, action: timer.action};
  }

  status(after = 0) {
    return {
      address: this.link?.device.id ?? null,
      target: this.target,
      available: Boolean(this.bluetooth),
      connection_enabled: Boolean(this.link || this.connecting),
      connected: Boolean(this.link?.connected && !this.connecting),
      connecting: this.connecting,
      error: this.error,
      driving: Boolean(this.drive),
      toys: Array.from(this.devices.values(), (device) => ({
        address: device.id, name: device.name || "Wickedbone Air",
      })),
      mode: this.mode,
      automatic: this.autoStatus(),
      battery: this.battery,
      version: this.firmware,
      sound: this.sound,
      logs: this.logs.filter((entry) => entry.sequence > after),
    };
  }

  update(op = null, after = 0) {
    this.receive({ok: true, op, status: this.status(after)});
  }

  enqueue(operation) {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => {});
    return result;
  }

  send(message) {
    const {op} = message;
    if (op === "status") {
      this.update(op, message.after);
      return true;
    }
    if (op === "scan") {
      // requestDevice has to be invoked within the browser's click activation.
      this.scan();
      return true;
    }
    if (["stop", "connect", "disconnect", "mode", "automatic", "trick"].includes(op)) {
      this.epoch++;
      if (this.drive) this.drive.expires = 0;
    }
    const epoch = this.epoch;
    const sent = performance.now();
    this.enqueue(async () => {
      try {
        if (op === "drive" && (epoch !== this.epoch || performance.now() - sent > LEASE_MS)) return;
        await this.execute(message, epoch);
        this.update(op);
      } catch (error) {
        this.fail(op, error);
      }
    });
    return true;
  }

  fail(op, error) {
    this.log(error.message, "WARN");
    this.receive({ok: false, op, error: error.message});
  }

  async scan() {
    if (this.scanning) return;
    this.scanning = true;
    try {
      if (!this.bluetooth) throw new Error(this.error);
      const device = await chooseWickedbone(this.bluetooth);
      this.devices.set(device.id, device);
      this.target = device.id;
      this.log("Selected " + (device.name || "Wickedbone Air"));
      this.update("scan");
    } catch (error) {
      if (error.name === "NotFoundError") this.update("scan");
      else this.fail("scan", error);
    } finally {
      this.scanning = false;
    }
  }

  clearLink() {
    clearInterval(this.timer);
    this.timer = null;
    this.drive = this.link = null;
    this.mode = this.battery = this.firmware = this.sound = null;
    this.manual = false;
    this.automatic = autoTimer();
    this.nextBattery = Infinity;
  }

  async disconnect() {
    const link = this.link;
    if (!link) return;
    try {
      if (link.connected && this.drive) await this.stop(link);
    } finally {
      link.close();
      this.clearLink();
      this.log("Disconnected");
    }
  }

  async connect(id) {
    const device = this.devices.get(id);
    if (!device) throw new Error("Choose a toy first");
    if (this.link?.connected && this.link.device === device) return;
    await this.disconnect();
    this.target = id;
    this.connecting = true;
    this.error = null;
    this.update();
    const link = new BoneBluetooth(device, () => {
      if (this.link !== link) return;
      this.epoch++;
      this.clearLink();
      this.error = "The toy disconnected. Select Connect to try again.";
      this.log(this.error, "WARN");
      this.update();
    });
    this.link = link;
    try {
      await link.open();
      await this.readInitialState(link);
      if (!link.connected || this.link !== link) throw new Error("Toy disconnected during setup");
      this.nextBattery = performance.now() + 15000;
      this.timer = setInterval(() => this.scheduleTick(), FRAME_MS);
      this.log("Connected to " + (device.name || "Wickedbone Air"));
    } catch (error) {
      link.close();
      this.clearLink();
      throw error;
    } finally {
      this.connecting = false;
      this.update();
    }
  }

  async readInitialState(link) {
    const reads = [
      ["mode", () => link.mode(), (report) => {
        this.mode = report.mode === 2 ? "auto" : "manual";
        if (report.mode === 2) {
          this.automatic = autoTimer(report.total, report.action,
            report.remaining ? performance.now() + report.remaining * 1000 : null);
        }
      }],
      ["version", () => link.version(), (value) => { this.firmware = value; }],
      ["battery", () => link.battery(), (value) => { this.battery = value; }],
      ["sound", () => link.sound(), (value) => { this.sound = value; }],
    ];
    for (const [name, read, save] of reads) {
      try {
        save(await read());
      } catch (error) {
        if (!link.connected) throw error;
        this.log("Could not read " + name + ": " + error.message, "WARN");
      }
    }
  }

  scheduleTick() {
    if (this.tickPending || !this.link || (!this.drive && performance.now() < this.nextBattery)) return;
    this.tickPending = true;
    const link = this.link;
    this.enqueue(async () => {
      try {
        if (!link.connected || this.link !== link) return;
        if (this.drive && performance.now() >= this.drive.expires) {
          await this.stop(link);
          this.update();
        } else if (this.drive) {
          await this.writeDrive(link);
        } else if (performance.now() >= this.nextBattery) {
          this.nextBattery = performance.now() + 15000;
          this.battery = await link.battery();
          this.update();
        }
      } catch (error) {
        if (this.drive && link.connected) {
          try {
            await this.stop(link);
          } catch {
            await this.disconnect();
          }
        }
        this.fail(null, error);
        this.update();
      } finally {
        this.tickPending = false;
      }
    });
  }

  async stop(link) {
    const frames = this.drive ? 4 : 1;
    this.drive = null;
    for (let i = 0; i < frames && link.connected; i++) {
      if (i) await delay(FRAME_MS);
      await link.move(3, 0);
    }
    this.log("Drive stopped");
  }

  async chooseMode(link, mode) {
    if ((mode === "manual" && this.manual) || (mode === "auto" && this.mode === "auto")) return;
    if (this.drive) await this.stop(link);
    if (this.mode === "auto") await link.setMode(2, false, 0, 0, this.automatic.action);
    await link.setMode(mode === "auto" ? 2 : 1, false);
    this.mode = mode;
    this.manual = mode === "manual";
    this.automatic = autoTimer();
    this.log("Mode set to " + (this.manual ? "Manual" : "Automatic"));
  }

  async writeDrive(link) {
    const drive = this.drive;
    const initial = Math.min(60, drive.speed);
    const ramp = Math.min(1, (performance.now() - drive.started) / 130);
    await link.move(drive.direction, Math.round(initial + (drive.speed - initial) * ramp),
      drive.angle, drive.flag);
  }

  async driveCommand(link, message, epoch) {
    const prior = this.drive;
    const fresh = message.begin || !prior || prior.expires <= performance.now();
    const angle = message.direction === "joystick" ? message.angle : HEADINGS[message.direction];
    const speed = message.speed;
    if (!Number.isInteger(angle) || angle < 0 || angle > 239 ||
        !Number.isInteger(speed) || speed < 1 || speed > 100) {
      throw new Error("Invalid drive heading or speed");
    }
    const previousDirection = message.direction === "joystick" && !fresh ? prior.direction : 2;
    const direction = angle <= 80 || angle >= 160 ? 1 : previousDirection;
    const flag = fresh ? Number(angle !== 0) : (prior.flag + Number(angle !== prior.angle)) % 16;
    await this.chooseMode(link, "manual");
    if (fresh) {
      if (prior) await this.stop(link);
      for (let i = 0; i < 4 && epoch === this.epoch; i++) {
        await link.move(0, 0);
        await delay(FRAME_MS);
      }
    }
    if (epoch !== this.epoch) return;
    const now = performance.now();
    this.drive = {direction, angle, flag, speed, started: fresh ? now : prior.started,
      expires: now + LEASE_MS};
    if (fresh) {
      await this.writeDrive(link);
      this.log("Drive " + message.direction + " at " + speed + "%");
    }
  }

  async automaticCommand(link, message) {
    const {action, seconds, preset} = message;
    const timer = this.autoStatus();
    switch (action) {
      case "start":
        if (!Number.isInteger(seconds) || seconds < 1 || seconds > 1200 || ![0, 1].includes(preset)) {
          throw new Error("Invalid Automatic duration or activity");
        }
        await this.chooseMode(link, "auto");
        await link.setMode(2, true, seconds, seconds, preset);
        this.automatic = autoTimer(seconds, preset, performance.now() + seconds * 1000);
        break;
      case "pause":
        if (timer.state !== "running") throw new Error("No Automatic run to pause");
        await link.setMode(2, false, timer.remaining, 0, timer.action);
        this.automatic = autoTimer(timer.total, timer.action, null, timer.remaining);
        break;
      case "resume":
        if (timer.state !== "paused") throw new Error("No Automatic run to resume");
        await link.setMode(2, true, timer.remaining, timer.total, timer.action);
        this.automatic = autoTimer(timer.total, timer.action, performance.now() + timer.remaining * 1000);
        break;
      case "stop":
        if (this.mode !== "auto") throw new Error("Select Automatic first");
        await link.setMode(2, false, 0, 0, timer.action);
        this.automatic = autoTimer(0, timer.action);
        break;
      default: throw new Error("Unknown Automatic command");
    }
    this.log("Automatic " + action);
  }

  async execute(message, epoch) {
    const {op} = message;
    if (op === "connect") return this.connect(message.address);
    if (op === "disconnect") return this.disconnect();
    const link = this.link;
    if (!link?.connected || this.connecting) throw new Error("Toy is disconnected");
    switch (op) {
      case "drive": return this.driveCommand(link, message, epoch);
      case "tap":
        if (this.drive) this.drive.expires = Math.max(this.drive.expires, this.drive.started + TAP_MS);
        break;
      case "stop": return this.stop(link);
      case "mode":
        if (!["manual", "auto"].includes(message.mode)) throw new Error("Unknown mode");
        return this.chooseMode(link, message.mode);
      case "automatic": return this.automaticCommand(link, message);
      case "trick": {
        const preset = TRICKS.indexOf(message.name);
        if (preset < 0) throw new Error("Unknown trick");
        if (this.drive) await this.stop(link);
        await this.chooseMode(link, "manual");
        await link.write(BoneCommand.TRICK, [preset + 1], false);
        this.log("Trick: " + message.name);
        break;
      }
      case "bark":
        await link.write(BoneCommand.BARK);
        this.log("Make sound");
        break;
      case "sound":
        if (typeof message.enabled !== "boolean") throw new Error("Invalid sound setting");
        await link.write(BoneCommand.SET_SOUND, [Number(message.enabled)]);
        this.sound = await link.sound();
        if (this.sound !== message.enabled) throw new Error("Toy did not confirm the sound setting");
        this.log("Sound " + (this.sound ? "on" : "off"));
        break;
      default: throw new Error("Unknown command");
    }
  }
}
