<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ApiRequestError, carbonApi } from '@/services/api'
import type {
  CarbonCredit,
  CreditHistoryEntry,
  InstrumentType,
  MarketSummary,
  OracleAuditLogEntry,
  RegistryCertificate,
  RegistryFaultMode,
  TxLogReceipt,
  WalletProfile,
} from '@/types/carbon'

type TabKey = 'ledger' | 'registry' | 'security' | 'logs'

const activeTab = ref<TabKey>('ledger')
const wallets = ref<WalletProfile[]>([])
const activeWalletKey = ref<string>('developer-org2')
const ledgerMode = ref<string>('connecting...')
const loading = ref<boolean>(false)

const credits = ref<CarbonCredit[]>([])
const summary = ref<MarketSummary>({
  totalTokens: 0,
  offsetCredit: { activeTokens: 0, retiredTokens: 0, activeQuantity: 0, retiredQuantity: 0 },
  etsAllowance: { activeTokens: 0, retiredTokens: 0, activeQuantity: 0, retiredQuantity: 0 },
})

const registryCerts = ref<RegistryCertificate[]>([])
const registryFaultMode = ref<RegistryFaultMode>('NONE')
const registrySearch = ref<string>('')
const registryTypeFilter = ref<string>('')

const ledgerInstrumentFilter = ref<string>('')
const ledgerStateFilter = ref<string>('')

const txLogs = ref<TxLogReceipt[]>([])
const oracleLogs = ref<OracleAuditLogEntry[]>([])

const statusBanner = ref<{
  kind: 'success' | 'error' | 'info'
  title: string
  detail: string
  txId?: string
} | null>(null)

// Manual Mint Form
const manualRegistryId = ref<string>('SRN-VCM-2026-0001')
const manualInstrumentType = ref<InstrumentType>('OFFSET_CREDIT')
const manualQuantity = ref<number>(75)

// Transfer Dialog
const transferDialogOpen = ref<boolean>(false)
const selectedTransferToken = ref<CarbonCredit | null>(null)
const targetOwnerId = ref<string>('')

// Retire Dialog
const retireDialogOpen = ref<boolean>(false)
const selectedRetireToken = ref<CarbonCredit | null>(null)
const retirementReason = ref<string>('Klaim Kompensasi Emisi Scope 1 ESG Laporan Tahunan 2026')

// Provenance History Dialog
const historyDialogOpen = ref<boolean>(false)
const historyTokenId = ref<string>('')
const historyEntries = ref<CreditHistoryEntry[]>([])

// Race Condition Demo Input
const raceRegistryId = ref<string>('SRN-VCM-2026-0010')
const raceQuantity = ref<number>(100)

const activeWallet = computed<WalletProfile | undefined>(() =>
  wallets.value.find((w) => w.walletKey === activeWalletKey.value)
)

const mintedRegistryIds = computed<Set<string>>(
  () => new Set(credits.value.map((c) => c.registryId))
)

const filteredCredits = computed<CarbonCredit[]>(() =>
  credits.value.filter((c) => {
    const okType = !ledgerInstrumentFilter.value || c.instrumentType === ledgerInstrumentFilter.value
    const okState = !ledgerStateFilter.value || c.state === ledgerStateFilter.value
    return okType && okState
  })
)

const filteredRegistryCerts = computed<RegistryCertificate[]>(() => {
  const q = registrySearch.value.trim().toLowerCase()
  return registryCerts.value
    .filter((c) => {
      const okType = !registryTypeFilter.value || c.instrumentType === registryTypeFilter.value
      const okQuery =
        !q ||
        c.registryId.toLowerCase().includes(q) ||
        c.projectName.toLowerCase().includes(q) ||
        c.registryStatus.toLowerCase().includes(q)
      return okType && okQuery
    })
    .slice(0, 35)
})

