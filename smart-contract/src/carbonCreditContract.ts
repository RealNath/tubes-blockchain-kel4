import { Context, Contract, Info, Returns, Transaction } from 'fabric-contract-api';
import { assertAuthorizedOracle, getCallerInfo, getDeterministicTxTime } from './identity';
import {
    CarbonCredit,
    CreditHistoryEntry,
    CreditState,
    InstrumentType,
    IssuanceRequestRecord,
    RegistryLockRecord,
} from './models';

const CREDIT_PREFIX = 'CREDIT_';
const LOCK_PREFIX = 'REGISTRY_LOCK_';
const REQUEST_PREFIX = 'REQ_';

function validateNonEmpty(value: string, fieldName: string): string {
    const trimmed = (value ?? '').trim();
    if (!trimmed) {
        throw new Error(`INVALID_INPUT: '${fieldName}' must not be empty`);
    }
    return trimmed;
}

function validateInstrumentType(value: string): InstrumentType {
    if (value !== 'OFFSET_CREDIT' && value !== 'ETS_ALLOWANCE') {
        throw new Error(
            `INVALID_INSTRUMENT_TYPE: Expected 'OFFSET_CREDIT' or 'ETS_ALLOWANCE', received '${value}'`
        );
    }
    return value;
}

function parsePositiveInt(value: number | string, fieldName: string): number {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new Error(
            `INVALID_QUANTITY: '${fieldName}' must be a positive safe integer, received '${value}'`
        );
    }
    return parsed;
}

@Info({
    title: 'CarbonCreditContract',
    description:
        'Lifecycle-controlled carbon credit & ETS allowance contract with registryID uniqueness and anti-replay Oracle verification',
})
export class CarbonCreditContract extends Contract {
    public constructor() {
        super('CarbonCreditContract');
    }

