const TOY_SERVICE = "dc05fae0-38af-5490-4a47-a05d0000f420";
const TOY_WRITE = "dc05fae1-38af-5490-4a47-a05d0000f420";
const TOY_NOTIFY = "dc05fae2-38af-5490-4a47-a05d0000f420";

export const BoneCommand = Object.freeze({
  MOVE: 0x01, TRICK: 0x02, SET_MODE: 0x03, GET_MODE: 0x04, BATTERY: 0x07,
  BARK: 0x08, SET_SOUND: 0x09, GET_SOUND: 0x0a, LEGACY_VERSION: 0x21, VERSION: 0x41,
});

export const chooseWickedbone = (bluetooth) => bluetooth.requestDevice({
  filters: [{name: "Cheerble_CTJ02"}],
  optionalServices: [TOY_SERVICE],
});

export function boneFrame(command, payload = []) {
  const frame = Uint8Array.of(0xa7, payload.length + 2, command, ...payload, 0);
  for (let i = 1; i < frame.length - 1; i++) frame[frame.length - 1] ^= frame[i];
  return frame;
}

function parseNotification(value) {
  if (!value || value.byteLength < 4 || value.getUint8(0) !== 0xa8) return null;
  const end = value.getUint8(1) + 2;
  if (end < 4 || end > value.byteLength) return null;
  let checksum = 0;
  for (let i = 1; i < end; i++) checksum ^= value.getUint8(i);
  if (checksum) return null;
  return [value.getUint8(2), new DataView(value.buffer, value.byteOffset + 3, end - 4)];
}

export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function bluetoothDeadline(operation, milliseconds, message) {
  let timer;
  try {
    return await Promise.race([
      operation,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export class BoneBluetooth {
  constructor(device, onDisconnect) {
    this.device = device;
    this.onDisconnect = onDisconnect;
    this.onPacket = ({target}) => {
      const packet = parseNotification(target.value);
      if (packet && this.waiting?.command === packet[0]) this.waiting.resolve(packet[1]);
    };
    this.onLinkLost = () => {
      this.detach();
      this.onDisconnect();
    };
  }

  async open() {
    const setup = async () => {
      const server = await this.device.gatt.connect();
      if (this.closed) {
        server.disconnect();
        throw new Error("Connection was canceled");
      }
      const service = await server.getPrimaryService(TOY_SERVICE);
      this.writer = await service.getCharacteristic(TOY_WRITE);
      this.notifications = await service.getCharacteristic(TOY_NOTIFY);
      if (this.closed) return;
      this.notifications.addEventListener("characteristicvaluechanged", this.onPacket);
      await this.notifications.startNotifications();
    };
    this.device.addEventListener("gattserverdisconnected", this.onLinkLost);
    try {
      await bluetoothDeadline(setup(), 15000, "Bluetooth connection timed out");
    } catch (error) {
      this.close();
      throw error;
    }
  }

  get connected() {
    return !this.closed && Boolean(this.device.gatt.connected && this.notifications);
  }

  detach() {
    this.closed = true;
    this.waiting?.reject(new Error("Toy disconnected"));
    this.device.removeEventListener("gattserverdisconnected", this.onLinkLost);
    this.notifications?.removeEventListener("characteristicvaluechanged", this.onPacket);
  }

  close() {
    this.detach();
    if (this.device.gatt.connected) this.device.gatt.disconnect();
  }

  async write(command, payload = [], response = true) {
    if (!this.connected) throw new Error("Toy is disconnected");
    const frame = boneFrame(command, payload);
    const operation = response
      ? this.writer.writeValueWithResponse(frame)
      : this.writer.writeValueWithoutResponse(frame);
    try {
      await bluetoothDeadline(operation, 1200, "Bluetooth write timed out");
    } catch (error) {
      if (error.message === "Bluetooth write timed out") {
        this.close();
        this.onDisconnect();
      }
      throw error;
    }
  }

  async query(command, timeout = 750) {
    let resolve, reject;
    const packet = new Promise((success, failure) => { resolve = success; reject = failure; });
    packet.catch(() => {});
    this.waiting = {command, resolve, reject};
    try {
      await this.write(command);
      return await bluetoothDeadline(packet, timeout, "Toy did not answer the Bluetooth query");
    } finally {
      this.waiting = null;
    }
  }

  async version() {
    let modern;
    try {
      modern = await this.query(BoneCommand.VERSION);
    } catch (error) {
      if (!this.connected || error.message !== "Toy did not answer the Bluetooth query") throw error;
    }
    if (modern?.byteLength === 4) {
      return [modern.getUint8(0), modern.getUint8(1), modern.getUint16(2)].join(".");
    }
    const legacy = await this.query(BoneCommand.LEGACY_VERSION);
    if (legacy.byteLength !== 3) throw new Error("Invalid firmware version response");
    return [legacy.getUint8(0), legacy.getUint8(1), String(legacy.getUint8(2)).padStart(2, "0")].join(".");
  }

  async battery() {
    return Math.min(100, (await this.query(BoneCommand.BATTERY)).getUint8(0));
  }

  async sound() {
    return (await this.query(BoneCommand.GET_SOUND)).getUint8(0) !== 0;
  }

  async mode() {
    const data = await this.query(BoneCommand.GET_MODE);
    return {
      mode: data.getUint8(0),
      remaining: data.byteLength >= 3 ? data.getUint16(1) : 0,
      total: data.byteLength >= 5 ? data.getUint16(3) : 0,
      action: data.byteLength >= 6 ? data.getUint8(5) : 0,
    };
  }

  setMode(mode, start, remaining = 0, total = 0, action = 0) {
    return this.write(BoneCommand.SET_MODE,
      [mode, Number(start), remaining >> 8, remaining & 255, total >> 8, total & 255, action],
      false);
  }

  move(direction, speed, angle = 0, flag = 0) {
    return this.write(BoneCommand.MOVE, [direction, speed, flag, 0, angle], false);
  }
}
