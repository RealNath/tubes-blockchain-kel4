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

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://localhost:3030'

export class ApiRequestError extends Error {
  public readonly errorCode: string
  public readonly txId?: string

  public constructor(errorCode: string, message: string, txId?: string) {
    super(message)
    this.errorCode = errorCode
    if (txId) {
      this.txId = txId
    }
  }
}

async function requestJson<T>(
  path: string,
  walletKey: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'x-wallet-id': walletKey,
      ...(init?.headers ?? {}),
    },
  })

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || data.ok === false) {
    throw new ApiRequestError(
      String(data.errorCode ?? `HTTP_${res.status}`),
      String(data.message ?? data.error ?? `Request failed (${res.status})`),
      typeof data.txId === 'string' ? data.txId : undefined
    )
  }
  return data as T
}

export const carbonApi = {
  getHealth: () => requestJson<{ ok: boolean; ledgerMode: string }>('/health', 'developer-org2'),

  getWallets: () =>
    requestJson<{ wallets: WalletProfile[] }>('/api/wallets', 'developer-org2'),

  getRegistryCertificates: (walletKey: string, instrumentType?: string) => {
    const query = instrumentType ? `?instrumentType=${encodeURIComponent(instrumentType)}` : ''
    return requestJson<{
      count: number
      certificates: RegistryCertificate[]
      registryHealth: { faultMode: RegistryFaultMode; storageMode: string }
    }>(`/api/registry/certificates${query}`, walletKey)
  },

  setRegistryFaultMode: (walletKey: string, mode: RegistryFaultMode) =>
    requestJson<{ ok: boolean; faultMode: RegistryFaultMode }>('/api/registry/fault-mode', walletKey, {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),

  getCredits: (walletKey: string, instrumentType = '', state = '') => {
    const params = new URLSearchParams()
    if (instrumentType) params.set('instrumentType', instrumentType)
    if (state) params.set('state', state)
    const qs = params.toString() ? `?${params.toString()}` : ''
    return requestJson<{ ok: boolean; credits: CarbonCredit[]; summary: MarketSummary }>(
      `/api/credits${qs}`,
      walletKey
    )
  },

  getCreditHistory: (walletKey: string, tokenId: string) =>
    requestJson<{ ok: boolean; tokenId: string; history: CreditHistoryEntry[] }>(
      `/api/credits/${encodeURIComponent(tokenId)}/history`,
      walletKey
    ),

  getTransactions: (walletKey: string) =>
    requestJson<{ ok: boolean; transactions: TxLogReceipt[] }>('/api/transactions', walletKey),

  getOracleLogs: (walletKey: string) =>
    requestJson<{ logs: OracleAuditLogEntry[] }>('/api/oracle/logs', walletKey),

  requestIssuance: (
    walletKey: string,
    payload: { registryId: string; instrumentType: InstrumentType; quantity: number }
  ) =>
    requestJson<{ ok: boolean; txId: string; credit: CarbonCredit }>(
      '/api/credits/request-issuance',
      walletKey,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  transferCredit: (walletKey: string, payload: { tokenId: string; newOwnerId: string }) =>
    requestJson<{ ok: boolean; txId: string; credit: CarbonCredit }>(
      '/api/credits/transfer',
      walletKey,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  retireCredit: (walletKey: string, payload: { tokenId: string; reason: string }) =>
    requestJson<{ ok: boolean; txId: string; credit: CarbonCredit }>(
      '/api/credits/retire',
      walletKey,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  simulateOracleReplay: (walletKey: string) =>
    requestJson<{ ok: boolean; blocked: boolean; error: string; txId: string }>(
      '/api/security-demo/replay-oracle',
      walletKey,
      { method: 'POST' }
    ),

  simulateConcurrentMint: (
    walletKey: string,
    payload: { registryId: string; instrumentType: InstrumentType; quantity: number }
  ) =>
    requestJson<{
      ok: boolean
      results: Array<{ txId: string; status: string; error?: string }>
    }>('/api/security-demo/concurrent-mint', walletKey, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
}
