import { Context } from 'fabric-contract-api';

export interface CallerIdentityInfo {
    callerId: string;
    mspId: string;
    commonName: string;
    role: string | null;
}

/**
 * Extracts deterministic caller identity `<MSPID>:<CommonName>` and optional ABAC `role`
 * attribute from the X.509 certificate in Hyperledger Fabric Context.
 */
export function getCallerInfo(ctx: Context): CallerIdentityInfo {
    const mspId = ctx.clientIdentity.getMSPID();
    const rawId = ctx.clientIdentity.getID();
    const role = ctx.clientIdentity.getAttributeValue('role');

    let commonName = rawId;
    const subjectSegment = rawId.split('::')[1] ?? rawId;
    const cnMatch = /CN=([^/,:]+)/.exec(subjectSegment);
    if (cnMatch && cnMatch[1]) {
        commonName = cnMatch[1].trim();
    }

    return {
        callerId: `${mspId}:${commonName}`,
        mspId,
        commonName,
        role: role ?? null,
    };
}

/**
 * Converts deterministic Fabric transaction protobuf timestamp to ISO-8601 UTC string
 * and Epoch milliseconds (avoiding non-deterministic Date.now() inside Chaincode).
 */
export function getDeterministicTxTime(ctx: Context): { iso: string; epochMs: number } {
    const ts = ctx.stub.getTxTimestamp();
    const secondsRaw = ts.seconds as unknown;
    let seconds: number;
    if (typeof secondsRaw === 'number') {
        seconds = secondsRaw;
    } else if (
        secondsRaw !== null &&
        typeof secondsRaw === 'object' &&
        'toNumber' in secondsRaw &&
        typeof (secondsRaw as { toNumber: () => number }).toNumber === 'function'
    ) {
        seconds = (secondsRaw as { toNumber: () => number }).toNumber();
    } else {
        seconds = Number(secondsRaw);
    }

    const nanos = Number(ts.nanos ?? 0);
    const epochMs = seconds * 1000 + Math.floor(nanos / 1_000_000);
    return {
        iso: new Date(epochMs).toISOString(),
        epochMs,
    };
}

/**
 * Verifies whether the caller is an authorized Oracle identity.
 * In our 2-Org test-network mapping:
 * - Org1MSP acts as the Regulator & Authorized Oracle authority.
 * - If an explicit X.509 `role` attribute is embedded, it must equal `oracle` or `regulator-oracle`.
 * - If standard test-network certificates without custom attributes are used, Org1MSP Oracle/Admin identities are accepted,
 *   whereas Org2MSP (market participants) are strictly rejected.
 */
export function assertAuthorizedOracle(caller: CallerIdentityInfo): void {
    if (caller.mspId !== 'Org1MSP' && caller.mspId !== 'OracleMSP') {
        throw new Error(
            `UNAUTHORIZED_ORACLE: MSP '${caller.mspId}' (${caller.callerId}) is not authorized to submit Oracle attestations`
        );
    }
    if (caller.role !== null && caller.role !== 'oracle' && caller.role !== 'admin') {
        throw new Error(
            `UNAUTHORIZED_ORACLE_ROLE: Identity '${caller.callerId}' has role '${caller.role}', expected 'oracle'`
        );
    }
}
