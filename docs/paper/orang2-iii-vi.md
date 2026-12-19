# III. METODOLOGI DAN PERANCANGAN SISTEM

Penelitian ini menggunakan pendekatan *design science*: RQ1–RQ2 diwujudkan sebagai arsitektur lima lapisan berbatas kepercayaan eksplisit, *chaincode* ber-FSM, integrasi Oracle *event-driven* yang *fail-closed* dan anti-*replay*, serta pemetaan kontrol terhadap OWASP Smart Contract Top 10.

## A. Arsitektur Sistem dan Trust Boundary

Gambar 1 memperlihatkan lima lapisan: (L1) *dashboard* Vue 3 + TypeScript; (L2) REST API Express 5 dengan *wallet manager* X.509 yang memetakan profil pengguna ke MSP dan menandatangani proposal; (L3) layanan Oracle Node.js yang mendengarkan `ValidationRequested`, memvalidasi sertifikat, dan mengirim *callback*; (L4) Hyperledger Fabric 2.5 kanal `carbon` dengan Org1 (regulator + Oracle), Org2 (*developer* + *buyer*), *orderer* Raft, CouchDB, dan *chaincode*; serta (L5) Registry karbon tersimulasi (REST/PostgreSQL, 100 sertifikat sintetis). Fabric dipilih karena keanggotaan *permissioned* MSP/PKI, finalitas tanpa *fork*/*gas*, *world state* CouchDB untuk *query* pemilik/filter instrumen, serta deteksi MVCC pada *endorse–order–validate* [4].

Batas kepercayaan (TB1–TB4 pada Gambar 1) dinyatakan eksplisit. TB1: masukan klien tidak dipercaya; *gateway* memetakan `x-wallet-id` ke sertifikat X.509 dan pada prototipe menjadi *trusted custodian* kunci, sehingga produksi menuntut *wallet* yang memegang kunci pengguna. TB2: hanya transaksi bertanda tangan, ter-*endorse*, dan lolos validasi *chaincode* yang mengubah *state*; *gateway* tidak menulis langsung, dan ledger hanya menerima field yang ditandatangani ulang Oracle (`registryId`, `projectName`, `instrumentType`, `quantity`, `vintageYear`, `requestId`), bukan salinan mentah respons Registry. TB3: respons Registry ditolak bila skema, status `VERIFIED_ACTIVE`, jenis instrumen, atau kuantitas tidak cocok. TB4: pemisahan Org1/Org2 dijaga MSP dan kebijakan *endorsement*; hanya Org1MSP/OracleMSP yang lolos `assertAuthorizedOracle` (atribut `role` `oracle`/`admin` bila ada) yang boleh beratestasi.

Ledger menjamin integritas pasca-pencatatan dan non-repudiasi; kebenaran klaim karbon bergantung pada Registry dan kunci Oracle. Raft hanya *crash-fault tolerant*, bukan *Byzantine*; kompromi OracleMSP, Registry palsu, atau kustodi *gateway* berada di luar batas *chaincode* (Bagian V).

![Gambar 1](figures/gambar1-arsitektur.png)

**Gambar 1.** Arsitektur lima lapisan CarbonLedger HLF dan batas kepercayaan (TB1–TB4); panah adalah aliran data, bukan kepercayaan. Mode evaluasi meneruskan `ValidationRequested` ke Oracle via HTTP, sedangkan pada jaringan Fabric Oracle berlangganan event *chaincode*.

## B. Desain Chaincode dan Siklus Hidup Aset

Tiga rekaman on-chain membentuk *state*: `CarbonCredit` (kunci `CREDIT_` + `tokenId`) menyimpan `registryId`, `projectName`, `instrumentType`, `quantity`, `vintageYear`, `issuerId`, `ownerId`, `state`, `oracleRequestId`, dan *timestamp* penerbitan/penebusan; `RegistryLock` (`REGISTRY_LOCK_` + `registryId`) memetakan satu sertifikat ke satu token (`PENDING`/`MINTED`); `IssuanceRequest` (`REQ_` + `requestId`) menyimpan nonce, pemohon, kuantitas, status (`PENDING`/`CONSUMED`/`REJECTED`), dan `expiresAt`.

Gambar 2(a) menunjukkan FSM yang memperluas tokenisasi sertifikat [3] dengan kunci keunikan lintas organisasi. Transisi hanya maju: `PENDING` → `ISSUED` setelah atestasi valid, `ISSUED` → `OWNED` setelah transfer, dan `ISSUED`/`OWNED` → `RETIRED` setelah penebusan oleh pemilik; `RETIRED` *absorbing*, sedangkan `PENDING` → `REJECTED` dan `REJECTED` terminal. Setiap transisi adalah satu transaksi atomik sehingga validasi yang gagal tidak meninggalkan perubahan parsial.

Kontrak mengekspos `requestIssuance`, `fulfillIssuance`, `rejectIssuance`, `transferCredit`, `retireCredit`, fungsi baca (mis. `getCredit`, `getCreditByRegistryId`, `getRequest`, `queryCreditsByOwner`, `getMarketSummary`), dan event `ValidationRequested`, `CreditIssued`, `IssuanceRejected`, `CreditTransferred`, `CreditRetired`. Keunikan dijaga `REGISTRY_LOCK` (anti-*double minting*) dan `REQ_` (anti-*replay*); `instrumentType` wajib, `ETS_ALLOWANCE` hanya untuk Org1MSP, dan ringkasan pasar terpisah. Waktu dan identitas berasal dari `getTxTimestamp()` dan `clientIdentity` tanpa `Date.now()`, `Math.random()`, atau I/O eksternal agar deterministik.

Gambar 2(b) merangkum sekuens: `requestIssuance` mengunci `registryId` dan memancarkan `ValidationRequested`; Oracle memvalidasi ke Registry lalu memanggil `fulfillIssuance` atau `rejectIssuance`; kontrak memeriksa status, *expiry*, dan kecocokan *payload* sebelum mencetak token `ISSUED`. Dua permintaan paralel pada `registryId` yang sama hanya meloloskan satu *commit*; yang lain gagal `MVCC_READ_CONFLICT`.

![Gambar 2](figures/gambar2-fsm-sequence.png)

**Gambar 2.** (a) FSM aset kredit dengan `RETIRED`/`REJECTED` terminal. (b) Sekuens tokenisasi *request–callback*: validasi Oracle, *retry*/*fail-closed*, anti-*replay*, dan MVCC pada permintaan konkuren.

