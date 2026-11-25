import * as crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as grpc from '@grpc/grpc-js';
import { connect, Contract, Gateway, signers } from '@hyperledger/fabric-gateway';
import { OracleEngine, ValidationRequestEvent } from './oracleEngine';

export interface FabricOracleConfig {
    peerEndpoint: string;
    peerHostAlias: string;
    channelName: string;
    chaincodeName: string;
    mspId: string;
    certPath: string;
    keyPath: string;
    tlsCertPath: string;
}

export async function startFabricOracleEventBridge(
    config: FabricOracleConfig,
    engine: OracleEngine
): Promise<{ close: () => void }> {
    const [tlsRootCert, certPem, keyPem] = await Promise.all([
        fs.readFile(config.tlsCertPath),
        fs.readFile(config.certPath),
        fs.readFile(config.keyPath),
    ]);

    const tlsCredentials = grpc.credentials.createSsl(tlsRootCert);
    const grpcClient = new grpc.Client(config.peerEndpoint, tlsCredentials, {
        'grpc.ssl_target_name_override': config.peerHostAlias,
    });

    const privateKey = crypto.createPrivateKey(keyPem);
    const signer = signers.newPrivateKeySigner(privateKey);

    const gateway: Gateway = connect({
        client: grpcClient,
        identity: { mspId: config.mspId, credentials: certPem },
        signer,
    });

    const network = gateway.getNetwork(config.channelName);
    const contract: Contract = network.getContract(config.chaincodeName, 'CarbonCreditContract');
    const events = await network.getChaincodeEvents(config.chaincodeName);

    const processLoop = async (): Promise<void> => {
        try {
            for await (const event of events) {
                if (event.eventName !== 'ValidationRequested') {
                    continue;
                }
                const payloadStr = Buffer.from(event.payload).toString('utf8');
                const parsed = JSON.parse(payloadStr) as ValidationRequestEvent;
                const result = await engine.evaluateRequest(parsed);

                try {
                    if (result.decision === 'FULFILL') {
                        await contract.submitTransaction(
                            'fulfillIssuance',
                            result.requestId,
                            result.certificate.registryId,
                            result.certificate.projectName,
                            result.certificate.instrumentType,
                            String(result.certificate.quantity),
                            String(result.certificate.vintageYear),
                            result.attestationExpiryIso
                        );
                        engine.recordAudit({
                            timestamp: new Date().toISOString(),
                            requestId: result.requestId,
                            registryId: result.certificate.registryId,
                            decision: 'FULFILL',
                            attempts: result.attempts,
                            latencyMs: result.latencyMs,
                            reasonOrProject: result.certificate.projectName,
                            onChainTxStatus: 'SUBMITTED',
                        });
                    } else {
                        await contract.submitTransaction('rejectIssuance', result.requestId, result.reason);
                        engine.recordAudit({
                            timestamp: new Date().toISOString(),
                            requestId: result.requestId,
                            registryId: result.registryId,
                            decision: 'REJECT_FAIL_CLOSED',
                            attempts: result.attempts,
                            latencyMs: result.latencyMs,
                            reasonOrProject: result.reason,
                            onChainTxStatus: 'SUBMITTED',
                        });
                    }
                } catch (txErr) {
                    engine.recordAudit({
                        timestamp: new Date().toISOString(),
                        requestId: parsed.requestId,
                        registryId: parsed.registryId,
                        decision: result.decision,
                        attempts: result.attempts,
                        latencyMs: result.latencyMs,
                        reasonOrProject:
                            result.decision === 'FULFILL' ? result.certificate.projectName : result.reason,
                        onChainTxStatus: 'CHAINCODE_ERROR',
                        onChainError: txErr instanceof Error ? txErr.message : String(txErr),
                    });
                }
            }
        } catch (streamErr) {
            console.error('[Oracle] Fabric event stream closed/interrupted:', streamErr);
        }
    };

    void processLoop();

    return {
        close: () => {
            events.close();
            gateway.close();
            grpcClient.close();
        },
    };
}