    /**
     * Step 1 of Tokenization (F-01, F-02, F-08):
     * Submits an on-chain issuance request bound to a unique `requestId` and locks `registryId`
     * against concurrent duplicate requests, emitting `ValidationRequested` for the off-chain Oracle.
     */
    @Transaction()
    @Returns('string')
    public async requestIssuance(
        ctx: Context,
        requestId: string,
        registryId: string,
        instrumentTypeRaw: string,
        requestedQuantityRaw: number,
        ttlSecondsRaw: number = 300
    ): Promise<string> {
        const cleanRequestId = validateNonEmpty(requestId, 'requestId');
        const cleanRegistryId = validateNonEmpty(registryId, 'registryId');
        const instrumentType = validateInstrumentType(instrumentTypeRaw);
        const requestedQuantity = parsePositiveInt(requestedQuantityRaw, 'requestedQuantity');
        const ttlSeconds = parsePositiveInt(ttlSecondsRaw, 'ttlSeconds');

        const caller = getCallerInfo(ctx);
        const txTime = getDeterministicTxTime(ctx);

        // F-08: ETS_ALLOWANCE can only be initiated by Regulator organization (Org1MSP)
        if (instrumentType === 'ETS_ALLOWANCE' && caller.mspId !== 'Org1MSP') {
            throw new Error(
                `UNAUTHORIZED_ETS_ISSUER: Only Regulator (Org1MSP) may initiate ETS_ALLOWANCE issuance; caller is '${caller.callerId}'`
            );
        }

        // F-03: Ensure requestId nonce has never been used before
        const reqKey = `${REQUEST_PREFIX}${cleanRequestId}`;
        const existingReqBytes = await ctx.stub.getState(reqKey);
        if (existingReqBytes && existingReqBytes.length > 0) {
            throw new Error(`DUPLICATE_REQUEST_ID: Issuance request '${cleanRequestId}' already exists`);
        }

        // F-02: Enforce strict uniqueness on registryId
        const lockKey = `${LOCK_PREFIX}${cleanRegistryId}`;
        const existingLockBytes = await ctx.stub.getState(lockKey);
        if (existingLockBytes && existingLockBytes.length > 0) {
            const existingLock = JSON.parse(existingLockBytes.toString()) as RegistryLockRecord;
            if (existingLock.status === 'MINTED') {
                throw new Error(
                    `DUPLICATE_REGISTRY_ID: Certificate '${cleanRegistryId}' has already been minted as token '${existingLock.tokenId}'`
                );
            }

            // Check if the pending request has expired; if still active, block duplicate pending submission
            const pendingReqBytes = await ctx.stub.getState(`${REQUEST_PREFIX}${existingLock.requestId}`);
            if (pendingReqBytes && pendingReqBytes.length > 0) {
                const pendingReq = JSON.parse(pendingReqBytes.toString()) as IssuanceRequestRecord;
                const pendingExpiryMs = Date.parse(pendingReq.expiresAt);
                if (pendingReq.status === 'PENDING' && txTime.epochMs <= pendingExpiryMs) {
                    throw new Error(
                        `DUPLICATE_PENDING_REGISTRY_ID: Certificate '${cleanRegistryId}' already has an active validation request '${existingLock.requestId}'`
                    );
                }
            }
        }

        const expiresAt = new Date(txTime.epochMs + ttlSeconds * 1000).toISOString();

        const requestRecord: IssuanceRequestRecord = {
            docType: 'issuanceRequest',
            requestId: cleanRequestId,
            registryId: cleanRegistryId,
            requesterId: caller.callerId,
            requesterMspId: caller.mspId,
            instrumentType,
            requestedQuantity,
            status: 'PENDING',
            createdAt: txTime.iso,
            expiresAt,
            fulfilledTokenId: null,
            rejectionReason: null,
        };

        const lockRecord: RegistryLockRecord = {
            docType: 'registryLock',
            registryId: cleanRegistryId,
            status: 'PENDING',
            requestId: cleanRequestId,
            tokenId: null,
            updatedAt: txTime.iso,
        };

        await ctx.stub.putState(reqKey, Buffer.from(JSON.stringify(requestRecord)));
        await ctx.stub.putState(lockKey, Buffer.from(JSON.stringify(lockRecord)));

        ctx.stub.setEvent(
            'ValidationRequested',
            Buffer.from(
                JSON.stringify({
                    requestId: cleanRequestId,
                    registryId: cleanRegistryId,
                    instrumentType,
                    requestedQuantity,
                    requesterId: caller.callerId,
                    expiresAt,
                })
            )
        );

        return JSON.stringify(requestRecord);
    }

