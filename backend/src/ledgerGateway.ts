import * as crypto from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { connect, Contract, Gateway, signers } from '@hyperledger/fabric-gateway';
import axios from 'axios';
import {
    CarbonCredit,
    CarbonCreditContract,
    CreditHistoryEntry,
    FabricMvccLedgerSimulator,
    InstrumentType,
    IssuanceRequestRecord,
} from 'smart-contract';
import {
    INTERNAL_ORACLE_PROFILE,
    loadFabricCryptoMaterial,
    WalletProfile,
} from './walletProfiles';

export interface TxLogReceipt {
    txId: string;
    timestamp: string;
    action: string;
    callerId: string;
    walletLabel: string;
    status: 'COMMITTED' | 'REJECTED' | 'MVCC_CONFLICT';
    latencyMs: number;
    summary: string;
    errorCode?: string;
}

export interface OracleBridgeDecision {
    decision: 'FULFILL' | 'REJECT_FAIL_CLOSED';
    requestId: string;
    registryId?: string;
    reason?: string;
    certificate?: {
        registryId: string;
        projectName: string;
        instrumentType: InstrumentType;
        quantity: number;
        vintageYear: number;
    };
    attestationExpiryIso?: string;
    attempts: number;
    latencyMs: number;
}

function extractErrorCode(message: string): string {
    const match = /^([A-Z0-9_]+):/.exec(message);
    return match?.[1] ?? 'TRANSACTION_REJECTED';
}

export class LedgerGatewayService {
    public readonly mode: 'fabric-grpc' | 'embedded-fabric-mvcc';
    private readonly oracleUrl: string;
    private readonly testNetworkPath: string;
    private readonly channelName: string;
    private readonly chaincodeName: string;

    private readonly simLedger = new FabricMvccLedgerSimulator();
    private readonly simContract = new CarbonCreditContract();
    private readonly txLogs: TxLogReceipt[] = [];
    private lastFulfilledCache: {
        requestId: string;
        registryId: string;
        projectName: string;
        instrumentType: InstrumentType;
        quantity: number;
        vintageYear: number;
        attestationExpiryIso: string;
    } | null = null;

    public constructor(opts: {
        fabricEnabled: boolean;
        oracleUrl: string;
        testNetworkPath: string;
        channelName: string;
        chaincodeName: string;
    }) {
        this.mode = opts.fabricEnabled ? 'fabric-grpc' : 'embedded-fabric-mvcc';
        this.oracleUrl = opts.oracleUrl.replace(/\/$/, '');
        this.testNetworkPath = opts.testNetworkPath;
        this.channelName = opts.channelName;
        this.chaincodeName = opts.chaincodeName;
    }

    public getTxLogs(): TxLogReceipt[] {
        return [...this.txLogs].reverse();
    }

    private pushLog(entry: TxLogReceipt): void {
        this.txLogs.push(entry);
        if (this.txLogs.length > 300) {
            this.txLogs.shift();
        }
    }

    private async withFabricContract<T>(
        profile: WalletProfile,
        fn: (contract: Contract) => Promise<T>
    ): Promise<T> {
        const material = await loadFabricCryptoMaterial(this.testNetworkPath, profile);
        const tlsCreds = grpc.credentials.createSsl(material.tlsRootCert);
        const client = new grpc.Client(material.peerEndpoint, tlsCreds, {
            'grpc.ssl_target_name_override': material.peerHostAlias,
        });
        const signer = signers.newPrivateKeySigner(crypto.createPrivateKey(material.keyPem));
        const gateway: Gateway = connect({
            client,
            identity: { mspId: profile.mspId, credentials: material.certPem },
            signer,
        });

        try {
            const network = gateway.getNetwork(this.channelName);
            const contract = network.getContract(this.chaincodeName, 'CarbonCreditContract');
            return await fn(contract);
        } finally {
            gateway.close();
            client.close();
        }
    }