## C. Desain Integrasi Oracle, Spesifikasi API, dan Mitigasi Replay

*Chaincode* tidak boleh memanggil HTTP karena hasilnya nondeterministik antar-*peer*. CarbonLedger memakai pola *asynchronous event-driven request–callback*: kontrak memancarkan `ValidationRequested`, Oracle menangkapnya via `@hyperledger/fabric-gateway`, mengambil data Registry, dan mengirim *callback* dengan identitas terotorisasi. Pola ini merespons *oracle problem* [5]: kontrak hanya mempercayai atestasi dengan cakupan, pengikatan konteks, dan masa berlaku jelas, sekaligus memisahkan ketersediaan Registry dari konsensus.

Endpoint `GET /api/v1/registry/certificates/:registryId` mengembalikan `200 OK` berisi `registryId`, `projectName`, `instrumentType`, `quantity`, `vintageYear`, `registryStatus`, `eligibleForTokenization`, dan `verifiedAt`. Respons `404` berarti tidak ditemukan; `503`, *timeout*, atau *payload* yang melanggar skema dianggap gagal. Oracle memvalidasi skema, mencocokkan `registryId`, memastikan `VERIFIED_ACTIVE` dan `eligibleForTokenization = true`, serta jenis instrumen dan kuantitas; satu pemeriksaan gagal berarti tidak ada token dicetak.

*Retry* memakai *timeout* 2,5 detik dan maksimum tiga percobaan dengan *exponential backoff* 250 ms × 2^(n−1) untuk kesalahan jaringan/5xx (4xx tidak diulang). Setelah habis, Oracle memanggil `rejectIssuance`, menandai permintaan `REJECTED`, dan menghapus *lock* agar permintaan baru dapat diajukan—*fail-closed* tanpa token tak terverifikasi.

Anti-*replay* berlapis: himpunan `requestId` di Oracle adalah penyaring pertama, tetapi pengikatnya adalah *state* on-chain—status `PENDING` → `CONSUMED` dalam transaksi yang sama dengan pencetakan token, `expiresAt`, `attestationExpiryIso`, serta pemeriksaan kecocokan `registryId`, `instrumentType`, dan `quantity`. Atestasi lama ditolak dengan `ORACLE_REPLAY_DETECTED` atau `ORACLE_RESPONSE_EXPIRED`.

## D. Analisis Keamanan dan Pemetaan OWASP Smart Contract Top 10

Tabel II memetakan risiko yang relevan terhadap OWASP Smart Contract Top 10 [7]. Kontrol berlapis: UI hanya menampilkan status, *gateway* memetakan identitas, dan keputusan akhir di *chaincode*. SC04 (*flash loan*), SC08 (*reentrancy*), dan SC10 (*proxy/upgradeability*) tidak relevan karena *chaincode* Fabric statis tanpa pemanggilan kontrak eksternal; SC09 (*integer overflow/underflow*) berisiko rendah pada rentang kuantitas prototipe, tetapi batas `Number.MAX_SAFE_INTEGER` belum ditegakkan eksplisit. Risiko konkurensi MVCC dimasukkan sebagai baris tambahan. Kontrol tidak bergantung pada UI maupun *gateway*; sisa risiko utama adalah kompromi OracleMSP dan Registry.

**Tabel II.** Pemetaan risiko CarbonLedger HLF terhadap OWASP Smart Contract Top 10 dan mitigasinya.

