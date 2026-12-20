import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import axios from 'axios';
import { OracleEngine } from '../src/oracleEngine';
import { buildRegistryApp, createRegistryStore, RegistryStore } from '../src/registryApp';

describe('Oracle Service & Simulated Registry Integration Tests', () => {
    let store: RegistryStore;
    let server: http.Server;
    let baseUrl = '';

    before(async () => {
        store = await createRegistryStore(); // deterministic memory seed (100 valid + 2 negative)
        const app = buildRegistryApp(store);
        server = app.listen(0);
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 4001;
        baseUrl = `http://127.0.0.1:${port}`;
    });

    after(async () => {
        server.close();
        await store.close();
    });

    it('Seeds 100 valid synthetic credits (70 OFFSET_CREDIT + 30 ETS_ALLOWANCE) plus negative records', async () => {
        const all = await store.getAllCertificates();
        const validOffsets = all.filter((c) => c.instrumentType === 'OFFSET_CREDIT' && c.eligibleForTokenization);
        const validEts = all.filter((c) => c.instrumentType === 'ETS_ALLOWANCE' && c.eligibleForTokenization);
        assert.equal(validOffsets.length, 70);
        assert.equal(validEts.length, 30);
    });

    it('Approves valid active certificate and blocks replay of same requestId', async () => {
        const engine = new OracleEngine({
            registryBaseUrl: baseUrl,
            timeoutMs: 1000,
            maxRetries: 2,
            baseBackoffMs: 20,
            attestationTtlSeconds: 180,
        });

        const decision = await engine.evaluateRequest({
            requestId: 'req-oracle-1',
            registryId: 'SRN-VCM-2026-0001',
            instrumentType: 'OFFSET_CREDIT',
            requestedQuantity: 75,
            requesterId: 'Org2MSP:devA',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
        });

        assert.equal(decision.decision, 'FULFILL');
        assert.equal(decision.attempts, 1);

        // Replay of the exact same requestId is rejected locally as well
        const replay = await engine.evaluateRequest({
            requestId: 'req-oracle-1',
            registryId: 'SRN-VCM-2026-0001',
            instrumentType: 'OFFSET_CREDIT',
            requestedQuantity: 75,
            requesterId: 'Org2MSP:devA',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
        });
        assert.equal(replay.decision, 'REJECT_FAIL_CLOSED');
        assert.match(replay.reason, /ORACLE_REPLAY_GUARD/);
    });

    it('Enforces Fail-Closed (NF-04) on unverified certificate and HTTP 500 outage after bounded retries', async () => {
        const engine = new OracleEngine({
            registryBaseUrl: baseUrl,
            timeoutMs: 500,
            maxRetries: 3,
            baseBackoffMs: 15,
            attestationTtlSeconds: 180,
        });

        // 1. Unverified certificate in Registry -> rejected immediately
        const unverified = await engine.evaluateRequest({
            requestId: 'req-unverified',
            registryId: 'SRN-VCM-2026-UNVERIFIED',
            instrumentType: 'OFFSET_CREDIT',
            requestedQuantity: 100,
            requesterId: 'Org2MSP:devA',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
        });
        assert.equal(unverified.decision, 'REJECT_FAIL_CLOSED');
        assert.match(unverified.reason, /CERTIFICATE_NOT_ELIGIBLE/);

        // 2. Simulated Registry HTTP 500 outage -> retries 3 times then fails closed
        store.setFaultMode('HTTP_500');
        const outage = await engine.evaluateRequest({
            requestId: 'req-outage',
            registryId: 'SRN-VCM-2026-0002',
            instrumentType: 'OFFSET_CREDIT',
            requestedQuantity: 100,
            requesterId: 'Org2MSP:devA',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
        });
        store.setFaultMode('NONE');

        assert.equal(outage.decision, 'REJECT_FAIL_CLOSED');
        assert.equal(outage.attempts, 3);
        assert.match(outage.reason, /FAIL_CLOSED_REGISTRY_UNREACHABLE/);
    });

    it('Rejects an invalid registry fault mode', async () => {
        await assert.rejects(
            () => axios.post(`${baseUrl}/api/v1/registry/fault-mode`, { mode: 'INVALID_MODE' }),
            (err: unknown) => {
                assert.equal(axios.isAxiosError(err) && err.response?.status, 400);
                return true;
            }
        );
    });
});
