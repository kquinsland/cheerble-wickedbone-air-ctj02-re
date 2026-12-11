"""Serve the standalone controller with Python's standard library."""

from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

from .web_export import build_page


def make_server(host: str, port: int) -> ThreadingHTTPServer:
    page = build_page().encode("utf-8")

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            if self._page_headers():
                self.wfile.write(page)

        def do_HEAD(self) -> None:
            self._page_headers()

        def _page_headers(self) -> bool:
            if urlsplit(self.path).path != "/":
                self.send_error(HTTPStatus.NOT_FOUND)
                return False
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(page)))
            self.end_headers()
            return True

    return ThreadingHTTPServer((host, port), Handler)


def serve(host: str, port: int) -> None:
    with make_server(host, port) as server:
        display_host = "localhost" if host == "127.0.0.1" else host
        print(f"Serving Wickedbone Air at http://{display_host}:{port}/", flush=True)
        server.serve_forever()