| Kategori OWASP | Risiko pada CarbonLedger | Mitigasi |
| :--- | :--- | :--- |
| SC01 *Access Control* | Pemanggilan `fulfillIssuance`/`rejectIssuance` oleh non-Oracle; transfer atau *retire* token milik pihak lain | `assertAuthorizedOracle` (Org1/OracleMSP + atribut `role`); cek `ownerId` = pemanggil; ETS hanya Org1MSP |
| SC02 *Business Logic* | *Double minting*, *double retirement*, transfer pasca-*retire*, pencampuran ETS/Offset | FSM satu arah, `RETIRED` *absorbing*; `REGISTRY_LOCK` unik; `instrumentType` wajib dan ringkasan terpisah |
| SC03 *Price Oracle Manipulation* | *Replay* atestasi lama; *payload* Registry dimanipulasi untuk mencetak kredit palsu | Nonce `requestId` sekali pakai; `expiresAt` + TTL atestasi; pengikatan *payload*; *fail-closed* |
| SC05 *Lack of Input Validation* | `quantity ≤ 0`, `registryId` kosong, tipe instrumen atau *timestamp* tidak valid | Validasi tipe, rentang, dan format di awal setiap transaksi; validasi skema di Oracle |
| SC06 *Unchecked External Calls* | Registry *timeout*/5xx dianggap sukses; *payload* korup diterima | *Timeout* 2,5 s; *retry* 3× + *backoff*; validasi skema; `rejectIssuance` saat gagal |
| SC07 *Arithmetic Errors* | Pembulatan atau nilai non-integer pada kuantitas kredit | `parsePositiveInt` menolak non-integer dan nilai ≤ 0; kuantitas bilangan bulat tCO₂e |
| Fabric MVCC | Dua permintaan *mint*/*retire* identik pada blok yang sama | *Read-write set* `REGISTRY_LOCK`/`CREDIT`; satu transaksi *commit*, sisanya `MVCC_READ_CONFLICT` |

# VI. KESIMPULAN DAN PEKERJAAN MASA DEPAN

Makalah ini merancang CarbonLedger HLF, sistem perdagangan kredit karbon berbasis Hyperledger Fabric yang mengendalikan siklus hidup aset secara ketat dan memisahkan instrumen Offset dari ETS. Kontribusi perancangan meliputi arsitektur lima lapisan dengan batas kepercayaan eksplisit, *chaincode* dengan FSM satu arah dan kunci keunikan `registryId`, integrasi Oracle *event-driven* dengan *retry*, *fail-closed*, dan anti-*replay*, serta pemetaan kontrol keamanan terhadap OWASP Smart Contract Top 10. Evaluasi pada 100 sertifikat sintetis (70 Offset, 30 ETS) mencakup enam skenario fungsional (S1–S6) dan dua skenario keamanan/Oracle (S7–S8), masing-masing sepuluh pengulangan. Sistem menolak 10/10 percobaan *double minting*, *double retirement*, transfer pasca-*retirement*, transfer tidak sah, dan *replay* Oracle; pada 10/10 pengulangan permintaan konkuren hanya satu transaksi *commit* dan yang lain gagal `MVCC_READ_CONFLICT`; serta tetap menerbitkan 10/10 token pada penerbitan sah dengan latensi rata-rata 3,33 ms. Neraca suplai terjaga pada 100 token, sedangkan kontrak *baseline* menghasilkan 120 token dan 10 klaim *retirement* ganda. Saat Registry terganggu, sistem melakukan *retry* tiga kali lalu menolak penerbitan sehingga tidak ada token palsu tercetak. RQ1 terjawab melalui kunci keunikan, FSM, dan atestasi Oracle; RQ2 melalui deteksi MVCC dan *fail-closed* yang menjaga konsistensi *state* di bawah konkurensi dan gangguan layanan.

Pekerjaan masa depan diarahkan pada pengurangan asumsi kepercayaan dan perluasan validitas eksternal. Integrasi dengan Registry nasional nyata (mis. SRN PPI atau IDXCarbon) memerlukan skema identitas global agar keunikan `registryId` terjaga lintas ekosistem. Ketergantungan pada satu Oracle dapat dikurangi via kuorum *multi-oracle* atau atestasi bertanda tangan Registry, sedangkan *Private Data Collection* dapat melindungi harga komersial tanpa menyembunyikan status *retirement* publik. Pemisahan kustodi kunci dari *gateway*, rotasi kunci, dan HSM diperlukan sebelum penggunaan pada data nyata; verifikasi formal invarian FSM serta uji beban pada Fabric multi-*node* dengan *orderer* BFT menjadi langkah berikutnya.

---

*Catatan untuk tim (bukan bagian paper):* Listing 1 (respons JSON Registry dan argumen `fulfillIssuance`) sengaja tidak dimasukkan ke draf utama agar anggaran halaman terjaga; versi siap-tempel tersedia di `listing1-optional.tex` dan menambah sekitar 0,3 halaman bila dipasang di Bagian III.C.