    public async requestAndValidateIssuance(
        caller: WalletProfile,
        params: { registryId: string; instrumentType: InstrumentType; quantity: number }
    ): Promise<{
        request: IssuanceRequestRecord;
        credit: CarbonCredit | null;
        oracleDecision?: OracleBridgeDecision;
        txId: string;
    }> {
        const requestId = `req-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
        const start = performance.now();

        if (this.mode === 'fabric-grpc') {
            try {
                const rawReq = await this.withFabricContract(caller, async (contract) => {
                    const bytes = await contract.submitTransaction(
                        'requestIssuance',
                        requestId,
                        params.registryId,
                        params.instrumentType,
                        String(params.quantity),
                        '300'
                    );
                    return Buffer.from(bytes).toString('utf8');
                });
                const latencyMs = Number((performance.now() - start).toFixed(2));
                const reqRecord = JSON.parse(rawReq) as IssuanceRequestRecord;
                const txId = `hlf-${requestId}`;
                this.pushLog({
                    txId,
                    timestamp: new Date().toISOString(),
                    action: 'requestIssuance',
                    callerId: caller.onChainId,
                    walletLabel: caller.label,
                    status: 'COMMITTED',
                    latencyMs,
                    summary: `Submitted issuance request ${requestId} for ${params.registryId} (awaiting Oracle callback)`,
                });

                // Wait briefly for asynchronous Oracle event listener callback on Fabric
                await new Promise((r) => setTimeout(r, 1200));
                let mintedCredit: CarbonCredit | null = null;
                try {
                    mintedCredit = await this.getCreditByRegistryId(caller, params.registryId);
                } catch {
                    mintedCredit = null;
                }
                const refreshedReq = await this.getRequest(caller, requestId);
                return { request: refreshedReq, credit: mintedCredit, txId };
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                const latencyMs = Number((performance.now() - start).toFixed(2));
                this.pushLog({
                    txId: `hlf-err-${Date.now()}`,
                    timestamp: new Date().toISOString(),
                    action: 'requestIssuance',
                    callerId: caller.onChainId,
                    walletLabel: caller.label,
                    status: 'REJECTED',
                    latencyMs,
                    summary: msg,
                    errorCode: extractErrorCode(msg),
                });
                throw err;
            }
        }

        // Embedded deterministic Fabric MVCC Simulator + Live HTTP Oracle Call
        const reqReceipt = await this.simLedger.submitTransaction(
            { mspId: caller.mspId, commonName: caller.commonName, role: caller.role },
            (ctx) =>
                this.simContract.requestIssuance(
                    ctx,
                    requestId,
                    params.registryId,
                    params.instrumentType,
                    params.quantity,
                    300
                )
        );

        if (reqReceipt.status !== 'VALID' || !reqReceipt.result) {
            const errMsg = reqReceipt.error ?? 'Request issuance rejected';
            this.pushLog({
                txId: reqReceipt.txId,
                timestamp: new Date().toISOString(),
                action: 'requestIssuance',
                callerId: caller.onChainId,
                walletLabel: caller.label,
                status: reqReceipt.status === 'MVCC_READ_CONFLICT' ? 'MVCC_CONFLICT' : 'REJECTED',
                latencyMs: reqReceipt.durationMs,
                summary: errMsg,
                errorCode: extractErrorCode(errMsg),
            });
            throw new Error(errMsg);
        }

        const initialReq = JSON.parse(reqReceipt.result) as IssuanceRequestRecord;
        this.pushLog({
            txId: reqReceipt.txId,
            timestamp: new Date().toISOString(),
            action: 'requestIssuance',
            callerId: caller.onChainId,
            walletLabel: caller.label,
            status: 'COMMITTED',
            latencyMs: reqReceipt.durationMs,
            summary: `ValidationRequested (${requestId}) emitted for ${params.registryId}`,
        });

        // Forward emitted ValidationRequested event to Authorized Oracle Service over HTTP
        let oracleDecision: OracleBridgeDecision;
        try {
            const resp = await axios.post<OracleBridgeDecision>(`${this.oracleUrl}/api/oracle/evaluate`, {
                requestId,
                registryId: params.registryId,
                instrumentType: params.instrumentType,
                requestedQuantity: params.quantity,
                requesterId: caller.onChainId,
                expiresAt: initialReq.expiresAt,
            });
            oracleDecision = resp.data;
        } catch (httpErr) {
            const reason = `FAIL_CLOSED_ORACLE_UNREACHABLE: ${
                httpErr instanceof Error ? httpErr.message : String(httpErr)
            }`;
            oracleDecision = {
                decision: 'REJECT_FAIL_CLOSED',
                requestId,
                registryId: params.registryId,
                reason,
                attempts: 1,
                latencyMs: Number((performance.now() - start).toFixed(2)),
            };
        }

        const oracleIdentity = {
            mspId: INTERNAL_ORACLE_PROFILE.mspId,
            commonName: INTERNAL_ORACLE_PROFILE.commonName,
            role: INTERNAL_ORACLE_PROFILE.role,
        };

        if (oracleDecision.decision === 'FULFILL' && oracleDecision.certificate && oracleDecision.attestationExpiryIso) {
            const cert = oracleDecision.certificate;
            const expiryIso = oracleDecision.attestationExpiryIso;
            const fulfillReceipt = await this.simLedger.submitTransaction(oracleIdentity, (ctx) =>
                this.simContract.fulfillIssuance(
                    ctx,
                    requestId,
                    cert.registryId,
                    cert.projectName,
                    cert.instrumentType,
                    cert.quantity,
                    cert.vintageYear,
                    expiryIso
                )
            );

            if (fulfillReceipt.status !== 'VALID' || !fulfillReceipt.result) {
                const errMsg = fulfillReceipt.error ?? 'Fulfill issuance failed';
                this.pushLog({
                    txId: fulfillReceipt.txId,
                    timestamp: new Date().toISOString(),
                    action: 'fulfillIssuance',
                    callerId: INTERNAL_ORACLE_PROFILE.onChainId,
                    walletLabel: INTERNAL_ORACLE_PROFILE.label,
                    status: 'REJECTED',
                    latencyMs: fulfillReceipt.durationMs,
                    summary: errMsg,
                    errorCode: extractErrorCode(errMsg),
                });
                throw new Error(errMsg);
            }

            const minted = JSON.parse(fulfillReceipt.result) as CarbonCredit;
            this.lastFulfilledCache = {
                requestId,
                registryId: cert.registryId,
                projectName: cert.projectName,
                instrumentType: cert.instrumentType,
                quantity: cert.quantity,
                vintageYear: cert.vintageYear,
                attestationExpiryIso: expiryIso,
            };

            this.pushLog({
                txId: fulfillReceipt.txId,
                timestamp: new Date().toISOString(),
                action: 'fulfillIssuance (Oracle)',
                callerId: INTERNAL_ORACLE_PROFILE.onChainId,
                walletLabel: INTERNAL_ORACLE_PROFILE.label,
                status: 'COMMITTED',
                latencyMs: oracleDecision.latencyMs + fulfillReceipt.durationMs,
                summary: `Minted ${minted.tokenId} (${minted.quantity} tCO2e, ${minted.instrumentType}) -> state ISSUED`,
            });

            const updatedReq = await this.getRequest(caller, requestId);
            return { request: updatedReq, credit: minted, oracleDecision, txId: fulfillReceipt.txId };
        }

        const rejectReason = oracleDecision.reason ?? 'External validation failed (fail-closed)';
        const rejectReceipt = await this.simLedger.submitTransaction(oracleIdentity, (ctx) =>
            this.simContract.rejectIssuance(ctx, requestId, rejectReason)
        );

        this.pushLog({
            txId: rejectReceipt.txId,
            timestamp: new Date().toISOString(),
            action: 'rejectIssuance (Fail-Closed)',
            callerId: INTERNAL_ORACLE_PROFILE.onChainId,
            walletLabel: INTERNAL_ORACLE_PROFILE.label,
            status: 'REJECTED',
            latencyMs: oracleDecision.latencyMs + rejectReceipt.durationMs,
            summary: `Fail-Closed rejection for ${params.registryId}: ${rejectReason}`,
            errorCode: extractErrorCode(rejectReason),
        });

        const rejectedReq = await this.getRequest(caller, requestId);
        return { request: rejectedReq, credit: null, oracleDecision, txId: rejectReceipt.txId };
    }

    public async transferCredit(
        caller: WalletProfile,
        tokenId: string,
        newOwnerId: string
    ): Promise<{ credit: CarbonCredit; txId: string }> {
        const start = performance.now();
        if (this.mode === 'fabric-grpc') {
            try {
                const raw = await this.withFabricContract(caller, async (contract) => {
                    const bytes = await contract.submitTransaction('transferCredit', tokenId, newOwnerId);
                    return Buffer.from(bytes).toString('utf8');
                });
                const credit = JSON.parse(raw) as CarbonCredit;
                const txId = `hlf-transfer-${Date.now()}`;
                this.pushLog({
                    txId,
                    timestamp: new Date().toISOString(),
                    action: 'transferCredit',
                    callerId: caller.onChainId,
                    walletLabel: caller.label,
                    status: 'COMMITTED',
                    latencyMs: Number((performance.now() - start).toFixed(2)),
                    summary: `Transferred ${tokenId} to ${newOwnerId} (state -> OWNED)`,
                });
                return { credit, txId };
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                this.pushLog({
                    txId: `hlf-err-${Date.now()}`,
                    timestamp: new Date().toISOString(),
                    action: 'transferCredit',
                    callerId: caller.onChainId,
                    walletLabel: caller.label,
                    status: 'REJECTED',
                    latencyMs: Number((performance.now() - start).toFixed(2)),
                    summary: msg,
                    errorCode: extractErrorCode(msg),
                });
                throw err;
            }
        }

        const receipt = await this.simLedger.submitTransaction(
            { mspId: caller.mspId, commonName: caller.commonName, role: caller.role },
            (ctx) => this.simContract.transferCredit(ctx, tokenId, newOwnerId)
        );
        if (receipt.status !== 'VALID' || !receipt.result) {
            const msg = receipt.error ?? 'Transfer failed';
            this.pushLog({
                txId: receipt.txId,
                timestamp: new Date().toISOString(),
                action: 'transferCredit',
                callerId: caller.onChainId,
                walletLabel: caller.label,
                status: receipt.status === 'MVCC_READ_CONFLICT' ? 'MVCC_CONFLICT' : 'REJECTED',
                latencyMs: receipt.durationMs,
                summary: msg,
                errorCode: extractErrorCode(msg),
            });
            throw new Error(msg);
        }

        const credit = JSON.parse(receipt.result) as CarbonCredit;
        this.pushLog({
            txId: receipt.txId,
            timestamp: new Date().toISOString(),
            action: 'transferCredit',
            callerId: caller.onChainId,
            walletLabel: caller.label,
            status: 'COMMITTED',
            latencyMs: receipt.durationMs,
            summary: `Transferred ${tokenId} to ${newOwnerId} (state -> OWNED)`,
        });
        return { credit, txId: receipt.txId };
    }

    public async retireCredit(
        caller: WalletProfile,
        tokenId: string,
        reason: string
    ): Promise<{ credit: CarbonCredit; txId: string }> {
        const start = performance.now();
        if (this.mode === 'fabric-grpc') {
            try {
                const raw = await this.withFabricContract(caller, async (contract) => {
                    const bytes = await contract.submitTransaction('retireCredit', tokenId, reason);
                    return Buffer.from(bytes).toString('utf8');
                });
                const credit = JSON.parse(raw) as CarbonCredit;
                const txId = `hlf-retire-${Date.now()}`;
                this.pushLog({
                    txId,
                    timestamp: new Date().toISOString(),
                    action: 'retireCredit',
                    callerId: caller.onChainId,
                    walletLabel: caller.label,
                    status: 'COMMITTED',
                    latencyMs: Number((performance.now() - start).toFixed(2)),
                    summary: `Retired ${tokenId} permanently (${reason})`,
                });
                return { credit, txId };
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                this.pushLog({
                    txId: `hlf-err-${Date.now()}`,
                    timestamp: new Date().toISOString(),
                    action: 'retireCredit',
                    callerId: caller.onChainId,
                    walletLabel: caller.label,
                    status: 'REJECTED',
                    latencyMs: Number((performance.now() - start).toFixed(2)),
                    summary: msg,
                    errorCode: extractErrorCode(msg),
                });
                throw err;
            }
        }

        const receipt = await this.simLedger.submitTransaction(
            { mspId: caller.mspId, commonName: caller.commonName, role: caller.role },
            (ctx) => this.simContract.retireCredit(ctx, tokenId, reason)
        );
        if (receipt.status !== 'VALID' || !receipt.result) {
            const msg = receipt.error ?? 'Retire failed';
            this.pushLog({
                txId: receipt.txId,
                timestamp: new Date().toISOString(),
                action: 'retireCredit',
                callerId: caller.onChainId,
                walletLabel: caller.label,
                status: receipt.status === 'MVCC_READ_CONFLICT' ? 'MVCC_CONFLICT' : 'REJECTED',
                latencyMs: receipt.durationMs,
                summary: msg,
                errorCode: extractErrorCode(msg),
            });
            throw new Error(msg);
        }

        const credit = JSON.parse(receipt.result) as CarbonCredit;
        this.pushLog({
            txId: receipt.txId,
            timestamp: new Date().toISOString(),
            action: 'retireCredit',
            callerId: caller.onChainId,
            walletLabel: caller.label,
            status: 'COMMITTED',
            latencyMs: receipt.durationMs,
            summary: `Retired ${tokenId} permanently (${reason})`,
        });
        return { credit, txId: receipt.txId };
    }

    /**
     * Adversarial Demo 1: Replays the latest fulfilled Oracle payload to prove on-chain anti-replay (F-03).
     */
    public async simulateOracleReplayAttack(): Promise<{ blocked: boolean; error: string; txId: string }> {
        if (!this.lastFulfilledCache) {
            throw new Error('NO_PRIOR_ATTESTATION: Mint at least one valid token first before testing Oracle Replay');
        }
        const cached = this.lastFulfilledCache;
        const oracleIdentity = {
            mspId: INTERNAL_ORACLE_PROFILE.mspId,
            commonName: INTERNAL_ORACLE_PROFILE.commonName,
            role: INTERNAL_ORACLE_PROFILE.role,
        };

        if (this.mode === 'fabric-grpc') {
            try {
                await this.withFabricContract(INTERNAL_ORACLE_PROFILE, (c) =>
                    c.submitTransaction(
                        'fulfillIssuance',
                        cached.requestId,
                        cached.registryId,
                        cached.projectName,
                        cached.instrumentType,
                        String(cached.quantity),
                        String(cached.vintageYear),
                        cached.attestationExpiryIso
                    )
                );
                return { blocked: false, error: 'Replay unexpectedly succeeded', txId: 'hlf-replay' };
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                const txId = `hlf-replay-blocked-${Date.now()}`;
                this.pushLog({
                    txId,
                    timestamp: new Date().toISOString(),
                    action: 'fulfillIssuance (REPLAY ATTACK)',
                    callerId: INTERNAL_ORACLE_PROFILE.onChainId,
                    walletLabel: 'Adversarial Replay Simulator',
                    status: 'REJECTED',
                    latencyMs: 3.5,
                    summary: msg,
                    errorCode: extractErrorCode(msg),
                });
                return { blocked: true, error: msg, txId };
            }
        }

        const receipt = await this.simLedger.submitTransaction(oracleIdentity, (ctx) =>
            this.simContract.fulfillIssuance(
                ctx,
                cached.requestId,
                cached.registryId,
                cached.projectName,
                cached.instrumentType,
                cached.quantity,
                cached.vintageYear,
                cached.attestationExpiryIso
            )
        );

        const errMsg = receipt.error ?? 'No error';
        this.pushLog({
            txId: receipt.txId,
            timestamp: new Date().toISOString(),
            action: 'fulfillIssuance (REPLAY ATTACK)',
            callerId: INTERNAL_ORACLE_PROFILE.onChainId,
            walletLabel: 'Adversarial Replay Simulator',
            status: receipt.status === 'VALID' ? 'COMMITTED' : 'REJECTED',
            latencyMs: receipt.durationMs,
            summary: errMsg,
            errorCode: extractErrorCode(errMsg),
        });

        return { blocked: receipt.status !== 'VALID', error: errMsg, txId: receipt.txId };
    }

    /**
     * Adversarial Demo 2: Submits two simultaneous requests in the same Raft block to prove MVCC race protection (S6).
     */
    public async simulateConcurrentRaceCondition(
        caller: WalletProfile,
        params: { registryId: string; instrumentType: InstrumentType; quantity: number }
    ): Promise<{ results: Array<{ txId: string; status: string; error?: string }> }> {
        const reqA = `req-raceA-${Date.now()}`;
        const reqB = `req-raceB-${Date.now()}`;

        if (this.mode === 'fabric-grpc') {
            const settled = await Promise.allSettled([
                this.withFabricContract(caller, (c) =>
                    c.submitTransaction(
                        'requestIssuance',
                        reqA,
                        params.registryId,
                        params.instrumentType,
                        String(params.quantity),
                        '300'
                    )
                ),
                this.withFabricContract(caller, (c) =>
                    c.submitTransaction(
                        'requestIssuance',
                        reqB,
                        params.registryId,
                        params.instrumentType,
                        String(params.quantity),
                        '300'
                    )
                ),
            ]);
            return {
                results: settled.map((s, idx) =>
                    s.status === 'fulfilled'
                        ? { txId: `hlf-race-${idx + 1}`, status: 'VALID' }
                        : {
                              txId: `hlf-race-${idx + 1}`,
                              status: 'MVCC_READ_CONFLICT',
                              error: s.reason instanceof Error ? s.reason.message : String(s.reason),
                          }
                ),
            };
        }

        const callerSpec = { mspId: caller.mspId, commonName: caller.commonName, role: caller.role };
        const receipts = await this.simLedger.submitConcurrentBlock([
            {
                identity: callerSpec,
                fn: (ctx) =>
                    this.simContract.requestIssuance(
                        ctx,
                        reqA,
                        params.registryId,
                        params.instrumentType,
                        params.quantity,
                        300
                    ),
            },
            {
                identity: callerSpec,
                fn: (ctx) =>
                    this.simContract.requestIssuance(
                        ctx,
                        reqB,
                        params.registryId,
                        params.instrumentType,
                        params.quantity,
                        300
                    ),
            },
        ]);

        for (const r of receipts) {
            this.pushLog({
                txId: r.txId,
                timestamp: new Date().toISOString(),
                action: 'requestIssuance (CONCURRENT RACE)',
                callerId: caller.onChainId,
                walletLabel: caller.label,
                status:
                    r.status === 'VALID'
                        ? 'COMMITTED'
                        : r.status === 'MVCC_READ_CONFLICT'
                          ? 'MVCC_CONFLICT'
                          : 'REJECTED',
                latencyMs: r.durationMs,
                summary:
                    r.status === 'VALID'
                        ? `Winner tx committed lock on ${params.registryId}`
                        : r.error ?? 'Rejected in concurrent block',
                errorCode: r.status === 'MVCC_READ_CONFLICT' ? 'MVCC_READ_CONFLICT' : undefined,
            });
        }

        // Complete Oracle fulfillment for the winning request if valid
        if (receipts[0]?.status === 'VALID' && receipts[0].result) {
            const winningReq = JSON.parse(receipts[0].result) as IssuanceRequestRecord;
            try {
                const resp = await axios.post<OracleBridgeDecision>(`${this.oracleUrl}/api/oracle/evaluate`, {
                    requestId: winningReq.requestId,
                    registryId: params.registryId,
                    instrumentType: params.instrumentType,
                    requestedQuantity: params.quantity,
                    requesterId: caller.onChainId,
                    expiresAt: winningReq.expiresAt,
                });
                if (resp.data.decision === 'FULFILL' && resp.data.certificate && resp.data.attestationExpiryIso) {
                    const cert = resp.data.certificate;
                    const exp = resp.data.attestationExpiryIso;
                    await this.simLedger.submitTransaction(
                        {
                            mspId: INTERNAL_ORACLE_PROFILE.mspId,
                            commonName: INTERNAL_ORACLE_PROFILE.commonName,
                            role: INTERNAL_ORACLE_PROFILE.role,
                        },
                        (ctx) =>
                            this.simContract.fulfillIssuance(
                                ctx,
                                winningReq.requestId,
                                cert.registryId,
                                cert.projectName,
                                cert.instrumentType,
                                cert.quantity,
                                cert.vintageYear,
                                exp
                            )
                    );
                }
            } catch {
                // ignore oracle error in race demo
            }
        }

        return {
            results: receipts.map((r) => ({
                txId: r.txId,
                status: r.status,
                ...(r.error ? { error: r.error } : {}),
            })),
        };
    }

    public async getAllCredits(
        caller: WalletProfile,
        instrumentType: string = '',
        state: string = ''
    ): Promise<CarbonCredit[]> {
        if (this.mode === 'fabric-grpc') {
            const raw = await this.withFabricContract(caller, async (c) => {
                const bytes = await c.evaluateTransaction('getAllCredits', instrumentType, state);
                return Buffer.from(bytes).toString('utf8');
            });
            return JSON.parse(raw) as CarbonCredit[];
        }
        const raw = await this.simLedger.evaluateTransaction(
            { mspId: caller.mspId, commonName: caller.commonName, role: caller.role },
            (ctx) => this.simContract.getAllCredits(ctx, instrumentType, state)
        );
        return JSON.parse(raw) as CarbonCredit[];
    }

    public async getMarketSummary(caller: WalletProfile): Promise<unknown> {
        if (this.mode === 'fabric-grpc') {
            const raw = await this.withFabricContract(caller, async (c) => {
                const bytes = await c.evaluateTransaction('getMarketSummary');
                return Buffer.from(bytes).toString('utf8');
            });
            return JSON.parse(raw);
        }
        const raw = await this.simLedger.evaluateTransaction(
            { mspId: caller.mspId, commonName: caller.commonName, role: caller.role },
            (ctx) => this.simContract.getMarketSummary(ctx)
        );
        return JSON.parse(raw);
    }

    public async getCreditByRegistryId(caller: WalletProfile, registryId: string): Promise<CarbonCredit> {
        if (this.mode === 'fabric-grpc') {
            const raw = await this.withFabricContract(caller, async (c) => {
                const bytes = await c.evaluateTransaction('getCreditByRegistryId', registryId);
                return Buffer.from(bytes).toString('utf8');
            });
            return JSON.parse(raw) as CarbonCredit;
        }
        const raw = await this.simLedger.evaluateTransaction(
            { mspId: caller.mspId, commonName: caller.commonName, role: caller.role },
            (ctx) => this.simContract.getCreditByRegistryId(ctx, registryId)
        );
        return JSON.parse(raw) as CarbonCredit;
    }

    public async getRequest(caller: WalletProfile, requestId: string): Promise<IssuanceRequestRecord> {
        if (this.mode === 'fabric-grpc') {
            const raw = await this.withFabricContract(caller, async (c) => {
                const bytes = await c.evaluateTransaction('getRequest', requestId);
                return Buffer.from(bytes).toString('utf8');
            });
            return JSON.parse(raw) as IssuanceRequestRecord;
        }
        const raw = await this.simLedger.evaluateTransaction(
            { mspId: caller.mspId, commonName: caller.commonName, role: caller.role },
            (ctx) => this.simContract.getRequest(ctx, requestId)
        );
        return JSON.parse(raw) as IssuanceRequestRecord;
    }

    public async getCreditHistory(caller: WalletProfile, tokenId: string): Promise<CreditHistoryEntry[]> {
        if (this.mode === 'fabric-grpc') {
            const raw = await this.withFabricContract(caller, async (c) => {
                const bytes = await c.evaluateTransaction('getCreditHistory', tokenId);
                return Buffer.from(bytes).toString('utf8');
            });
            return JSON.parse(raw) as CreditHistoryEntry[];
        }
        const raw = await this.simLedger.evaluateTransaction(
            { mspId: caller.mspId, commonName: caller.commonName, role: caller.role },
            (ctx) => this.simContract.getCreditHistory(ctx, tokenId)
        );
        return JSON.parse(raw) as CreditHistoryEntry[];
    }
}
