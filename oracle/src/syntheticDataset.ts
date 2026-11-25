export type InstrumentType = 'OFFSET_CREDIT' | 'ETS_ALLOWANCE';

export type RegistryStatus = 'VERIFIED_ACTIVE' | 'PENDING_AUDIT' | 'REVOKED';

export interface RegistryCertificate {
    registryId: string;
    projectName: string;
    instrumentType: InstrumentType;
    quantity: number;
    vintageYear: number;
    registryStatus: RegistryStatus;
    eligibleForTokenization: boolean;
    verifiedAt: string;
}

const OFFSET_PROJECTS = [
    'Restorasi Mangrove Kalimantan Timur',
    'Konservasi Lahan Gambut Riau',
    'PLTS Atap Industri Jawa Barat',
    'Reboisasi Hutan Lindung Sumatera Barat',
    'Biogas Limbah Sawit Sumatera Utara',
    'Pembangkit Mikrohidro Sulawesi Selatan',
    'Efisiensi Energi Kawasan Industri Cikarang',
];

const ETS_SECTORS = [
    'Kuota Emisi PTBAE-PU PLTU Jawa-Bali',
    'Kuota Emisi Sektor Semen & Pupuk Nasional',
    'Kuota Emisi Sektor Petrokimia & Baja',
];

/**
 * Generates the canonical 100 synthetic carbon certificates used for repeatable
 * evaluation (70 OFFSET_CREDIT + 30 ETS_ALLOWANCE), plus negative-test records
 * (PENDING_AUDIT and REVOKED) to test Oracle fail-closed behavior.
 */
export function generateSyntheticCertificates(): RegistryCertificate[] {
    const records: RegistryCertificate[] = [];

    // 001..070: Verified Voluntary Carbon Market Offset Credits
    for (let i = 1; i <= 70; i++) {
        const padded = String(i).padStart(4, '0');
        const project = OFFSET_PROJECTS[(i - 1) % OFFSET_PROJECTS.length]!;
        const quantity = 50 + ((i * 25) % 200); // deterministic 50..225 tCO2e
        records.push({
            registryId: `SRN-VCM-2026-${padded}`,
            projectName: `${project} #${padded}`,
            instrumentType: 'OFFSET_CREDIT',
            quantity,
            vintageYear: 2025 + (i % 2),
            registryStatus: 'VERIFIED_ACTIVE',
            eligibleForTokenization: true,
            verifiedAt: '2026-10-15T08:00:00.000Z',
        });
    }

    // 071..100: Regulated Emissions Trading System (ETS) Allowances
    for (let i = 71; i <= 100; i++) {
        const padded = String(i).padStart(4, '0');
        const sector = ETS_SECTORS[(i - 71) % ETS_SECTORS.length]!;
        const quantity = 200 + ((i * 50) % 500); // deterministic 200..650 tCO2e
        records.push({
            registryId: `SRN-ETS-2026-${padded}`,
            projectName: `${sector} #${padded}`,
            instrumentType: 'ETS_ALLOWANCE',
            quantity,
            vintageYear: 2026,
            registryStatus: 'VERIFIED_ACTIVE',
            eligibleForTokenization: true,
            verifiedAt: '2026-10-20T09:00:00.000Z',
        });
    }

    // Negative test certificates (unverified / revoked in off-chain registry)
    records.push(
        {
            registryId: 'SRN-VCM-2026-UNVERIFIED',
            projectName: 'Proyek Karbon Belum Lulus Verifikasi MRV',
            instrumentType: 'OFFSET_CREDIT',
            quantity: 100,
            vintageYear: 2026,
            registryStatus: 'PENDING_AUDIT',
            eligibleForTokenization: false,
            verifiedAt: '2026-11-01T00:00:00.000Z',
        },
        {
            registryId: 'SRN-VCM-2026-REVOKED',
            projectName: 'Proyek Karbon Dicabut Akibat Kebakaran Lahan',
            instrumentType: 'OFFSET_CREDIT',
            quantity: 150,
            vintageYear: 2025,
            registryStatus: 'REVOKED',
            eligibleForTokenization: false,
            verifiedAt: '2026-09-10T00:00:00.000Z',
        }
    );

    return records;
}
