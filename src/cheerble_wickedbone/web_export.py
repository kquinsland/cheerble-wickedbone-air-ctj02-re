"""Build the standalone Web Bluetooth controller into a single HTML file."""

import re
from pathlib import Path

WEB = Path(__file__).with_name("web")
MODULES = (
    "text-console.js",
    "joystick.js",
    "bluetooth.js",
    "standalone-controller.js",
    "controller.js",
)


def build_page() -> str:
    """Inline the controller's ordered local modules and stylesheet."""
    scripts = []
    for name in MODULES:
        source = (WEB / name).read_text(encoding="utf-8")
        source = re.sub(
            r"^(?:import .+;\n|export (?=(?:class|function|const) ))",
            "",
            source,
            flags=re.MULTILINE,
        )
        if re.search(r"^(?:import|export)\s", source, flags=re.MULTILINE):
            raise ValueError(f"Unsupported module declaration in {name}")
        scripts.append(source)
    script = "\n".join(scripts)
    style = (WEB / "controller.css").read_text(encoding="utf-8")
    if re.search(r"</(?:script|style)", script + style, flags=re.IGNORECASE):
        raise ValueError("Cannot safely inline a closing HTML tag")
    page = (WEB / "index.html").read_text(encoding="utf-8")
    tags = {
        '<link rel="stylesheet" href="/assets/controller.css">': f"<style>\n{style}</style>",
        '<script src="/assets/controller.js" type="module"></script>': (
            f'<script type="module">\n{script}</script>'
        ),
    }
    for original, replacement in tags.items():
        if page.count(original) != 1:
            raise ValueError(f"Expected one template tag: {original}")
        page = page.replace(original, replacement, 1)
    return page


def export_web(destination: Path) -> None:
    page = build_page()
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(page.encode("utf-8"))
