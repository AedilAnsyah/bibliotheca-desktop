"""
Bibliotheca — Aplikasi Desktop Perpustakaan Klasik Lokal
Membuka jendela aplikasi desktop native (Edge WebView2 via pywebview) dengan server PDF lokal tertanam.
"""

from __future__ import annotations

import webview
import server


class DesktopAPI:
    def __init__(self) -> None:
        self._window = None

    def attach(self, window) -> None:
        self._window = window

    def choose_folder(self) -> str | None:
        if not self._window:
            return None
        dialog_type = getattr(webview, "FOLDER_DIALOG", None)
        if dialog_type is None and hasattr(webview, "FileDialog"):
            dialog_type = webview.FileDialog.FOLDER
        result = self._window.create_file_dialog(dialog_type)
        if result and len(result) > 0:
            return str(result[0])
        return None

    def toggle_fullscreen(self) -> bool:
        if not self._window:
            return False
        self._window.toggle_fullscreen()
        return True


def main() -> None:
    httpd, url, _catalog = server.start_background_server(preferred_port=8765)
    api = DesktopAPI()
    window = webview.create_window(
        title="Bibliotheca — Perpustakaan Klasik",
        url=url,
        width=1380,
        height=880,
        min_size=(960, 620),
        background_color="#171310",
        js_api=api,
    )
    api.attach(window)
    try:
        webview.start(debug=False)
    finally:
        httpd.shutdown()
        httpd.server_close()


if __name__ == "__main__":
    main()
