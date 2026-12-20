import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import axios from 'axios';
import express from 'express';
import { OracleEngine } from '../../oracle/src/oracleEngine';
import { buildRegistryApp, createRegistryStore, RegistryStore } from '../../oracle/src/registryApp';
import { buildBackendApp } from '../src/index';

describe('Backend Gateway End-to-End Integration with Oracle & Simulated Registry', () => {
    let regStore: RegistryStore;
    let regServer: http.Server;
    let oracleServer: http.Server;
    let backendServer: http.Server;
    let backendBase = '';

    before(async () => {
        regStore = await createRegistryStore();
        regServer = buildRegistryApp(regStore).listen(0);
        const regPort = (regServer.address() as { port: number }).port;
        const regUrl = `http://127.0.0.1:${regPort}`;

        const oracleEngine = new OracleEngine({
            registryBaseUrl: regUrl,
            timeoutMs: 1000,
            maxRetries: 2,
            baseBackoffMs: 15,
            attestationTtlSeconds: 180,
        });
        const oracleApp = express();
        oracleApp.use(express.json());
        oracleApp.post('/api/oracle/evaluate', async (req, res) => {
            const decision = await oracleEngine.evaluateRequest(req.body);
            res.json(decision);
        });
        oracleApp.get('/api/oracle/logs', (_req, res) => {
            res.json({ logs: oracleEngine.getAuditLogs() });
        });
        oracleServer = oracleApp.listen(0);
        const oraclePort = (oracleServer.address() as { port: number }).port;
        const oracleUrl = `http://127.0.0.1:${oraclePort}`;

        const { app } = buildBackendApp({
            fabricEnabled: false,
            oracleUrl,
            registryUrl: regUrl,
        });
        backendServer = app.listen(0);
        const backendPort = (backendServer.address() as { port: number }).port;
        backendBase = `http://127.0.0.1:${backendPort}`;
    });

    after(async () => {
        backendServer.close();
        oracleServer.close();
        regServer.close();
        await regStore.close();
    });

    it('Runs full lifecycle (Issue -> Transfer -> Retire), blocks Replay & Race Condition via REST API', async () => {
        await assert.rejects(
            () =>
                axios.post(
                    `${backendBase}/api/credits/request-issuance`,
                    {
                        registryId: 'SRN-VCM-2026-0001',
                        instrumentType: 'OFFSET_CREDIT',
                        quantity: 75,
                    },
                    { headers: { 'x-wallet-id': 'unknown-wallet' } }
                ),
            (err: unknown) => {
                assert.equal(axios.isAxiosError(err) && err.response?.status, 400);
                assert.match(
                    axios.isAxiosError(err) ? String(err.response?.data?.errorCode) : '',
                    /UNKNOWN_WALLET/
                );
                return true;
            }
        );

        // 1. Valid issuance by developer-org2
        const mintRes = await axios.post(
            `${backendBase}/api/credits/request-issuance`,
            {
                registryId: 'SRN-VCM-2026-0001',
                instrumentType: 'OFFSET_CREDIT',
                quantity: 75,
            },
            { headers: { 'x-wallet-id': 'developer-org2' } }
        );
        assert.equal(mintRes.status, 201);
        assert.equal(mintRes.data.credit.state, 'ISSUED');

        // 2. Test Oracle Replay Attack -> blocked!
        const replayRes = await axios.post(`${backendBase}/api/security-demo/replay-oracle`);
        assert.equal(replayRes.data.blocked, true);
        assert.match(replayRes.data.error, /ORACLE_REPLAY_DETECTED/);

        // 3. Transfer to Buyer Corp A
        const transferRes = await axios.post(
            `${backendBase}/api/credits/transfer`,
            {
                tokenId: 'TOKEN-SRN-VCM-2026-0001',
                newOwnerId: 'Org2MSP:Admin@org2.example.com',
            },
            { headers: { 'x-wallet-id': 'developer-org2' } }
        );
        assert.equal(transferRes.status, 200);
        assert.equal(transferRes.data.credit.state, 'OWNED');

        // 4. Retire by Buyer Corp A
        const retireRes = await axios.post(
            `${backendBase}/api/credits/retire`,
            {
                tokenId: 'TOKEN-SRN-VCM-2026-0001',
                reason: 'ESG Annual Carbon Neutrality Report 2026',
            },
            { headers: { 'x-wallet-id': 'buyer-corp-a' } }
        );
        assert.equal(retireRes.status, 200);
        assert.equal(retireRes.data.credit.state, 'RETIRED');

        // 5. Concurrent duplicate mint race condition -> 1 VALID, 1 MVCC_READ_CONFLICT
        const raceRes = await axios.post(
            `${backendBase}/api/security-demo/concurrent-mint`,
            {
                registryId: 'SRN-VCM-2026-0002',
                instrumentType: 'OFFSET_CREDIT',
                quantity: 100,
            },
            { headers: { 'x-wallet-id': 'developer-org2' } }
        );
        assert.equal(raceRes.data.results[0].status, 'VALID');
        assert.equal(raceRes.data.results[1].status, 'MVCC_READ_CONFLICT');
    });
});
