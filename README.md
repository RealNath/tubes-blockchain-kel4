# CarbonLedger HLF — Sistem Perdagangan Kredit Karbon Berbasis Private Blockchain & Validasi Oracle

Tugas Besar **IF4035 Blockchain — Kelompok 4**  
Program Studi Teknik Informatika, STEI ITB

* **13523127** — Boye Mangaratua Ginting
* **13523132** — Jonathan Levi
* **13523159** — Anas Ghazi Al Gifari

---

## 1. Deskripsi Aplikasi

**CarbonLedger HLF** adalah *Decentralized Application (dApp)* berbasis *permissioned blockchain* **Hyperledger Fabric** yang mengubah sertifikat kredit karbon menjadi aset digital (*token*) dengan pengendalian siklus hidup ketat guna mencegah praktik *double-counting* (*double minting*, *double retirement*, dan *post-retirement transfer*). Sistem mengintegrasikan layanan **Authorized Oracle** untuk memvalidasi keabsahan sertifikat pada *Carbon Registry* eksternal secara *fail-closed* sebelum penerbitan token, melindungi kontrak dari *Oracle replay attack*, serta memisahkan secara tegas akuntansi instrumen **Carbon Offset Credit** (pasar sukarela/VCM) dari **ETS Allowance** (kuota izin emisi pemerintah).

### Struktur Repository

```text
frontend/         Aplikasi web Vue 3 + TypeScript + Tailwind CSS v4 + shadcn-vue
smart-contract/   Hyperledger Fabric TypeScript Chaincode (CarbonCreditContract & BaselineCarbonContract)
oracle/           Layanan Authorized Oracle (Axios + Retry + Fail-Closed) & Simulated Carbon Registry API
backend/          REST API Gateway, X.509 MSP Wallet Identity Manager, & Runner Evaluasi 100 Kredit
scripts/          Skrip otomatisasi deployment jaringan Hyperledger Fabric + CouchDB di WSL2/Linux
docs/             User Guide, artefak evaluasi (JSON & Markdown), dan draf paper IEEE (docs/paper/)
```

---

## 2. System Requirements

* **OS:** Linux / macOS, atau **Windows 10/11 dengan WSL2 (Ubuntu)** untuk menjalankan jaringan Hyperledger Fabric.
* **Node.js:** v22.12+ (disarankan LTS terbaru) dan `npm` v10+.
* **Docker:** Docker Engine & Docker Compose v2 (minimum RAM 6 GB untuk kontainer Peer, Orderer Raft, Fabric CA, CouchDB, dan PostgreSQL).
* **Tools Pendukung:** `git`, `curl`, `jq`, serta repositori `hyperledger/fabric-samples` (Fabric v2.5 LTS / v3.x).

---

## 3. Langkah Menjalankan Private Chain (Hyperledger Fabric + CouchDB)

Di dalam terminal Linux atau **WSL2 Ubuntu**:

```bash
# 1. Unduh fabric-samples dan binari resmi Hyperledger Fabric (cukup sekali)
cd ~
git clone https://github.com/hyperledger/fabric-samples.git
curl -sSLO https://raw.githubusercontent.com/hyperledger/fabric/main/scripts/install-fabric.sh
chmod +x install-fabric.sh
./install-fabric.sh --fabric-version 2.5.12 --ca-version 1.5.15 docker binary

# 2. Nyalakan jaringan private chain dengan Fabric CA, Raft Orderer, dan CouchDB pada channel 'carbon'
cd ~/fabric-samples/test-network
./network.sh down
./network.sh up createChannel -c carbon -ca -s couchdb
```

Nyalakan pula kontainer PostgreSQL dari root repositori proyek:

```bash
docker compose up -d db
```

---

## 4. Cara Melakukan Deployment Smart Contract (Chaincode) pada Private Chain

### Cara Otomatis (Direkomendasikan)
Jalankan satu perintah skrip otomatis yang memaketkan *Chaincode*, menyalakan jaringan + CouchDB, men-*deploy* kontrak, serta menuliskan konfigurasi sertifikat X.509 ke `.env`:

```bash
chmod +x scripts/deploy-fabric-wsl.sh
./scripts/deploy-fabric-wsl.sh
```

### Cara Manual Langkah demi Langkah
```bash
# 1. Build dan package TypeScript Chaincode
cd /path/to/tubes-blockchain-kel4/smart-contract
npm install
npm run package

# 2. Deploy Chaincode ke channel 'carbon'
cd ~/fabric-samples/test-network
./network.sh deployCC \
  -c carbon \
  -ccn carbon \
  -ccp /path/to/tubes-blockchain-kel4/smart-contract \
  -ccl typescript
```

---

## 5. Cara Melakukan Deployment dan Integrasi Oracle, Backend, & Frontend

1. Salin berkas `.env` (jika belum dibuat oleh `scripts/deploy-fabric-wsl.sh`):
   ```bash
   cp .env.example .env
   cp oracle/.env.example oracle/.env
   cp backend/.env.example backend/.env
   ```
   *(Set `FABRIC_ENABLED=true` pada `oracle/.env` dan `backend/.env` untuk terhubung ke jaringan Fabric aktif, atau `FABRIC_ENABLED=false` untuk menjalankan simulator deterministik MVCC lokal).*

2. Jalankan layanan **Oracle & Simulated External Registry** (Port `4000` & `4001`):
   ```bash
   cd oracle
   npm install
   npm run dev
   ```

3. Jalankan layanan **Backend API & X.509 Wallet Gateway** (Port `3030`):
   ```bash
   cd backend
   npm install
   npm run dev
   ```

4. Jalankan antarmuka **Frontend Dashboard** (Port `5173`):
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   Akses aplikasi melalui peramban di **<http://localhost:5173>**. Panduan lengkap skenario tiap *role* tersedia pada [docs/USER_GUIDE.md](docs/USER_GUIDE.md).

---

## 6. Pengujian Otomatis & Reproduksi Evaluasi Ilmiah (100 Kredit Sintetis)

```bash
# Unit test Smart Contract & Baseline Contract
npm --prefix smart-contract test

# Integration test Oracle & Fail-Closed Retry
npm --prefix oracle test

# End-to-end API & Concurrency test Backend
npm --prefix backend test

# Unit test dan build Frontend
npm --prefix frontend run test:unit
npm --prefix frontend run build

# Benchmark eksperimen 100 kredit sintetis (S1-S8 x 10 pengulangan vs Baseline)
npm --prefix backend run evaluate
```
Laporan hasil evaluasi otomatis tersimpan di [docs/evaluation-summary.md](docs/evaluation-summary.md) dan [docs/evaluation-results.json](docs/evaluation-results.json). Draf paper IEEE, gambar, dan catatan integrasi tersedia di [docs/paper/](docs/paper/).

---

## 7. Link Video Demonstrasi

* **Video Presentasi & Demo Aplikasi:** `[Link Video Demo Kelompok 4 — Akan ditambahkan sebelum pengumpulan akhir]`