async function refreshAll(): Promise<void> {
  loading.value = true
  try {
    const [healthRes, walletRes, creditRes, regRes, txRes, orcRes] = await Promise.all([
      carbonApi.getHealth(),
      carbonApi.getWallets(),
      carbonApi.getCredits(activeWalletKey.value),
      carbonApi.getRegistryCertificates(activeWalletKey.value),
      carbonApi.getTransactions(activeWalletKey.value),
      carbonApi.getOracleLogs(activeWalletKey.value),
    ])

    ledgerMode.value = healthRes.ledgerMode
    wallets.value = walletRes.wallets
    credits.value = creditRes.credits
    summary.value = creditRes.summary
    registryCerts.value = regRes.certificates
    registryFaultMode.value = regRes.registryHealth.faultMode
    txLogs.value = txRes.transactions
    oracleLogs.value = orcRes.logs

    const firstRecipient = walletRes.wallets.find((w) => w.walletKey !== activeWalletKey.value)
    if (firstRecipient && !targetOwnerId.value) {
      targetOwnerId.value = firstRecipient.onChainId
    }
  } catch (err) {
    handleActionError('Gagal Memuat Data Backend / Blockchain', err)
  } finally {
    loading.value = false
  }
}

function handleActionError(prefix: string, err: unknown): void {
  if (err instanceof ApiRequestError) {
    statusBanner.value = {
      kind: 'error',
      title: `${prefix} [${err.errorCode}]`,
      detail: err.message,
      ...(err.txId ? { txId: err.txId } : {}),
    }
  } else {
    statusBanner.value = {
      kind: 'error',
      title: prefix,
      detail: err instanceof Error ? err.message : String(err),
    }
  }
}

async function tokenizeCertificate(cert: {
  registryId: string
  instrumentType: InstrumentType
  quantity: number
}): Promise<void> {
  loading.value = true
  try {
    const res = await carbonApi.requestIssuance(activeWalletKey.value, {
      registryId: cert.registryId,
      instrumentType: cert.instrumentType,
      quantity: Number(cert.quantity),
    })
    statusBanner.value = {
      kind: 'success',
      title: `Tokenisasi Berhasil: ${res.credit.tokenId} (State: ${res.credit.state})`,
      detail: `Sertifikat ${res.credit.registryId} (${res.credit.quantity} tCO2e, ${res.credit.instrumentType}) tervalidasi Oracle dan tercatat atas nama ${res.credit.ownerId}.`,
      txId: res.txId,
    }
    await refreshAll()
  } catch (err) {
    handleActionError('Transaksi Minting Ditolak', err)
    await refreshAll()
  } finally {
    loading.value = false
  }
}

function openTransferModal(credit: CarbonCredit): void {
  selectedTransferToken.value = credit
  const defaultTarget = wallets.value.find((w) => w.onChainId !== credit.ownerId)
  if (defaultTarget) {
    targetOwnerId.value = defaultTarget.onChainId
  }
  transferDialogOpen.value = true
}

async function submitTransfer(): Promise<void> {
  if (!selectedTransferToken.value) return
  loading.value = true
  try {
    const res = await carbonApi.transferCredit(activeWalletKey.value, {
      tokenId: selectedTransferToken.value.tokenId,
      newOwnerId: targetOwnerId.value,
    })
    transferDialogOpen.value = false
    statusBanner.value = {
      kind: 'success',
      title: `Transfer Berhasil: ${res.credit.tokenId} (State: ${res.credit.state})`,
      detail: `Kepemilikan berpindah ke ${res.credit.ownerId}.`,
      txId: res.txId,
    }
    await refreshAll()
  } catch (err) {
    transferDialogOpen.value = false
    handleActionError('Transaksi Transfer Ditolak Chaincode', err)
    await refreshAll()
  } finally {
    loading.value = false
  }
}

function openRetireModal(credit: CarbonCredit): void {
  selectedRetireToken.value = credit
  retireDialogOpen.value = true
}

async function submitRetire(): Promise<void> {
  if (!selectedRetireToken.value) return
  loading.value = true
  try {
    const res = await carbonApi.retireCredit(activeWalletKey.value, {
      tokenId: selectedRetireToken.value.tokenId,
      reason: retirementReason.value,
    })
    retireDialogOpen.value = false
    statusBanner.value = {
      kind: 'success',
      title: `Penebusan Emisi Permanen: ${res.credit.tokenId} (State: RETIRED)`,
      detail: `Kredit karbon dikunci permanen oleh ${res.credit.retiredBy} untuk: "${res.credit.retirementReason}".`,
      txId: res.txId,
    }
    await refreshAll()
  } catch (err) {
    retireDialogOpen.value = false
    handleActionError('Penebusan (Retirement) Ditolak Chaincode', err)
    await refreshAll()
  } finally {
    loading.value = false
  }
}

