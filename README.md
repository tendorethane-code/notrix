# NoTrix

Pembaca PDF buat HP Android. **Tanpa iklan, tanpa akun, tanpa internet** (aplikasinya bahkan nggak minta izin
internet). Buka PDF dari WhatsApp / File Manager / Gmail lewat **Buka dengan → NoTrix**, langsung kebaca.

## Pasang

1. Buka halaman rilis `notrix-latest` di HP: https://github.com/tendorethane-code/notrix/releases/tag/notrix-latest
   (versi sampai 0.2.2 dulu ada di rilis `baca-latest` repo lama; APK baru tetap ditandatangani kunci yang sama,
   jadi langsung bisa dipasang di atas yang lama tanpa uninstall)
2. Download `NoTrix-<versi>.apk`, buka, izinkan "pasang dari sumber ini".
3. Buka PDF dari WhatsApp/File Manager → pilih **NoTrix** → **Selalu**. Selesai, PDF berikutnya langsung kebuka di NoTrix.
   (Android nggak ngizinin app menjadikan dirinya default sendiri: ketukan "Selalu" itu harus dari lu. Kalau dulu
   sudah pilih app lain sebagai "Selalu": Setelan → Aplikasi → app itu → Buka secara default → Hapus default.)

APK dibangun oleh `.github/workflows/android.yml`. Tes web + emulator jalan di tiap push (repo publik: menit Actions gratis);
rilis cuma kalau memang disengaja (commit dengan `[release]` atau dijalankan manual dengan `release: true`), sesuai aturan
owner: nggak ada rilis sebelum versinya beres. Kunci tanda tangan rilis **nggak ada di repo**: diambil dari secret
`NOTRIX_KEYSTORE_B64` + `NOTRIX_KEYSTORE_PASSWORD`, dan workflow nolak APK yang sertifikatnya beda dari yang terpasang di HP.
Tanpa kunci itu (lokal, tes) APK ditandatangani kunci debug Android.

## Fitur

