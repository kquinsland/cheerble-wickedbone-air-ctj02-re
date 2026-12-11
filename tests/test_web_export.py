from html.parser import HTMLParser
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest import TestCase

from cheerble_wickedbone.web_export import build_page, export_web
from cheerble_wickedbone.web_server import make_server


class PageAssets(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.external: list[str] = []
        self.inline: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        if tag in {"link", "script"}:
            url = attributes.get("href") or attributes.get("src")
            if url:
                self.external.append(url)
        if tag in {"script", "style"}:
            self.inline.append(tag)


class WebExportTests(TestCase):
    def test_export_inlines_all_assets_and_selects_web_bluetooth(self) -> None:
        with TemporaryDirectory() as folder:
            packed = Path(folder) / "export" / "wickedbone.html"
            export_web(packed)
            source = packed.read_text(encoding="utf-8")
        page = PageAssets()
        page.feed(source)
        self.assertEqual(page.external, [])
        self.assertEqual(page.inline, ["style", "script"])
        self.assertIn("class StandaloneController", source)
        self.assertIn("writeValueWithoutResponse", source)
        self.assertNotIn("WebSocket", source)
        self.assertNotRegex(source, r"(?m)^(import|export)\s")

    def test_server_serves_only_the_exported_page(self) -> None:
        expected = build_page().encode("utf-8")
        with make_server("127.0.0.1", 0) as server:
            worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01})
            worker.start()
            connection = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
            try:
                connection.request("GET", "/?test=1")
                response = connection.getresponse()
                self.assertEqual(response.status, 200)
                self.assertEqual(
                    response.getheader("Content-Type"), "text/html; charset=utf-8"
                )
                self.assertEqual(response.read(), expected)

                connection.request("HEAD", "/")
                response = connection.getresponse()
                self.assertEqual(response.status, 200)
                self.assertEqual(
                    response.getheader("Content-Length"), str(len(expected))
                )
                self.assertEqual(response.read(), b"")

                connection.request("GET", "/control")
                response = connection.getresponse()
                self.assertEqual(response.status, 404)
                response.read()
            finally:
                connection.close()
                server.shutdown()
                worker.join()
