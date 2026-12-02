# Chainify

Chainify adalah aplikasi bisnis terdesentralisasi untuk rantai pasok pertanian. Data
usaha tidak disimpan di server Chainify. Setiap pelaku usaha memiliki Pod Solid sendiri,
dan semua profil, penawaran, permintaan, bukti, serta negosiasi tinggal di Pod itu —
bukan di database milik platform.

Dokumen ini menjelaskan apa yang sudah dibangun, bagaimana alurnya bekerja, dan apa yang
belum ada. Isinya diturunkan langsung dari kode yang ada, bukan dari rencana.

---

## 1. Prinsip yang mengikat seluruh sistem

Tiga aturan ini menentukan setiap keputusan teknis. Melanggar salah satunya membuat
fitur ditolak, seberapapun rapi kodenya.

1. **Pod adalah satu-satunya sumber kebenaran.** Server Go tidak menyimpan data bisnis.
   Kalau ada data hilang, itu karena Pod-nya hilang, bukan karena server lupa.
2. **Baca dan tulis Pod terjadi di browser**, memakai sesi Solid-OIDC milik pengguna.
   Server tidak pernah memegang token, dan tidak pernah menjadi perantara penulisan.
3. **Verifikasi bersifat struktural.** Chainify hanya bisa menyatakan bahwa sebuah
   dokumen bisa dibaca dan bentuknya benar. Ia tidak bisa menyatakan bahwa klaim di
   dalamnya benar. Karena itu tidak ada kode yang mengembalikan `verdict: "pass"`.

Konsekuensi langsungnya: tidak ada katalog pusat, tidak ada PostgreSQL, tidak ada Redis,
dan tidak ada salinan katalog untuk dipercepat. Discovery membaca index publik para
peserta secara langsung, setiap kali, lalu membuang hasilnya.

---

## 2. Arsitektur

```
┌──────────────────────┐        ┌──────────────────────┐
│  Browser             │        │  Go API              │
│  Next.js (13000)     │──api──▶│  (13001)             │
│                      │        │                      │
│  Sesi Solid-OIDC     │        │  Stateless.          │
│  (DPoP)              │        │  Hanya membaca.      │
│                      │        │  Tidak menyimpan.    │
└──────────┬───────────┘        └──────────┬───────────┘
           │                               │
           │ PUT / GET (DPoP)              │ GET (SSRF guard)
           ▼                               ▼
┌────────────────────────────────────────────────────────┐
│  Pod Solid peserta (provider Solid publik)             │
│  Profil · Listing · Permintaan · Bukti · RFQ · Inbox   │
└────────────────────────────────────────────────────────┘
```

Ada dua jalur yang sengaja dipisah:

- **Jalur tulis** selalu browser → Pod, dengan sesi DPoP pengguna. API tidak ikut.
- **Jalur baca lintas peserta** lewat API, karena membaca index publik banyak Pod dari
  browser akan kena CORS.

API tetap dibutuhkan meski tidak menyimpan apa pun, karena tiga hal: resolusi WebID ke
lokasi Pod, pemrosesan RDF yang lebih kecil risikonya di sisi server, dan SSRF guard
untuk setiap URL yang berasal dari pengguna.

### Port dan layanan

| Layanan | Alamat lokal | Catatan |
|---|---|---|
| Web app | <https://localhost:13000> | TLS wajib: Solid-OIDC DPoP butuh secure context |
| Go API | <http://localhost:13001> | Plain http, diakses lewat proxy same-origin di `/api/*` |

Tidak ada provider Solid lokal. Aplikasi masuk ke provider Solid publik (misalnya
`solidcommunity.net` atau Inrupt PodSpaces) lewat registrasi klien dinamis.

### Deployment live

Versi produksi berjalan di Railway sebagai dua service, masing-masing dari Dockerfile
sendiri:

| Service | Sumber | URL |
|---|---|---|
| Web (`Chainify`) | `frontend/Dockerfile` | <https://chainify-production.up.railway.app> |
| API (`Chainify-API`) | `backend/Dockerfile` | <https://chainify-api-production.up.railway.app> |

