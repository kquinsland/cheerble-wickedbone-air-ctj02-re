const DEAD_ZONE = 0.5;
const RENEW_MS = 65;

export class Joystick {
  constructor(element, {enabled, onEngage, onMove, onStop}) {
    this.element = element;
    this.enabled = enabled;
    this.onEngage = onEngage;
    this.onMove = onMove;
    this.onStop = onStop;
    this.pointer = null;
    this.command = null;
    this.renew = null;

    element.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || this.pointer !== null || !this.enabled()) return;
      this.onEngage();
      this.pointer = event.pointerId;
      element.setPointerCapture(event.pointerId);
      element.dataset.held = "";
      this.update(event);
    });
    element.addEventListener("pointermove", (event) => {
      if (event.pointerId === this.pointer) this.update(event);
    });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
      element.addEventListener(name, (event) => {
        if (event.pointerId === this.pointer) this.release();
      });
    }
  }

  position(x, y) {
    this.element.style.setProperty("--thumb-x", x + "px");
    this.element.style.setProperty("--thumb-y", y + "px");
  }

  update(event) {
    const bounds = this.element.getBoundingClientRect();
    const radius = bounds.width * 0.4;
    if (!radius) return;
    const x = event.clientX - bounds.left - bounds.width / 2;
    const y = event.clientY - bounds.top - bounds.height / 2;
    const distance = Math.hypot(x, y);
    const factor = distance > radius ? radius / distance : 1;
    this.position(x * factor, y * factor);
    const strength = Math.min(1, distance / radius);
    if (strength < DEAD_ZONE) {
      this.endMotion(true);
      return;
    }
    const begin = this.command === null;
    const degrees = (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360;
    this.command = {
      angle: Math.min(239, Math.round(degrees / 1.5)),
      speed: Math.round(strength * 100),
    };
    if (begin) {
      this.onMove({...this.command, begin: true});
      this.renew = setInterval(() => {
        if (this.enabled() && this.command) this.onMove(this.command);
      }, RENEW_MS);
    }
  }

  endMotion(stop) {
    clearInterval(this.renew);
    if (this.command && stop) this.onStop();
    this.command = null;
  }

  release(stop = true) {
    this.pointer = null;
    this.element.removeAttribute("data-held");
    this.position(0, 0);
    this.endMotion(stop);
  }
}