    /**
     * Step 2a of Tokenization (F-01, F-02, F-03, F-04, F-06, F-08):
     * Authorized Oracle callback that verifies anti-replay nonce, expiry, payload binding,
     * and registryId uniqueness before atomically minting the token in `ISSUED` state.
     */
    @Transaction()
    @Returns('string')
    public async fulfillIssuance(
        ctx: Context,
        requestId: string,
        registryId: string,
        projectName: string,
        instrumentTypeRaw: string,
        verifiedQuantityRaw: number,
        vintageYearRaw: number,
        attestationExpiryIso: string
    ): Promise<string> {
        const caller = getCallerInfo(ctx);
        assertAuthorizedOracle(caller);

        const cleanRequestId = validateNonEmpty(requestId, 'requestId');
        const cleanRegistryId = validateNonEmpty(registryId, 'registryId');
        const cleanProjectName = validateNonEmpty(projectName, 'projectName');
        const instrumentType = validateInstrumentType(instrumentTypeRaw);
        const verifiedQuantity = parsePositiveInt(verifiedQuantityRaw, 'verifiedQuantity');
        const vintageYear = parsePositiveInt(vintageYearRaw, 'vintageYear');
        const cleanAttestationExpiry = validateNonEmpty(attestationExpiryIso, 'attestationExpiryIso');

        const attestationExpiryMs = Date.parse(cleanAttestationExpiry);
        if (Number.isNaN(attestationExpiryMs)) {
            throw new Error(`INVALID_TIMESTAMP: Invalid attestationExpiryIso '${cleanAttestationExpiry}'`);
        }

        const txTime = getDeterministicTxTime(ctx);

        const reqKey = `${REQUEST_PREFIX}${cleanRequestId}`;
        const reqBytes = await ctx.stub.getState(reqKey);
        if (!reqBytes || reqBytes.length === 0) {
            throw new Error(`UNKNOWN_REQUEST_ID: Request '${cleanRequestId}' does not exist`);
        }

        const reqRecord = JSON.parse(reqBytes.toString()) as IssuanceRequestRecord;

        // F-03: Anti-Replay protection
        if (reqRecord.status !== 'PENDING') {
            throw new Error(
                `ORACLE_REPLAY_DETECTED: Request '${cleanRequestId}' has already been processed with status '${reqRecord.status}'`
            );
        }

        const reqExpiryMs = Date.parse(reqRecord.expiresAt);
        if (txTime.epochMs > reqExpiryMs || txTime.epochMs > attestationExpiryMs) {
            throw new Error(
                `ORACLE_RESPONSE_EXPIRED: Attestation or request '${cleanRequestId}' expired at '${reqRecord.expiresAt}' (txTime '${txTime.iso}')`
            );
        }

        // F-03 & F-04: Context binding between request and verified Oracle data
        if (reqRecord.registryId !== cleanRegistryId) {
            throw new Error(
                `ORACLE_PAYLOAD_MISMATCH: Expected registryId '${reqRecord.registryId}', received '${cleanRegistryId}'`
            );
        }
        if (reqRecord.instrumentType !== instrumentType) {
            throw new Error(
                `INSTRUMENT_TYPE_MISMATCH: Requested '${reqRecord.instrumentType}', Registry verified '${instrumentType}'`
            );
        }
        if (reqRecord.requestedQuantity !== verifiedQuantity) {
            throw new Error(
                `QUANTITY_MISMATCH: Requested ${reqRecord.requestedQuantity}, Registry verified ${verifiedQuantity}`
            );
        }

        // F-02: Double-check registry lock state
        const lockKey = `${LOCK_PREFIX}${cleanRegistryId}`;
        const lockBytes = await ctx.stub.getState(lockKey);
        if (lockBytes && lockBytes.length > 0) {
            const lock = JSON.parse(lockBytes.toString()) as RegistryLockRecord;
            if (lock.status === 'MINTED') {
                throw new Error(
                    `DUPLICATE_REGISTRY_ID: Certificate '${cleanRegistryId}' is already minted as '${lock.tokenId}'`
                );
            }
        }

        const tokenId = `TOKEN-${cleanRegistryId}`;
        const creditKey = `${CREDIT_PREFIX}${tokenId}`;
        const existingCredit = await ctx.stub.getState(creditKey);
        if (existingCredit && existingCredit.length > 0) {
            throw new Error(`DUPLICATE_TOKEN_ID: Token '${tokenId}' already exists on ledger`);
        }

        const credit: CarbonCredit = {
            docType: 'carbonCredit',
            tokenId,
            registryId: cleanRegistryId,
            projectName: cleanProjectName,
            instrumentType,
            quantity: verifiedQuantity,
            vintageYear,
            issuerId: reqRecord.requesterId,
            ownerId: reqRecord.requesterId,
            state: 'ISSUED',
            oracleRequestId: cleanRequestId,
            issuedAt: txTime.iso,
            updatedAt: txTime.iso,
            retiredAt: null,
            retiredBy: null,
            retirementReason: null,
        };

        reqRecord.status = 'CONSUMED';
        reqRecord.fulfilledTokenId = tokenId;

        const updatedLock: RegistryLockRecord = {
            docType: 'registryLock',
            registryId: cleanRegistryId,
            status: 'MINTED',
            requestId: cleanRequestId,
            tokenId,
            updatedAt: txTime.iso,
        };

        await ctx.stub.putState(reqKey, Buffer.from(JSON.stringify(reqRecord)));
        await ctx.stub.putState(lockKey, Buffer.from(JSON.stringify(updatedLock)));
        await ctx.stub.putState(creditKey, Buffer.from(JSON.stringify(credit)));

        ctx.stub.setEvent(
            'CreditIssued',
            Buffer.from(
                JSON.stringify({
                    tokenId,
                    registryId: cleanRegistryId,
                    instrumentType,
                    quantity: verifiedQuantity,
                    ownerId: credit.ownerId,
                    state: credit.state,
                    oracleRequestId: cleanRequestId,
                })
            )
        );

        return JSON.stringify(credit);
    }

