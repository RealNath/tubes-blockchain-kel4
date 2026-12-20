import axios, { AxiosError } from 'axios';
import { InstrumentType, RegistryCertificate } from './syntheticDataset';

export interface ValidationRequestEvent {
    requestId: string;
    registryId: string;
    instrumentType: InstrumentType;
    requestedQuantity: number;
    requesterId: string;
    expiresAt: string;
}

export interface OracleEvaluationOptions {
    registryBaseUrl: string;
    timeoutMs: number;
    maxRetries: number;
    baseBackoffMs?: number;
    attestationTtlSeconds: number;
}

export type OracleDecisionResult =
    | {
          decision: 'FULFILL';
          requestId: string;
          certificate: RegistryCertificate;
          attestationExpiryIso: string;
          attempts: number;
          latencyMs: number;
      }
    | {
          decision: 'REJECT_FAIL_CLOSED';
          requestId: string;
          registryId: string;
          reason: string;
          attempts: number;
          latencyMs: number;
      };

export interface OracleAuditLogEntry {
    timestamp: string;
    requestId: string;
    registryId: string;
    decision: 'FULFILL' | 'REJECT_FAIL_CLOSED' | 'DUPLICATE_SKIPPED';
    attempts: number;
    latencyMs: number;
    reasonOrProject: string;
    onChainTxStatus?: 'SUBMITTED' | 'SKIPPED_LOCAL_MODE' | 'CHAINCODE_ERROR';
    onChainError?: string;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function isValidCertificatePayload(data: unknown): data is RegistryCertificate {
    if (!data || typeof data !== 'object') {
        return false;
    }
    const obj = data as Record<string, unknown>;
    return (
        typeof obj.registryId === 'string' &&
        obj.registryId.length > 0 &&
        typeof obj.projectName === 'string' &&
        obj.projectName.length > 0 &&
        (obj.instrumentType === 'OFFSET_CREDIT' || obj.instrumentType === 'ETS_ALLOWANCE') &&
        typeof obj.quantity === 'number' &&
        Number.isSafeInteger(obj.quantity) &&
        obj.quantity > 0 &&
        typeof obj.vintageYear === 'number' &&
        typeof obj.registryStatus === 'string' &&
        typeof obj.eligibleForTokenization === 'boolean'
    );
}

export class OracleEngine {
    private readonly processedRequests = new Set<string>();
    private readonly auditLogs: OracleAuditLogEntry[] = [];
    private readonly options: OracleEvaluationOptions;

    public constructor(options: OracleEvaluationOptions) {
        this.options = options;
    }

    public getAuditLogs(): OracleAuditLogEntry[] {
        return [...this.auditLogs].reverse();
    }

    public recordAudit(entry: OracleAuditLogEntry): void {
        this.auditLogs.push(entry);
        if (this.auditLogs.length > 500) {
            this.auditLogs.shift();
        }
    }

