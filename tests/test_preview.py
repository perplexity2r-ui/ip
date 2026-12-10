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

    def test_smoke_routes_serve(self):
        for path in ("/smoke.html", "/smoke.glsl"):
            with self.subTest(path=path):
                with urlopen(self.url + path) as response:
                    self.assertEqual(response.status, 200)
                    self.assertIn("no-store", response.headers["Cache-Control"])
                    self.assertEqual(response.read(), (ROOT / path.lstrip("/")).read_bytes())

    def test_smoke_shader_contract(self):
        src = (ROOT / "smoke.glsl").read_text()
        for uniform in (
            "res", "time", "mouse", "sunPos", "density", "wind",
            "turbulence", "speed", "flash", "smokeDark", "smokeLight",
            "bgTop", "bgBottom", "sunColor",
        ):
            with self.subTest(uniform=uniform):
                self.assertRegex(src, rf"uniform\s+\w+\s+{uniform}\s*;")
        # Independent volumetric implementation: raymarch + light march + HG phase.
        for fn in ("hash13", "vnoise", "fbm", "sampleDensity", "lightMarch", "hg", "main"):
            with self.subTest(function=fn):
                self.assertRegex(src, rf"\b{fn}\s*\(")
        # WebGL 1 / GLSL ES 1.00 only: no WebGL2 keywords in code (comments excluded).
        code = "\n".join(line.split("//", 1)[0] for line in src.splitlines())
        self.assertNotIn("texture(", code)
        self.assertNotRegex(code, r"\bin\s+")
        self.assertNotRegex(code, r"\bout\s+")
        self.assertEqual(src.count("{"), src.count("}"))

    def test_smoke_page_wires_shader_and_controls(self):
        html = (ROOT / "smoke.html").read_text()
        self.assertIn("fetch('smoke.glsl')", html)
        for preset in ("smoke", "clouds", "fog", "storm"):
            with self.subTest(preset=preset):
                self.assertIn(f'data-preset="{preset}"', html)
        for control in ("density", "wind", "turbulence", "speed", "light", "pause", "full"):
            with self.subTest(control=control):
                self.assertIn(f'id="{control}"', html)
        self.assertIn('href="index.html"', html)
        self.assertIn('href="rain.html"', html)


if __name__ == "__main__":
    unittest.main()