    /**
     * Step 2b of Tokenization (NF-04 Fail-Closed):
     * Authorized Oracle marks an issuance request as REJECTED when external Registry validation fails,
     * ensuring no unverified credit is ever minted.
     */
    @Transaction()
    @Returns('string')
    public async rejectIssuance(ctx: Context, requestId: string, reason: string): Promise<string> {
        const caller = getCallerInfo(ctx);
        assertAuthorizedOracle(caller);

        const cleanRequestId = validateNonEmpty(requestId, 'requestId');
        const cleanReason = validateNonEmpty(reason, 'reason');
        const txTime = getDeterministicTxTime(ctx);

        const reqKey = `${REQUEST_PREFIX}${cleanRequestId}`;
        const reqBytes = await ctx.stub.getState(reqKey);
        if (!reqBytes || reqBytes.length === 0) {
            throw new Error(`UNKNOWN_REQUEST_ID: Request '${cleanRequestId}' does not exist`);
        }

        const reqRecord = JSON.parse(reqBytes.toString()) as IssuanceRequestRecord;
        if (reqRecord.status !== 'PENDING') {
            throw new Error(
                `ORACLE_REPLAY_DETECTED: Request '${cleanRequestId}' is already finalized with status '${reqRecord.status}'`
            );
        }

        reqRecord.status = 'REJECTED';
        reqRecord.rejectionReason = cleanReason;
        await ctx.stub.putState(reqKey, Buffer.from(JSON.stringify(reqRecord)));

        // Release PENDING registry lock so if failure was a transient network error, a fresh request can be made later
        const lockKey = `${LOCK_PREFIX}${reqRecord.registryId}`;
        const lockBytes = await ctx.stub.getState(lockKey);
        if (lockBytes && lockBytes.length > 0) {
            const lock = JSON.parse(lockBytes.toString()) as RegistryLockRecord;
            if (lock.status === 'PENDING' && lock.requestId === cleanRequestId) {
                await ctx.stub.deleteState(lockKey);
            }
        }

        ctx.stub.setEvent(
            'IssuanceRejected',
            Buffer.from(
                JSON.stringify({
                    requestId: cleanRequestId,
                    registryId: reqRecord.registryId,
                    reason: cleanReason,
                    rejectedAt: txTime.iso,
                })
            )
        );

        return JSON.stringify(reqRecord);
    }

