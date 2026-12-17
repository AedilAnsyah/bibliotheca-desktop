"""Build standalone Windows desktop app (Bibliotheca.exe) via PyInstaller."""
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent

cmd = [
    sys.executable, "-m", "PyInstaller",
    "--noconfirm",
    "--clean",
    "--onedir",
    "--windowed",
    "--name", "Bibliotheca",
    "--icon", str(ROOT / "assets" / "bibliotheca.ico"),
    "--add-data", f"{ROOT / 'static'};static",
    "--add-data", f"{ROOT / 'synopses.json'};.",
    "--collect-all", "webview",
    "--collect-all", "pypdfium2",
    "--collect-all", "pypdfium2_raw",
    "--hidden-import", "PIL._imaging",
    str(ROOT / "desktop_app.py"),
]

print("Running:", " ".join(cmd))
subprocess.run(cmd, cwd=str(ROOT), check=True)
exe = ROOT / "dist" / "Bibliotheca" / "Bibliotheca.exe"
print(f"\nBuild selesai: {exe} ({exe.stat().st_size // 1024} KB)")