| | |
| --- | --- |
| Buka cepat | Muncul di "Buka dengan" (WhatsApp, Telegram, File Manager, Gmail, unduhan Chrome) dan di "Bagikan", juga waktu bagikan beberapa PDF sekaligus (yang pertama kebuka, sisanya masuk rak). Dites di emulator: Android nyantumin NoTrix buat VIEW/SEND/SEND_MULTIPLE PDF, dan nggak muncul buat gambar. Mesin PDF dipanasin begitu app kebuka. Tombol back ngembaliin ke app asal (WhatsApp dll) dan app tetap "anget", jadi buka berikutnya instan. File besar dibaca per bagian (64 KB), nggak nunggu seluruh file. |
| Lanjut baca | Ingat halaman + posisi + zoom per dokumen (pakai sidik jari PDF, jadi file yang sama dari WhatsApp dua kali tetap nyambung). |
| Rak buku | Kartu "Lanjut baca" buat buku terakhir yang belum selesai, rak sampul (grid) atau daftar, filter Semua / Favorit / Sedang dibaca / Selesai, urut terakhir / nama / progres / ukuran, cari nama, menu per buku (favorit, tandai selesai, bagikan, hapus dari rak + Urungkan). File dari "Buka dengan" disalin ke penyimpanan app (maks ~600 MB, yang paling lama dibuang duluan) karena izin dari WhatsApp/Files biasanya hangus begitu app ditutup. |
| Coret | Stabilo (seret di teks), pena bebas, kotak teks; warna + tebal, urungkan/ulangi. Disimpan ke dalam PDF-nya (anotasi standar, kebaca di Acrobat/Chrome): **Simpan sebagai file baru** (pilih folder) atau **Timpa file ini** (cuma kalau NoTrix boleh nulis: file yang dibuka lewat tombol Buka file, atau salinan NoTrix; buat salinan tombolnya bilang **Simpan di salinan NoTrix**, karena file asli di WhatsApp dll nggak ikut berubah). Keluar dengan coretan belum disimpan = ditanya dulu. |
| Semua halaman | Grid gambar kecil semua halaman, halaman sekarang dan yang ditandai kelihatan, ketuk buat lompat. |
| Dengar | Dibacain pakai suara HP (TTS bawaan Android, bahasa Indonesia kalau ada), lanjut otomatis ke halaman berikut, jeda/lanjut, kecepatan 0,8–2×. Judul pendek dibaca sebagai kalimat sendiri. PDF hasil scan (tanpa teks) nggak bisa dibacain. |
| Gulir otomatis | Halaman jalan sendiri, atur kecepatan, sentuh = berhenti sebentar. |
| Zoom | Cubit (gaya viewer Firefox: langsung ikut jari, lalu digambar ulang tajam), ketuk 2x = zoom 2x di titik itu / balik pas lebar. |
| Cara baca | Gulir ke bawah (default), Per halaman (geser kiri/kanan, ketuk pinggir kiri/kanan) atau 2 halaman berdampingan (tablet / HP miring). Ketuk tengah = sembunyikan/munculin bar (layar penuh). |
| Warna | Otomatis (ikut mode gelap HP: tampilan app jadi gelap, tapi halaman PDF tetap warna aslinya; sejak 0.3.0), Terang, Sepia, Malam (kertas gelap, tulisan terang), Hitam (AMOLED). Cuma Malam dan Hitam yang membalik warna halaman. |
| Cari | Semua hasil ditandai, hitungan "2/17", lompat maju/mundur, nggak peduli huruf besar/kecil & tanda aksen. |
| Navigasi | Daftar isi (dengan nomor halaman, bab yang lagi dibaca ditandai), tanda halaman (pita) dengan cuplikan teks, ke halaman (angka atau persen, mis. `50%`), slider, pegangan gulir cepat di kanan. |
| Lain-lain | Kecerahan khusus di app (setelan HP nggak diubah), kunci rotasi, tombol volume buat ganti halaman, layar tetap nyala saat baca, putar halaman, PDF berpassword, tautan di PDF (dalam dokumen lompat, luar dibuka di browser), teks bisa diseleksi & disalin, isian formulir tampil, info dokumen, bagikan file. |

## Riset singkat (Desember 2026) dan apa yang diambil

Sumbernya campur (review, listing toko, forum); yang belum dicek sendiri ditandai.

- **Adobe Acrobat Reader**: listing Play-nya ditandai *berisi iklan* + langganan. Yang bikin kesel justru ini → NoTrix: nol iklan, nol akun.
- **Xodo, Foxit**: lengkap (anotasi, edit), tapi berat dan banyak yang dijual di dalam. NoTrix sengaja fokus ke *membaca*.
- **ReadEra**: gratis, tanpa iklan, simpel; dipuji karena itu. → Pola "terakhir dibuka + lanjut dari halaman terakhir" diambil dari sini.
- **Moon+ Reader, Librera**: kuat di kenyamanan baca (tema, tombol volume, gulir cepat), tapi pakai iklan. → Tema sepia/malam/hitam, tombol volume, pegangan gulir cepat.
- **MuPDF**: dikenal paling cepat & ringan. → Bagian yang belum bisa disamai NoTrix (lihat batasan).
- **iPhone/iPad (PDF Expert, GoodReader) & laptop (Preview, Sumatra PDF)**: yang bikin enak: buka instan, gestur halus, mode malam yang nggak bikin gambar aneh, cari yang jelas. Catatan pengguna: mode malam PDF Expert "mengubah warna PDF-nya" → NoTrix membalik warna kertas tapi memutar balik rona (hue) supaya foto nggak jadi negatif aneh.

## Batasan yang jujur

