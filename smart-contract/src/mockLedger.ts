import { Context } from 'fabric-contract-api';

export interface MockIdentitySpec {
    mspId: string;
    commonName: string;
    role?: string | null;
}

interface VersionedValue {
    value: Buffer;
    version: number;
}

interface HistoryRecord {
    txId: string;
    timestampEpochMs: number;
    isDelete: boolean;
    value: Buffer | null;
}

export interface SimulatedTxProposal<T = string> {
    txId: string;
    identity: MockIdentitySpec;
    timestampEpochMs?: number;
    fn: (ctx: Context) => Promise<T>;
}

export interface SimulatedTxReceipt<T = string> {
    txId: string;
    status: 'VALID' | 'ENDORSEMENT_FAILED' | 'MVCC_READ_CONFLICT';
    result?: T;
    error?: string;
    events: Array<{ name: string; payload: unknown }>;
    durationMs: number;
}

/**
 * Faithful Hyperledger Fabric Execute–Order–Validate & MVCC Read-Write Set simulator
 * for deterministic unit testing and reproducible concurrency (race-condition) benchmarks.
 */
export class FabricMvccLedgerSimulator {
    private worldState = new Map<string, VersionedValue>();
    private history = new Map<string, HistoryRecord[]>();
    private txCounter = 0;
    private versionCounter = 1;

    public createEndorsementSession(
        identity: MockIdentitySpec,
        txId: string,
        timestampEpochMs: number = Date.now()
    ): {
        ctx: Context;
        commitIfValid: () => { ok: true } | { ok: false; code: 'MVCC_READ_CONFLICT'; conflictKey: string };
        events: Array<{ name: string; payload: unknown }>;
    } {
        const readSet = new Map<string, number>();
        const writeSet = new Map<string, { isDelete: boolean; value: Buffer | null }>();
        const events: Array<{ name: string; payload: unknown }> = [];

        const recordRead = (key: string): Buffer => {
            if (writeSet.has(key)) {
                const pending = writeSet.get(key)!;
                return pending.isDelete || !pending.value ? Buffer.alloc(0) : Buffer.from(pending.value);
            }
            const current = this.worldState.get(key);
            if (!readSet.has(key)) {
                readSet.set(key, current ? current.version : 0);
            }
            return current ? Buffer.from(current.value) : Buffer.alloc(0);
        };

        const seconds = Math.floor(timestampEpochMs / 1000);
        const nanos = (timestampEpochMs % 1000) * 1_000_000;

        const stub = {
            getTxID: () => txId,
            getTxTimestamp: () => ({ seconds, nanos }),
            getState: async (key: string): Promise<Uint8Array> => recordRead(key),
            putState: async (key: string, value: Uint8Array | Buffer): Promise<void> => {
                writeSet.set(key, { isDelete: false, value: Buffer.from(value) });
            },
            deleteState: async (key: string): Promise<void> => {
                writeSet.set(key, { isDelete: true, value: null });
            },
            setEvent: (name: string, payload: Uint8Array | Buffer): void => {
                let parsed: unknown = Buffer.from(payload).toString('utf8');
                try {
                    parsed = JSON.parse(parsed as string);
                } catch {
                    // keep string
                }
                events.push({ name, payload: parsed });
            },
            getStateByRange: async (startKey: string, endKey: string) => {
                const allKeys = Array.from(this.worldState.keys())
                    .filter((k) => k >= startKey && k < endKey)
                    .sort();
                let idx = 0;
                return {
                    next: async () => {
                        if (idx >= allKeys.length) {
                            return { done: true, value: undefined };
                        }
                        const key = allKeys[idx++]!;
                        const val = recordRead(key);
                        return {
                            done: idx >= allKeys.length,
                            value: { key, value: val },
                        };
                    },
                    close: async () => undefined,
                };
            },
            getQueryResult: async (queryJson: string) => {
                const parsed = JSON.parse(queryJson) as { selector?: Record<string, unknown> };
                const selector = parsed.selector ?? {};
                const matched: Array<{ key: string; value: Buffer }> = [];

                for (const [key, entry] of this.worldState.entries()) {
                    readSet.set(key, entry.version);
                    try {
                        const doc = JSON.parse(entry.value.toString('utf8')) as Record<string, unknown>;
                        const isMatch = Object.entries(selector).every(([field, expected]) => doc[field] === expected);
                        if (isMatch) {
                            matched.push({ key, value: Buffer.from(entry.value) });
                        }
                    } catch {
                        // ignore non-json
                    }
                }

                let idx = 0;
                return {
                    next: async () => {
                        if (idx >= matched.length) {
                            return { done: true, value: undefined };
                        }
                        const item = matched[idx++]!;
                        return {
                            done: idx >= matched.length,
                            value: item,
                        };
                    },
                    close: async () => undefined,
                };
            },
            getHistoryForKey: async (key: string) => {
                const items = this.history.get(key) ?? [];
                let idx = 0;
                return {
                    next: async () => {
                        if (idx >= items.length) {
                            return { done: true, value: undefined };
                        }
                        const item = items[idx++]!;
                        const sec = Math.floor(item.timestampEpochMs / 1000);
                        const nan = (item.timestampEpochMs % 1000) * 1_000_000;
                        return {
                            done: idx >= items.length,
                            value: {
                                txId: item.txId,
                                timestamp: { seconds: sec, nanos: nan },
                                isDelete: item.isDelete,
                                value: item.value ?? Buffer.alloc(0),
                            },
                        };
                    },
                    close: async () => undefined,
                };
            },
        };

        const clientIdentity = {
            getMSPID: () => identity.mspId,
            getID: () =>
                `x509::/C=ID/ST=Jawa Barat/L=Bandung/O=${identity.mspId}/CN=${identity.commonName}::/C=ID/O=CA/CN=ca.${identity.mspId}`,
            getAttributeValue: (attrName: string): string | null => {
                if (attrName === 'role') {
                    return identity.role ?? null;
                }
                return null;
            },
        };

        const ctx = {
            stub,
            clientIdentity,
        } as unknown as Context;

        const commitIfValid = (): { ok: true } | { ok: false; code: 'MVCC_READ_CONFLICT'; conflictKey: string } => {
            for (const [key, readVersion] of readSet.entries()) {
                const current = this.worldState.get(key);
                const currentVersion = current ? current.version : 0;
                if (currentVersion !== readVersion) {
                    return { ok: false, code: 'MVCC_READ_CONFLICT', conflictKey: key };
                }
            }

            for (const [key, mutation] of writeSet.entries()) {
                const nextVersion = this.versionCounter++;
                if (mutation.isDelete || !mutation.value) {
                    this.worldState.delete(key);
                } else {
                    this.worldState.set(key, {
                        value: Buffer.from(mutation.value),
                        version: nextVersion,
                    });
                }

                const histList = this.history.get(key) ?? [];
                histList.push({
                    txId,
                    timestampEpochMs,
                    isDelete: mutation.isDelete,
                    value: mutation.value ? Buffer.from(mutation.value) : null,
                });
                this.history.set(key, histList);
            }

            return { ok: true };
        };

        return { ctx, commitIfValid, events };
    }

