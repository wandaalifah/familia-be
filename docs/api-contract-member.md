# Familia Member API — Contract Integrasi FE (sisi customer)

Kontrak endpoint untuk portal member (`familia-web-fe`, folder `app/(member)`: `/profile`, `/pets`, `/coupons`, `/history`, plus banner dan header). Acuan kode: branch `development` setelah merge PR #3 dan #5.

**Status di FE saat ini:** hanya halaman **profil** yang sudah memanggil API. Daftar anabul, rekam medis, vaksin, kupon, saldo poin, dan riwayat poin masih memakai data mock di `src/store/member/membership.ts`. Endpoint di bawah sudah diimplementasikan di BE (branch `feat/member-api`) dan siap menggantikan mock tersebut.

**Penanda status**

| Penanda | Arti |
|---|---|
| **[ADA]** | Sudah ada sebelumnya dan tidak berubah |
| **[CHG]** | Sudah ada, bentuk response **berubah** di branch ini |
| **[BARU]** | Endpoint baru di branch ini |

## Ringkasan

| Kebutuhan FE | Endpoint | Status | Menggantikan mock |
|---|---|---|---|
| Detail profil | `GET /user/profile` | [ADA] | sudah dipakai |
| Ubah profil | `PATCH /user/profile` | [ADA] | sudah dipakai |
| Jumlah poin + progres tier | `GET /user/points` | [BARU] | `user.points`, `tier`, `nextTier*` |
| Riwayat poin | `GET /user/points/history` | [ADA] | `historyLedger` |
| Daftar anabul | `GET /user/pets` | [CHG] | `pets` |
| Detail satu anabul | `GET /user/pets/:id` | [BARU] | |
| Rekam medis anabul | `GET /user/pets/:id/medical-records` | [BARU] | `pet.medicalHistory` |
| Jadwal vaksin anabul | `GET /user/pets/:id/vaccines` | [BARU] | `pet.vaccines` |
| Rapot grooming | `GET /user/grooming-reports/list`, `/detail/:id` | [ADA] | |
| Kupon yang bisa ditukar | `GET /user/coupons` | [BARU] | `coupons` |
| Tukar kupon | `POST /user/coupons/:id/redeem` | [BARU] | `redeemCoupon` |
| Kupon saya (kode untuk kasir) | `GET /user/redemptions` | [BARU] | `myVouchers` |

## Konvensi umum

