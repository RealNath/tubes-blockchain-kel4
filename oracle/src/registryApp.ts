import cors from 'cors';
import express, { Express } from 'express';
import { Pool } from 'pg';
import { generateSyntheticCertificates, RegistryCertificate } from './syntheticDataset';

export type RegistryFaultMode = 'NONE' | 'TIMEOUT' | 'HTTP_500';

export interface RegistryStore {
    mode: 'postgres' | 'memory';
    getFaultMode: () => RegistryFaultMode;
    setFaultMode: (mode: RegistryFaultMode) => void;
    getAllCertificates: (instrumentType?: string) => Promise<RegistryCertificate[]>;
    getCertificateById: (registryId: string) => Promise<RegistryCertificate | null>;
    close: () => Promise<void>;
}

export async function createRegistryStore(databaseUrl?: string): Promise<RegistryStore> {
    const seed = generateSyntheticCertificates();
    let faultMode: RegistryFaultMode = 'NONE';

    if (databaseUrl) {
        const pool = new Pool({
            connectionString: databaseUrl,
            connectionTimeoutMillis: 2000,
        });

        try {
            await pool.query('SELECT 1');
            await pool.query(`
                CREATE TABLE IF NOT EXISTS registry_certificates (
                    registry_id VARCHAR(64) PRIMARY KEY,
                    project_name TEXT NOT NULL,
                    instrument_type VARCHAR(32) NOT NULL,
                    quantity INTEGER NOT NULL,
                    vintage_year INTEGER NOT NULL,
                    registry_status VARCHAR(32) NOT NULL,
                    eligible_for_tokenization BOOLEAN NOT NULL,
                    verified_at TIMESTAMPTZ NOT NULL
                );
            `);

            for (const cert of seed) {
                await pool.query(
                    `INSERT INTO registry_certificates (
                        registry_id, project_name, instrument_type, quantity,
                        vintage_year, registry_status, eligible_for_tokenization, verified_at
                    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                    ON CONFLICT (registry_id) DO NOTHING`,
                    [
                        cert.registryId,
                        cert.projectName,
                        cert.instrumentType,
                        cert.quantity,
                        cert.vintageYear,
                        cert.registryStatus,
                        cert.eligibleForTokenization,
                        cert.verifiedAt,
                    ]
                );
            }

            return {
                mode: 'postgres',
                getFaultMode: () => faultMode,
                setFaultMode: (m) => {
                    faultMode = m;
                },
                getAllCertificates: async (instrumentType?: string) => {
                    const res = instrumentType
                        ? await pool.query(
                              'SELECT * FROM registry_certificates WHERE instrument_type = $1 ORDER BY registry_id ASC',
                              [instrumentType]
                          )
                        : await pool.query('SELECT * FROM registry_certificates ORDER BY registry_id ASC');
                    return res.rows.map(mapRowToCertificate);
                },
                getCertificateById: async (registryId: string) => {
                    const res = await pool.query(
                        'SELECT * FROM registry_certificates WHERE registry_id = $1 LIMIT 1',
                        [registryId]
                    );
                    if (res.rows.length === 0) {
                        return null;
                    }
                    return mapRowToCertificate(res.rows[0]);
                },
                close: async () => {
                    await pool.end();
                },
            };
        } catch {
            await pool.end().catch(() => undefined);
        }
    }

    const memoryMap = new Map<string, RegistryCertificate>(seed.map((c) => [c.registryId, c]));
    return {
        mode: 'memory',
        getFaultMode: () => faultMode,
        setFaultMode: (m) => {
            faultMode = m;
        },
        getAllCertificates: async (instrumentType?: string) => {
            const all = Array.from(memoryMap.values());
            return instrumentType ? all.filter((c) => c.instrumentType === instrumentType) : all;
        },
        getCertificateById: async (registryId: string) => memoryMap.get(registryId) ?? null,
        close: async () => undefined,
    };
}

function mapRowToCertificate(row: Record<string, unknown>): RegistryCertificate {
    return {
        registryId: String(row.registry_id),
        projectName: String(row.project_name),
        instrumentType: row.instrument_type as RegistryCertificate['instrumentType'],
        quantity: Number(row.quantity),
        vintageYear: Number(row.vintage_year),
        registryStatus: row.registry_status as RegistryCertificate['registryStatus'],
        eligibleForTokenization: Boolean(row.eligible_for_tokenization),
        verifiedAt: new Date(String(row.verified_at)).toISOString(),
    };
}

export function buildRegistryApp(store: RegistryStore): Express {
    const app = express();
    app.use(cors());
    app.use(express.json());

    app.get('/api/v1/registry/health', async (_req, res) => {
        const all = await store.getAllCertificates();
        res.json({
            ok: true,
            storageMode: store.mode,
            totalCertificates: all.length,
            faultMode: store.getFaultMode(),
        });
    });

    app.post('/api/v1/registry/fault-mode', (req, res) => {
        const mode = req.body?.mode as RegistryFaultMode;
        if (mode !== 'NONE' && mode !== 'TIMEOUT' && mode !== 'HTTP_500') {
            res.status(400).json({ error: "Invalid fault mode. Expected 'NONE' | 'TIMEOUT' | 'HTTP_500'" });
            return;
        }
        store.setFaultMode(mode);
        res.json({ ok: true, faultMode: store.getFaultMode() });
    });

    app.get('/api/v1/registry/certificates', async (req, res) => {
        const instrumentType = typeof req.query.instrumentType === 'string' ? req.query.instrumentType : undefined;
        const certs = await store.getAllCertificates(instrumentType);
        res.json({ count: certs.length, certificates: certs });
    });

    app.get('/api/v1/registry/certificates/:registryId', async (req, res) => {
        const currentFault = store.getFaultMode();
        if (currentFault === 'HTTP_500') {
            res.status(503).json({
                error: 'SIMULATED_REGISTRY_OUTAGE',
                message: 'External Carbon Registry service is temporarily unavailable',
            });
            return;
        }
        if (currentFault === 'TIMEOUT') {
            await new Promise((resolve) => setTimeout(resolve, 4000));
            if (!res.headersSent) {
                res.status(504).json({ error: 'SIMULATED_GATEWAY_TIMEOUT' });
            }
            return;
        }

        const cert = await store.getCertificateById(req.params.registryId);
        if (!cert) {
            res.status(404).json({
                error: 'CERTIFICATE_NOT_FOUND',
                registryId: req.params.registryId,
            });
            return;
        }

        res.json(cert);
    });

    return app;
}