    /**
     * Ownership Transfer (F-05, F-06, F-07, F-10):
     * Transfers an active token (`ISSUED` or `OWNED`) to `newOwnerId` and transitions state to `OWNED`.
     * Strictly rejects retired tokens and non-owner callers.
     */
    @Transaction()
    @Returns('string')
    public async transferCredit(ctx: Context, tokenId: string, newOwnerId: string): Promise<string> {
        const cleanTokenId = validateNonEmpty(tokenId, 'tokenId');
        const cleanNewOwner = validateNonEmpty(newOwnerId, 'newOwnerId');
        const caller = getCallerInfo(ctx);
        const txTime = getDeterministicTxTime(ctx);

        const credit = await this.readCreditOrThrow(ctx, cleanTokenId);

        // F-06 & F-07: Terminal state lock — retired credits can never be transferred
        if (credit.state === 'RETIRED') {
            throw new Error(
                `INVALID_LIFECYCLE_STATE: Token '${cleanTokenId}' is RETIRED and cannot be transferred`
            );
        }

        // F-05: Strict ownership enforcement
        if (credit.ownerId !== caller.callerId) {
            throw new Error(
                `UNAUTHORIZED_OWNER: Caller '${caller.callerId}' is not the owner of '${cleanTokenId}' (current owner: '${credit.ownerId}')`
            );
        }

        if (credit.ownerId === cleanNewOwner) {
            throw new Error(`INVALID_TRANSFER_TARGET: New owner '${cleanNewOwner}' is identical to current owner`);
        }

        const previousOwner = credit.ownerId;
        credit.ownerId = cleanNewOwner;
        credit.state = 'OWNED';
        credit.updatedAt = txTime.iso;

        await ctx.stub.putState(`${CREDIT_PREFIX}${cleanTokenId}`, Buffer.from(JSON.stringify(credit)));

        ctx.stub.setEvent(
            'CreditTransferred',
            Buffer.from(
                JSON.stringify({
                    tokenId: cleanTokenId,
                    registryId: credit.registryId,
                    instrumentType: credit.instrumentType,
                    fromOwnerId: previousOwner,
                    toOwnerId: cleanNewOwner,
                    state: credit.state,
                    updatedAt: txTime.iso,
                })
            )
        );

        return JSON.stringify(credit);
    }

    /**
     * Carbon Credit Retirement / Offset Claim (F-06, F-07, F-09, F-10):
     * Permanently locks a credit in `RETIRED` state so it cannot be retired again or transferred.
     */
    @Transaction()
    @Returns('string')
    public async retireCredit(ctx: Context, tokenId: string, reason: string): Promise<string> {
        const cleanTokenId = validateNonEmpty(tokenId, 'tokenId');
        const cleanReason = validateNonEmpty(reason, 'reason');
        const caller = getCallerInfo(ctx);
        const txTime = getDeterministicTxTime(ctx);

        const credit = await this.readCreditOrThrow(ctx, cleanTokenId);

        // F-07: Prevent double retirement / double claiming
        if (credit.state === 'RETIRED') {
            throw new Error(
                `CREDIT_ALREADY_RETIRED: Token '${cleanTokenId}' (registryId '${credit.registryId}') was already retired at '${credit.retiredAt}'`
            );
        }

        // F-05 & F-07: Only the legitimate owner may claim emission retirement
        if (credit.ownerId !== caller.callerId) {
            throw new Error(
                `UNAUTHORIZED_OWNER: Caller '${caller.callerId}' cannot retire token '${cleanTokenId}' owned by '${credit.ownerId}'`
            );
        }

        credit.state = 'RETIRED';
        credit.updatedAt = txTime.iso;
        credit.retiredAt = txTime.iso;
        credit.retiredBy = caller.callerId;
        credit.retirementReason = cleanReason;

        await ctx.stub.putState(`${CREDIT_PREFIX}${cleanTokenId}`, Buffer.from(JSON.stringify(credit)));

        ctx.stub.setEvent(
            'CreditRetired',
            Buffer.from(
                JSON.stringify({
                    tokenId: cleanTokenId,
                    registryId: credit.registryId,
                    instrumentType: credit.instrumentType,
                    quantity: credit.quantity,
                    retiredBy: caller.callerId,
                    reason: cleanReason,
                    retiredAt: txTime.iso,
                })
            )
        );

        return JSON.stringify(credit);
    }

    @Transaction(false)
    @Returns('boolean')
    public async creditExists(ctx: Context, tokenId: string): Promise<boolean> {
        const cleanTokenId = validateNonEmpty(tokenId, 'tokenId');
        const bytes = await ctx.stub.getState(`${CREDIT_PREFIX}${cleanTokenId}`);
        return Boolean(bytes && bytes.length > 0);
    }

