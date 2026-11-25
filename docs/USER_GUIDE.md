# User Guide — CarbonLedger HLF (Kelompok 4 IF4035)

Panduan pengguna ini menjelaskan langkah instalasi, cara men-*deploy* jaringan *private blockchain* Hyperledger Fabric, *Chaincode*, layanan *Oracle*, *Backend*, dan *Frontend*, serta alur penggunaan untuk setiap peran pengguna (*Role*).

---

## 1. Prasyarat Sistem (*System Requirements*)

* **Sistem Operasi:** Linux / macOS, atau **Windows 10/11 dengan WSL2 (Ubuntu 22.04/24.04)** untuk menjalankan jaringan Hyperledger Fabric.
* **Runtime:** Node.js $\ge 22.0$ LTS dan `npm` $\ge 10$.
* **Container Engine:** Docker Engine & Docker Compose v2 (aktifkan *WSL2 Integration* pada Docker Desktop di Windows).
* **Tools Tambahan (untuk jaringan Fabric penuh):** `git`, `curl`, `jq`, serta binari & *image* resmi Hyperledger Fabric (`fabric-samples`).

---

## 2. Proses Instalasi

Clone repositori dan pasang seluruh dependensi paket pada empat komponen utama:

```bash
git clone https://github.com/RealNath/tubes-blockchain-kel4.git
cd tubes-blockchain-kel4

cp .env.example .env
cp backend/.env.example backend/.env
cp oracle/.env.example oracle/.env

(cd smart-contract && npm install && npm run build)
(cd oracle && npm install)
(cd backend && npm install)
(cd frontend && npm install)
```

Nyalakan basis data PostgreSQL (opsional namun direkomendasikan untuk penyimpanan persisten *Simulated Carbon Registry*):

```bash
docker compose up -d db
```
*(Apabila PostgreSQL belum menyala, layanan Registry secara otomatis tetap berjalan menggunakan deterministik in-memory seed berisi 100 sertifikat kredit sintetis).*

---

## 3. Cara Menjalankan Sistem (Dua Mode Deployment)

### Mode A — Deployment Penuh di Atas Jaringan Hyperledger Fabric + CouchDB (WSL2 / Linux)

1. Pastikan `hyperledger/fabric-samples` sudah terpasang di `$HOME/fabric-samples`:
   ```bash
   cd ~
   git clone https://github.com/hyperledger/fabric-samples.git
   curl -sSLO https://raw.githubusercontent.com/hyperledger/fabric/main/scripts/install-fabric.sh
   chmod +x install-fabric.sh
   ./install-fabric.sh --fabric-version 2.5.12 --ca-version 1.5.15 docker binary
   ```
2. Jalankan skrip deployment otomatis dari root repositori:
   ```bash
   chmod +x scripts/deploy-fabric-wsl.sh
   ./scripts/deploy-fabric-wsl.sh
   ```
   Skrip ini secara otomatis:
   * Mengompilasi dan memaketkan `smart-contract/` (`CarbonCreditContract` + `BaselineCarbonContract`),
   * Menyalakan `test-network` dengan **Fabric CA (`-ca`)**, **CouchDB (`-s couchdb`)**, dan konsensus **Raft** pada channel `carbon`,
   * Men-*deploy* *Chaincode* TypeScript ke peer `Org1MSP` dan `Org2MSP`,
   * Mengisi jalur sertifikat X.509 dan kunci privat (`*_sk`) secara otomatis ke `backend/.env` dan `oracle/.env` dengan `FABRIC_ENABLED=true`.
3. Jalankan ketiga layanan aplikasi pada tiga terminal terpisah:
   ```bash
   # Terminal 1: Authorized Oracle + Simulated External Registry API (Port 4000 & 4001)
   cd oracle && npm run dev

   # Terminal 2: Backend API & X.509 Wallet Gateway (Port 3030)
   cd backend && npm run dev

   # Terminal 3: Vue 3 Frontend Dashboard (Port 5173)
   cd frontend && npm run dev
   ```

### Mode B — Mode Evaluasi & Pengembangan Cepat Lokal (`FABRIC_ENABLED=false`)

Untuk mencoba antarmuka pengguna, alur *Oracle*, dan skenario pengujian tanpa harus menyalakan kontainer peer Fabric di WSL2 terlebih dahulu, biarkan `FABRIC_ENABLED=false` pada `backend/.env` dan `oracle/.env`, lalu jalankan ketiga terminal (`oracle`, `backend`, `frontend`) seperti langkah 3 di atas, lalu buka **`http://localhost:5173`**.

---

## 4. Panduan Penggunaan Berdasarkan Peran Pengguna (*Use Cases per Role*)

Pemilihan identitas pengguna dilakukan melalui *dropdown* **Identitas X.509 Wallet Aktif (MSP)** di pojok kanan atas *dashboard*:

