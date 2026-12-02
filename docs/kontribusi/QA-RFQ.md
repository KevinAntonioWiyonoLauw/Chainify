# Uji jual-beli lintas provider

Gunakan dua akun uji pada issuer Solid yang berbeda, masing-masing di profil browser
terpisah. Untuk checklist pemberian izin otomatis, gunakan Pod dengan WAC pada kedua
akun. Jika provider memerlukan pengaturan berbagi sendiri, catat hasil `unsupported`
sebagai batas kompatibilitas. Gunakan hanya data dan Pod uji.

1. Masuk sebagai penjual dan buat listing dengan visibilitas **Bisa ditemukan**. Isi
   profil, klik **Buka Toko**, lalu pastikan indeks terdaftar dan inbox siap.
2. Masuk sebagai pembeli. Buka **Inbox** dan aktifkan penerimaan balasan. Buka
   **Discovery** dan pastikan listing penjual muncul tanpa tambahan URL peserta.
3. Buka listing, klik **Tanya penjual**, lalu isi jumlah dan pesan. Pastikan WebID dan
   URL listing sudah tampil. Klik **Kirim ke penjual** dan cek log pengiriman.
4. Di akun penjual, buka **Inbox** lalu **Ambil ke thread RFQ**. Cek bahwa lawan bicara
   adalah akun pembeli. Ubah status ke **Dijawab**, isi tawaran, simpan, lalu kirim.
5. Di akun pembeli, buka **Inbox** dan pilih **Terapkan balasan ke thread**. Cek bahwa
   balasan masuk ke thread yang sama dan riwayat kirim pembeli masih tersedia.
6. Buka detail thread lalu pilih **Buat bukti transaksi**. Klik **Bagikan ke lawan
   transaksi**. Pastikan aplikasi menggunakan WebID dari thread. Cek pesan ACL dan,
   jika akses diberikan, buka URL bukti dari sesi penjual.
7. Periksa console kedua browser. Catat issuer, langkah yang gagal, status HTTP atau
   error, dan hasil setiap langkah. Checklist lulus saat alur lengkap berjalan tanpa
   menempel URL atau WebID dan tanpa exception yang tidak tertangani.

Tes otomatis dua Pod tiruan mencakup kegagalan delivery, impor balasan, dan riwayat
lokal. Smoke test Playwright memeriksa diagnostik dengan API lokal serta jalur
Discovery → detail → RFQ → berbagi bukti dengan sesi dan Pod tiruan. Tes berbagi
mencakup izin yang berhasil ditulis, WAC yang tidak tersedia, dan ACL tanpa hak control.
Untuk menjalankannya
di frontend dev yang sudah aktif, pasang browser dengan
`bunx playwright install --only-shell chromium` lalu jalankan
`CHAINIFY_TEST_URL=http://127.0.0.1:13200 bun scripts/smoke-rfq.ts`
dari direktori frontend. Selesaikan checklist di atas untuk verifikasi OAuth dan ACL
provider nyata.
