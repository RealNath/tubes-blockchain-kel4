import { promises as fs } from 'node:fs';
import path from 'node:path';

export interface WalletProfile {
    walletKey: string;
    label: string;
    organization: string;
    mspId: 'Org1MSP' | 'Org2MSP';
    commonName: string;
    onChainId: string;
    role: 'admin' | 'oracle' | 'developer' | 'buyer';
    description: string;
    fabricUserDir?: {
        orgDomain: 'org1.example.com' | 'org2.example.com';
        userName: string;
        peerHostAlias: string;
        peerEndpointEnv: 'FABRIC_ORG1_PEER_ENDPOINT' | 'FABRIC_ORG2_PEER_ENDPOINT';
        defaultEndpoint: string;
    };
}

export const WALLET_PROFILES: WalletProfile[] = [
    {
        walletKey: 'developer-org2',
        label: 'PT Hijau Nusantara (Project Developer)',
        organization: 'Market Participant Org (Org2)',
        mspId: 'Org2MSP',
        commonName: 'User1@org2.example.com',
        onChainId: 'Org2MSP:User1@org2.example.com',
        role: 'developer',
        description: 'Pengembang proyek penyerapan karbon; berhak mengajukan tokenisasi OFFSET_CREDIT.',
        fabricUserDir: {
            orgDomain: 'org2.example.com',
            userName: 'User1@org2.example.com',
            peerHostAlias: 'peer0.org2.example.com',
            peerEndpointEnv: 'FABRIC_ORG2_PEER_ENDPOINT',
            defaultEndpoint: 'localhost:9051',
        },
    },
    {
        walletKey: 'buyer-corp-a',
        label: 'PT Energi Industri Jaya (Buyer / Emitter A)',
        organization: 'Market Participant Org (Org2)',
        mspId: 'Org2MSP',
        commonName: 'Admin@org2.example.com',
        onChainId: 'Org2MSP:Admin@org2.example.com',
        role: 'buyer',
        description: 'Perusahaan emiter pembeli kredit karbon untuk perdagangan sekunder & klaim offset ESG.',
        fabricUserDir: {
            orgDomain: 'org2.example.com',
            userName: 'Admin@org2.example.com',
            peerHostAlias: 'peer0.org2.example.com',
            peerEndpointEnv: 'FABRIC_ORG2_PEER_ENDPOINT',
            defaultEndpoint: 'localhost:9051',
        },
    },
    {
        walletKey: 'buyer-corp-b',
        label: 'PT Logistik Maritim Pasifik (Buyer / Emitter B)',
        organization: 'Market Participant Org (Org2)',
        mspId: 'Org2MSP',
        commonName: 'BuyerB@org2.example.com',
        onChainId: 'Org2MSP:BuyerB@org2.example.com',
        role: 'buyer',
        description: 'Entitas perusahaan kedua untuk pengujian transfer berantai & penolakan akses non-pemilik.',
        fabricUserDir: {
            orgDomain: 'org2.example.com',
            userName: 'BuyerB@org2.example.com',
            peerHostAlias: 'peer0.org2.example.com',
            peerEndpointEnv: 'FABRIC_ORG2_PEER_ENDPOINT',
            defaultEndpoint: 'localhost:9051',
        },
    },
    {
        walletKey: 'regulator-org1',
        label: 'Kementerian / Regulator Pengawas ETS & Auditor',
        organization: 'Regulator & Auditor Authority (Org1)',
        mspId: 'Org1MSP',
        commonName: 'User1@org1.example.com',
        onChainId: 'Org1MSP:User1@org1.example.com',
        role: 'admin',
        description: 'Otoritas pemerintah pengawas kepatuhan emisi; satu-satunya pihak yang berhak menerbitkan ETS_ALLOWANCE.',
        fabricUserDir: {
            orgDomain: 'org1.example.com',
            userName: 'User1@org1.example.com',
            peerHostAlias: 'peer0.org1.example.com',
            peerEndpointEnv: 'FABRIC_ORG1_PEER_ENDPOINT',
            defaultEndpoint: 'localhost:7051',
        },
    },
];

export const INTERNAL_ORACLE_PROFILE: WalletProfile = {
    walletKey: 'oracle-org1',
    label: 'Authorized Registry Oracle Relayer',
    organization: 'Regulator & Oracle Authority (Org1)',
    mspId: 'Org1MSP',
    commonName: 'Admin@org1.example.com',
    onChainId: 'Org1MSP:Admin@org1.example.com',
    role: 'oracle',
    description: 'Identitas khusus layanan Oracle untuk mengirim callback fulfillIssuance / rejectIssuance.',
    fabricUserDir: {
        orgDomain: 'org1.example.com',
        userName: 'Admin@org1.example.com',
        peerHostAlias: 'peer0.org1.example.com',
        peerEndpointEnv: 'FABRIC_ORG1_PEER_ENDPOINT',
        defaultEndpoint: 'localhost:7051',
    },
};

export function resolveWalletProfile(walletKey?: string): WalletProfile {
    const found = WALLET_PROFILES.find((w) => w.walletKey === walletKey);
    if (!found) {
        throw new Error(`UNKNOWN_WALLET: Wallet profile '${walletKey ?? ''}' is not registered`);
    }
    return found;
}

export async function loadFabricCryptoMaterial(
    testNetworkRoot: string,
    profile: WalletProfile
): Promise<{ certPem: Buffer; keyPem: Buffer; tlsRootCert: Buffer; peerEndpoint: string; peerHostAlias: string }> {
    const cfg = profile.fabricUserDir;
    if (!cfg) {
        throw new Error(`Wallet '${profile.walletKey}' has no Fabric directory mapping`);
    }

    const orgBase = path.join(testNetworkRoot, 'organizations', 'peerOrganizations', cfg.orgDomain);
    const userMspDir = path.join(orgBase, 'users', cfg.userName, 'msp');
    const signcertsDir = path.join(userMspDir, 'signcerts');
    const keystoreDir = path.join(userMspDir, 'keystore');
    const tlsCertPath = path.join(orgBase, 'peers', cfg.peerHostAlias, 'tls', 'ca.crt');

    const certFiles = await fs.readdir(signcertsDir);
    const certFile = certFiles.find((f) => f.endsWith('.pem'));
    if (!certFile) {
        throw new Error(`No X.509 signcert found in ${signcertsDir}`);
    }

    const keyFiles = await fs.readdir(keystoreDir);
    const keyFile = keyFiles[0];
    if (!keyFile) {
        throw new Error(`No X.509 private key found in ${keystoreDir}`);
    }

    const [certPem, keyPem, tlsRootCert] = await Promise.all([
        fs.readFile(path.join(signcertsDir, certFile)),
        fs.readFile(path.join(keystoreDir, keyFile)),
        fs.readFile(tlsCertPath),
    ]);

    const peerEndpoint = process.env[cfg.peerEndpointEnv] ?? cfg.defaultEndpoint;
    return {
        certPem,
        keyPem,
        tlsRootCert,
        peerEndpoint,
        peerHostAlias: cfg.peerHostAlias,
    };
}
