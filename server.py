"""
Bibliotheca — Server Lokal Perpustakaan Klasik & Streaming PDF
Mendukung:
- HTTP Byte-Range (206 Partial Content) untuk membuka PDF besar seketika
- Ekstraksi & cache cover asli buku (/cover/<id>) via pypdfium2
- Sinopsis deskriptif dari synopses.json + panduan baca
- Folder koleksi fleksibel (otomatis mendeteksi struktur Bahasa-Indonesia/Bahasa-Inggris atau folder PDF umum)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import mimetypes
import os
import re
import socket
import sys
import threading
import urllib.parse
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    import pypdfium2 as pdfium
    from PIL import Image, ImageStat
    HAS_COVER_RENDERER = True
except Exception:
    HAS_COVER_RENDERER = False

IS_FROZEN = getattr(sys, "frozen", False)
BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
APP_DIR = Path(sys.executable).resolve().parent if IS_FROZEN else Path(__file__).resolve().parent
STATIC_DIR = BUNDLE_DIR / "static"
SYNOPSES_FILE = BUNDLE_DIR / "synopses.json"

if IS_FROZEN:
    _local_app = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local")) / "Bibliotheca"
    DATA_DIR = _local_app
else:
    DATA_DIR = APP_DIR

CACHE_COVERS_DIR = DATA_DIR / "cache" / "covers"
CONFIG_FILE = DATA_DIR / "config.json"

LANG_DIRS = [
    ("id", "Bahasa Indonesia", "Bahasa-Indonesia"),
    ("en", "Bahasa Inggris", "Bahasa-Inggris"),
]

BOOK_PALETTES = [
    {"bg": "#4e1d22", "accent": "#c8a45c", "spine": "#351115"},
    {"bg": "#1d352c", "accent": "#c4a35e", "spine": "#12231c"},
    {"bg": "#1c2a3e", "accent": "#c7aa6a", "spine": "#111b29"},
    {"bg": "#44291b", "accent": "#cfb274", "spine": "#2d1a10"},
    {"bg": "#362138", "accent": "#c9aa6e", "spine": "#231425"},
    {"bg": "#1f3940", "accent": "#cab075", "spine": "#13262b"},
    {"bg": "#522f18", "accent": "#d3b579", "spine": "#381f0e"},
    {"bg": "#2b3226", "accent": "#c2a566", "spine": "#1c2118"},
]

CATALOG_LOCK = threading.Lock()
RENDER_LOCK = threading.Lock()
CATALOG_DATA: dict = {}
BOOKS_BY_ID: dict[str, Path] = {}
FAILED_COVERS: set[str] = set()


def get_library_root() -> Path:
    if CONFIG_FILE.is_file():
        try:
            cfg = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
            custom = cfg.get("libraryRoot")
            if custom and Path(custom).is_dir():
                return Path(custom)
        except Exception:
            pass
    # Search current & up to 3 parent folders for structured library directories
    for candidate in [APP_DIR, APP_DIR.parent, APP_DIR.parent.parent, APP_DIR.parent.parent.parent]:
        if any((candidate / folder).is_dir() for _, _, folder in LANG_DIRS):
            return candidate
    return APP_DIR.parent


def set_library_root(new_path: str) -> Path:
    p = Path(new_path).resolve()
    if not p.is_dir():
        raise ValueError(f"Folder tidak ditemukan: {new_path}")
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    cfg = {}
    if CONFIG_FILE.is_file():
        try:
            cfg = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        except Exception:
            cfg = {}
    cfg["libraryRoot"] = str(p)
    CONFIG_FILE.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    return p


def normalize_key(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", text.lower())


def load_synopses() -> dict:
    if not SYNOPSES_FILE.exists():
        return {}
    try:
        return json.loads(SYNOPSES_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def parse_reading_guide(library_root: Path) -> dict[str, dict]:
    guide_path = library_root / "urutan-baca-bahasa-indonesia.md"
    info_map: dict[str, dict] = {}
    if not guide_path.exists():
        return info_map

    content = guide_path.read_text(encoding="utf-8", errors="ignore")
    current_level_num = None
    current_level_name = ""
    lines = content.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i].strip()
        lv = re.match(r"^##\s+Level\s+(\d+)\s+[—–-]\s+(.+?)(?:\s+\(#.*\))?$", line)
        if lv:
            current_level_num = int(lv.group(1))
            current_level_name = lv.group(2).strip()
            i += 1
            continue

        item = re.match(r"^(\d+)\.\s+\*\*(.+?)\*\*$", line)
        if item:
            order_num = int(item.group(1))
            header = item.group(2).strip()
            desc_parts = []
            j = i + 1
            while j < len(lines):
                nxt = lines[j].strip()
                if not nxt:
                    if desc_parts:
                        break
                    j += 1
                    continue
                if re.match(r"^(##|\d+\.\s+\*\*|---)", nxt):
                    break
                desc_parts.append(nxt)
                j += 1
            desc = " ".join(desc_parts)
            title_part = header.split(" - ")[0].strip()
            entry = {
                "readingOrder": order_num,
                "readingLevel": current_level_num,
                "readingLevelLabel": f"Level {current_level_num} — {current_level_name}" if current_level_num else "",
                "description": desc,
            }
            info_map[normalize_key(header)] = entry
            info_map[normalize_key(title_part)] = entry
            i = j
            continue
        i += 1
    return info_map


def parse_filename(stem: str, lang_code: str) -> tuple[str, str, str]:
    clean_stem = re.sub(r"\s*\(v\d+\)\s*$", "", stem, flags=re.I).strip()

    if lang_code == "id":
        m = re.match(r"^(.+?)\s+-\s+(.+?)\s+-\s+(\d{4}|Klasik|Tanpa Tahun)$", clean_stem)
        if m:
            return m.group(1).strip(), m.group(2).strip(), m.group(3).strip()

    no_num = re.sub(r"^\d{1,3}\s+-\s+", "", clean_stem)
    parts = [p.strip() for p in no_num.split(" - ") if p.strip()]
    if len(parts) >= 3 and re.match(r"^(\d{4}|Klasik|Tanpa Tahun)$", parts[-1]):
        return " - ".join(parts[:-2]), parts[-2], parts[-1]
    if len(parts) >= 2:
        return " - ".join(parts[:-1]), parts[-1], ""
    return no_num, "Anonim", ""


def ensure_cover_image(book_id: str, pdf_path: Path) -> Path | None:
    CACHE_COVERS_DIR.mkdir(parents=True, exist_ok=True)
    out_path = CACHE_COVERS_DIR / f"{book_id}.jpg"
    if out_path.is_file() and out_path.stat().st_size > 1000:
        return out_path
    # Reuse sibling dev cover cache if present
    alt_cache = get_library_root() / "perpustakaan" / "cache" / "covers" / f"{book_id}.jpg"
    if alt_cache.is_file() and alt_cache.stat().st_size > 1000:
        return alt_cache
    if not HAS_COVER_RENDERER or book_id in FAILED_COVERS:
        return None

    with RENDER_LOCK:
        if out_path.is_file() and out_path.stat().st_size > 1000:
            return out_path
        doc = None
        try:
            doc = pdfium.PdfDocument(str(pdf_path))
            n_pages = len(doc)
            if n_pages == 0:
                FAILED_COVERS.add(book_id)
                return None
            best_img = None
            for idx in range(min(3, n_pages)):
                page = doc[idx]
                w, h = page.get_size()
                if w <= 0 or h <= 0:
                    page.close()
                    continue
                scale = max(0.3, min(2.5, 380.0 / w))
                bitmap = page.render(scale=scale)
                pil_img = bitmap.to_pil().convert("RGB")
                page.close()
                if best_img is None:
                    best_img = pil_img
                gray = pil_img.convert("L").resize((64, 64))
                if ImageStat.Stat(gray).stddev[0] >= 10.0:
                    best_img = pil_img
                    break
            if best_img is None:
                FAILED_COVERS.add(book_id)
                return None
            best_img.thumbnail((400, 600), Image.Resampling.LANCZOS)
            tmp_path = out_path.with_suffix(".tmp.jpg")
            best_img.save(tmp_path, "JPEG", quality=88, optimize=True)
            tmp_path.replace(out_path)
            return out_path
        except Exception:
            FAILED_COVERS.add(book_id)
            return None
        finally:
            if doc is not None:
                try:
                    doc.close()
                except Exception:
                    pass


def scan_library() -> dict:
    library_root = get_library_root()
    guide_map = parse_reading_guide(library_root)
    synopses = load_synopses()
    books = []
    books_by_id: dict[str, Path] = {}
    categories_map: dict[int, dict] = {}
    FAILED_COVERS.clear()

    def add_book(pdf: Path, lang_code: str, lang_label: str, cat_num: int, cat_name: str, cat_folder: str) -> None:
        rel_path = pdf.relative_to(library_root).as_posix()
        book_id = hashlib.sha1(rel_path.encode("utf-8")).hexdigest()[:12]
        title, author, year = parse_filename(pdf.stem, lang_code)
        size_bytes = pdf.stat().st_size

        palette_idx = int(book_id[:4], 16) % len(BOOK_PALETTES)
        extra = {}
        if lang_code == "id":
            extra = (
                guide_map.get(normalize_key(pdf.stem))
                or guide_map.get(normalize_key(title))
                or {}
            )

        syn = synopses.get(book_id) or {}
        synopsis_text = syn.get("synopsis") or extra.get("description", "")

        if cat_num not in categories_map:
            categories_map[cat_num] = {
                "num": cat_num,
                "name": cat_name,
                "folder": cat_folder,
                "idCount": 0,
                "enCount": 0,
            }

        books_by_id[book_id] = pdf
        if lang_code == "id":
            categories_map[cat_num]["idCount"] += 1
        else:
            categories_map[cat_num]["enCount"] += 1

        books.append({
            "id": book_id,
            "title": title,
            "author": author,
            "year": year,
            "language": lang_code,
            "languageLabel": lang_label,
            "categoryNum": cat_num,
            "categoryName": cat_name,
            "categoryFolder": cat_folder,
            "fileName": pdf.name,
            "relPath": rel_path,
            "sizeBytes": size_bytes,
            "palette": BOOK_PALETTES[palette_idx],
            "readingOrder": extra.get("readingOrder"),
            "readingLevel": extra.get("readingLevel"),
            "readingLevelLabel": extra.get("readingLevelLabel", ""),
            "description": synopsis_text,
            "synopsis": synopsis_text,
            "themes": syn.get("themes", []),
            "whyRead": syn.get("whyRead", ""),
            "compareNote": syn.get("compareNote", ""),
        })

    has_structured_langs = any((library_root / folder).is_dir() for _, _, folder in LANG_DIRS)

    if has_structured_langs:
        for lang_code, lang_label, folder_name in LANG_DIRS:
            lang_dir = library_root / folder_name
            if not lang_dir.is_dir():
                continue
            for entry in sorted(lang_dir.iterdir(), key=lambda p: p.name.lower()):
                if entry.is_dir():
                    cm = re.match(r"^(\d+)\s*-\s*(.+)$", entry.name)
                    cat_num = int(cm.group(1)) if cm else 99
                    cat_name = cm.group(2).strip() if cm else entry.name
                    for pdf in sorted(entry.iterdir(), key=lambda p: p.name.lower()):
                        if pdf.is_file() and pdf.suffix.lower() == ".pdf":
                            add_book(pdf, lang_code, lang_label, cat_num, cat_name, entry.name)
                elif entry.is_file() and entry.suffix.lower() == ".pdf":
                    add_book(entry, lang_code, lang_label, 99, "Koleksi Umum", "Umum")
    else:
        # Generic fallback: scan any folder containing PDFs
        cat_counter = 1
        folder_nums: dict[str, int] = {}
        for pdf in sorted(library_root.rglob("*.pdf"), key=lambda p: p.as_posix().lower()):
            if "perpustakaan" in pdf.parts or "cache" in pdf.parts:
                continue
            parent_name = pdf.parent.name if pdf.parent != library_root else "Koleksi Utama"
            if parent_name not in folder_nums:
                cm = re.match(r"^(\d+)\s*-\s*(.+)$", parent_name)
                folder_nums[parent_name] = int(cm.group(1)) if cm else cat_counter
                cat_counter += 1
            cat_num = folder_nums[parent_name]
            cat_name = re.sub(r"^\d+\s*-\s*", "", parent_name).strip() or "Koleksi Utama"
            add_book(pdf, "id", "Koleksi Lokal", cat_num, cat_name, parent_name)

    categories = [categories_map[k] for k in sorted(categories_map.keys())]
    id_count = sum(1 for b in books if b["language"] == "id")
    en_count = sum(1 for b in books if b["language"] == "en")

    catalog = {
        "libraryRoot": str(library_root),
        "total": len(books),
        "idCount": id_count,
        "enCount": en_count,
        "categories": categories,
        "books": books,
    }
    with CATALOG_LOCK:
        CATALOG_DATA.clear()
        CATALOG_DATA.update(catalog)
        BOOKS_BY_ID.clear()
        BOOKS_BY_ID.update(books_by_id)
    return catalog


class LibraryHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args) -> None:
        pass

    def _send_json(self, payload: dict, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _serve_file_with_ranges(self, file_path: Path, content_type: str, head_only: bool = False, cache_max_age: int = 3600) -> None:
        if not file_path.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return

        file_size = file_path.stat().st_size
        range_header = self.headers.get("Range")

        start = 0
        end = file_size - 1
        status = HTTPStatus.OK

        if range_header and range_header.startswith("bytes="):
            spec = range_header[6:].split(",")[0].strip()
            m = re.match(r"^(\d*)-(\d*)$", spec)
            if m:
                s_str, e_str = m.group(1), m.group(2)
                if s_str and e_str:
                    start, end = int(s_str), min(int(e_str), file_size - 1)
                elif s_str:
                    start = int(s_str)
                elif e_str:
                    suffix = int(e_str)
                    start = max(0, file_size - suffix)
                if start >= file_size or start > end:
                    self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                    self.send_header("Content-Range", f"bytes */{file_size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                status = HTTPStatus.PARTIAL_CONTENT

        length = end - start + 1
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if status == HTTPStatus.PARTIAL_CONTENT:
            self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        self.send_header("Cache-Control", f"public, max-age={cache_max_age}")
        self.end_headers()

        if head_only:
            return

        try:
            with open(file_path, "rb") as f:
                f.seek(start)
                remaining = length
                chunk_size = 65536
                while remaining > 0:
                    chunk = f.read(min(chunk_size, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def do_HEAD(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path.startswith("/pdf/"):
            book_id = path[5:].strip("/")
            with CATALOG_LOCK:
                pdf_path = BOOKS_BY_ID.get(book_id)
            if not pdf_path:
                self.send_error(HTTPStatus.NOT_FOUND, "Book not found")
                return
            self._serve_file_with_ranges(pdf_path, "application/pdf", head_only=True)
            return
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/rescan":
            catalog = scan_library()
            self._send_json(catalog)
            return
        if parsed.path == "/api/library-path":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length).decode("utf-8")
                data = json.loads(raw)
                new_path = data.get("path", "").strip()
                set_library_root(new_path)
                catalog = scan_library()
                self._send_json(catalog)
            except Exception as e:
                self._send_json({"error": str(e)}, status=400)
            return
        self.send_error(HTTPStatus.NOT_FOUND, "Endpoint not found")

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/" or path == "/index.html":
            self._serve_file_with_ranges(STATIC_DIR / "index.html", "text/html; charset=utf-8", cache_max_age=0)
            return

        if path == "/api/books":
            with CATALOG_LOCK:
                payload = dict(CATALOG_DATA)
            self._send_json(payload)
            return

        if path.startswith("/cover/"):
            book_id = path[7:].strip("/")
            with CATALOG_LOCK:
                pdf_path = BOOKS_BY_ID.get(book_id)
            if not pdf_path:
                self.send_error(HTTPStatus.NOT_FOUND, "Cover not found")
                return
            cover_path = ensure_cover_image(book_id, pdf_path)
            if not cover_path:
                self.send_error(HTTPStatus.NOT_FOUND, "Cover unavailable")
                return
            self._serve_file_with_ranges(cover_path, "image/jpeg", cache_max_age=86400)
            return

        if path.startswith("/pdf/"):
            book_id = path[5:].strip("/")
            with CATALOG_LOCK:
                pdf_path = BOOKS_BY_ID.get(book_id)
            if not pdf_path:
                self.send_error(HTTPStatus.NOT_FOUND, "Book not found")
                return
            self._serve_file_with_ranges(pdf_path, "application/pdf")
            return

        if path.startswith("/static/"):
            rel = urllib.parse.unquote(path[len("/static/"):])
            target = (STATIC_DIR / rel).resolve()
            if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
                self.send_error(HTTPStatus.NOT_FOUND, "Static file not found")
                return
            mime, _ = mimetypes.guess_type(str(target))
            if target.suffix == ".js":
                mime = "application/javascript; charset=utf-8"
            elif target.suffix == ".css":
                mime = "text/css; charset=utf-8"
            elif not mime:
                mime = "application/octet-stream"
            cache_age = 86400 if "vendor" in rel else 0
            self._serve_file_with_ranges(target, mime, cache_max_age=cache_age)
            return

        self.send_error(HTTPStatus.NOT_FOUND, "Not found")


def find_free_port(preferred: int = 8765) -> int:
    for port in range(preferred, preferred + 40):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    return preferred


def start_background_server(preferred_port: int = 8765) -> tuple[ThreadingHTTPServer, str, dict]:
    """Start local HTTP server in a background daemon thread (used by desktop_app.py)."""
    catalog = scan_library()
    port = find_free_port(preferred_port)
    server = ThreadingHTTPServer(("127.0.0.1", port), LibraryHandler)
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    return server, f"http://127.0.0.1:{port}", catalog


def main() -> None:
    parser = argparse.ArgumentParser(description="Bibliotheca — Perpustakaan Klasik Lokal")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    catalog = scan_library()
    port = find_free_port(args.port)
    url = f"http://127.0.0.1:{port}"

    server = ThreadingHTTPServer(("127.0.0.1", port), LibraryHandler)
    print(f"Bibliotheca berjalan di {url}")
    print(f"Koleksi: {catalog['total']} buku ({catalog['idCount']} Indonesia, {catalog['enCount']} Inggris)")
    print("Tekan Ctrl+C untuk menutup server.")

    if not args.no_browser:
        threading.Timer(0.7, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer perpustakaan ditutup.")
        server.server_close()


if __name__ == "__main__":
    main()
