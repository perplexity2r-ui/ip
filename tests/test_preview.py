"""Run: python3 -m unittest discover -s tests -v"""
from functools import partial
from hashlib import sha256
from http.server import ThreadingHTTPServer
from pathlib import Path
import re
import sys
import threading
import unittest
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from serve import PreviewHandler


class QuietHandler(PreviewHandler):
    def log_message(self, *_):
        pass


class PreviewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(
            ("127.0.0.1", 0), partial(QuietHandler, directory=str(ROOT))
        )
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.url = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def test_asset_revisions_match_contents(self):
        html = (ROOT / "rain.html").read_text()
        for asset in ("rain.js", "rain.css"):
            with self.subTest(asset=asset):
                version = sha256((ROOT / asset).read_bytes()).hexdigest()[:12]
                self.assertRegex(html, rf'{re.escape(asset)}\?v={version}"')

    def test_surface_module_revision_matches_contents(self):
        asset = "surface-water.js"
        revision = sha256((ROOT / asset).read_bytes()).hexdigest()[:12]
        self.assertIn(f"./{asset}?v={revision}", (ROOT / "rain.js").read_text())

    def test_root_is_rain_with_no_store(self):
        with urlopen(self.url + "/") as response:
            self.assertEqual(response.status, 200)
            self.assertIn("no-store", response.headers["Cache-Control"])
            self.assertEqual(response.read(), (ROOT / "rain.html").read_bytes())

    def test_versioned_assets_bypass_old_conditional_cache(self):
        for asset, mime in (("rain.js", "javascript"), ("rain.css", "text/css")):
            with self.subTest(asset=asset):
                version = sha256((ROOT / asset).read_bytes()).hexdigest()[:12]
                request = Request(
                    self.url + f"/{asset}?v={version}",
                    headers={"If-Modified-Since": "Fri, 01 Jan 2100 00:00:00 GMT"},
                )
                with urlopen(request) as response:
                    self.assertEqual(response.status, 200)
                    self.assertIn("no-store", response.headers["Cache-Control"])
                    self.assertIn(mime, response.headers["Content-Type"])
                    self.assertEqual(response.read(), (ROOT / asset).read_bytes())

    def test_head_root_matches_get(self):
        with urlopen(Request(self.url + "/", method="HEAD")) as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(int(response.headers["Content-Length"]), (ROOT / "rain.html").stat().st_size)
            self.assertIn("no-store", response.headers["Cache-Control"])


if __name__ == "__main__":
    unittest.main()
