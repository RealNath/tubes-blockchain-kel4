# Catatan Integrasi & Serah Terima — Porsi Orang 2 (Bagian III & VI)

## 1. Daftar berkas di `docs/paper/`

| Berkas | Fungsi |
| :--- | :--- |
| `orang2-iii-vi.md` | Draf lengkap bahasa Indonesia (Markdown). Siap ditempel ke Google Docs/Word atau dikonversi dengan pandoc. Catatan tim di baris paling bawah **bukan** bagian paper. |
| `section3-methodology.tex` | Bagian III siap `\input` (format IEEEtran dua kolom), sudah termasuk `figure*` Gambar 1 & 2 serta `table*` Tabel II. |
| `section6-conclusion.tex` | Bagian VI (Kesimpulan & Pekerjaan Masa Depan), tanpa float. |
| `figures/gambar1-arsitektur.{pdf,png,svg}` | Gambar 1 — arsitektur 5 lapisan + trust boundary TB1–TB4 (PDF vektor untuk LaTeX, PNG 300 dpi untuk Docs/Word). |
| `figures/gambar2-fsm-sequence.{pdf,png,svg}` | Gambar 2 — (a) FSM siklus hidup aset, (b) diagram sekuens tokenisasi. |
| `figures/generate_figures.py` | Skrip reproduksi kedua gambar (`python generate_figures.py`, butuh matplotlib). |
| `listing1-optional.tex` | Listing 1 (respons JSON Registry, nilai asli sertifikat `SRN-VCM-2026-0001`). **Opsional**, tidak dipasang di draf utama; hemat ±0,3 halaman. |
| `references-additions.bib` | Entri referensi `[7]` (OWASP Smart Contract Top 10) dalam format BibTeX dan `thebibliography`. |

## 2. Status verifikasi

- Konten (nama fungsi, event, kunci state, pesan error, konfigurasi retry/backoff, angka evaluasi) sudah dicocokkan dengan kode sumber dan `docs/evaluation-summary.md` (run 25 Nov 2026).
- Gambar sudah diregenerasi dan diperiksa secara visual; tidak ada label yang bertumpuk.
- Berkas `.tex` dicek statis: kurung kurawal dan environment seimbang, tidak ada karakter non-ASCII, semua `\includegraphics` menunjuk berkas yang ada.
- **Belum dikompilasi menjadi PDF** karena tidak tersedia `pdflatex`/`tectonic`/`pandoc` di mesin ini. Lakukan satu kali kompilasi di Overleaf/mesin tim.
- Perubahan **belum di-commit**: `git status` menunjukkan `?? docs/paper/` pada branch `feat/core-implementation`.

## 3. Cara pakai

### A. LaTeX (IEEEtran)
1. Pastikan preamble memuat: `\usepackage{graphicx}`, `\usepackage{booktabs}`, `\usepackage{tabularx}`, `\usepackage{array}` (semuanya standar).
2. Salin folder `figures/` ke folder `.tex` utama agar path relatif `figures/...` valid.
3. Di posisi Bagian III: `\input{section3-methodology}`. Di posisi Bagian VI: `\input{section6-conclusion}`.
4. Sitasi di dalam teks ditulis literal `[3]`, `[4]`, `[5]`, `[7]` agar dapat dikompilasi tanpa `.bib`. Tambahkan referensi OWASP sebagai `[7]` (lihat `references-additions.bib`). Bila tim memakai BibTeX, ganti literal tersebut dengan `\cite{...}` dan sesuaikan kuncinya.
5. Kompilasi `pdflatex` → `bibtex` → `pdflatex` (dua kali). Periksa peringatan *overfull hbox*, khususnya Tabel II dan Listing 1 bila dipasang.
6. Opsional — Listing 1: `\input{listing1-optional}` setelah paragraf endpoint di III.C, dan sebut "Listing 1" di paragraf tersebut. Float ini sengaja tanpa `\caption` sehingga tidak menaikkan nomor Gambar.

### B. Google Docs / Word
- Impor `orang2-iii-vi.md` (pandoc/ekstensi Markdown) ke template IEEE dua kolom. Gunakan `figures/*.png` (300 dpi) untuk gambar; tabel Markdown akan menjadi tabel native.
- Penomoran "Gambar 1", "Gambar 2", dan "Tabel II" pada Markdown ditulis manual — pertahankan saat menempel.

## 4. Estimasi panjang (cek ulang setelah kompilasi)

| Bagian | Kata prosa | Float | Estimasi |
| :--- | :---: | :--- | :---: |
| III (pengantar + A–D) | ±792 kata | Gambar 1 (±0,45 hal), Gambar 2 (±0,43 hal), Tabel II (±0,30 hal) | ±1,9–2,1 hal |
| VI | ±292 kata | — | ±0,35 hal |
| **Total** | **±1.084 kata** | | **±2,3–2,5 hal** (target panduan ±2,1 hal) |

