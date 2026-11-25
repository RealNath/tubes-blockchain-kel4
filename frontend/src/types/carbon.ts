export type InstrumentType = 'OFFSET_CREDIT' | 'ETS_ALLOWANCE'
export type CreditState = 'ISSUED' | 'OWNED' | 'RETIRED'
export type RegistryFaultMode = 'NONE' | 'TIMEOUT' | 'HTTP_500'

export interface WalletProfile {
  walletKey: string
  label: string
  organization: string
  mspId: 'Org1MSP' | 'Org2MSP'
  commonName: string
  onChainId: string
  role: 'admin' | 'oracle' | 'developer' | 'buyer'
  description: string
}

export interface CarbonCredit {
  docType: 'carbonCredit'
  tokenId: string
  registryId: string
  projectName: string
  instrumentType: InstrumentType
  quantity: number
  vintageYear: number
  issuerId: string
  ownerId: string
  state: CreditState
  oracleRequestId: string
  issuedAt: string
  updatedAt: string
  retiredAt: string | null
  retiredBy: string | null
  retirementReason: string | null
}

export interface MarketSummary {
  totalTokens: number
  offsetCredit: {
    activeTokens: number
    retiredTokens: number
    activeQuantity: number
    retiredQuantity: number
  }
  etsAllowance: {
    activeTokens: number
    retiredTokens: number
    activeQuantity: number
    retiredQuantity: number
  }
}

export interface RegistryCertificate {
  registryId: string
  projectName: string
  instrumentType: InstrumentType
  quantity: number
  vintageYear: number
  registryStatus: 'VERIFIED_ACTIVE' | 'PENDING_AUDIT' | 'REVOKED'
  eligibleForTokenization: boolean
  verifiedAt: string
}

export interface CreditHistoryEntry {
  txId: string
  timestamp: string
  isDelete: boolean
  record: CarbonCredit | null
}

export interface TxLogReceipt {
  txId: string
  timestamp: string
  action: string
  callerId: string
  walletLabel: string
  status: 'COMMITTED' | 'REJECTED' | 'MVCC_CONFLICT'
  latencyMs: number
  summary: string
  errorCode?: string
}

export interface OracleAuditLogEntry {
  timestamp: string
  requestId: string
  registryId: string
  decision: 'FULFILL' | 'REJECT_FAIL_CLOSED' | 'DUPLICATE_SKIPPED'
  attempts: number
  latencyMs: number
  reasonOrProject: string
  onChainTxStatus?: string
}