Format response, pagination, format tanggal, dan bentuk error sama dengan [api-contract-admin.md](./api-contract-admin.md#konvensi-umum). Perbedaan untuk sisi customer:

- **Auth:** semua endpoint `/user/*` butuh `Authorization: Bearer <access_token>` dan role `CUSTOMER`. Token tidak valid → `401`. Token ADMIN → `403`.
- **Data selalu milik user di token.** Tidak ada parameter `userId`. Mengakses pet atau data milik customer lain → `404` (bukan `403`), agar keberadaan data tidak bocor.
- **Customer tanpa membership:** `membership` pada profil bernilai `null`. Endpoint poin dan penukaran kupon membalas `404 Membership not found`. Riwayat poin membalas daftar kosong.
- **Angka:** `weight` dalam kg dan `temperature` dalam °C dikirim sebagai angka (bukan teks). FE yang memformat ("2.5 kg", "38.5 °C").
- **Tanggal:** ISO 8601 UTC. FE menampilkan dalam zona `Asia/Jakarta`.

## 1. Profil

### `GET /user/profile` [ADA]

`data`:

```json
{
  "id": "6f1c…",
  "email": "budi@example.com",
  "phone": "081234567890",
  "first_name": "Budi",
  "last_name": "Santoso",
  "role": "CUSTOMER",
  "avatar": null,
  "created_at": "2022-01-15T03:00:00.000Z",
  "updated_at": "2026-11-20T08:10:00.000Z",
  "membership": {
    "id": "a3b2…",
    "points": 750,
    "seasonal_points": 620,
    "last_season_reset": 2025,
    "created_at": "2022-01-15T03:00:00.000Z",
    "updated_at": "2026-12-01T10:00:00.000Z",
    "userId": "6f1c…",
    "tierId": "d9e4…"
  }
}
```

- `membership` = `null` jika customer belum punya membership.
- `membership.points` = saldo yang bisa ditukar. `seasonal_points` = dasar penentuan tier (lihat bagian Poin).
- `membership` hanya memuat `tierId`. Nama tier dan progresnya ada di `GET /user/points`.
- Password dan token tidak pernah ikut dikirim.

### `PATCH /user/profile` [ADA]

Body partial, kirim hanya yang berubah: `first_name`, `last_name` (min 1 karakter), `phone` (min 8), `email`, `avatar` (string URL). FE saat ini hanya mengirim nama dan telepon. `409 Email or phone already exists` jika dipakai akun lain. Response `data`: field profil di atas **tanpa** `membership`.

## 2. Poin

Aturan bisnis yang berdampak ke UI:

- **Saldo (`points`)** bertambah saat mendapat poin dan **berkurang saat menukar kupon**.
- **Tier** ditentukan dari `seasonal_points`, bukan `points`. Menukar kupon tidak menurunkan tier.
- Poin hadiah (mis. hadiah ulang tahun hewan) menambah `points` tetapi **tidak** menambah `seasonal_points`.
- Tier hanya naik otomatis; turun hanya lewat reset tahunan 31 Desember (detail di dokumen admin).
- **Progres menuju tier berikutnya harus dihitung dari `seasonal_points`.** Mock FE sekarang memakai `points / nextTierPoints`, yang salah: progres akan mundur setelah menukar kupon.

### `GET /user/points` [BARU]

Ringkasan poin, tier, dan progres. Menggantikan `user.points`, `user.tier`, `nextTierPoints`, `nextTierName` di banner.

`data`:

```json
{
  "points": 750,
  "seasonal_points": 620,
  "member_since": "2022-01-15T03:00:00.000Z",
  "tier": {
    "id": "d9e4…", "name": "Gold", "level": 3,
    "description": "…", "benefits": ["…"], "required_points": 500
  },
  "next_tier": {
    "id": "f1a7…", "name": "Platinum", "level": 4,
    "required_points": 1000, "points_needed": 380
  },
  "progress_percent": 24,
  "summary": { "earned": 1450, "redeemed": 700, "adjustment": 0, "net_change": 750 }
}
```

- `tier` = `null` jika belum punya tier. `next_tier` = `null` jika sudah di tier tertinggi (maka `progress_percent` = 100).
- `next_tier` = tier dengan `level` terkecil di atas level saat ini. `points_needed` = `next_tier.required_points - seasonal_points` (minimal 0).
- `progress_percent` = `(seasonal_points - tier.required_points) / (next_tier.required_points - tier.required_points) × 100`, dibatasi 0–100 dan **dibulatkan ke bawah**, jadi 100 hanya muncul jika tier berikutnya benar-benar tercapai (mis. 999 dari 1000 poin = 99). Jika belum punya tier, `tier.required_points` dianggap 0.
- `summary` memakai definisi yang sama dengan `summary` di `GET /admin/points/history`: `earned` = total `EARNED`, `redeemed` = nilai absolut total `REDEEMED`, `adjustment` = total `ADJUSTMENT`, `net_change` = `earned - redeemed + adjustment`.
- `404 Membership not found` jika belum punya membership.

### `GET /user/points/history` [ADA]

Query:

| Param | Aturan |
|---|---|
| `page` | default 1 |
| `limit` | 1–100, **default 5** (berbeda dari default umum 10; FE sebaiknya selalu mengirim `limit`) |
| `sort_by` | `created_at` \| `amount` \| `type`, default `created_at` |
| `sort_order` | `asc` \| `desc`, default `desc` |
| `type` | `EARNED` \| `REDEEMED` \| `ADJUSTMENT` |

Item:

```json
{
  "id": "…", "membershipId": "…",
  "amount": -450,
  "type": "REDEEMED",
  "description": "Redeemed coupon: Free Dental Checkup",
  "reference_id": "9f3a…",
  "created_at": "2026-10-28T03:15:00.000Z"
}
```

- `amount` bertanda: positif = poin masuk, negatif = poin terpakai.
- `reference_id`: id medical record (poin dari kunjungan), id penukaran (`REDEEMED`), atau kosong. Berupa UUID, jadi **jangan ditampilkan mentah** sebagai "Ref: …".
- `description` sudah disusun BE (berbahasa Inggris), mis. `Treatment: <judul>`, `Redeemed coupon: <judul>`, `Pet birthday gift: <nama> (<tahun>)`. FE boleh menampilkannya apa adanya.

**Pemetaan filter tab FE:** "Semua" → tanpa `type`; "Poin Masuk" → `type=EARNED`; "Poin Terpakai" → `type=REDEEMED`. Penyesuaian manual admin (`ADJUSTMENT`, positif atau negatif) hanya muncul di tab "Semua".

## 3. Anabul dan rekam medis

Anabul yang dihapus (soft delete) tidak pernah muncul, juga lewat `:id` (hasilnya `404`). Medical record hanya milik anabul customer itu.

### `GET /user/pets` [CHG]

**Sebelumnya:** mengembalikan array semua pet aktif, tiap pet berisi kolom mentah (`id, userId, name, species, breed, birth_date, is_neutered, avatar, created_at, updated_at, deleted_at`) **ditambah seluruh `medical_history` tanpa batas dan tanpa pagination**. Ukuran response tumbuh seiring jumlah kunjungan.

**Sekarang:** daftar ringkas tanpa rekam medis; rekam medis diambil per anabul lewat endpoint di bawah. Tanpa pagination (jumlah anabul per customer kecil), urut `created_at` terbaru.

Item:

```json
{
  "id": "…", "name": "Milo", "species": "Anjing", "breed": "Golden Retriever",
  "birth_date": "2021-10-12T00:00:00.000Z",
  "is_neutered": true,
  "avatar": "https://…",
  "created_at": "…", "updated_at": "…",
  "last_visit_at": "2026-10-28T03:00:00.000Z",
  "latest_weight": 28.5,
  "records_count": 3,
  "vaccines_count": 3
}
```

- `last_visit_at` = `administered_at` record terbaru (`null` jika belum ada). `latest_weight` = `weight` dari record terbaru yang mengisinya (`null` jika tidak ada).
- `records_count` = semua medical record. `vaccines_count` = record bertipe `VACCINE`. Keduanya untuk label tombol di kartu ("Lihat Riwayat Medis (N)", "Jadwal Vaksinasi (N)").
- `userId` dan `deleted_at` tidak dikirim lagi.
- Perubahan ini **breaking** untuk siapa pun yang membaca `medical_history` dari `/user/pets`. FE belum memakainya (masih mock), jadi aman.

### `GET /user/pets/:id` [BARU]

Satu anabul, bentuk sama dengan item daftar. `404` jika tidak ada atau milik customer lain.

### `GET /user/pets/:id/medical-records` [BARU]

Riwayat medis satu anabul, terbaru dulu.

Query: `page` (default 1), `limit` (1–100, default 10), `type` (`VACCINE` \| `DEWORMING` \| `GROOMING` \| `RAWAT_INAP` \| `RAWAT_JALAN`), `startDate`, `endDate` (rentang `administered_at`, ISO atau `YYYY-MM-DD`), `sort_order` (`asc` \| `desc`, default `desc`).

Item:

```json
{
  "id": "…", "petId": "…",
  "type": "RAWAT_JALAN",
  "title": "Konsultasi & Pemeriksaan Rutin",
  "complaint": "…", "clinical_signs": "…", "diagnosis": "…",
  "weight": 2.5, "temperature": 38.5,
  "appetite": "…", "defecation": "Normal", "urination": "Lancar", "vomiting": "Tidak ada",
  "treatment": "…", "prescription": "R/ …", "notes": "…",
  "vaccine_name": null, "dose_number": null,
  "administered_at": "2026-10-28T03:00:00.000Z",
  "discharged_at": null,
  "discharge_notes": null,
  "next_due_date": "2026-11-14T00:00:00.000Z",
  "doctor_name": "drh. Sarah Melati",
  "medical_staff_name": "…",
  "has_grooming_report": false
}
```

- Semua field klinis boleh `null`. `notes` dan `discharge_notes` **terlihat oleh customer**.
- `has_grooming_report` = `true` untuk record `GROOMING` yang punya rapot. Rapot lengkapnya lewat `GET /user/grooming-reports/detail/:id` (`id` = id medical record ini), sehingga bentuk rapot tidak diulang di sini.
- `404` jika pet tidak ada atau milik customer lain.

Urutan stabil: `administered_at`, lalu `id` sebagai pemisah, sehingga baris dengan waktu sama tidak berulang atau hilang antar halaman.

**Pemetaan ke tampilan `PetDetailModal`:**

| Tampilan FE (mock `IMedicalRecord`) | Field API |
|---|---|
| `date` | `administered_at` |
| `type` / `category` | `type` (label: `RAWAT_JALAN` "Rawat Jalan", `RAWAT_INAP` "Rawat Inap", dst.) dan `title` |
| `weight`, `temp` | `weight`, `temperature` (angka, FE menambah satuan) |
| "Keluhan" | `complaint`. **FE sekarang menampilkan `diagnosis` di bawah label "Keluhan"**; sebaiknya `complaint` untuk Keluhan dan `diagnosis` ditampilkan terpisah |
| `treatment` | `treatment` |
| `prescriptions` (array) | `prescription` (**satu string**, bukan array) |
| `note` | `notes` |
| `vetName` | `doctor_name` |
| `followUp` | `next_due_date` |
| `status` ("Selesai") | turunan: `RAWAT_INAP` dengan `discharged_at = null` → "Sedang dirawat"; selain itu "Selesai" |
| `rawatInapRecap.beratBadan` / `suhu` | `weight` / `temperature` |
| `rawatInapRecap.makan` / `pup` / `pip` / `muntah` | `appetite` / `defecation` / `urination` / `vomiting` |
| `rawatInapRecap.catatan` | `notes` |
| `rawatInapRecap.kondisi` | `clinical_signs` |

Setiap record `RAWAT_INAP` adalah satu hari laporan. "Update rawat inap" ditampilkan dari record bertipe `RAWAT_INAP`, urut `administered_at`.

### `GET /user/pets/:id/vaccines` [BARU]

Riwayat dan jadwal vaksin satu anabul (record bertipe `VACCINE`), terbaru dulu. Tanpa pagination, dibatasi **200 record terbaru**. Record vaksin tanpa nama dihitung sendiri-sendiri (tidak saling menggantikan).

Item:

```json
{
  "id": "…",
  "vaccine_name": "Rabies",
  "dose_number": 2,
  "administered_at": "2026-10-15T03:00:00.000Z",
  "next_due_date": "2027-10-15T00:00:00.000Z",
  "doctor_name": "drh. Sarah Melati",
  "status": "UPCOMING"
}
```

`status` dihitung server per `vaccine_name` (huruf besar/kecil dan spasi di tepi diabaikan). "Hari ini" dihitung per hari kalender di zona `Asia/Jakarta`:

| Nilai | Aturan |
|---|---|
| `COMPLETED` | bukan dosis terbaru untuk vaksin itu (sudah dilanjutkan dosis berikutnya), atau dosis terbaru tanpa `next_due_date` |
| `UPCOMING` | dosis terbaru, `next_due_date` hari ini atau di masa depan |
| `OVERDUE` | dosis terbaru, `next_due_date` sudah lewat |

`404` jika pet tidak ada atau milik customer lain.

## 4. Kupon

**Alur:** (1) admin menyusun daftar kupon yang bisa ditukar dan menyalakannya (`is_active`); (2) customer menukar kupon sesuai poin yang dimiliki dan mendapat **voucher** berkode; (3) customer menunjukkan kode itu ke kasir, dan admin menandai voucher `USED`. Voucher tidak punya masa berlaku. Sisi admin (mencari kode dan menandai `USED`) ada di [api-contract-admin.md](./api-contract-admin.md#coupons--adminreward).

Sebelumnya BE hanya punya endpoint kupon untuk ADMIN (`/admin/reward/*`, termasuk penukaran atas nama customer). Dua endpoint customer di bawah adalah tambahan baru.

Data kupon di BE: `id`, `title`, `description`, `points_cost`, `created_at`. Tidak ada status aktif, stok, atau masa berlaku. Setiap kupon yang ada bisa ditukar selama saldo cukup.

### `GET /user/coupons` [BARU]

Daftar kupon yang bisa ditukar, lengkap dengan status cukup-tidaknya saldo customer. **Hanya kupon aktif** yang tampil; kupon yang dimatikan admin tidak muncul dan tidak bisa ditukar.

Query: `page` (default 1), `limit` (1–100, default 12), `sort_by` (`points_cost` \| `title` \| `created_at`, default `points_cost`), `sort_order` (default `asc`), `search` (judul/deskripsi), `redeemable_only` (`true` \| `false`, default `false`; `true` hanya menampilkan yang `can_redeem`).

Item:

```json
{
  "id": "…",
  "title": "Voucher Pet Shop Rp 50.000",
  "description": "Potongan Rp 50.000 untuk pembelian makanan & mainan.",
  "points_cost": 250,
  "can_redeem": true,
  "points_short": 0
}
```

- `can_redeem` = `saldo points >= points_cost`. `points_short` = `max(0, points_cost - saldo)`. Dengan ini tombol "Tukarkan Kupon" / "Poin Kurang" tidak perlu menghitung ulang di FE.
- Tanpa membership: daftar tetap dikirim, semua `can_redeem = false`.
- Saldo untuk header ("Saldo Poin Aktif") diambil dari `GET /user/points`. Setelah penukaran, FE me-refetch kedua query.

### `POST /user/coupons/:id/redeem` [BARU]

Tukar kupon dengan poin milik sendiri. Tanpa body (`userId` diambil dari token).

**Header wajib `Idempotency-Key: <uuid>`**: satu UUID baru per niat menukar. Kirim ulang **UUID yang sama** saat klik ganda atau retry (timeout, koneksi putus). Server mengenali kunci itu dan mengembalikan voucher yang sudah dibuat (kode sama, saldo terkini) tanpa memotong poin lagi. Dua request dengan kunci sama yang tiba bersamaan pun hanya menghasilkan satu voucher. Kunci berlaku per customer. Tanpa kunci atau bukan UUID: `400`. Kunci yang sama untuk kupon lain: `409`. Untuk penukaran berikutnya (kupon lain atau kupon yang sama lagi dengan sengaja) buat UUID baru.

Response `data`:

```json
{
  "redemption": {
    "id": "…", "code": "FVC-7KQ2-M9XA", "status": "ACTIVE",
    "points_spent": 250, "created_at": "2026-12-06T04:00:00.000Z",
    "couponId": "…", "coupon": { "id": "…", "title": "Voucher Pet Shop Rp 50.000", "points_cost": 250 }
  },
  "balance": { "points": 500, "seasonal_points": 620 }
}
```

| Status | Penyebab |
|---|---|
| `404` | kupon tidak ada, atau customer belum punya membership |
| `400` | `Insufficient points balance` (saldo kurang) |
| `400` | `Coupon is not available` (kupon dimatikan admin) |

Satu transaksi atomik: catatan penukaran, pengurangan poin, dan baris riwayat poin `REDEEMED` (`reference_id` = id penukaran). Logikanya sama dengan `POST /admin/reward/redeem/:id`; endpoint ini memanggil job yang sama dengan `userId` dari token. Harga diambil dari kupon di server, bukan dari request, dan `seasonal_points` tidak berkurang. Hasilnya voucher `ACTIVE` dengan `code` unik (format `FVC-XXXX-XXXX`, tanpa huruf/angka yang mirip seperti `I`, `O`, `0`, `1`). **Tampilkan `code` ini ke customer**: itu yang diminta kasir.

### `GET /user/redemptions` [BARU]

"Kupon saya": kupon yang sudah ditukar customer, dengan kode yang ditunjukkan ke kasir.

Query: `page` (default 1), `limit` (1–100, default 10), `status` (`ACTIVE` \| `USED`; tanpa `status` = semuanya). Urut terbaru dulu.

Item:

```json
{
  "id": "…",
  "code": "FVC-7KQ2-M9XA",
  "status": "ACTIVE",
  "points_spent": 250,
  "created_at": "2026-12-06T04:00:00.000Z",
  "used_at": null,
  "coupon": { "id": "…", "title": "Voucher Pet Shop Rp 50.000", "description": "…" }
}
```

- `status = ACTIVE`: belum dipakai, tampilkan kodenya dengan jelas untuk ditunjukkan ke kasir. `USED`: sudah ditandai kasir pada `used_at`; tampilkan sebagai terpakai. `expires_at` null = tidak kedaluwarsa (voucher toko); voucher grooming gratis berisi tanggal 6 bulan setelah terbit, setelahnya kasir menolak (409 "Coupon has expired") dan voucher masih `ACTIVE` di data tetapi harus ditampilkan sebagai kedaluwarsa.
- Penukaran lama (sebelum voucher ada) tidak punya kode dan **tidak ikut** di daftar ini.
- Id admin yang menandai tidak dikirim ke customer.

### `GET /user/grooming-stamps` [BARU]

Kartu stamp grooming milik customer yang login. Setiap record grooming menjadi 1 stamp, dihitung per owner. Kartu berganti setiap tahun keanggotaan (dari `membership.created_at`, hari Jakarta; kartu baru dibuka tiap ulang tahun keanggotaan). 6 stamp dalam satu kartu = 1x grooming gratis, **satu per owner per tahun keanggotaan**.

```json
{
  "target": 6,
  "cycle": 1,
  "count": 2,
  "remaining": 4,
  "window": { "start": "2026-03-09T17:00:00.000Z", "end": "2027-03-09T17:00:00.000Z" },
  "reward": null,
  "unused_rewards": [],
  "stamps": [{ "id": "uuid", "earned_at": "2026-05-01T03:00:00.000Z", "source": "RECORD" }]
}
```

- `cycle` adalah tahun keanggotaan yang sedang berjalan (1 = tahun pertama); `window` adalah periode kartu itu (`end` = awal kartu berikutnya). Keduanya null bila customer belum punya membership.
- `count` maksimal 6; `stamps` memuat semua stamp sah di kartu ini (bisa lebih dari 6).
- `reward` null sampai stamp ke-6 di kartu ini. Setelahnya berisi `{ redemption_id, cycle, code, status, issued_at, used_at, expires_at }` (`status` bisa `EXPIRED` bila lewat `expires_at` tanpa dipakai); kodenya ditunjukkan ke kasir dan voucher yang sama muncul di `GET /user/redemptions`. Voucher tidak kedaluwarsa.
- `unused_rewards`: voucher dari tahun sebelumnya yang belum dipakai (`status = ACTIVE`), terbaru dulu, bentuknya sama dengan `reward`. Tampilkan agar tidak terlewat.

## 5. Rapot grooming dan notifikasi (sudah ada)

Untuk kelengkapan, endpoint customer lain yang sudah ada dan dijelaskan di dokumen admin:

- `GET /user/grooming-reports/list`, `GET /user/grooming-reports/detail/:id`, `GET /grooming/options`
- `GET /user/notifications/list`, `/unread-count`, `PATCH /read/:id`, `PATCH /read-all`

## Data di UI mock yang belum punya sumber di BE

Field berikut dipakai di tampilan mock tetapi tidak ada di database. Perlu keputusan: ditambahkan ke skema, diturunkan dari data lain, atau dihapus dari UI.

| Tampilan | Field mock | Kondisi di BE | Saran |
|---|---|---|---|
| Kartu anabul | `gender` ("Jantan (Neutered)") | hanya `is_neutered`, **tidak ada jenis kelamin** | tambah kolom `gender` di pet, atau tampilkan hanya status steril |
| Kartu anabul | `microchipId` | tidak ada | tambah kolom, atau hapus dari UI |
| Kartu anabul | `weight` | tidak ada di pet | pakai `latest_weight` dari record terbaru |
| Rekam medis, vaksin | `clinicLocation`, `batchNumber` | tidak ada | hapus dari UI, atau tambah kolom bila klinik punya banyak cabang |
| Riwayat poin | `branch`, `note` | tidak ada (hanya `description`) | tampilkan `description` saja |
| Kartu member, QR | `memberId` ("FVC-882910") | tidak ada kode member | pakai `membership.id` sementara, atau tambah `member_code` |
| Banner, kartu ringkasan | `totalVisits` | tidak ada | turunan: jumlah medical record seluruh anabul, atau hapus |
| Kupon | `category`, `badge`, `icon`, `expiryDays` | skema kupon hanya `title`, `description`, `points_cost` | tambah kolom bila memang dibutuhkan, atau hapus dari UI |
| "Kupon Saya Terklaim", kupon aktif | `code`, `status` | **tercakup** oleh `GET /user/redemptions` (`code`, `status`, `used_at`) | `expires_at` hanya terisi untuk voucher grooming gratis (6 bulan); voucher toko tidak kedaluwarsa |

## Perubahan yang dibutuhkan di FE

- `IUserMembership` (`src/interfaces/user/profile.ts`) memuat `lifetime_points`, yang **tidak ada** di BE. Field yang benar: `seasonal_points` dan `last_season_reset`.
- Progres tier di banner dihitung dari `seasonal_points` (bukan `points`), memakai `next_tier` dan `progress_percent` dari `GET /user/points`.
- Label "Keluhan" di `PetDetailModal` memakai `complaint`, bukan `diagnosis`.
- `prescriptions` (array) menjadi `prescription` (string).
- Riwayat poin: jangan menampilkan `reference_id` mentah; selalu kirim `limit` eksplisit (default BE 5).
- Mengganti store mock dengan query server: pets, kupon, poin, dan riwayat poin.
