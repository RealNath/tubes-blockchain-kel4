export type InstrumentType = 'OFFSET_CREDIT' | 'ETS_ALLOWANCE';

export type CreditState = 'ISSUED' | 'OWNED' | 'RETIRED';

export type IssuanceRequestStatus = 'PENDING' | 'CONSUMED' | 'REJECTED';

export interface CarbonCredit {
    docType: 'carbonCredit';
    tokenId: string;
    registryId: string;
    projectName: string;
    instrumentType: InstrumentType;
    quantity: number;
    vintageYear: number;
    issuerId: string;
    ownerId: string;
    state: CreditState;
    oracleRequestId: string;
    issuedAt: string;
    updatedAt: string;
    retiredAt: string | null;
    retiredBy: string | null;
    retirementReason: string | null;
}

export interface IssuanceRequestRecord {
    docType: 'issuanceRequest';
    requestId: string;
    registryId: string;
    requesterId: string;
    requesterMspId: string;
    instrumentType: InstrumentType;
    requestedQuantity: number;
    status: IssuanceRequestStatus;
    createdAt: string;
    expiresAt: string;
    fulfilledTokenId: string | null;
    rejectionReason: string | null;
}

export interface RegistryLockRecord {
    docType: 'registryLock';
    registryId: string;
    status: 'PENDING' | 'MINTED';
    requestId: string;
    tokenId: string | null;
    updatedAt: string;
}

export interface CreditHistoryEntry {
    txId: string;
    timestamp: string;
    isDelete: boolean;
    record: CarbonCredit | null;
}

export interface BaselineCredit {
    docType: 'baselineCredit';
    tokenId: string;
    registryId: string;
    quantity: number;
    ownerId: string;
    retired: boolean;
    retireCount: number;
    lastRetirementReason: string | null;
    updatedAt: string;
}
