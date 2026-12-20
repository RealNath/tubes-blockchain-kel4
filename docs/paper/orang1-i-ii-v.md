# Pendahuluan, Pekerjaan Terkait, Diskusi, dan Referensi
---

## I. PENDAHULUAN

Pasar karbon memiliki dua instrumen yang berbeda secara akuntansi. *Emissions Trading System* (ETS) memperdagangkan ETS Allowance, yaitu hak emisi yang dialokasikan pemerintah dalam suatu batas emisi (*cap*) [1], [6]. Carbon Offset Credit berasal dari proyek penurunan atau penyerapan emisi dan diperdagangkan terutama di pasar sukarela (*Voluntary Carbon Market*, VCM) [2], [3]. Allowance merepresentasikan hak untuk menghasilkan emisi, sedangkan offset merepresentasikan klaim pengurangan emisi di luar batas tersebut. Keduanya tidak dapat dipertukarkan secara akuntansi; pencampurannya dapat menggandakan klaim emisi dan menyesatkan pelaporan keberlanjutan.

Siklus kredit karbon meliputi sertifikasi oleh *Carbon Registry*, penerbitan token (*minting*), transfer kepemilikan, dan penebusan (*retirement*). Transisi dari registry *off-chain* ke ledger *on-chain* membuka tiga celah. Pertama, penerbitan dapat terjadi tanpa validasi registry, satu sertifikat dapat dicetak menjadi beberapa token (*double minting*)—termasuk saat permintaan dikirim bersamaan (*race condition*)—dan respons Oracle lama dapat dikirim ulang (*oracle replay*) [5]. Kedua, pencampuran ETS Allowance dengan Carbon Offset Credit dan transfer oleh pihak tidak berhak merusak integritas neraca karbon. Ketiga, token yang telah di-*retire* dapat diklaim kembali (*double retirement*) atau dipindahtangankan apabila status `RETIRED` tidak dikunci permanen. Kontrak yang hanya melacak kepemilikan tidak memiliki kunci keunikan `registryId`, nonce anti-*replay*, maupun *state machine* satu arah untuk menutup ketiga celah tersebut.

Basis data terpusat sulit diaudit lintas organisasi karena bergantung pada operator tunggal, sedangkan blockchain publik menimbulkan kekhawatiran privasi, biaya, dan regulasi. Hyperledger Fabric menawarkan kompromi melalui jaringan *permissioned* dengan identitas MSP/PKI, finalitas deterministik, dan deteksi konflik MVCC [4]. Literatur telah mengkaji perdagangan kuota emisi [1], [6] serta tokenisasi kredit karbon dan integrasi IoT [2], [3]. Namun, evaluasi empiris terhadap pencetakan ganda konkuren, replay respons Oracle, dan pemisahan instrumen ETS versus Offset dalam satu ledger yang dibandingkan dengan kontrak *baseline* masih terbatas.

Penelitian ini merumuskan dua pertanyaan penelitian. RQ1: *Apakah kunci keunikan `registryID`, atestasi Oracle ber-nonce, dan FSM satu arah (`ISSUED`–`OWNED`–`RETIRED`) pada chaincode Hyperledger Fabric mampu mencegah double minting, double retirement, dan penyalahgunaan siklus hidup dibanding kontrak baseline berbasis kepemilikan?* RQ2: *Bagaimana konsistensi state dan latensi sistem saat menghadapi permintaan konkuren (race condition) serta gangguan layanan registry (fail-closed)?* Kontribusi penelitian ini adalah: (a) arsitektur lima lapisan dengan Authorized Oracle, batas kepercayaan eksplisit, dan pemisahan ETS Allowance dari Carbon Offset Credit; (b) dApp *end-to-end* dengan kunci keunikan `registryId`, FSM satu arah, kebijakan *fail-closed*, dan anti-*replay*; serta (c) evaluasi komparatif terhadap kontrak *baseline* menggunakan 100 kredit sintetis pada delapan skenario, masing-masing sepuluh pengulangan.

---

## II. PEKERJAAN TERKAIT

Richardson dan Xu [1] mengkaji desain perdagangan karbon di atas blockchain, termasuk representasi kuota emisi sebagai token yang dapat dipindahtangankan. Khaqqi *et al.* [6] mengusulkan aplikasi perdagangan emisi berbasis blockchain dengan sistem reputasi penjual dan pembeli untuk meningkatkan kepercayaan pasar. Keduanya menunjukkan bahwa ledger terdistribusi dapat meningkatkan transparansi dan otomasi perdagangan kuota kepatuhan. Namun, fokus kedua karya tersebut adalah alokasi dan pertukaran allowance; integrasi sertifikat offset dari registry eksternal, penguncian keunikan identitas registry, dan perlindungan terhadap replay Oracle tidak menjadi fokus utama.

