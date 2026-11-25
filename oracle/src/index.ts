import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import { startFabricOracleEventBridge } from './fabricOracleClient';
import { OracleEngine, ValidationRequestEvent } from './oracleEngine';
import { buildRegistryApp, createRegistryStore } from './registryApp';

async function bootstrap(): Promise<void> {
    const oraclePort = Number(process.env.PORT ?? 4000);
    const registryPort = Number(process.env.REGISTRY_PORT ?? 4001);
    const registryBaseUrl = process.env.REGISTRY_BASE_URL ?? `http://localhost:${registryPort}`;

    // 1. Start Simulated External Carbon Registry Service (PostgreSQL with automatic seed fallback)
    const registryStore = await createRegistryStore(process.env.DATABASE_URL);
    const registryApp = buildRegistryApp(registryStore);
    registryApp.listen(registryPort, () => {
        console.log(
            `[Registry API] Simulated Carbon Registry (${registryStore.mode}) listening on http://localhost:${registryPort}`
        );
    });

    // 2. Initialize Authorized Oracle Engine
    const engine = new OracleEngine({
        registryBaseUrl,
        timeoutMs: Number(process.env.ORACLE_HTTP_TIMEOUT_MS ?? 2500),
        maxRetries: Number(process.env.ORACLE_MAX_RETRIES ?? 3),
        attestationTtlSeconds: Number(process.env.ORACLE_ATTESTATION_TTL_SECONDS ?? 180),
    });

    // 3. Optionally attach to live Hyperledger Fabric network event stream
    const fabricEnabled = process.env.FABRIC_ENABLED === 'true';
    if (fabricEnabled) {
        try {
            await startFabricOracleEventBridge(
                {
                    peerEndpoint: process.env.FABRIC_PEER_ENDPOINT ?? 'localhost:7051',
                    peerHostAlias: process.env.FABRIC_PEER_HOST_ALIAS ?? 'peer0.org1.example.com',
                    channelName: process.env.FABRIC_CHANNEL ?? 'carbon',
                    chaincodeName: process.env.FABRIC_CHAINCODE ?? 'carbon',
                    mspId: process.env.FABRIC_MSP_ID ?? 'Org1MSP',
                    certPath: process.env.FABRIC_CERT ?? '',
                    keyPath: process.env.FABRIC_KEY ?? '',
                    tlsCertPath: process.env.FABRIC_TLS_CERT ?? '',
                },
                engine
            );
            console.log('[Oracle] Attached to live Hyperledger Fabric ValidationRequested event stream');
        } catch (err) {
            console.error('[Oracle] Failed to connect to live Fabric peer, continuing in HTTP bridge mode:', err);
        }
    }

    // 4. Start Oracle HTTP Diagnostic & Bridge API
    const app = express();
    app.use(cors());
    app.use(express.json());

    app.get('/health', (_req, res) => {
        res.json({
            ok: true,
            fabricEventStreamEnabled: fabricEnabled,
            registryBaseUrl,
            registryStorageMode: registryStore.mode,
            registryFaultMode: registryStore.getFaultMode(),
        });
    });

    app.get('/api/oracle/logs', (_req, res) => {
        res.json({ logs: engine.getAuditLogs() });
    });

    app.post('/api/oracle/evaluate', async (req, res) => {
        const event = req.body as ValidationRequestEvent;
        if (!event?.requestId || !event?.registryId || !event?.instrumentType || !event?.requestedQuantity) {
            res.status(400).json({ error: 'Missing required ValidationRequestEvent fields' });
            return;
        }

        const result = await engine.evaluateRequest(event);
        engine.recordAudit({
            timestamp: new Date().toISOString(),
            requestId: event.requestId,
            registryId: event.registryId,
            decision: result.decision,
            attempts: result.attempts,
            latencyMs: result.latencyMs,
            reasonOrProject: result.decision === 'FULFILL' ? result.certificate.projectName : result.reason,
            onChainTxStatus: fabricEnabled ? 'SUBMITTED' : 'SKIPPED_LOCAL_MODE',
        });

        res.json(result);
    });

    app.listen(oraclePort, () => {
        console.log(`[Oracle] Authorized Oracle service listening on http://localhost:${oraclePort}`);
    });
}

if (require.main === module) {
    void bootstrap();
}
