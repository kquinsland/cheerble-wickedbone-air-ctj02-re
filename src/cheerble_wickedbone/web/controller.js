import {TextConsole} from "./text-console.js";
import {Joystick} from "./joystick.js";
import {StandaloneController} from "./standalone-controller.js";

const byId = (id) => document.getElementById(id);
const speed = byId("speed");
const error = byId("error");
const toySelect = byId("toy");
const activity = byId("activity");
const minutes = byId("minutes");
const log = new TextConsole(byId("console"));
const controller = new StandaloneController(receive);
const TAP_THRESHOLD_MS = 220;
const directions = new Map([
  ["ArrowUp", "forward"], ["ArrowLeft", "left"],
  ["ArrowDown", "back"], ["ArrowRight", "right"],
]);
let status = {};
let held = null;
let renew = null;
let pendingButton = null;
let tapAcknowledged = false;
let connectionError = false;
let scanning = false;
let lastToyList = "";
let lastAutoKey = "";
let driveControl = window.matchMedia("(any-pointer: coarse)").matches ? "joystick" : "dpad";
const joystick = new Joystick(byId("joystick"), {
  enabled: () => driveControl === "joystick" && status.connected && status.mode !== "auto" && !scanning,
  onEngage: () => {
    release();
    showError("");
  },
  onMove: (command) => send({op: "drive", direction: "joystick", ...command}),
  onStop: () => send({op: "stop"}),
});

function showError(message) {
  error.textContent = message || "";
  error.hidden = !message;
}

function renderPicker() {
  const available = status.toys ?? [];
  const signature = JSON.stringify([available, status.address, status.target]);
  if (signature !== lastToyList) {
    const selected = toySelect.value;
    toySelect.replaceChildren(new Option(available.length ? "Select a toy" : "No toy selected", ""));
    for (const toy of available) {
      const name = [toy.serial || toy.name || toy.address, toy.battery == null ? "" : toy.battery + "%"]
        .filter(Boolean).join(" · ");
      toySelect.add(new Option(name, toy.address));
    }
    const paired = status.target ?? status.address;
    if (paired && !available.some((toy) => toy.address === paired)) {
      toySelect.add(new Option(paired, paired));
    }
    toySelect.value = [selected, status.target, status.address].find((address) =>
      address && [...toySelect.options].some((option) => option.value === address)
    ) ?? "";
    lastToyList = signature;
  }
  byId("scan").textContent = scanning ? "Choosing…" : "Choose toy";
  byId("scan").disabled = scanning || !status.available || status.connecting;
  toySelect.disabled = scanning || status.connecting || toySelect.options.length < 2;
  byId("connect-toy").disabled = scanning || status.connecting || !toySelect.value ||
    (status.connected && toySelect.value === status.address);
  byId("disconnect-toy").disabled = !status.connection_enabled;
}

function renderAutomatic() {
  const timer = status.automatic ?? {};
  const active = timer.state === "running" || timer.state === "paused";
  const autoKey = [status.address, status.mode, timer.action, timer.total].join("/");
  if (status.mode === "auto" && autoKey !== lastAutoKey) {
    activity.value = String(timer.action ?? 0);
    if (timer.total >= 60) minutes.value = Math.ceil(timer.total / 60);
    lastAutoKey = autoKey;
  }
  const remaining = timer.remaining ?? 0;
  const time = Math.floor(remaining / 60) + ":" + String(remaining % 60).padStart(2, "0");
  byId("timer").textContent = active
    ? (timer.state === "paused" ? "Paused · " : "Running · ") + time : "Idle";
  byId("auto-start").disabled = active;
  byId("auto-pause").disabled = !active;
  byId("auto-pause").textContent = timer.state === "paused" ? "Resume" : "Pause";
  byId("auto-stop").disabled = !active;
  minutes.disabled = active;
  activity.disabled = active;
}

function render(next) {
  status = next;
  if (status.driving === false && tapAcknowledged) {
    tapAcknowledged = false;
    pendingButton = null;
  }
  const connected = Boolean(status.connected);
  const auto = connected && status.mode === "auto";
  const connectionLabel = status.connecting ? "Connecting to toy…" : "Toy disconnected";
  byId("connection").textContent = connected ? "Toy connected" : connectionLabel;
  byId("connection").dataset.online = String(connected);
  byId("battery").textContent = status.battery == null ? "—" : status.battery + "%";
  byId("version").textContent = status.version ?? "—";
  byId("sound-state").textContent = status.sound == null ? "—" : status.sound ? "On" : "Off";
  byId("sound-toggle").setAttribute("aria-pressed", String(status.sound === true));
  byId("manual").setAttribute("aria-pressed", String(connected && !auto));
  byId("auto").setAttribute("aria-pressed", String(auto));
  byId("manual").disabled = !connected;
  byId("auto").disabled = !connected;
  byId("manual-panel").hidden = auto;
  byId("auto-panel").hidden = !auto;
  byId("drive-controls").disabled = !connected || scanning;
  byId("auto-controls").disabled = !connected || scanning;
  byId("trick-controls").disabled = !connected || scanning;
  for (const button of document.querySelectorAll("[data-trick]")) button.disabled = auto;
  if (!connected || auto || scanning) {
    release(false);
    joystick.release(false);
  }
  renderPicker();
  renderAutomatic();
}

function send(command) {
  return controller.send(command);
}

