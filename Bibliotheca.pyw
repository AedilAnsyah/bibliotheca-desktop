"""Launcher tanpa jendela terminal untuk Windows (klik ganda langsung membuka aplikasi desktop)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import desktop_app

if __name__ == "__main__":
    desktop_app.main()