    /**
     * Queries the External Carbon Registry REST API with bounded retries & exponential backoff.
     * Enforces strict schema validation, context matching, and fail-closed rejection (NF-04, F-01, F-03).
     */
    public async evaluateRequest(event: ValidationRequestEvent): Promise<OracleDecisionResult> {
        const start = performance.now();

        if (this.processedRequests.has(event.requestId)) {
            const latencyMs = Number((performance.now() - start).toFixed(2));
            this.recordAudit({
                timestamp: new Date().toISOString(),
                requestId: event.requestId,
                registryId: event.registryId,
                decision: 'DUPLICATE_SKIPPED',
                attempts: 0,
                latencyMs,
                reasonOrProject: 'ORACLE_LOCAL_REPLAY_GUARD: requestId already processed by Oracle',
            });
            return {
                decision: 'REJECT_FAIL_CLOSED',
                requestId: event.requestId,
                registryId: event.registryId,
                reason: `ORACLE_REPLAY_GUARD: Request '${event.requestId}' was already processed`,
                attempts: 0,
                latencyMs,
            };
        }

        const url = `${this.options.registryBaseUrl.replace(/\/$/, '')}/api/v1/registry/certificates/${encodeURIComponent(
            event.registryId
        )}`;
        const maxAttempts = Math.max(1, this.options.maxRetries);
        const baseBackoff = this.options.baseBackoffMs ?? 250;

        let lastNetworkError = 'Unknown external registry error';
        let attempts = 0;

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            attempts = attempt;
            try {
                const response = await axios.get<unknown>(url, {
                    timeout: this.options.timeoutMs,
                    validateStatus: (status) => status < 500,
                });

                const latencyMs = Number((performance.now() - start).toFixed(2));

                if (response.status === 404) {
                    this.processedRequests.add(event.requestId);
                    return {
                        decision: 'REJECT_FAIL_CLOSED',
                        requestId: event.requestId,
                        registryId: event.registryId,
                        reason: `CERTIFICATE_NOT_FOUND: '${event.registryId}' does not exist in external Registry`,
                        attempts,
                        latencyMs,
                    };
                }

                if (response.status !== 200 || !isValidCertificatePayload(response.data)) {
                    this.processedRequests.add(event.requestId);
                    return {
                        decision: 'REJECT_FAIL_CLOSED',
                        requestId: event.requestId,
                        registryId: event.registryId,
                        reason: `INVALID_REGISTRY_PAYLOAD: Corrupted or unexpected schema from Registry (HTTP ${response.status})`,
                        attempts,
                        latencyMs,
                    };
                }

                const cert = response.data;

                if (cert.registryId !== event.registryId) {
                    this.processedRequests.add(event.requestId);
                    return {
                        decision: 'REJECT_FAIL_CLOSED',
                        requestId: event.requestId,
                        registryId: event.registryId,
                        reason: `REGISTRY_ID_MISMATCH: Expected '${event.registryId}', got '${cert.registryId}'`,
                        attempts,
                        latencyMs,
                    };
                }

                if (cert.registryStatus !== 'VERIFIED_ACTIVE' || !cert.eligibleForTokenization) {
                    this.processedRequests.add(event.requestId);
                    return {
                        decision: 'REJECT_FAIL_CLOSED',
                        requestId: event.requestId,
                        registryId: event.registryId,
                        reason: `CERTIFICATE_NOT_ELIGIBLE: Registry status is '${cert.registryStatus}' (eligible=${cert.eligibleForTokenization})`,
                        attempts,
                        latencyMs,
                    };
                }

                if (cert.instrumentType !== event.instrumentType) {
                    this.processedRequests.add(event.requestId);
                    return {
                        decision: 'REJECT_FAIL_CLOSED',
                        requestId: event.requestId,
                        registryId: event.registryId,
                        reason: `INSTRUMENT_MISMATCH: Requested '${event.instrumentType}', Registry holds '${cert.instrumentType}'`,
                        attempts,
                        latencyMs,
                    };
                }

                if (cert.quantity !== event.requestedQuantity) {
                    this.processedRequests.add(event.requestId);
                    return {
                        decision: 'REJECT_FAIL_CLOSED',
                        requestId: event.requestId,
                        registryId: event.registryId,
                        reason: `QUANTITY_MISMATCH: Requested ${event.requestedQuantity} tCO2e, Registry holds ${cert.quantity} tCO2e`,
                        attempts,
                        latencyMs,
                    };
                }

                this.processedRequests.add(event.requestId);
                const attestationExpiryIso = new Date(
                    Date.now() + this.options.attestationTtlSeconds * 1000
                ).toISOString();

                return {
                    decision: 'FULFILL',
                    requestId: event.requestId,
                    certificate: cert,
                    attestationExpiryIso,
                    attempts,
                    latencyMs,
                };
            } catch (err) {
                const axiosErr = err as AxiosError;
                lastNetworkError = axiosErr.code
                    ? `${axiosErr.code}: ${axiosErr.message}`
                    : err instanceof Error
                      ? err.message
                      : String(err);

                if (attempt < maxAttempts) {
                    await sleep(baseBackoff * Math.pow(2, attempt - 1));
                }
            }
        }

        // Fail-Closed (NF-04): Exhausted all retries -> refuse to issue token
        const latencyMs = Number((performance.now() - start).toFixed(2));
        return {
            decision: 'REJECT_FAIL_CLOSED',
            requestId: event.requestId,
            registryId: event.registryId,
            reason: `FAIL_CLOSED_REGISTRY_UNREACHABLE: Exhausted ${attempts} attempts (${lastNetworkError})`,
            attempts,
            latencyMs,
        };
    }
}