Pada jalur tokenisasi, Boumaiza dan Maher [2] menggabungkan blockchain dengan IoT sehingga data pengukuran menjadi dasar penerbitan kredit karbon. Sorensen [3] membahas tokenisasi kredit karbon dan jembatan (*bridge*) antara registry tradisional dan token digital, termasuk risiko *double counting* pada fase *retirement*. Caldarelli [5] menguraikan *oracle problem*: kontrak on-chain tidak dapat mengamati dunia nyata, sehingga kebenaran data eksternal bergantung pada mekanisme atestasi dan batas kepercayaan yang dirancang eksplisit. Hyperledger Fabric [4] menyediakan fondasi *permissioned* dengan identitas PKI, eksekusi *execute–order–validate*, dan deteksi konflik MVCC. Meskipun demikian, karya-karya tersebut belum melaporkan evaluasi adversarial berulang yang mencakup pencetakan ganda konkuren, replay atestasi Oracle, pemisahan ETS/Offset, dan perbandingan langsung dengan kontrak *ownership-only*.

Tabel I merangkum posisi penelitian ini. Perbedaan utama terletak pada kombinasi kunci keunikan `registryId`, atestasi Oracle dengan nonce dan masa berlaku, FSM satu arah, dan pemisahan instrumen dalam satu sistem yang dievaluasi secara empiris. Kontrak *baseline* sengaja hanya menyimpan kepemilikan sebagai pembanding untuk menunjukkan bahwa fitur-fitur tersebut merupakan kontrol yang menentukan integritas suplai kredit.

Tabel I. Perbandingan penelitian terkait dengan sistem usulan.

| **Aspek Pembanding** | **Richardson & Xu [1]** | **Boumaiza & Maher [2]** | **Sorensen [3]** | **Baseline Contract** | **Sistem Usulan** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Fokus Instrumen | ETS Allowance | Carbon Credit + IoT | VCM Offset Token | Token Generik | Offset & ETS (Terpisah) |
| Validasi Registry via Oracle | Tidak | Sensor IoT | Konseptual Bridge | Tidak | Ya (Authorized Oracle, Fail-Closed) |
| Kunci Keunikan `registryID` | N/A | Parsial | Konseptual | Tidak | Ya (On-Chain Index Lock) |
| Proteksi Oracle Replay | Tidak | Tidak | Tidak | Tidak | Ya (`requestId` + Expiry + Nonce Lock) |
| State `ISSUED`–`OWNED`–`RETIRED` | Kuota/Saldo | Transfer Dasar | Ya (Konseptual) | Hanya Ownership | Ya (FSM Kaku + MVCC) |
| Evaluasi Adversarial 10× | Tidak Dilaporkan | Tidak Dilaporkan | Tidak Dilaporkan | Ya (Baseline) | Ya (S1–S8) |

---

## V. DISKUSI

### A. Jawaban RQ1: Integritas Siklus Hidup dan Pencegahan Duplikasi

Hasil evaluasi menunjukkan bahwa kombinasi kunci keunikan, FSM, dan atestasi Oracle menutup celah yang tidak dijaga oleh kontrak *baseline*. Pada S2, S4, S5, dan S7, sistem menolak 10/10 percobaan *double minting*, *double retirement*, transfer pasca-*retirement*, dan *replay* Oracle. S1 berhasil 10/10 dengan token berstatus `ISSUED`, sedangkan S3 menolak 10/10 transfer oleh bukan pemilik. S3 adalah satu-satunya skenario yang juga ditolak kontrak *baseline*, karena kontrak tersebut tetap menyimpan kepemilikan sederhana. Neraca suplai sistem usulan tetap 100 token (60 Offset aktif, 10 Offset *retired*, 30 ETS aktif), sementara kontrak *baseline* mencetak 120 token dan mencatat 10 klaim *retirement* ganda.

Kontrol tersebut bersifat komplementer: kunci `registryId` mencegah dua token dari satu sertifikat, FSM membuat `RETIRED` menjadi keadaan terminal, dan atestasi Oracle memastikan token hanya terbit setelah registry menyatakan sertifikat valid. Tanpa salah satu kontrol, celah tetap terbuka—FSM saja tidak mencegah dua token berbeda dari `registryId` yang sama, dan kunci saja tidak mencegah *replay* atestasi lama. Pemisahan `instrumentType` serta pembatasan `ETS_ALLOWANCE` hanya untuk Org1MSP melengkapi kontrol agar Offset dan ETS tidak tercampur.

