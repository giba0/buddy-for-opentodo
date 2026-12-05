#!/usr/bin/env python3
"""Assemble the website in _site/ from site/, the guide pictures, and the app icon."""

import shutil
from pathlib import Path

root = Path(__file__).resolve().parent.parent
out = root / "_site"

shutil.rmtree(out, ignore_errors=True)
out.mkdir()
for name in ("index.html", "style.css", "opentodo-mark.svg"):
    shutil.copy(root / "site" / name, out / name)
shutil.copytree(root / "guide" / "images", out / "images")
shutil.copy(root / "src-tauri" / "icons" / "buddy-app-icon.svg", out / "icon.svg")
print(out)