Browser hanya menghubungi origin web; proxy `/api/*` meneruskan ke API. Karena Railway
mengekspos satu alamat publik per service, API dan web dikonfigurasi lewat origin publik
masing-masing (`ALLOWED_ORIGINS`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_BASE_URL`).
Registry disimpan di volume persisten yang di-mount ke API. Detail variabel dan langkah
deploy ada di [README root](../README.md#live-deployment-railway).

---

## 3. Alur pengguna

### 3.1 Peta alur jual-beli (end to end)

Ini ringkasan satu transaksi dari awal sampai bukti. Detail teknis tiap langkah ada di
sub-bab berikutnya.

**Dua peran.** *Penjual* menawarkan barang; *pembeli* menemukan lalu menghubungi. Satu
orang bisa jadi keduanya. Semua data tinggal di Pod masing-masing; Chainify hanya
menghubungkan.

**Apa yang publik vs privat (per item).** Public index sengaja hanya membawa ringkasan.
Harga, kontak, dan isi dokumen **tidak** ikut:

| Field | Di public index (publik) | Di dokumen listing (privat) |
|---|---|---|
| Nama/judul barang | ✅ | ✅ |
| Kategori | ✅ | ✅ |
| Lokasi kasar (kabupaten) | ✅ | ✅ |
| Jumlah & satuan (mis. 500 kg) | ✅ | ✅ |
| **Harga** | ❌ | ✅ |
| Deskripsi lengkap, minimum order | ❌ | ✅ |
| Kontak (email/telepon) | ❌ | ❌ (hanya di profil, tidak pernah publik) |
| Dokumen penuh | ❌ | ✅ |

Jadi saat pembeli menjelajah Discovery, yang tampil **hanya** yang publik — yaitu baris
ringkasan dari public index. Untuk harga dan detail, ia harus menghubungi penjual (RFQ).

**Langkah 1 — Penjual menyiapkan tawaran.** Isi profil usaha, tandai profil
*"Tampilkan di public index"* bila ingin namanya muncul, lalu buat listing per barang
(nama, kategori, lokasi kasar, jumlah kg, harga di dokumen privat). Listing ber-`visibility`
**discoverable** ikut masuk public index; yang **private** tidak. Tombol *"Perbarui public
index"* menulis ulang `chainify/public/index.jsonld` dan memberi izin baca publik.

**Langkah 2 — Pembeli menemukan barang.** Halaman `/discover` membaca public index semua
peserta yang terdaftar (direktori node + tambahan manual) dan menampilkan kartu per listing:
nama, kategori, lokasi, jumlah. Hanya entri publik yang muncul.

**Langkah 3 — Pembeli menghubungi penjual (RFQ).** Klik *"Tanya penjual"* pada kartu. Aplikasi
membuat draf RFQ di Pod pembeli, sudah terisi: barang, jumlah (kg), dan WebID penjual (diambil
dari `ownerWebId` di public index). Pembeli mengisi jumlah yang diminta dan tawaran harga,
lalu **mengirim** — dokumen RFQ ditulis ke `inbox/` Pod penjual. Ini "chat" versi Chainify:
bukan chat realtime terpusat, melainkan pertukaran dokumen antar-Pod.

**Langkah 4 — Penjual menjawab.** Penjual membuka `/inbox`, melihat RFQ masuk, lalu *"Ambil ke
thread RFQ"*. Di `/rfq` penjual mengisi harga, ongkos kirim, dan total di kolom *"Tawaran
balik"* / *"Kesepakatan"*, lalu mengirim balik ke inbox pembeli. Negosiasi bisa bolak-balik;
tiap pihak menyimpan salinannya sendiri.

**Langkah 5 — Sepakat & bukti.** Setelah harga, jumlah, dan ongkir disepakati (mis. 500 kg ×
Rp 90.000 + ongkir Rp 150.000 = Rp 45.150.000), masing-masing pihak dapat mencatat **bukti**
(pembelian/pembayaran/penjualan) di `/evidence`. Bukti adalah dokumen klaim di Pod; untuk
membagikannya ke lawan, WebID penerima dicatat **dan** ACL memberi izin baca.

**Soal "keranjang".** Tidak ada keranjang terpusat, karena tiap item dinegosiasikan di Pod
penjualnya masing-masing. Padanan keranjang = **daftar thread RFQ** milik pembeli: satu item =
satu thread. Pembeli bisa menandai beberapa listing lalu membuat satu RFQ per listing; total
belanja dihitung dari kesepakatan tiap thread, bukan dari satu tabel pusat.

**Batas yang jujur.** "Chat" = pertukaran dokumen RFQ, bukan pesan instan. Mengirim ke inbox
penjual hanya berhasil bila penjual sudah membuka inbox-nya (izin *append*). Harga tidak pernah
publik. Provider tanpa WAC membuat berbagi bukti terbatas (dilaporkan apa adanya, bukan
dianggap sukses).

Contoh ringkas (Kopi Arabika):

```
Penjual: listing "Kopi Arabika", kategori "Bahan baku non-pangan", Sleman, 500 kg,
         harga Rp 90.000/kg (privat). discoverable → masuk public index.
Pembeli: Discovery → lihat "Kopi Arabika · Sleman · 500 kg" → Tanya penjual
         → RFQ "minta 300 kg, tawar Rp 85.000/kg" → kirim ke inbox penjual.
Penjual: Inbox → ambil → balas "Rp 88.000/kg, ongkir Rp 120.000" → kirim balik.
Pembeli: setuju → 300 kg × Rp 88.000 + Rp 120.000 = Rp 26.520.000 → catat bukti.
```

### 3.2 Masuk dengan identitas Solid

Pengguna memilih salah satu provider publik yang tersedia (misalnya
`https://solidcommunity.net/` atau Inrupt PodSpaces), atau memasukkan issuer-nya sendiri.
Tidak ada provider lokal.

1. Browser membuka `/.oidc/auth` di issuer dengan `client_id`, `redirect_uri`, PKCE
   challenge, dan `prompt=consent`.
2. `client_id` diperoleh lewat **registrasi klien dinamis** (RFC 7591): aplikasi tidak
   mengirim `clientId`, sehingga library Inrupt mendaftarkan aplikasi ke provider dan
   provider memberi `client_id` yang bisa ia jangkau sendiri dari servernya.
3. Pengguna menyetujui, issuer mengembalikan kode, browser menukarnya menjadi token
   yang terikat ke kunci DPoP.
4. Sesi disimpan di `localStorage`. Pada kunjungan berikutnya ia dipulihkan diam-diam
   sekali per tab.

Yang perlu dipahami: registrasi (langkah 2) terjadi **dari server issuer**, bukan dari
browser. Karena itu aplikasi tidak lagi menghosting dokumen Client ID di `localhost`;
registrasi dinamis membuat provider yang mendaftarkan aplikasi, sehingga login berjalan
dari origin lokal mana pun.

### 3.3 Menyiapkan Pod

Saat pertama kali menulis, aplikasi membuat struktur container di Pod pengguna:

```
<storage-root>/
└── chainify/
    ├── profile/        business-profile.jsonld
    ├── listings/       <slug>.jsonld
    ├── requirements/   <slug>.jsonld
    ├── evidence/       <slug>.jsonld
    ├── rfq/            <slug>.jsonld
    ├── inbox/          dokumen dari pihak lain
    └── public/         index.jsonld  ← satu-satunya yang dipublikasikan
```

Pembuatan container aman diulang. Provider yang menolak membuat ulang container
menjawab `409`, dan provider yang mengabaikan `If-None-Match` menjawab `403` — keduanya
diterima sebagai "sudah ada" setelah dicek dengan `GET`.

### 3.4 Profil usaha

Satu dokumen JSON-LD. Subjeknya adalah WebID pengguna sendiri, jadi pembeli bisa
mencocokkan dokumen itu ke identitas, bukan ke alamat halaman.

Profil memegang satu keputusan: `discoverable`. Kalau aktif, nama, sektor, dan lokasi
usaha masuk ke public index.

### 3.5 Listing dan permintaan

Setiap listing adalah satu dokumen `schema:Offer` (atau `schema:Demand`), satu file di
`listings/`. Harga hanya ada di dokumen itu dan **tidak pernah** masuk public index.

Setiap item punya `visibility`:

- `private` — hanya pemilik yang bisa membaca.
- `discoverable` — ringkasannya masuk public index; dokumen lengkapnya tetap di Pod dan
  tetap butuh akses.

### 3.6 Menerbitkan public index

`chainify/public/index.jsonld` ditulis ulang setiap kali ada perubahan listing atau
profil yang discoverable.

Menulis dokumen belum berarti menerbitkannya. Storage root privat secara default, jadi
pembaca anonim mendapat `403` sampai ACL membukanya. Penerbitan memberi dua izin yang
berbeda:

- izin baca pada file index itu sendiri;
- izin default pada container `public/`, supaya index yang ditulis ulang nanti tetap
  terbaca.

Yang dibagikan hanya `read`. Harga, kontak, dan isi dokumen lain tidak pernah masuk.

### 3.7 Discovery federasi

Discovery bersifat **federated**: tidak ada katalog pusat yang menyimpan listing. Node
membaca **public index** milik tiap peserta, menggabungkannya sekali itu, lalu membuangnya.

Supaya hasil bisa langsung tampil tanpa menempel URL manual, node punya **direktori
peserta**: daftar alamat public index (`.../chainify/public/index.jsonld`) yang diisi lewat
`DISCOVERY_PARTICIPANTS`. Direktori ini hanya berisi **alamat**, bukan listing, jadi prinsip
"Pod adalah sumber kebenaran" tetap utuh — setiap index tetap dibaca live dari Pod-nya.

Alurnya di halaman `/discover`:

1. Halaman memuat direktori peserta dari `/api/meta` lalu **langsung menjalankan** discovery
   atas seluruh peserta itu (bisa disaring kata kunci, bisa dimuat ulang).
2. Pengguna masih bisa menambah peserta lain secara manual; daftar itu disimpan di browser.
3. Node membaca semua index peserta sekaligus: maksimal **24** peserta per query,
   konkurensi **4**, timeout per permintaan dari konfigurasi. Peserta yang gagal dilaporkan
   satu per satu, tidak menggagalkan yang lain.

Hasilnya disertai asal-usul tiap baris: index mana yang mengeluarkannya, kapan dibaca,
dan status HTTP-nya. API tidak menyimpan hasilnya.

**Pagination dan filter.** `POST /api/discovery/query` menerima `offset` dan `limit`
(maksimal **100** per halaman) serta filter `query`, `category`, `location`, dan `kind`.
UI memuat bertahap ("muat lagi") alih-alih menampilkan seluruh hasil sekaligus.

**Rate limit.** Endpoint discovery dan registrasi dibatasi per klien (default **30**
permintaan/menit, lihat `DISCOVERY_RATE_LIMIT_PER_MINUTE`). Bila web berada di balik proxy
bersama (misalnya edge HTTP Railway), set `DISCOVERY_PROXY_SECRET` yang sama di web dan API
plus `CHAINIFY_TRUST_PROXY_IP=true` di web supaya kuota tetap dihitung per klien, bukan per
alamat proxy.

### 3.8 Bukti

Bukti adalah catatan klaim, bukan kredensial terverifikasi. Aplikasi membaca dokumennya
dan memeriksa strukturnya. Tidak ada pemeriksaan tanda tangan, tidak ada registry
penerbit, dan tidak ada kontak ke pihak yang disebut sebagai penerbit.

Berbagi bukti dilakukan dalam dua langkah, dan keduanya perlu:

1. WebID penerima dicatat di dalam dokumen — niat berbagi ikut bersama datanya.
2. ACL Pod memberi penerima izin `read` pada file itu.

Langkah kedua tidak selalu bisa. Provider yang tidak membuka WAC dijawab `unsupported`,
dan UI menampilkan itu sebagai peringatan, bukan sebagai keberhasilan.

### 3.9 RFQ dan inbox

RFQ adalah `schema:Message`. Alurnya dua arah dan tidak memakai mail server:

1. Pembeli menulis RFQ di Pod-nya sendiri.
2. Aplikasi me-resolve WebID lawan bicara menjadi lokasi storage.
3. Dokumen ditambahkan dengan `POST` terautentikasi ke `inbox/` milik lawan bicara.
4. Kalau ditolak `401`/`403`, penolakan itu dicatat sebagai kegagalan di salinan lokal
   pengirim. Bukan diulang diam-diam, bukan dianggap berhasil.

Penerima membuka `/inbox`, melihat dokumen yang masuk, lalu mengambilnya ke `rfq/` milik
sendiri dengan ID thread yang sama. Balasan terbaru bisa diterapkan ke salinan pembeli
tanpa membuang riwayat pengiriman lokal. Dokumen asli tetap ada di inbox.

Inbox memberi `acl:Append` pada container untuk `acl:AuthenticatedAgent`. Izin ini
memungkinkan pengirim yang masuk menambahkan dokumen melalui POST. Untuk menerima
balasan, pembeli bisa membuka inbox dari halaman Inbox.

---

## 4. Model data

Dokumen memakai dua kosakata:

- `schema:` untuk field umum yang dimengerti alat lain — nama, kategori, harga, lokasi.
- `cfy:` (`https://chainify.local/ns#`) untuk field khas Chainify yang belum punya
  padanan standar. Namespace ini sengaja diberi label prototipe.

| Dokumen | Tipe RDF | Lokasi |
|---|---|---|
| Profil usaha | `schema:Organization` | `chainify/profile/business-profile.jsonld` |
| Penawaran | `schema:Offer` | `chainify/listings/<slug>.jsonld` |
| Permintaan | `schema:Demand` | `chainify/requirements/<slug>.jsonld` |
| Bukti | `schema:CreativeWork` | `chainify/evidence/<slug>.jsonld` |
| RFQ | `schema:Message` | `chainify/rfq/<slug>.jsonld` |
| Public index | `schema:ItemList` | `chainify/public/index.jsonld` |

---

## 5. Endpoint API

| Method | Path | Kegunaan |
|---|---|---|
| GET | `/healthz` | Proses hidup |
| GET | `/api/meta` | Konfigurasi yang sedang berlaku dan batasnya |
| GET/POST | `/api/identity/resolve` | WebID → lokasi storage dan issuer |
| GET | `/api/pod/probe` | Apakah satu Pod menjawab |
| POST | `/api/discovery/query` | Baca dan gabungkan index peserta |
| POST | `/api/registry/register` | Verifikasi indeks publik lalu simpan alamatnya |
| GET | `/api/registry` | Daftar alamat indeks yang terdaftar |
| GET/POST | `/api/listing/verify` | Pemeriksaan struktural satu dokumen |
| GET | `/api/listing/document` | Ringkasan satu dokumen |

Semua route yang menerima URL dari pengguna melewati SSRF guard. Skema dibatasi ke
`http`/`https` dan kredensial di URL ditolak. Secara default, host di luar allowlist
diizinkan jika semua IP hasil resolusinya publik. Atur
`WEBID_ALLOW_ANY_PUBLIC_HOST=false` untuk mewajibkan kecocokan dengan allowlist.
Entri allowlist yang menyebut host secara persis dapat memberi akses ke host internal
yang sengaja dipercaya operator. Saat membuka koneksi, dialer memeriksa ulang DNS
dan memakai langsung IP yang lolos pemeriksaan.

Browser tidak memanggil `:13001` langsung. Ada proxy same-origin di `/api/*`
(`frontend/src/app/api/[...rest]/route.ts`) supaya halaman https tidak memicu mixed
content dan tidak perlu preflight CORS.

Route discovery dan registrasi memakai **rate limit per klien** (default 30/menit). Saat
web berada di balik proxy bersama, kuota per klien hanya benar bila proxy menandatangani
IP klien memakai `DISCOVERY_PROXY_SECRET` yang sama di web dan API (lihat §3.7).

---

## 6. Halaman

| Rute | Isi |
|---|---|
| `/` | Halaman publik: apa itu Chainify dan apa yang tidak dijanjikannya |
| `/login` | Memilih issuer Solid |
| `/dashboard` | Ringkasan Pod: jumlah listing, bukti, RFQ, status index |
| `/profile` | Profil usaha, satu dokumen di Pod |
| `/listings` | Penawaran dan permintaan milik sendiri; atur public/private per item |
| `/requirements` | Permintaan (demand) milik sendiri; bisa dibuat discoverable agar muncul di index publik |
| `/discover` | Jelajah listing publik; tombol **Tanya penjual** membuka RFQ terisi |
| `/evidence` | Bukti dan kontrol berbagi; bisa diisi otomatis dari thread RFQ |
| `/rfq` | Daftar percakapan; tombol **Buat bukti transaksi** membuka draf bukti |
| `/inbox` | Dokumen (RFQ) yang dikirim pihak lain ke Pod Anda |
| `/pod` | Status akses Pod dan identitas sesi |
| `/diagnostics` | Status node (`/api/meta`, `/healthz`) dan probe konektivitas Pod |

Alur antar-halaman (penjual → pembeli → RFQ → bukti) dijelaskan di [§3.1](#31-peta-alur-jual-beli-end-to-end).

---

## 7. Menjalankan

```bash
make dev            # API + web lokal, dengan TLS lokal
make test           # tes frontend dan backend
```

Untuk mencoba tanpa memasang apa pun, versi live ada di
<https://chainify-production.up.railway.app>. Cara men-deploy ke Railway (variabel,
volume, `RAILWAY_RUN_UID`) ada di [README root](../README.md#live-deployment-railway).

Pemeriksaan wajib sebelum commit:

```bash
cd frontend && bunx tsc --noEmit && bunx eslint && bun run test
cd backend  && go build ./... && go vet ./... && go test ./...
```

Butuh sertifikat lokal untuk `localhost` di port 13000 (web app). Sertifikat ini
self-signed; impor ke trust store OS/browser sekali, atau terima peringatannya.

---

## 8. Batas yang jujur

Ini yang perlu diketahui sebelum menilai aplikasi ini.

**Belum ada validasi DPoP di sisi server.** Token tidak pernah dikirim ke API, dan
keputusan akses sepenuhnya milik Pod. `/api/meta` menyatakan ini secara eksplisit.

**Login memakai provider Solid publik, lewat registrasi klien dinamis.** Tidak ada
provider lokal. Aplikasi mendaftarkan dirinya ke provider saat login (RFC 7591), sehingga
`client_id` bisa dijangkau provider dari servernya sendiri. Batasannya ada di sisi provider:
tidak semua mendukung WAC, jadi sebagian helper berbagi ACL melaporkan `unsupported`.

**Verifikasi tidak bisa sampai `pass`.** Verdict dipatok pada hasil terlemah. Tidak ada
jalur yang mengizinkan klaim "dokumen ini benar".

**Pencabutan berbagi terbatas.** Menghapus ACL menghentikan akses baru. Salinan yang
sudah diunduh pihak lain tetap ada di luar kendali Pod ini, dan UI mengatakannya
terus terang.

**Rate limit bersifat best-effort, bukan jaminan.** Discovery dan registrasi dibatasi per
klien (default 30/menit). Di balik proxy bersama, kuota hanya benar bila
`DISCOVERY_PROXY_SECRET` di-set; tanpa itu, semua klien berbagi alamat proxy dan berbagi
satu kuota. Batas ini juga per proses, bukan lintas banyak replika.

**Pagination ada di level respons, bukan pengambilan bertahap.** Discovery mendukung
`offset`/`limit` (maksimal 100 per halaman), tetapi node tetap membaca seluruh index peserta
pada satu query lalu memotong hasilnya; ia tidak berhenti lebih awal ketika halaman sudah
penuh.

**RFC 9421 / tanda tangan HTTP belum dipakai.** Autentikasi antar layanan masih
mengandalkan DPoP dari browser.

---

## 9. Pekerjaan dan backlog

Aturan kode dan commit ada di [`kontribusi/KONVENSI.md`](./kontribusi/KONVENSI.md);
[`kontribusi/BACKLOG.md`](./kontribusi/BACKLOG.md) memuat daftar item beserta file dan
kriteria selesainya.

Backlog awal sudah tuntas di kode:

- **Fitur** — halaman permintaan (`/requirements`) dan halaman diagnostik (`/diagnostics`)
  sudah ada, termasuk publikasi demand `discoverable` ke index dan entri navigasinya.
- **Fix** — nilai storage mentah kini ditampilkan, penyebab gagal probe dibedakan, loader
  tidak lagi berkedip, dan parser anggota container membatasi diri ke `ldp:contains`.
- **Tes** — `repository.ts` kini punya tes (termasuk fixture Pod), ditambah tes backend
  untuk guard SSRF, parser Turtle, registry, dan rate limit.

Area yang sengaja tidak disentuh tanpa koordinasi (DPoP di sisi server, dan keputusan
origin publik untuk login) dijelaskan di akhir `BACKLOG.md`.
