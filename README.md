# Bibliotheca — Aplikasi Desktop Perpustakaan Klasik Lokal

Aplikasi desktop perpustakaan digital bergaya ruang baca klasik untuk koleksi PDF lokal (Bahasa Indonesia & Bahasa Inggris), dilengkapi pembaca buku 3D di atas meja kayu dengan sensasi membalik kertas asli.

## Fitur Utama

- **Antarmuka Ruang Baca Klasik (Desktop Native):** Tata letak split-pane dengan sidebar walnut, rak buku kayu arsitektural, cover asli yang diekstrak otomatis dari setiap PDF, dan panel detail buku bergaya editorial.
- **Pembaca Buku 3D di Atas Meja Kayu:** Menggunakan `PDF.js` + `StPageFlip` (dibundel 100% offline) untuk membalik halaman dengan menyeret sudut kertas, lengkap dengan bayangan lipatan tengah (*spine gutter*), tumpukan tepi kertas, dan suara balik kertas prosedural (Web Audio API).
- **Layar Baca Luas & Nyaman:** Bilah kendali melayang yang otomatis meredup saat membaca sehingga buku mengisi ~94% tinggi layar, mendukung mode **2 Halaman (Buku Terbuka)** dan **1 Halaman Besar**, zoom halus (`Ctrl + Scroll` atau klik ganda), geser halaman (*drag-to-pan*), 3 nada kertas (*Krem Klasik*, *Putih Asli*, *Malam Hangat*), penanda halaman, serta penyimpanan halaman terakhir otomatis.
- **Streaming PDF Cepat:** Server lokal mendukung *HTTP Byte-Range (`206 Partial Content`)* dan *lazy rendering* per halaman sehingga PDF berukuran puluhan hingga ratusan MB tetap terbuka ringan.
- **Ganti Folder Koleksi Fleksibel:** Bisa memilih folder PDF mana pun langsung dari dialog Windows native (**Ganti Folder**), baik berstruktur `Bahasa-Indonesia/` & `Bahasa-Inggris/` maupun folder PDF umum.

## Instalasi & Menjalankan

### Prasyarat
- Python 3.10+ (Windows dengan Edge WebView2 bawaan)

### Langkah Cepat
```bash
git clone https://github.com/AedilAnsyah/bibliotheca-desktop.git
cd bibliotheca-desktop
pip install -r requirements.txt
```

### Jalankan Sebagai Aplikasi Desktop Standalone (Windows `.exe`)
Anda dapat langsung mengunduh arsip **`Bibliotheca-Windows-x64.zip`** dari halaman [Releases](https://github.com/AedilAnsyah/bibliotheca-desktop/releases), ekstrak, lalu jalankan **`Bibliotheca.exe`** (tidak perlu instalasi Python).

Untuk mem-build sendiri `Bibliotheca.exe` dari source:
```bash
pip install -r requirements.txt pyinstaller
python build_windows.py
```
Hasil build tersedia di `dist/Bibliotheca/Bibliotheca.exe`.

### Jalankan dari Source (Mode Pengembangan)
```bash
python desktop_app.py
```
Atau klik ganda `Bibliotheca.pyw` di Windows untuk membuka aplikasi tanpa jendela terminal.

### Jalankan Sebagai Server Web Lokal (Opsional)
```bash
python server.py
```
Lalu buka `http://127.0.0.1:8765`.

## Pintasan Keyboard

| Tombol | Fungsi |
| :--- | :--- |
| `/` | Fokus ke kotak pencarian |
| `←` / `→` / `Spasi` | Balik ke halaman sebelumnya / berikutnya |
| `+` / `-` / `0` atau `Ctrl + Scroll` | Perbesar / perkecil / reset zoom |
| Klik ganda pada buku | Toggle zoom cepat (`100%` ↔ `145%`) |
| `B` | Tandai / hapus penanda halaman saat ini |
| `F` | Layar penuh |
| `Esc` | Tutup panel detail / kembali ke rak buku |

## Struktur Folder Koleksi yang Didukung

Anda dapat mengarahkan aplikasi ke folder yang berisi subfolder:
```text
koleksi-buku/
├── Bahasa-Indonesia/
│   ├── 01 - Fiksi Kontemporer/
│   └── ...
└── Bahasa-Inggris/
    ├── 01 - Fiksi Kontemporer/
    └── ...
```
Atau folder biasa mana pun yang berisi file `.pdf`.