    @Transaction(false)
    @Returns('string')
    public async getCredit(ctx: Context, tokenId: string): Promise<string> {
        const cleanTokenId = validateNonEmpty(tokenId, 'tokenId');
        const credit = await this.readCreditOrThrow(ctx, cleanTokenId);
        return JSON.stringify(credit);
    }

    @Transaction(false)
    @Returns('string')
    public async getCreditByRegistryId(ctx: Context, registryId: string): Promise<string> {
        const cleanRegistryId = validateNonEmpty(registryId, 'registryId');
        const lockBytes = await ctx.stub.getState(`${LOCK_PREFIX}${cleanRegistryId}`);
        if (!lockBytes || lockBytes.length === 0) {
            throw new Error(`CREDIT_NOT_FOUND: No record found for registryId '${cleanRegistryId}'`);
        }

        const lock = JSON.parse(lockBytes.toString()) as RegistryLockRecord;
        if (lock.status !== 'MINTED' || !lock.tokenId) {
            throw new Error(
                `CREDIT_NOT_MINTED: Certificate '${cleanRegistryId}' has status '${lock.status}' (requestId '${lock.requestId}')`
            );
        }

        const credit = await this.readCreditOrThrow(ctx, lock.tokenId);
        return JSON.stringify(credit);
    }

    @Transaction(false)
    @Returns('string')
    public async getRequest(ctx: Context, requestId: string): Promise<string> {
        const cleanRequestId = validateNonEmpty(requestId, 'requestId');
        const bytes = await ctx.stub.getState(`${REQUEST_PREFIX}${cleanRequestId}`);
        if (!bytes || bytes.length === 0) {
            throw new Error(`UNKNOWN_REQUEST_ID: Request '${cleanRequestId}' does not exist`);
        }
        return bytes.toString();
    }

    @Transaction(false)
    @Returns('string')
    public async getAllCredits(
        ctx: Context,
        instrumentTypeFilter: string = '',
        stateFilter: string = ''
    ): Promise<string> {
        const iterator = await ctx.stub.getStateByRange(CREDIT_PREFIX, `${CREDIT_PREFIX}\uffff`);
        const results: CarbonCredit[] = [];
        try {
            while (true) {
                const res = await iterator.next();
                if (res.value && res.value.value.toString()) {
                    const record = JSON.parse(res.value.value.toString()) as CarbonCredit;
                    const matchesType =
                        !instrumentTypeFilter || record.instrumentType === (instrumentTypeFilter as InstrumentType);
                    const matchesState = !stateFilter || record.state === (stateFilter as CreditState);
                    if (matchesType && matchesState) {
                        results.push(record);
                    }
                }
                if (res.done) {
                    break;
                }
            }
        } finally {
            await iterator.close();
        }
        return JSON.stringify(results);
    }

    @Transaction(false)
    @Returns('string')
    public async getAllRequests(ctx: Context): Promise<string> {
        const iterator = await ctx.stub.getStateByRange(REQUEST_PREFIX, `${REQUEST_PREFIX}\uffff`);
        const results: IssuanceRequestRecord[] = [];
        try {
            while (true) {
                const res = await iterator.next();
                if (res.value && res.value.value.toString()) {
                    results.push(JSON.parse(res.value.value.toString()) as IssuanceRequestRecord);
                }
                if (res.done) {
                    break;
                }
            }
        } finally {
            await iterator.close();
        }
        return JSON.stringify(results);
    }

    /**
     * Rich Query via CouchDB selector (with range-scan fallback when running on non-CouchDB test stubs).
     */
    @Transaction(false)
    @Returns('string')
    public async queryCreditsByOwner(ctx: Context, ownerId: string): Promise<string> {
        const cleanOwner = validateNonEmpty(ownerId, 'ownerId');
        const query = JSON.stringify({
            selector: {
                docType: 'carbonCredit',
                ownerId: cleanOwner,
            },
        });

        try {
            const iterator = await ctx.stub.getQueryResult(query);
            const results: CarbonCredit[] = [];
            try {
                while (true) {
                    const res = await iterator.next();
                    if (res.value && res.value.value.toString()) {
                        results.push(JSON.parse(res.value.value.toString()) as CarbonCredit);
                    }
                    if (res.done) {
                        break;
                    }
                }
            } finally {
                await iterator.close();
            }
            return JSON.stringify(results);
        } catch {
            const all = JSON.parse(await this.getAllCredits(ctx)) as CarbonCredit[];
            return JSON.stringify(all.filter((c) => c.ownerId === cleanOwner));
        }
    }