    /**
     * Submits a single transaction through Execute -> Order -> Validate.
     */
    public async submitTransaction<T = string>(
        identity: MockIdentitySpec,
        fn: (ctx: Context) => Promise<T>,
        timestampEpochMs: number = Date.now()
    ): Promise<SimulatedTxReceipt<T>> {
        const txId = `tx-${String(++this.txCounter).padStart(6, '0')}`;
        const start = performance.now();
        const session = this.createEndorsementSession(identity, txId, timestampEpochMs);

        try {
            const result = await fn(session.ctx);
            const validation = session.commitIfValid();
            const durationMs = Number((performance.now() - start).toFixed(3));
            if (!validation.ok) {
                return {
                    txId,
                    status: 'MVCC_READ_CONFLICT',
                    error: `MVCC_READ_CONFLICT on key '${validation.conflictKey}'`,
                    events: [],
                    durationMs,
                };
            }
            return {
                txId,
                status: 'VALID',
                result,
                events: session.events,
                durationMs,
            };
        } catch (err) {
            const durationMs = Number((performance.now() - start).toFixed(3));
            return {
                txId,
                status: 'ENDORSEMENT_FAILED',
                error: err instanceof Error ? err.message : String(err),
                events: [],
                durationMs,
            };
        }
    }

    /**
     * Simulates concurrent transactions endorsed against the SAME block height snapshot
     * and then ordered into the same Raft block (Execute in parallel -> Order -> Validate sequentially).
     */
    public async submitConcurrentBlock<T = string>(
        proposals: Array<{
            identity: MockIdentitySpec;
            fn: (ctx: Context) => Promise<T>;
            timestampEpochMs?: number;
        }>
    ): Promise<Array<SimulatedTxReceipt<T>>> {
        // Phase 1: Execute (Endorse) all proposals concurrently against current World State snapshot
        const endorsed = await Promise.all(
            proposals.map(async (p) => {
                const txId = `tx-${String(++this.txCounter).padStart(6, '0')}`;
                const start = performance.now();
                const session = this.createEndorsementSession(
                    p.identity,
                    txId,
                    p.timestampEpochMs ?? Date.now()
                );
                try {
                    const result = await p.fn(session.ctx);
                    return { txId, start, session, ok: true as const, result };
                } catch (err) {
                    return {
                        txId,
                        start,
                        session,
                        ok: false as const,
                        error: err instanceof Error ? err.message : String(err),
                    };
                }
            })
        );

        // Phase 2 & 3: Raft Order & Peer MVCC Validate sequentially
        return endorsed.map((entry) => {
            const durationMs = Number((performance.now() - entry.start).toFixed(3));
            if (!entry.ok) {
                return {
                    txId: entry.txId,
                    status: 'ENDORSEMENT_FAILED',
                    error: entry.error,
                    events: [],
                    durationMs,
                };
            }

            const validation = entry.session.commitIfValid();
            if (!validation.ok) {
                return {
                    txId: entry.txId,
                    status: 'MVCC_READ_CONFLICT',
                    error: `MVCC_READ_CONFLICT on key '${validation.conflictKey}'`,
                    events: [],
                    durationMs,
                };
            }

            return {
                txId: entry.txId,
                status: 'VALID',
                result: entry.result,
                events: entry.session.events,
                durationMs,
            };
        });
    }

    public async evaluateTransaction<T = string>(
        identity: MockIdentitySpec,
        fn: (ctx: Context) => Promise<T>
    ): Promise<T> {
        const session = this.createEndorsementSession(identity, 'query-readonly', Date.now());
        return fn(session.ctx);
    }
}