- **Mesin render = PDF.js** (Mozilla, dipakai Firefox) di dalam WebView. Buat dokumen teks biasa cepat; buat scan raksasa/peta resolusi tinggi lebih lambat dari MuPDF/pdfium native. Belum diukur di HP owner.
- Butuh **Android System WebView versi 110 ke atas** (biasanya otomatis update dari Play Store; HP Android 15 umumnya
  sudah jauh di atas itu). **Koreksi 0.2.2:** sampai 0.2.1, di WebView di bawah 125 halaman PDF tampil salah: di WebView
  124 tingginya 0 (nggak kelihatan sama sekali), di WebView 113 kegedean ~2,6x dan kepotong. Penyebabnya: PDF.js 6
  pakai CSS `round()` (baru ada di Chrome 125) dan CSS bersarang (lengkap baru di Chrome 120). Tes emulator lama cuma
  ngecek "layar nggak kosong", jadi lolos. Sekarang CSS PDF.js diratakan waktu vendoring (Lightning CSS, target
  Chrome 110), `round()` diganti `calc()` kalau WebView-nya belum punya, dan ada tes di **Chrome 113 dan 124 asli**
  (`test/compat.test.mjs`) plus cek ukuran halaman di emulator. Fungsi JS baru yang dipakai PDF.js 6 ditambal di
  `web/js/polyfills.js`. Kalau WebView lebih lama dari 110, app ngasih tahu buat update. Android minimal 8.0.
- **Belum ada**: reflow (teks dipecah ulang biar besar di layar kecil), OCR buat PDF scan, isi tanda tangan, edit teks asli PDF, sinkron antar-perangkat, versi iPhone (web-nya bisa dipasang sebagai PWA, tapi belum di-hosting).
- **Coret**: pena baru jadi anotasi waktu ganti alat/simpan (begitulah PDF.js); NoTrix menangani itu sebelum menyimpan. File yang cuma dapat izin baca (mis. dari Files tanpa izin tulis) cuma bisa "Simpan sebagai file baru". Sejak 0.2.2 (hasil review GPT/Gemini): "Simpan sebagai file baru" tetap selesai walau Android mematikan NoTrix waktu pemilih folder kebuka (catatan simpan ditulis ke disk dulu; file kosong yang sudah dibuat pemilih dihapus kalau gagal); potongan data simpan dicek urutan + jumlah byte-nya; "Timpa" file di luar NoTrix nyimpen isi lama dulu dan mengembalikannya kalau nulis gagal atau app mati di tengah (dikembalikan waktu app dibuka lagi). Dites di emulator CI: timpa salinan lokal, potongan loncat/kurang ditolak, dan "Simpan sebagai file baru" dengan Activity dihancurkan (kalau pemilih folder emulator bisa dikendalikan; hasilnya ditulis di log CI). Pemulihan "Timpa" setelah app mati di tengah belum dites otomatis.
- **Dengar**: kualitas suara tergantung mesin TTS di HP (Google Speech Services biasanya punya Bahasa Indonesia). Belum didengerin di HP owner.
- Salinan file dari "Buka dengan" makan penyimpanan (dibatasi ~600 MB).
- **File besar dibaca per bagian** biar halaman 1 muncul cepat. Sampai 0.2.0 cara ini nggak pernah jalan beneran di
  Android: WebView nerapin header Range sendiri ke stream yang dikasih app (kode Chromium
  `input_stream_reader.cc`), jadi bagian setelah yang pertama gagal. Di 0.1.x file besar bisa gagal kebuka; 0.2.0
  ngakalin dengan baca file utuh (lebih lambat). Mulai 0.2.1 bagian diminta lewat `/doc/<id>?from=&to=` tanpa
  header Range (`web/js/parts.js`). Dites di Chromium dan emulator CI; di HP owner belum diukur. Tiap bagian dicoba
  3x. Gagal waktu membuka: NoTrix baca file utuh. Gagal setelah kebuka (mis. lompat ke halaman jauh): muncul pesan
  "Sebagian halaman gagal dibaca" + tombol **Coba lagi**. File yang ukurannya berubah di tengah baca nggak dicampur.