    /**
     * Immutable Provenance Audit Trail (F-09, NF-03):
     * Returns every historical ledger mutation of `tokenId` from ISSUED -> OWNED -> RETIRED.
     */
    @Transaction(false)
    @Returns('string')
    public async getCreditHistory(ctx: Context, tokenId: string): Promise<string> {
        const cleanTokenId = validateNonEmpty(tokenId, 'tokenId');
        await this.readCreditOrThrow(ctx, cleanTokenId);

        const historyIterator = await ctx.stub.getHistoryForKey(`${CREDIT_PREFIX}${cleanTokenId}`);
        const history: CreditHistoryEntry[] = [];

        try {
            while (true) {
                const res = await historyIterator.next();
                if (res.value) {
                    const ts = res.value.timestamp;
                    const secRaw = ts?.seconds as unknown;
                    const seconds =
                        typeof secRaw === 'object' &&
                        secRaw !== null &&
                        'toNumber' in secRaw &&
                        typeof (secRaw as { toNumber: () => number }).toNumber === 'function'
                            ? (secRaw as { toNumber: () => number }).toNumber()
                            : Number(secRaw ?? 0);
                    const nanos = Number(ts?.nanos ?? 0);
                    const timestampIso = new Date(seconds * 1000 + Math.floor(nanos / 1_000_000)).toISOString();

                    const rawVal = res.value.value ? Buffer.from(res.value.value).toString('utf8') : '';
                    history.push({
                        txId: res.value.txId,
                        timestamp: timestampIso,
                        isDelete: Boolean(res.value.isDelete),
                        record: rawVal ? (JSON.parse(rawVal) as CarbonCredit) : null,
                    });
                }
                if (res.done) {
                    break;
                }
            }
        } finally {
            await historyIterator.close();
        }

        return JSON.stringify(history);
    }

    /**
     * Aggregated balance summary strictly separating OFFSET_CREDIT vs ETS_ALLOWANCE (F-08).
     */
    @Transaction(false)
    @Returns('string')
    public async getMarketSummary(ctx: Context): Promise<string> {
        const credits = JSON.parse(await this.getAllCredits(ctx)) as CarbonCredit[];
        const summary = {
            totalTokens: credits.length,
            offsetCredit: {
                activeTokens: 0,
                retiredTokens: 0,
                activeQuantity: 0,
                retiredQuantity: 0,
            },
            etsAllowance: {
                activeTokens: 0,
                retiredTokens: 0,
                activeQuantity: 0,
                retiredQuantity: 0,
            },
        };

        for (const c of credits) {
            const bucket = c.instrumentType === 'OFFSET_CREDIT' ? summary.offsetCredit : summary.etsAllowance;
            if (c.state === 'RETIRED') {
                bucket.retiredTokens += 1;
                bucket.retiredQuantity += c.quantity;
            } else {
                bucket.activeTokens += 1;
                bucket.activeQuantity += c.quantity;
            }
        }

        return JSON.stringify(summary);
    }

    private async readCreditOrThrow(ctx: Context, tokenId: string): Promise<CarbonCredit> {
        const bytes = await ctx.stub.getState(`${CREDIT_PREFIX}${tokenId}`);
        if (!bytes || bytes.length === 0) {
            throw new Error(`CREDIT_NOT_FOUND: Token '${tokenId}' does not exist`);
        }
        return JSON.parse(bytes.toString()) as CarbonCredit;
    }
}
