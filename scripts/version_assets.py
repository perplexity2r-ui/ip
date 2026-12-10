"""Keep static-hosted rain HTML tied to the exact local JS/CSS revisions."""
from hashlib import sha256
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent


def versioned_html():
    html = (ROOT / "rain.html").read_text()
    for asset in ("rain.js", "rain.css"):
        revision = sha256((ROOT / asset).read_bytes()).hexdigest()[:12]
        html = re.sub(
            rf'((?:src|href)="){re.escape(asset)}(?:\?[^"\s]*)?"',
            lambda match: f'{match[1]}{asset}?v={revision}"',
            html,
        )
    return html


if __name__ == "__main__":
    # Version leaf modules before hashing the entry point that imports them.
    entry = ROOT / "rain.js"
    source = entry.read_text()
    for asset in ("surface-water.js",):
        revision = sha256((ROOT / asset).read_bytes()).hexdigest()[:12]
        source = re.sub(
            rf"(['\"])\./{re.escape(asset)}(?:\?[^'\"\s]*)?\1",
            lambda match: f"{match[1]}./{asset}?v={revision}{match[1]}",
            source,
        )
    entry.write_text(source)
    (ROOT / "rain.html").write_text(versioned_html())