### B. Jawaban RQ2: Konsistensi State, Konkurensi, dan Kegagalan Registry

Pada permintaan konkuren (S6), dua transaksi membaca versi `REGISTRY_LOCK` yang sama; hanya satu yang berhasil *commit*, sedangkan yang lain ditolak dengan `MVCC_READ_CONFLICT` pada 10/10 pengulangan. Konsistensi karena itu tidak bergantung pada asumsi urutan kedatangan, melainkan pada validasi *read-write set* Fabric. Ketika registry eksternal terganggu (S8), Oracle melakukan *retry* tiga kali lalu memanggil `rejectIssuance`; tidak ada token yang tercetak pada 10/10 pengulangan. Dengan demikian, *fail-closed* menjaga neraca suplai tetap konsisten meskipun layanan eksternal tidak tersedia. Latensi penerbitan sah S1 tercatat rata-rata 3,33 ms, tetapi angka ini berasal dari *harness* simulator MVCC *in-process* dan registry HTTP lokal, bukan jaringan Fabric multi-*node*; angka tersebut tidak dapat ditafsirkan sebagai *benchmark* produksi.

### C. Keterbatasan dan Asumsi Kepercayaan

Pertama, prototipe menempatkan *gateway* sebagai pemegang kunci dan memetakan header `x-wallet-id` ke identitas X.509; produksi menuntut kustodi kunci di *wallet* pengguna atau HSM. Kedua, layanan Oracle masih berupa *trusted relayer* tunggal: kompromi kunci `OracleMSP` dapat menghasilkan atestasi palsu, sehingga diperlukan kuorum *multi-oracle* atau tanda tangan langsung dari registry. Ketiga, kebenaran klaim karbon bergantung pada registry asal; registry palsu, kolusi, atau skema identitas berbeda antar-registry dapat membuka duplikasi lintas ekosistem, terlebih karena `registryId` peka huruf besar-kecil. Keempat, orderer Raft bersifat *crash-fault tolerant*, bukan *Byzantine-fault tolerant*, sehingga kompromi orderer berada di luar model keamanan. Kelima, batas `Number.MAX_SAFE_INTEGER` belum ditegakkan eksplisit pada validasi kuantitas (SC09), meskipun rentang kuantitas prototipe masih kecil. Keenam, evaluasi memakai simulator dan registry lokal dengan 100 sertifikat sintetis; pengujian pada Fabric multi-*node* dengan beban nyata masih diperlukan. Terakhir, kepemilikan token ditetapkan dari pemohon dan `newOwnerId` belum divalidasi terhadap identitas yang benar-benar ada; produksi memerlukan atestasi penerima manfaat dari registry dan mekanisme *claim/accept*.

---

## REFERENSI

[1] A. Richardson and J. Xu, "Carbon trading with blockchain," in *Mathematical Research for Blockchain Economy (MARBLE 2020)*, P. Pardalos, I. Kotsireas, Y. Guo, and W. Knottenbelt, Eds. Cham, Switzerland: Springer, 2020, pp. 105–124, doi: 10.1007/978-3-030-53356-4_7.

[2] A. Boumaiza and K. Maher, "Harnessing blockchain and IoT for carbon credit exchange to achieve pollution reduction goals," *Energies*, vol. 17, no. 19, Art. no. 4811, Sep. 2024, doi: 10.3390/en17194811.

[3] D. Sorensen, "Tokenized carbon credits," *Ledger*, vol. 8, pp. 76–91, Oct. 2023, doi: 10.5195/ledger.2023.294.

[4] E. Androulaki *et al.*, "Hyperledger Fabric: A distributed operating system for permissioned blockchains," in *Proc. 13th EuroSys Conf. (EuroSys '18)*, Porto, Portugal, Apr. 2018, Art. no. 30, pp. 1–15, doi: 10.1145/3190508.3190538.

[5] G. Caldarelli, "Understanding the blockchain oracle problem: A call for action," *Information*, vol. 11, no. 11, Art. no. 509, Oct. 2020, doi: 10.3390/info11110509.

[6] K. N. Khaqqi, J. J. Sikorski, K. Hadinoto, and M. Kraft, "Incorporating seller/buyer reputation-based system in blockchain-enabled emission trading application," *Applied Energy*, vol. 209, pp. 8–19, Jan. 2018, doi: 10.1016/j.apenergy.2017.10.070.

[7] OWASP Foundation, "OWASP Smart Contract Top 10," 2026. [Online]. Available: https://owasp.org/www-project-smart-contract-top-10/. [Accessed: Dec. 20, 2026].
