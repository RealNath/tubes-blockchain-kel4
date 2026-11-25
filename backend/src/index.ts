import 'dotenv/config';
import axios from 'axios';
import cors from 'cors';
import express, { Express, Request, Response } from 'express';
import { InstrumentType } from 'smart-contract';
import { LedgerGatewayService } from './ledgerGateway';
import { resolveWalletProfile, WALLET_PROFILES } from './walletProfiles';

export function buildBackendApp(opts?: {
    fabricEnabled?: boolean;
    oracleUrl?: string;
    registryUrl?: string;
    testNetworkPath?: string;
}): { app: Express; ledger: LedgerGatewayService } {
    const oracleUrl = opts?.oracleUrl ?? process.env.ORACLE_URL ?? 'http://localhost:4000';
    const registryUrl = opts?.registryUrl ?? process.env.REGISTRY_URL ?? 'http://localhost:4001';

    const ledger = new LedgerGatewayService({
        fabricEnabled: opts?.fabricEnabled ?? process.env.FABRIC_ENABLED === 'true',
        oracleUrl,
        testNetworkPath: opts?.testNetworkPath ?? process.env.FABRIC_TEST_NETWORK_PATH ?? '',
        channelName: process.env.FABRIC_CHANNEL ?? 'carbon',
        chaincodeName: process.env.FABRIC_CHAINCODE ?? 'carbon',
    });

    const app = express();
    app.use(cors());
    app.use(express.json());

    function getCallerFromRequest(req: Request) {
        const headerWallet = req.header('x-wallet-id') ?? 'developer-org2';
        return resolveWalletProfile(headerWallet);
    }

    function sendSafeError(res: Response, err: unknown, fallbackStatus: number = 400): void {
        const rawMessage = err instanceof Error ? err.message : String(err);
        const codeMatch = /^([A-Z0-9_]+):\s*(.*)$/.exec(rawMessage);
        const errorCode = codeMatch?.[1] ?? 'OPERATION_REJECTED';
        const cleanMessage = codeMatch?.[2] ?? rawMessage;
        res.status(fallbackStatus).json({
            ok: false,
            errorCode,
            message: cleanMessage,
        });
    }

    app.get('/health', (_req, res) => {
        res.json({
            ok: true,
            ledgerMode: ledger.mode,
            oracleUrl,
            registryUrl,
            walletCount: WALLET_PROFILES.length,
        });
    });

    app.get('/api/wallets', (_req, res) => {
        res.json({ wallets: WALLET_PROFILES });
    });

    app.get('/api/registry/certificates', async (req, res) => {
        try {
            const instrumentType =
                typeof req.query.instrumentType === 'string' ? req.query.instrumentType : undefined;
            const resp = await axios.get(`${registryUrl.replace(/\/$/, '')}/api/v1/registry/certificates`, {
                params: instrumentType ? { instrumentType } : undefined,
                timeout: 3000,
            });
            const healthResp = await axios
                .get(`${registryUrl.replace(/\/$/, '')}/api/v1/registry/health`, { timeout: 1500 })
                .catch(() => ({ data: { faultMode: 'UNKNOWN', storageMode: 'unknown' } }));
            res.json({
                ...resp.data,
                registryHealth: healthResp.data,
            });
        } catch (err) {
            sendSafeError(res, new Error(`REGISTRY_PROXY_ERROR: ${err instanceof Error ? err.message : String(err)}`), 502);
        }
    });

    app.post('/api/registry/fault-mode', async (req, res) => {
        try {
            const resp = await axios.post(
                `${registryUrl.replace(/\/$/, '')}/api/v1/registry/fault-mode`,
                { mode: req.body?.mode },
                { timeout: 2000 }
            );
            res.json(resp.data);
        } catch (err) {
            sendSafeError(res, err, 502);
        }
    });

    app.get('/api/oracle/logs', async (_req, res) => {
        try {
            const resp = await axios.get(`${oracleUrl.replace(/\/$/, '')}/api/oracle/logs`, { timeout: 2000 });
            res.json(resp.data);
        } catch {
            res.json({ logs: [] });
        }
    });

    app.get('/api/credits', async (req, res) => {
        try {
            const caller = getCallerFromRequest(req);
            const instrumentType = typeof req.query.instrumentType === 'string' ? req.query.instrumentType : '';
            const state = typeof req.query.state === 'string' ? req.query.state : '';
            const [credits, summary] = await Promise.all([
                ledger.getAllCredits(caller, instrumentType, state),
                ledger.getMarketSummary(caller),
            ]);
            res.json({ ok: true, credits, summary });
        } catch (err) {
            sendSafeError(res, err);
        }
    });

    app.get('/api/credits/:tokenId/history', async (req, res) => {
        try {
            const caller = getCallerFromRequest(req);
            const history = await ledger.getCreditHistory(caller, req.params.tokenId ?? '');
            res.json({ ok: true, tokenId: req.params.tokenId, history });
        } catch (err) {
            sendSafeError(res, err, 404);
        }
    });

    app.get('/api/transactions', (_req, res) => {
        res.json({ ok: true, transactions: ledger.getTxLogs() });
    });

    app.post('/api/credits/request-issuance', async (req, res) => {
        try {
            const caller = getCallerFromRequest(req);
            const registryId = String(req.body?.registryId ?? '');
            const instrumentType = String(req.body?.instrumentType ?? '') as InstrumentType;
            const quantity = Number(req.body?.quantity ?? 0);

            const outcome = await ledger.requestAndValidateIssuance(caller, {
                registryId,
                instrumentType,
                quantity,
            });

            if (!outcome.credit) {
                res.status(422).json({
                    ok: false,
                    errorCode: 'ORACLE_VALIDATION_REJECTED',
                    message: outcome.request.rejectionReason ?? 'Oracle rejected certificate validation (fail-closed)',
                    request: outcome.request,
                    txId: outcome.txId,
                });
                return;
            }

            res.status(201).json({
                ok: true,
                txId: outcome.txId,
                request: outcome.request,
                credit: outcome.credit,
                oracleDecision: outcome.oracleDecision,
            });
        } catch (err) {
            sendSafeError(res, err);
        }
    });

    app.post('/api/credits/transfer', async (req, res) => {
        try {
            const caller = getCallerFromRequest(req);
            const tokenId = String(req.body?.tokenId ?? '');
            const newOwnerId = String(req.body?.newOwnerId ?? '');
            const outcome = await ledger.transferCredit(caller, tokenId, newOwnerId);
            res.json({ ok: true, ...outcome });
        } catch (err) {
            sendSafeError(res, err);
        }
    });

    app.post('/api/credits/retire', async (req, res) => {
        try {
            const caller = getCallerFromRequest(req);
            const tokenId = String(req.body?.tokenId ?? '');
            const reason = String(req.body?.reason ?? '');
            const outcome = await ledger.retireCredit(caller, tokenId, reason);
            res.json({ ok: true, ...outcome });
        } catch (err) {
            sendSafeError(res, err);
        }
    });

    app.post('/api/security-demo/replay-oracle', async (_req, res) => {
        try {
            const outcome = await ledger.simulateOracleReplayAttack();
            res.json({ ok: true, ...outcome });
        } catch (err) {
            sendSafeError(res, err);
        }
    });

    app.post('/api/security-demo/concurrent-mint', async (req, res) => {
        try {
            const caller = getCallerFromRequest(req);
            const registryId = String(req.body?.registryId ?? '');
            const instrumentType = String(req.body?.instrumentType ?? 'OFFSET_CREDIT') as InstrumentType;
            const quantity = Number(req.body?.quantity ?? 100);
            const outcome = await ledger.simulateConcurrentRaceCondition(caller, {
                registryId,
                instrumentType,
                quantity,
            });
            res.json({ ok: true, ...outcome });
        } catch (err) {
            sendSafeError(res, err);
        }
    });

    return { app, ledger };
}

if (require.main === module) {
    const port = Number(process.env.PORT ?? 3030);
    const { app, ledger } = buildBackendApp();
    app.listen(port, () => {
        console.log(`[Backend Gateway] Listening on http://localhost:${port} (mode: ${ledger.mode})`);
    });
}
