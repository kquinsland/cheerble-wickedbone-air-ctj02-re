export class TextConsole {
  constructor(element, limit = 100) {
    this.element = element;
    this.limit = limit;
    this.reset();
  }

  reset() {
    this.cursor = 0;
    this.element.replaceChildren();
  }

  append(entries) {
    const follow = this.element.scrollHeight - this.element.scrollTop - this.element.clientHeight < 8;
    for (const {sequence, timestamp, level, message} of entries) {
      if (sequence <= this.cursor) continue;
      const line = document.createElement("div");
      line.textContent = [timestamp, level, message].join(" ");
      this.element.append(line);
      this.cursor = sequence;
    }
    while (this.element.children.length > this.limit) this.element.firstElementChild.remove();
    if (follow) this.element.scrollTop = this.element.scrollHeight;
  }
}
