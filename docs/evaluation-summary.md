# Hasil Evaluasi Empiris Prototipe — Kelompok 4

- **Waktu Eksekusi:** `2026-11-25T15:04:57.597Z` s.d. `2026-11-25T15:04:58.660Z`
- **Lingkungan Uji:** Node `v22.15.0`, `win32 10.0.22631 (x64)`, CPU `13th Gen Intel(R) Core(TM) i7-13700H` (20 cores, RAM 15.73 GB)
- **Dataset Sintetis:** **100 Sertifikat Karbon Sah** (70 `OFFSET_CREDIT` + 30 `ETS_ALLOWANCE`), 10 pengulangan per skenario.

## 1. Perbandingan Akurasi Siklus Hidup & Pencegahan Duplikasi (Proposed vs. Baseline)

| ID | Skenario Uji | Uji | Sistem Usulan (Pass) | Baseline (Tercemar/Gagal?) | Mean Latency (ms) | StdDev (ms) | Contoh Bukti (`txId` / Error) |
| :--- | :--- | :---: | :---: | :--- | :---: | :---: | :--- |
| **S1** | Issuance Sah Tervalidasi Oracle (Valid Issuance) | 10 | **10/10** | Terbit tanpa verifikasi Registry / pemisahan ETS-Offset | 3.329 | 4.939 | `tx-000002` — TOKEN-SRN-VCM-2026-0001 minted in ISSUED state |
| **S2** | Pendaftaran Ulang registryID Duplikat (Double Minting) | 10 | **10/10** | Gagal mencegah (10/10 duplikat berhasil dicetak) | 0.018 | 0.016 | `tx-000271` — DUPLICATE_REGISTRY_ID: Certificate 'SRN-VCM-2026-0001' has already been minted as token 'TOKEN-SRN-VCM-2026-0001' |
| **S3** | Transfer oleh Bukan Pemilik (Unauthorized Transfer) | 10 | **10/10** | Ditolak (ownership dasar tersedia: 10/10 ditolak) | 0.029 | 0.039 | `tx-000291` — UNAUTHORIZED_OWNER: Caller 'Org2MSP:BuyerB@org2.example.com' is not the owner of 'TOKEN-SRN-VCM-2026-0011' (current owner: 'Org2MSP:User1@org2.example.com') |
| **S4** | Penebusan Emisi Berulang (Double Retirement) | 10 | **10/10** | Gagal mencegah (10/10 diklaim ulang, retireCount=2) | 0.014 | 0.006 | `tx-000315` — CREDIT_ALREADY_RETIRED: Token 'TOKEN-SRN-VCM-2026-0021' (registryId 'SRN-VCM-2026-0021') was already retired at '2026-11-25T15:04:57.711Z' |
| **S5** | Transfer Setelah Retirement (Post-Retirement Transfer) | 10 | **10/10** | Gagal mencegah (10/10 token retired berpindah tangan) | 0.015 | 0.008 | `tx-000317` — INVALID_LIFECYCLE_STATE: Token 'TOKEN-SRN-VCM-2026-0021' is RETIRED and cannot be transferred |
| **S6** | Dua Request Bersamaan / Race Condition (MVCC) | 10 | **10/10** | Gagal mencegah bila tokenId berbeda (2/2 lolos terbit) | 0.077 | 0.089 | `tx-000391 / tx-000392` — 1 VALID, 1 MVCC_READ_CONFLICT (MVCC_READ_CONFLICT on key 'REGISTRY_LOCK_SRN-ETS-2026-0091') |
| **S7** | Serangan Replay Respons Oracle (Oracle Replay Attack) | 10 | **10/10** | N/A (Tanpa integrasi Oracle) | 0.027 | 0.024 | `tx-000441` — ORACLE_REPLAY_DETECTED: Request 'eval-req-1' has already been processed with status 'CONSUMED' |
| **S8** | Kegagalan Layanan Registry Eksternal (Retry 3x + Fail-Closed) | 10 | **10/10** | Tetap mencetak token tanpa memvalidasi Registry | 93.537 | 2.891 | `oracle-fail-closed` — FAIL_CLOSED_REGISTRY_UNREACHABLE: Exhausted 3 attempts (ERR_BAD_RESPONSE: Request failed with status code 503) |

## 2. Konsistensi Neraca Suplai Kredit Karbon (Supply Integrity)

- **Total Sertifikat Sah di Registry:** `100` unit (70 Offset + 30 ETS); `10` unit di antaranya telah di-*retire* secara sah pada skenario S4/S5 (seharusnya tersisa `90` aktif + `10` retired = `100` total token).
- **Sistem Usulan (`CarbonCreditContract`):** Total Token = **100** (`Offset Aktif: 60`, `Offset Retired: 10`, `ETS Aktif: 30`, `ETS Retired: 0`) — **0 selisih suplai (100% akurat)**.
- **Kontrak Pembanding (`BaselineCarbonContract`):** Total Token Tercetak = **120** token (membengkak +20 token akibat duplikasi `S2` dan *race condition* `S6`), serta terdapat **10** token yang berhasil diklaim *retirement* dua kali!