- **Kecepatan buka**: di layar rak → Pengaturan (ikon kanan atas) → paling bawah ada "Buka terakhir: X dtk dari ketuk file sampai halaman 1"
  (dihitung dari app mulai nyala kalau app belum jalan). Screenshot itu buat laporan kecepatan dari HP.
- **Keamanan**: nggak ada izin internet; cuma file `content://` yang diterima (`file://` ditolak sejak 0.2.2, karena
  bisa dipakai app lain buat nunjuk ke file pribadi NoTrix); Content-Security-Policy cuma ngizinin script app sendiri;
  JavaScript di dalam PDF nggak dijalankan (PDF.js tanpa scripting manager). Celah PDF.js CVE-2026-16633 cuma kena versi
  5.6.83 sampai sebelum 6.2.108; NoTrix pakai 6.5.438.
- **Renderer WebView mati** (PDF raksasa bisa bikin itu): app nggak ikut mati, halaman dimuat ulang. Dites di emulator
  dengan bikin renderer crash lewat DevTools.
- **Tes emulator CI**: Android 11, 14 dan 15 (15 = versi HP owner, sejak 0.2.2). Android 14/15 jalan pakai GPU software "guest"; dengan `swiftshader_indirect` emulatornya mati di
  4 dari 4 run (masalah emulator, bukan app, tapi belum dibuktikan di HP asli).

## Struktur

```
web/            UI + logika pembaca (dipakai APK; juga jalan di browser buat dev/tes)
  js/main.js    pembaca: layar, gestur, cari, daftar isi, posisi, tema, menu
  js/library.js rak (beranda): lanjut baca, grid/daftar, filter, urut, cari
  js/annotate.js mode Coret + simpan ke PDF;  js/pagegrid.js semua halaman
  js/speak.js   Dengar (TTS);  js/autoscroll.js gulir otomatis;  js/ui.js sheet/dialog/toast/menu
  js/parts.js   baca file besar per bagian (kenapa bukan HTTP Range: lihat isinya), coba ulang, batal
  js/host.js    sumber dokumen: Android shell (rpc) atau browser (IndexedDB)
  js/logic.js   fungsi murni (dites unit)
  vendor/pdfjs  disalin dari node_modules oleh `npm run vendor` (nggak di-commit)
android/        cangkang Kotlin: WebView, "Buka dengan", server lokal /doc/<id> (per bagian: ?from=&to=), tombol volume
test/           tes unit + tes Playwright (Chromium mode HP); fixtures/ = PDF karangan (scripts/make_fixtures.py)
ci/             tes emulator (dipakai workflow); cdp.mjs + native-check.js / save-copy.js manggil jembatan native lewat
                DevTools, cdp-crash.mjs bikin renderer crash, cdp-net.mjs jejak request /doc
docs/BRIEF-AI.md  brief buat sparring GPT/Gemini (dicopas owner) + keputusan tiap ronde
```

Aturan jembatan JS ↔ native: cuma satu fungsi `BacaNative.rpc(json)`, argumen divalidasi, hanya aktif kalau halaman
yang kebuka adalah aset app sendiri. Semua request ke host lain ditolak (offline by design).

## Dev

```bash
npm ci && npm run vendor          # PDF.js -> web/vendor
npm run serve                     # http://127.0.0.1:8080 (mode browser)
npm test                          # unit + Playwright (butuh playwright terpasang)
cd android && echo "sdk.dir=$ANDROID_HOME" > local.properties && ./gradlew assembleDebug
```

Setelah ubah apa pun di `web/` atau `android/`: `npm test`, lalu push; CI jalanin tes web + `compat-check` di Node 20,
bangun APK, tes di emulator Android 14 dan 15 (alur lengkap) dan Android 11 (WebView 83: cuma ngecek pesan "update WebView").
Rilis `notrix-latest` cuma lewat commit `[release]` atau run manual. Naikkan `appVersion` + `versionCode` di `android/app/build.gradle.kts` tiap rilis.