### A. Peran 1: Pengembang Proyek (`PT Hijau Nusantara — Org2MSP:User1@org2.example.com`)
1. Pilih wallet **PT Hijau Nusantara (Project Developer) [Org2MSP]**.
2. Buka tab **2. Katalog Carbon Registry & Tokenisasi**.
3. Pilih salah satu sertifikat bertipe `OFFSET_CREDIT` (mis. `SRN-VCM-2026-0001`) lalu klik **Tokenize**.
4. Sistem memancarkan event `ValidationRequested`, layanan *Oracle* memverifikasi status aktif sertifikat ke *Registry API*, dan token diterbitkan pada status **`ISSUED`**.
5. *(Uji Negatif)* Klik kembali tombol **Uji Mint Ulang (Duplikat)** pada sertifikat yang sama — *Chaincode* akan menolak transaksi dengan kode `DUPLICATE_REGISTRY_ID`.
6. Buka tab **1. On-Chain Carbon Ledger**, klik **Transfer** pada token milik Anda, pilih penerima **PT Energi Industri Jaya (Buyer / Emitter A)**, lalu kirim transaksi — status token berubah menjadi **`OWNED`**.

### B. Peran 2: Perusahaan Pembeli / Emiter (`PT Energi Industri Jaya — Org2MSP:Admin@org2.example.com`)
1. Ganti wallet aktif ke **PT Energi Industri Jaya (Buyer / Emitter A) [Org2MSP]**.
2. Pada tab **1. On-Chain Carbon Ledger**, temukan token yang kini bertuliskan `(Anda)` pada kolom pemilik.
3. Klik **Retire**, isi alasan klaim laporan keberlanjutan ESG, lalu konfirmasi — status token terkunci permanen menjadi **`RETIRED`**.
4. *(Uji Negatif)* Coba klik **Retire** sekali lagi atau klik **Transfer** pada token `RETIRED` tersebut — *Chaincode* akan menolak dengan kode `CREDIT_ALREADY_RETIRED` dan `INVALID_LIFECYCLE_STATE`.

### C. Peran 3: Perusahaan Lain / Penguji Akses (`PT Logistik Maritim Pasifik — Org2MSP:BuyerB@org2.example.com`)
1. Ganti wallet ke **PT Logistik Maritim Pasifik (Buyer B)**.
2. Coba klik **Transfer** atau **Retire** pada token aktif milik organisasi lain — *Chaincode* menolak mutlak dengan kode `UNAUTHORIZED_OWNER`.

### D. Peran 4: Regulator Pemerintah & Auditor (`Regulator Pengawas ETS — Org1MSP:User1@org1.example.com`)
1. Ganti wallet ke **Kementerian / Regulator Pengawas ETS & Auditor [Org1MSP]**.
2. Buka tab **2. Katalog Carbon Registry & Tokenisasi**, filter tipe **ETS**, lalu klik **Tokenize** pada kuota `SRN-ETS-2026-0071`. *(Hanya identitas `Org1MSP` yang diizinkan menerbitkan `ETS_ALLOWANCE`; jika dicoba menggunakan wallet `Org2MSP`, kontrak menolak dengan `UNAUTHORIZED_ETS_ISSUER`).*
3. Kembali ke tab **1. On-Chain Carbon Ledger** dan klik **Riwayat** pada token mana pun untuk memeriksa jejak audit *immutable* (`ISSUED` $\rightarrow$ `OWNED` $\rightarrow$ `RETIRED`) beserta `txId` setiap blok.

### E. Lab Uji Keamanan, *Fail-Closed*, & *Concurrency*
Buka tab **3. Lab Uji Keamanan, Replay & Concurrency** untuk mendemonstrasikan:
1. **Simulasi Gangguan Registry (`HTTP 503` / `Timeout`):** Menguji mekanisme *retry* $3\times$ pada *Oracle* dan penolakan aman (*fail-closed*) saat sumber eksternal gagal.
2. **Serangan Replay Oracle:** Mengirim ulang `requestId` lama ke `fulfillIssuance` dan membuktikan penolakan `ORACLE_REPLAY_DETECTED`.
3. **2 Request Bersamaan (*Race Condition*):** Mengirim dua transaksi paralel pada blok yang sama untuk `registryID` yang sama dan membuktikan 1 transaksi `VALID` serta 1 transaksi ditolak oleh `MVCC_READ_CONFLICT`.

---

## 5. Menjalankan Otomatisasi Eksperimen Evaluasi (100 Kredit Sintetis)

Untuk mereproduksi seluruh tabel evaluasi ilmiah (6 skenario inti + 2 skenario keamanan Oracle $\times$ 10 pengulangan pada 100 kredit sintetis, dibandingkan terhadap `BaselineCarbonContract`):

```bash
cd backend
npm run evaluate
```

Hasil eksperimen lengkap akan diekspor secara otomatis ke:
* `docs/evaluation-results.json`
* `docs/evaluation-summary.md`
