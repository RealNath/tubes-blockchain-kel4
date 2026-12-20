# Architecture

CarbonLedger HLF terdiri atas empat komponen:

```text
Vue Dashboard -> Backend REST Gateway -> Authorized Oracle -> Carbon Registry
                                       \-> Hyperledger Fabric Chaincode
```

- **Frontend** menampilkan wallet, katalog Registry, credit lifecycle, dan lab keamanan.
- **Backend** memetakan wallet ke identitas X.509 dan mengirim transaksi ke Fabric.
- **Oracle** memvalidasi respons Registry secara *fail-closed*, melakukan retry terbatas,
  lalu mengirim callback `fulfillIssuance` atau `rejectIssuance`.
- **Smart contract** menjaga uniqueness `registryId`, ownership, FSM lifecycle, replay
  protection, dan conflict detection melalui Fabric MVCC.

## Modes

- `FABRIC_ENABLED=false`: backend memakai `FabricMvccLedgerSimulator` deterministik.
- `FABRIC_ENABLED=true`: backend dan Oracle terhubung ke jaringan Hyperledger Fabric.
- Registry memakai PostgreSQL bila `DATABASE_URL` valid; bila tidak, memakai seed
  in-memory deterministik.

## Trust boundaries

- UI dan header wallet tidak menggantikan keputusan chaincode.
- Chaincode memeriksa identity, owner, state, request binding, dan uniqueness.
- Kebenaran sertifikat bergantung pada Registry dan kunci Oracle.
- Evaluasi `npm run evaluate` adalah harness simulator lokal, bukan benchmark Fabric live.