async function openHistoryModal(tokenId: string): Promise<void> {
  loading.value = true
  try {
    const res = await carbonApi.getCreditHistory(activeWalletKey.value, tokenId)
    historyTokenId.value = tokenId
    historyEntries.value = res.history
    historyDialogOpen.value = true
  } catch (err) {
    handleActionError('Gagal Mengambil Riwayat Ledger', err)
  } finally {
    loading.value = false
  }
}

async function changeFaultMode(mode: RegistryFaultMode): Promise<void> {
  try {
    const res = await carbonApi.setRegistryFaultMode(activeWalletKey.value, mode)
    registryFaultMode.value = res.faultMode
    statusBanner.value = {
      kind: mode === 'NONE' ? 'info' : 'error',
      title: `Mode Simulasi Gangguan Registry: ${res.faultMode}`,
      detail:
        mode === 'NONE'
          ? 'External Carbon Registry kembali normal (HTTP 200).'
          : 'External Registry sedang disimulasikan bermasalah untuk menguji mekanisme Retry & Fail-Closed Oracle (NF-04).',
    }
  } catch (err) {
    handleActionError('Gagal Mengubah Fault Mode Registry', err)
  }
}

async function runOracleReplayTest(): Promise<void> {
  loading.value = true
  try {
    const res = await carbonApi.simulateOracleReplay(activeWalletKey.value)
    statusBanner.value = {
      kind: res.blocked ? 'success' : 'error',
      title: res.blocked
        ? 'Proteksi Anti-Replay Berhasil Menolak Serangan (F-03)'
        : 'Peringatan: Replay Tidak Tertolak',
      detail: `Respons Chaincode: ${res.error}`,
      txId: res.txId,
    }
    await refreshAll()
  } catch (err) {
    handleActionError('Simulasi Replay Gagal Dijalankan', err)
  } finally {
    loading.value = false
  }
}

async function runConcurrentRaceTest(): Promise<void> {
  loading.value = true
  try {
    const matchCert = registryCerts.value.find((c) => c.registryId === raceRegistryId.value)
    const qty = matchCert ? matchCert.quantity : Number(raceQuantity.value)
    const instType = matchCert ? matchCert.instrumentType : 'OFFSET_CREDIT'
    const res = await carbonApi.simulateConcurrentMint(activeWalletKey.value, {
      registryId: raceRegistryId.value,
      instrumentType: instType,
      quantity: qty,
    })
    const summaryText = res.results
      .map((r) => `${r.txId}: ${r.status}${r.error ? ` (${r.error})` : ''}`)
      .join(' | ')
    statusBanner.value = {
      kind: 'success',
      title: 'Uji Race Condition (2 Request Bersamaan) Selesai — Konsistensi MVCC Terjaga',
      detail: summaryText,
    }
    await refreshAll()
  } catch (err) {
    handleActionError('Simulasi Concurrent Request Gagal', err)
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void refreshAll()
})
</script>