Dengan asumsi ±850 kata per halaman IEEEtran dua kolom 10 pt. Jika tim perlu menekan ke ±2,1 halaman / total 6 halaman, gunakan tuas berikut (urut dari risiko tampilan terkecil):

1. Ubah `width=\textwidth` menjadi `0.92\textwidth` pada kedua `figure*` (hemat ±0,05–0,07 hal; teks gambar masih terbaca).
2. Ubah Tabel II dari `\footnotesize` ke `\scriptsize` dan `\arraystretch` 1,15 → 1,05 (hemat ±0,06 hal).
3. Jangan pasang Listing 1 (sudah menjadi default; menghemat ±0,3 hal).
4. Kandidat potong kalimat:
   - III.A: ringkas kalimat "Fabric dipilih karena ... [4]" menjadi "Fabric dipilih karena sifat *permissioned*, finalitas deterministik, dan deteksi MVCC [4]."
   - III.B: sisakan 3 contoh fungsi baca (`getCredit`, `getCreditByRegistryId`, `queryCreditsByOwner`).
   - III.C: sisakan 5 field kunci (`registryId`, `instrumentType`, `quantity`, `registryStatus`, `eligibleForTokenization`).
   - III.D: ringkas kalimat SC09 menjadi "SC09 berisiko rendah pada rentang kuantitas prototipe."
   - VI: ringkas paragraf pekerjaan masa depan menjadi 3 kalimat.

## 5. Dependensi dan penyelarasan wajib

### Orang 1 — Pendahuluan, RQ, Related Work
- **RQ1/RQ2**: Bagian III mengacu pada RQ1–RQ2, dan Bagian VI memetakan jawabannya — RQ1 ↔ kunci keunikan + FSM + atestasi Oracle; RQ2 ↔ deteksi MVCC + *fail-closed*. Pastikan rumusan/istilah RQ di Pendahuluan sejalan (atau beri tahu saya kalimat finalnya untuk diselaraskan).
- **Nomor bagian & float**: diasumsikan I Pendahuluan, II Related Work (Tabel I), III Metodologi (Gambar 1 & 2, Tabel II), IV Evaluasi, V Diskusi, VI Kesimpulan. Pastikan Bagian V membahas keterbatasan yang dirujuk: kustodi kunci *gateway* (`x-wallet-id`), kompromi OracleMSP, Registry palsu, Raft non-BFT, SC09 `Number.MAX_SAFE_INTEGER`, dan mode evaluasi simulator.
- **Referensi**: pastikan `[3]` Sorensen, `[4]` Androulaki et al., `[5]` Caldarelli, dan tambahkan `[7]` OWASP; jaga urutan `[1]`–`[6]` tidak bergeser. Bila bergeser, perbarui empat sitasi literal di `section3-methodology.tex`.
- **Kontribusi di Pendahuluan**: sebaiknya menyebut artefak yang sama — arsitektur 5 lapisan + *trust boundary*, *chaincode* FSM + kunci `registryId`, Oracle *event-driven* *fail-closed*, dan pemetaan OWASP.
- **Batas halaman**: informasi terbaru adalah maksimum **6 halaman** di luar referensi (teks `spec.txt` masih menyebut 8 halaman); konfirmasi ke pengumuman/ketua tim.

### Orang 3 — Evaluasi
- **Angka di Bagian VI** diambil dari `docs/evaluation-summary.md`: S1 10/10 dengan rata-rata 3,329 ms → ditulis "3,33 ms"; neraca usulan 100 token (60 Offset aktif, 10 Offset *retired*, 30 ETS aktif); *baseline* 120 token + 10 klaim *retirement* ganda; S1–S8 masing-masing 10/10.
- **Integritas metodologis (penting)**: hasil tersebut dihasilkan `backend/scripts/runEvaluation.ts` memakai `FabricMvccLedgerSimulator` in-process + server Registry HTTP lokal, dengan konfigurasi Oracle `timeoutMs=800`, `maxRetries=3`, `baseBackoffMs=25`, TTL 300 s — **bukan** latensi jaringan Hyperledger Fabric multi-*node*. Jangan mengklaim angka itu sebagai *benchmark* Fabric live. Bagian IV harus menjelaskan setup *harness* ini, atau tim menjalankan ulang `npm run evaluate` pada Fabric live lalu memperbarui VI. Caption Gambar 1 dan III.A sudah menyebut mode evaluasi via HTTP agar konsisten.
- **Presisi klaim**: S6 = satu transaksi *commit* + satu `MVCC_READ_CONFLICT` per pengulangan (bukan "kedua permintaan ditolak"); S7 lulus ketika *replay* ditolak (`ORACLE_REPLAY_DETECTED`); rata-rata S8 93,537 ms dipengaruhi *backoff* 25 ms *harness* — jangan ditulis sebagai latensi konfigurasi default layanan (2.500 ms / 250 ms).
- **Bila evaluasi diulang/angka berubah**: perbarui paragraf pertama Bagian VI (dan angka terkait di Bagian IV). Bagian III hanya menyebut "100 sertifikat sintetis", jadi tetap aman selama dataset tidak berubah.