function receive(reply) {
  if (reply.op === "scan") scanning = false;
  if (!reply.ok) {
    release(false);
    joystick.release(false);
    render(status);
    showError(reply.error);
    return;
  }
  const newTarget = reply.op === "scan" && reply.status.target !== status.target;
  if (reply.op === "tap" && pendingButton) tapAcknowledged = true;
  if (reply.status.logs) log.append(reply.status.logs);
  render(reply.status);
  if (newTarget) {
    toySelect.value = status.target;
    renderPicker();
  }
  if (reply.status.error && !status.connected) {
    connectionError = true;
    showError(reply.status.error);
  } else if (connectionError) {
    connectionError = false;
    showError("");
  }
}

function release(stop = true, tap = false) {
  const pending = pendingButton !== null;
  pendingButton = null;
  tapAcknowledged = false;
  if (!held && !pending) return;
  const gesture = held;
  if (gesture) gesture.button.removeAttribute("data-held");
  held = null;
  clearInterval(renew);
  if (!stop) return;
  if (gesture && tap && performance.now() - gesture.start < TAP_THRESHOLD_MS) {
    if (send({op: "tap"})) pendingButton = gesture.button;
  } else {
    send({op: "stop"});
  }
}

function drive(button, input) {
  if (!status.connected || status.mode === "auto" || scanning || held?.input === input) return;
  joystick.release();
  const continuing = pendingButton === button;
  release(false);
  showError("");
  held = {button, input, start: performance.now()};
  button.dataset.held = "";
  const move = (begin = false) =>
    send({op: "drive", direction: button.dataset.drive, speed: Number(speed.value), begin});
  move(!continuing);
  renew = setInterval(move, 100);
}

for (const button of document.querySelectorAll("[data-drive]")) {
  button.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    button.setPointerCapture(event.pointerId);
    drive(button, event.pointerId);
  });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
    button.addEventListener(name, (event) => {
      if (held?.input === event.pointerId) release(true, name === "pointerup");
    });
  }
  button.addEventListener("click", (event) => {
    if (event.detail !== 0) return;
    drive(button, "activation");
    release(true, true);
  });
}

function action(message) {
  release(message.op !== "stop");
  joystick.release(message.op !== "stop");
  showError("");
  send(message);
}

byId("scan").addEventListener("click", () => {
  release();
  joystick.release();
  showError("");
  scanning = true;
  if (!send({op: "scan"})) scanning = false;
  render(status);
});
toySelect.addEventListener("change", renderPicker);
byId("connect-toy").addEventListener("click", () => action({op: "connect", address: toySelect.value}));
byId("disconnect-toy").addEventListener("click", () => action({op: "disconnect"}));
byId("manual").addEventListener("click", () => action({op: "mode", mode: "manual"}));
byId("auto").addEventListener("click", () => action({op: "mode", mode: "auto"}));
byId("auto-start").addEventListener("click", () => {
  if (!minutes.reportValidity()) return;
  action({op: "automatic", action: "start", seconds: 60 * Number(minutes.value), preset: Number(activity.value)});
});
byId("auto-pause").addEventListener("click", () => {
  action({op: "automatic", action: status.automatic.state === "paused" ? "resume" : "pause"});
});
byId("auto-stop").addEventListener("click", () => action({op: "automatic", action: "stop"}));
byId("stop").addEventListener("click", () => action({op: "stop"}));
byId("joystick-stop").addEventListener("click", () => action({op: "stop"}));
byId("bark").addEventListener("click", () => action({op: "bark"}));
byId("sound-toggle").addEventListener("click", () => action({op: "sound", enabled: !status.sound}));
for (const button of document.querySelectorAll("[data-trick]")) {
  button.addEventListener("click", () => action({op: "trick", name: button.dataset.trick}));
}
speed.addEventListener("input", () => { byId("speed-value").value = speed.value + "%"; });
window.addEventListener("keydown", (event) => {
  if (status.connected && event.key === "Escape" && status.mode !== "auto") {
    event.preventDefault();
    if (!event.repeat) action({op: "stop"});
    return;
  }
  if (!status.connected || status.mode === "auto" || scanning ||
      event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
  const direction = directions.get(event.key);
  if (direction) {
    event.preventDefault();
    if (!event.repeat) drive(document.querySelector('[data-drive="' + direction + '"]'), event.key);
  } else if (event.code === "Space" && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    if (!event.repeat) action({op: "stop"});
  }
});
window.addEventListener("keyup", (event) => {
  if (held?.input === event.key) release(true, true);
});
function chooseControl(control) {
  if (control !== driveControl) {
    release();
    joystick.release();
  }
  driveControl = control;
  byId("dpad-panel").hidden = control !== "dpad";
  byId("joystick-panel").hidden = control !== "joystick";
  byId("choose-dpad").setAttribute("aria-pressed", String(control === "dpad"));
  byId("choose-joystick").setAttribute("aria-pressed", String(control === "joystick"));
}

byId("choose-dpad").addEventListener("click", () => chooseControl("dpad"));
byId("choose-joystick").addEventListener("click", () => chooseControl("joystick"));
chooseControl(driveControl);

function releaseControls() {
  release();
  joystick.release();
}

window.addEventListener("blur", releaseControls);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) releaseControls();
});
window.addEventListener("pagehide", () => {
  releaseControls();
  send({op: "disconnect"});
});
setInterval(() => send({op: "status", after: log.cursor}), 500);
controller.update();