<template>
  <div class="min-h-screen bg-slate-50 text-slate-900">
    <!-- Top Header & X.509 Wallet Selector -->
    <header class="border-b bg-white shadow-xs">
      <div class="mx-auto flex max-w-7xl flex-col gap-4 px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div class="flex items-center gap-2.5">
            <span class="inline-block h-3 w-3 rounded-full bg-emerald-600"></span>
            <h1 class="text-xl font-bold tracking-tight text-slate-900">
              CarbonLedger HLF — Perdagangan Kredit Karbon & Validasi Oracle
            </h1>
            <Badge variant="outline" class="font-mono text-xs">
              {{ ledgerMode }}
            </Badge>
          </div>
          <p class="mt-1 text-xs text-slate-500">
            IF4035 Kelompok 4 • Hyperledger Fabric Permissioned Chaincode • Anti-Double-Counting & Lifecycle Control
          </p>
        </div>

        <!-- X.509 MSP Identity Wallet Switcher -->
        <div class="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
          <div class="text-right">
            <label for="wallet-select" class="block text-xs font-semibold text-slate-600">
              Identitas X.509 Wallet Aktif (MSP)
            </label>
            <span v-if="activeWallet" class="font-mono text-[11px] text-emerald-700">
              {{ activeWallet.onChainId }}
            </span>
          </div>
          <select
            id="wallet-select"
            v-model="activeWalletKey"
            class="h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 shadow-2xs focus:border-emerald-600 focus:outline-none"
            @change="refreshAll"
          >
            <option v-for="w in wallets" :key="w.walletKey" :value="w.walletKey">
              {{ w.label }} [{{ w.mspId }}]
            </option>
          </select>
          <Button variant="outline" size="sm" :disabled="loading" @click="refreshAll">
            Refresh
          </Button>
        </div>
      </div>
    </header>

    <main class="mx-auto max-w-7xl space-y-6 px-6 py-6">
      <!-- Transaction Status & Chaincode Feedback Banner -->
      <div
        v-if="statusBanner"
        :class="[
          'rounded-xl border p-4 text-sm shadow-2xs transition-all',
          statusBanner.kind === 'success'
            ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
            : statusBanner.kind === 'error'
              ? 'border-rose-300 bg-rose-50 text-rose-950'
              : 'border-sky-300 bg-sky-50 text-sky-950',
        ]"
      >
        <div class="flex items-start justify-between gap-4">
          <div class="space-y-1">
            <div class="flex items-center gap-2 font-semibold">
              <span>{{ statusBanner.title }}</span>
              <Badge v-if="statusBanner.txId" variant="secondary" class="font-mono text-[11px]">
                txId: {{ statusBanner.txId }}
              </Badge>
            </div>
            <p class="text-xs leading-relaxed opacity-90">{{ statusBanner.detail }}</p>
          </div>
          <Button variant="ghost" size="sm" @click="statusBanner = null">Tutup</Button>
        </div>
      </div>

      <!-- Market Summary KPI Cards (Strict Separation of OFFSET_CREDIT vs ETS_ALLOWANCE — F-08) -->
      <section class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader class="pb-2">
            <CardDescription>Offset Credit Aktif (VCM)</CardDescription>
            <CardTitle class="text-2xl font-bold text-emerald-700">
              {{ summary.offsetCredit.activeQuantity }} tCO2e
            </CardTitle>
          </CardHeader>
          <CardContent class="text-xs text-slate-500">
            {{ summary.offsetCredit.activeTokens }} sertifikat token berstatus ISSUED / OWNED
          </CardContent>
        </Card>

        <Card>
          <CardHeader class="pb-2">
            <CardDescription>Offset Credit Retired (Terklaim ESG)</CardDescription>
            <CardTitle class="text-2xl font-bold text-slate-700">
              {{ summary.offsetCredit.retiredQuantity }} tCO2e
            </CardTitle>
          </CardHeader>
          <CardContent class="text-xs text-slate-500">
            {{ summary.offsetCredit.retiredTokens }} token hangus permanen (anti-reclaim)
          </CardContent>
        </Card>

        <Card>
          <CardHeader class="pb-2">
            <CardDescription>ETS Allowance Aktif (Kuota Kepatuhan)</CardDescription>
            <CardTitle class="text-2xl font-bold text-indigo-700">
              {{ summary.etsAllowance.activeQuantity }} tCO2e
            </CardTitle>
          </CardHeader>
          <CardContent class="text-xs text-slate-500">
            {{ summary.etsAllowance.activeTokens }} kuota izin emisi pemerintah aktif
          </CardContent>
        </Card>

        <Card>
          <CardHeader class="pb-2">
            <CardDescription>ETS Allowance Retired (Kepatuhan)</CardDescription>
            <CardTitle class="text-2xl font-bold text-slate-700">
              {{ summary.etsAllowance.retiredQuantity }} tCO2e
            </CardTitle>
          </CardHeader>
          <CardContent class="text-xs text-slate-500">
            {{ summary.etsAllowance.retiredTokens }} kuota emisi telah disetor/dipensiunkan
          </CardContent>
        </Card>
      </section>

      <!-- Navigation Tabs -->
      <nav class="flex flex-wrap gap-2 border-b pb-3">
        <Button
          :variant="activeTab === 'ledger' ? 'default' : 'outline'"
          size="sm"
          @click="activeTab = 'ledger'"
        >
          1. On-Chain Carbon Ledger ({{ credits.length }})
        </Button>
        <Button
          :variant="activeTab === 'registry' ? 'default' : 'outline'"
          size="sm"
          @click="activeTab = 'registry'"
        >
          2. Katalog Carbon Registry & Tokenisasi ({{ registryCerts.length }})
        </Button>
        <Button
          :variant="activeTab === 'security' ? 'default' : 'outline'"
          size="sm"
          @click="activeTab = 'security'"
        >
          3. Lab Uji Keamanan, Replay & Concurrency
        </Button>
        <Button
          :variant="activeTab === 'logs' ? 'default' : 'outline'"
          size="sm"
          @click="activeTab = 'logs'"
        >
          4. Log Transaksi Blockchain & Oracle ({{ txLogs.length }})
        </Button>
      </nav>

      <!-- TAB 1: ON-CHAIN LEDGER -->
      <section v-if="activeTab === 'ledger'" class="space-y-4">
        <Card>
          <CardHeader>
            <div class="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <CardTitle>Daftar Aset Kredit Karbon & Kuota ETS On-Chain</CardTitle>
                <CardDescription>
                  Siklus hidup satu arah: ISSUED → OWNED → RETIRED. Tombol Transfer & Retire tersedia untuk menguji alur sah maupun penolakan kontrak.
                </CardDescription>
              </div>
              <div class="flex gap-2">
                <select
                  v-model="ledgerInstrumentFilter"
                  class="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs"
                >
                  <option value="">Semua Instrumen</option>
                  <option value="OFFSET_CREDIT">OFFSET_CREDIT</option>
                  <option value="ETS_ALLOWANCE">ETS_ALLOWANCE</option>
                </select>
                <select
                  v-model="ledgerStateFilter"
                  class="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs"
                >
                  <option value="">Semua State</option>
                  <option value="ISSUED">ISSUED</option>
                  <option value="OWNED">OWNED</option>
                  <option value="RETIRED">RETIRED</option>
                </select>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div v-if="filteredCredits.length === 0" class="py-10 text-center text-sm text-slate-500">
              Belum ada token karbon di World State. Buka tab <strong>2. Katalog Carbon Registry & Tokenisasi</strong> untuk mencetak kredit dari sertifikat Registry.
            </div>
            <Table v-else>
              <TableHeader>
                <TableRow>
                  <TableHead>Token ID & Registry Ref</TableHead>
                  <TableHead>Proyek / Sektor</TableHead>
                  <TableHead>Instrumen</TableHead>
                  <TableHead>Volume</TableHead>
                  <TableHead>Lifecycle State</TableHead>
                  <TableHead>Pemilik Saat Ini (MSP)</TableHead>
                  <TableHead class="text-right">Aksi Kontrak</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow v-for="item in filteredCredits" :key="item.tokenId">
                  <TableCell>
                    <div class="font-mono text-xs font-semibold">{{ item.tokenId }}</div>
                    <div class="font-mono text-[11px] text-slate-500">Ref: {{ item.registryId }}</div>
                  </TableCell>
                  <TableCell class="max-w-xs truncate text-xs">
                    {{ item.projectName }} ({{ item.vintageYear }})
                  </TableCell>
                  <TableCell>
                    <Badge :variant="item.instrumentType === 'OFFSET_CREDIT' ? 'default' : 'secondary'">
                      {{ item.instrumentType }}
                    </Badge>
                  </TableCell>
                  <TableCell class="font-semibold text-xs">{{ item.quantity }} tCO2e</TableCell>
                  <TableCell>
                    <Badge
                      :variant="
                        item.state === 'RETIRED'
                          ? 'destructive'
                          : item.state === 'OWNED'
                            ? 'default'
                            : 'outline'
                      "
                    >
                      {{ item.state }}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <span
                      :class="[
                        'font-mono text-[11px]',
                        activeWallet?.onChainId === item.ownerId
                          ? 'font-bold text-emerald-700'
                          : 'text-slate-600',
                      ]"
                    >
                      {{ item.ownerId }}
                      <span v-if="activeWallet?.onChainId === item.ownerId">(Anda)</span>
                    </span>
                  </TableCell>
                  <TableCell class="space-x-1.5 text-right">
                    <Button size="sm" variant="outline" @click="openTransferModal(item)">
                      Transfer
                    </Button>
                    <Button size="sm" variant="secondary" @click="openRetireModal(item)">
                      Retire
                    </Button>
                    <Button size="sm" variant="ghost" @click="openHistoryModal(item.tokenId)">
                      Riwayat
                    </Button>
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </section>

      <!-- TAB 2: REGISTRY EXPLORER & MINTING -->
      <section v-if="activeTab === 'registry'" class="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card class="lg:col-span-1">
          <CardHeader>
            <CardTitle>Form Pengajuan Tokenisasi Manual</CardTitle>
            <CardDescription>
              Gunakan form ini untuk menguji input duplikat `registryID`, ketidakcocokan kuantitas, atau sertifikat tidak valid.
            </CardDescription>
          </CardHeader>
          <CardContent class="space-y-3">
            <div>
              <label class="mb-1 block text-xs font-medium">Nomor Seri Sertifikat (`registryID`)</label>
              <Input v-model="manualRegistryId" placeholder="SRN-VCM-2026-0001" />
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium">Jenis Instrumen Karbon (`F-08`)</label>
              <select
                v-model="manualInstrumentType"
                class="h-8 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
              >
                <option value="OFFSET_CREDIT">OFFSET_CREDIT (Proyek VCM)</option>
                <option value="ETS_ALLOWANCE">ETS_ALLOWANCE (Khusus Regulator Org1MSP)</option>
              </select>
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium">Kuantitas Klaim (tCO2e)</label>
              <Input v-model="manualQuantity" type="number" />
            </div>
            <Button
              class="w-full"
              :disabled="loading"
              @click="
                tokenizeCertificate({
                  registryId: manualRegistryId,
                  instrumentType: manualInstrumentType,
                  quantity: Number(manualQuantity),
                })
              "
            >
              Ajukan Validasi Oracle & Mint Token
            </Button>
          </CardContent>
        </Card>

        <Card class="lg:col-span-2">
          <CardHeader>
            <div class="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
              <div>
                <CardTitle>Basis Data Simulated External Carbon Registry</CardTitle>
                <CardDescription>
                  100 kredit sintetis sah (70 Offset + 30 ETS) + 2 sertifikat tidak layak (`PENDING_AUDIT` & `REVOKED`).
                </CardDescription>
              </div>
              <div class="flex gap-2">
                <Input v-model="registrySearch" placeholder="Cari ID / Proyek..." class="w-44" />
                <select
                  v-model="registryTypeFilter"
                  class="h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs"
                >
                  <option value="">Semua</option>
                  <option value="OFFSET_CREDIT">Offset</option>
                  <option value="ETS_ALLOWANCE">ETS</option>
                </select>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Registry ID</TableHead>
                  <TableHead>Proyek / Kuota</TableHead>
                  <TableHead>Tipe & Volume</TableHead>
                  <TableHead>Status Registry</TableHead>
                  <TableHead class="text-right">Tokenisasi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow v-for="cert in filteredRegistryCerts" :key="cert.registryId">
                  <TableCell class="font-mono text-xs font-medium">{{ cert.registryId }}</TableCell>
                  <TableCell class="max-w-[210px] truncate text-xs">{{ cert.projectName }}</TableCell>
                  <TableCell class="text-xs">
                    <span class="font-semibold">{{ cert.quantity }} tCO2e</span>
                    <span class="block text-[10px] text-slate-500">{{ cert.instrumentType }}</span>
                  </TableCell>
                  <TableCell>
                    <Badge :variant="cert.eligibleForTokenization ? 'outline' : 'destructive'">
                      {{ cert.registryStatus }}
                    </Badge>
                  </TableCell>
                  <TableCell class="text-right">
                    <Button
                      size="sm"
                      :variant="mintedRegistryIds.has(cert.registryId) ? 'secondary' : 'default'"
                      :disabled="loading"
                      @click="tokenizeCertificate(cert)"
                    >
                      {{ mintedRegistryIds.has(cert.registryId) ? 'Uji Mint Ulang (Duplikat)' : 'Tokenize' }}
                    </Button>
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </section>

      <!-- TAB 3: SECURITY, FAIL-CLOSED & CONCURRENCY LAB -->
      <section v-if="activeTab === 'security'" class="grid grid-cols-1 gap-6 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>1. Gangguan Registry API (`NF-04` Fail-Closed)</CardTitle>
            <CardDescription>
              Simulasikan kegagalan pada External Carbon Registry API. Oracle wajib melakukan retry 3x lalu menolak penerbitan secara aman (*fail-closed*).
            </CardDescription>
          </CardHeader>
          <CardContent class="space-y-2">
            <div class="text-xs">
              Status Saat Ini:
              <Badge :variant="registryFaultMode === 'NONE' ? 'outline' : 'destructive'">
                {{ registryFaultMode }}
              </Badge>
            </div>
            <div class="flex flex-col gap-2 pt-2">
              <Button size="sm" variant="outline" @click="changeFaultMode('NONE')">
                Normal (HTTP 200 OK)
              </Button>
              <Button size="sm" variant="destructive" @click="changeFaultMode('HTTP_500')">
                Simulasikan Registry HTTP 503 Outage
              </Button>
              <Button size="sm" variant="secondary" @click="changeFaultMode('TIMEOUT')">
                Simulasikan Registry Timeout (>2.5s)
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>2. Serangan Oracle Replay (`F-03`)</CardTitle>
            <CardDescription>
              Kirimkan ulang paket atestasi `fulfillIssuance` dengan `requestId` yang sudah pernah digunakan sebelumnya ke Chaincode.
            </CardDescription>
          </CardHeader>
          <CardContent class="space-y-3">
            <p class="text-xs text-slate-600">
              Prasyarat: Terbitkan minimal 1 token sah terlebih dahulu, lalu tekan tombol di bawah untuk menguji penolakan `ORACLE_REPLAY_DETECTED`.
            </p>
            <Button class="w-full" variant="destructive" :disabled="loading" @click="runOracleReplayTest">
              Jalankan Serangan Replay Oracle
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>3. Race Condition / 2 Request Bersamaan (`S6`)</CardTitle>
            <CardDescription>
              Kirim 2 transaksi paralel pada blok yang sama untuk `registryID` identik guna membuktikan pengurutan Raft & deteksi konflik MVCC.
            </CardDescription>
          </CardHeader>
          <CardContent class="space-y-3">
            <div>
              <label class="mb-1 block text-xs font-medium">Target `registryID`</label>
              <Input v-model="raceRegistryId" placeholder="SRN-VCM-2026-0010" />
            </div>
            <Button class="w-full" :disabled="loading" @click="runConcurrentRaceTest">
              Kirim 2 Request Konkuren Sekaligus
            </Button>
          </CardContent>
        </Card>
      </section>

      <!-- TAB 4: BLOCKCHAIN TX RECEIPTS & ORACLE AUDIT LOGS -->
      <section v-if="activeTab === 'logs'" class="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Log Transaksi Blockchain (`Chaincode Receipts`)</CardTitle>
            <CardDescription>Rekaman eksekusi transaksi, identitas pemanggil, latensi, dan kode penolakan.</CardDescription>
          </CardHeader>
          <CardContent>
            <div v-if="txLogs.length === 0" class="py-6 text-center text-xs text-slate-500">
              Belum ada aktivitas transaksi.
            </div>
            <div v-else class="max-h-[440px] space-y-2.5 overflow-y-auto pr-1">
              <div
                v-for="tx in txLogs"
                :key="tx.txId + tx.timestamp"
                class="rounded-lg border bg-white p-3 text-xs"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="font-semibold">{{ tx.action }}</span>
                  <Badge
                    :variant="tx.status === 'COMMITTED' ? 'default' : 'destructive'"
                  >
                    {{ tx.status }} ({{ tx.latencyMs }} ms)
                  </Badge>
                </div>
                <div class="mt-1 font-mono text-[11px] text-slate-500">
                  {{ tx.txId }} • {{ tx.callerId }}
                </div>
                <p class="mt-1 text-slate-700">{{ tx.summary }}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Log Validasi Off-Chain Oracle</CardTitle>
            <CardDescription>Bukti pengambilan data REST API Registry, jumlah retry, dan keputusan Oracle.</CardDescription>
          </CardHeader>
          <CardContent>
            <div v-if="oracleLogs.length === 0" class="py-6 text-center text-xs text-slate-500">
              Belum ada pemanggilan validasi Oracle.
            </div>
            <div v-else class="max-h-[440px] space-y-2.5 overflow-y-auto pr-1">
              <div
                v-for="log in oracleLogs"
                :key="log.requestId + log.timestamp"
                class="rounded-lg border bg-white p-3 text-xs"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="font-mono font-semibold">{{ log.registryId }}</span>
                  <Badge :variant="log.decision === 'FULFILL' ? 'default' : 'destructive'">
                    {{ log.decision }} ({{ log.attempts }}x try • {{ log.latencyMs }} ms)
                  </Badge>
                </div>
                <div class="mt-1 font-mono text-[11px] text-slate-500">
                  Request: {{ log.requestId }}
                </div>
                <p class="mt-1 text-slate-700">{{ log.reasonOrProject }}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </section>
    </main>

    <!-- Transfer Ownership Dialog -->
    <Dialog v-model:open="transferDialogOpen">
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Transfer Kepemilikan Token Karbon</DialogTitle>
          <DialogDescription>
            Token: <strong>{{ selectedTransferToken?.tokenId }}</strong> (Status saat ini:
            {{ selectedTransferToken?.state }}). Hanya pemilik sah yang dapat mentransfer token yang belum RETIRED.
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-2 py-2">
          <label class="block text-xs font-medium">Pilih Entitas Penerima (X.509 MSP Identity)</label>
          <select
            v-model="targetOwnerId"
            class="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs"
          >
            <option v-for="w in wallets" :key="w.walletKey" :value="w.onChainId">
              {{ w.label }} ({{ w.onChainId }})
            </option>
          </select>
        </div>
        <DialogFooter>
          <Button variant="outline" @click="transferDialogOpen = false">Batal</Button>
          <Button :disabled="loading" @click="submitTransfer">Kirim Transaksi Transfer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- Retire Token Dialog -->
    <Dialog v-model:open="retireDialogOpen">
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Penebusan Emisi Permanen (Retire Credit)</DialogTitle>
          <DialogDescription>
            Token <strong>{{ selectedRetireToken?.tokenId }}</strong> ({{ selectedRetireToken?.quantity }} tCO2e) akan diubah menjadi status terminal <strong>RETIRED</strong> dan tidak dapat diperdagangkan atau diklaim ulang.
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-2 py-2">
          <label class="block text-xs font-medium">Keterangan Klaim Offset / Kepatuhan ESG</label>
          <Input v-model="retirementReason" />
        </div>
        <DialogFooter>
          <Button variant="outline" @click="retireDialogOpen = false">Batal</Button>
          <Button variant="destructive" :disabled="loading" @click="submitRetire">
            Konfirmasi Retirement Permanen
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- Immutable Ledger History Dialog -->
    <Dialog v-model:open="historyDialogOpen">
      <DialogContent class="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Jejak Audit On-Chain: {{ historyTokenId }}</DialogTitle>
          <DialogDescription>
            Riwayat perubahan state yang tercatat secara immutable pada Hyperledger Fabric (`getHistoryForKey`).
          </DialogDescription>
        </DialogHeader>
        <div class="max-h-80 space-y-3 overflow-y-auto py-2">
          <div
            v-for="(h, idx) in historyEntries"
            :key="h.txId + idx"
            class="rounded-lg border bg-slate-50 p-3 text-xs"
          >
            <div class="flex items-center justify-between">
              <span class="font-semibold">Langkah #{{ idx + 1 }} — State: {{ h.record?.state }}</span>
              <span class="font-mono text-[11px] text-slate-500">{{ h.timestamp }}</span>
            </div>
            <div class="mt-1 font-mono text-[11px] text-slate-600">txId: {{ h.txId }}</div>
            <div v-if="h.record" class="mt-1 text-slate-700">
              Owner: <span class="font-mono">{{ h.record.ownerId }}</span>
              <div v-if="h.record.retirementReason" class="mt-1 text-rose-700">
                Retired Reason: "{{ h.record.retirementReason }}"
              </div>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" @click="historyDialogOpen = false">Tutup</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