### Semua anggota
- Penomoran float: Tabel I = Related Work (Orang 1); Gambar 1, Gambar 2, Tabel II = Orang 2; Tabel III/IV = Evaluasi (Orang 3). Listing 1 tidak bernomor.

## 6. Fakta kode yang diverifikasi (rujukan cepat)

- **Fungsi tulis**: `requestIssuance`, `fulfillIssuance`, `rejectIssuance`, `transferCredit`, `retireCredit`.
- **Fungsi baca**: `getCredit`, `getCreditByRegistryId`, `getRequest`, `getAllCredits`, `getAllRequests`, `queryCreditsByOwner`, `getCreditHistory`, `getMarketSummary`.
- **Event**: `ValidationRequested`, `CreditIssued`, `IssuanceRejected`, `CreditTransferred`, `CreditRetired`.
- **Kunci state**: `CREDIT_` + `tokenId`; `REGISTRY_LOCK_` + `registryId`; `REQ_` + `requestId`.
- **`rejectIssuance`**: mengubah `IssuanceRequest.status` menjadi `REJECTED` dan menghapus `REGISTRY_LOCK_...` (`deleteState`).
- **Error kunci**: `ORACLE_REPLAY_DETECTED`, `ORACLE_RESPONSE_EXPIRED`, `MVCC_READ_CONFLICT`, `CREDIT_ALREADY_RETIRED`, `INVALID_LIFECYCLE_STATE`, `UNAUTHORIZED_ETS_ISSUER`.
- **ETS**: `ETS_ALLOWANCE` hanya boleh diajukan `Org1MSP` (`UNAUTHORIZED_ETS_ISSUER`).
- **`assertAuthorizedOracle`**: MSP ∈ {`Org1MSP`, `OracleMSP`}; atribut `role` boleh tidak ada, atau harus `oracle`/`admin`.
- **Default layanan Oracle** (`oracle/src/index.ts`): `ORACLE_HTTP_TIMEOUT_MS=2500`, `ORACLE_MAX_RETRIES=3`, `ORACLE_ATTESTATION_TTL_SECONDS=180`; *backoff* dasar 250 ms (jeda 250 ms lalu 500 ms).
- **Dataset sintetis**: 70 `OFFSET_CREDIT` (`SRN-VCM-2026-0001`–`0070`, kuantitas 50–225) + 30 `ETS_ALLOWANCE` (`SRN-ETS-2026-0071`–`0100`, kuantitas 200–650) + 2 sertifikat negatif (`UNVERIFIED`, `REVOKED`). Sertifikat `SRN-VCM-2026-0001`: `projectName` "Restorasi Mangrove Kalimantan Timur #0001", `quantity` 75, `vintageYear` 2026, `verifiedAt` `2026-10-15T08:00:00.000Z`.
- **`parsePositiveInt`**: memakai `Number.isInteger(parsed)` dan `parsed > 0`; belum memeriksa `Number.MAX_SAFE_INTEGER`.

## 7. Regenerasi gambar

```bash
cd docs/paper/figures
python generate_figures.py
```

Menghasilkan ulang `gambar1-arsitektur` dan `gambar2-fsm-sequence` dalam format `.pdf`, `.png` (300 dpi), dan `.svg`. Label dan tata letak diubah di fungsi `gambar1()` dan `gambar2()` pada skrip.

## 8. Checklist sebelum submit

- [ ] Kompilasi LaTeX di Overleaf/mesin tim; cek *undefined references* dan *overfull hbox*.
- [ ] Rumusan RQ1/RQ2 di Pendahuluan cocok dengan Bagian III dan VI.
- [ ] Referensi `[7]` (OWASP) masuk daftar pustaka; `[3]`–`[5]` benar.
- [ ] Angka Bagian VI sama persis dengan hasil evaluasi final.
- [ ] Bagian IV menjelaskan mode evaluasi (simulator `FABRIC_ENABLED=false`/harness) atau memakai hasil Fabric live.
- [ ] Total halaman ≤ 6 di luar referensi setelah semua bagian digabung.
- [ ] (Opsional) Listing 1 dipasang dan disebut di III.C.
- [ ] Commit perubahan setelah direview (`docs/paper/` masih untracked).
