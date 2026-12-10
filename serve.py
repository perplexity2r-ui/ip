"""Static local preview: / opens the 3D rain scene; /index.html is the ocean."""
import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from functools import partial


class PreviewHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        if self.path.split("?", 1)[0] == "/":
            self.path = "/rain.html"
        # Previews are edited in place: never combine cached JS with new HTML,
        # even if the browser revalidates a previous, cacheable response.
        for name in ("If-Modified-Since", "If-None-Match"):
            if name in self.headers:
                del self.headers[name]
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8001)
    args = parser.parse_args()
    handler = partial(PreviewHandler, directory=str(Path(__file__).resolve().parent))
    print(f"Rain preview on 0.0.0.0:{args.port}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", args.port), handler).serve_forever()
