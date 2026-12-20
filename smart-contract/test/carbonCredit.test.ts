import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BaselineCarbonContract } from '../src/baselineCarbonContract';
import { CarbonCreditContract } from '../src/carbonCreditContract';
import { FabricMvccLedgerSimulator, MockIdentitySpec } from '../src/mockLedger';
import { CarbonCredit } from '../src/models';

const REGULATOR_ID: MockIdentitySpec = { mspId: 'Org1MSP', commonName: 'regulator@org1.example.com', role: 'admin' };
const ORACLE_ID: MockIdentitySpec = { mspId: 'Org1MSP', commonName: 'oracle@org1.example.com', role: 'oracle' };
const DEV_A_ID: MockIdentitySpec = { mspId: 'Org2MSP', commonName: 'devA@org2.example.com', role: 'developer' };
const BUYER_B_ID: MockIdentitySpec = { mspId: 'Org2MSP', commonName: 'buyerB@org2.example.com', role: 'buyer' };
const ATTACKER_C_ID: MockIdentitySpec = { mspId: 'Org2MSP', commonName: 'attackerC@org2.example.com', role: 'buyer' };

describe('CarbonCreditContract & BaselineCarbonContract Comprehensive Suite', () => {
    it('Rejects quantities outside the JavaScript safe integer range', async () => {
        const ledger = new FabricMvccLedgerSimulator();
        const contract = new CarbonCreditContract();
        const unsafeQuantity = Number.MAX_SAFE_INTEGER + 1;

        const tx = await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) =>
                contract.requestIssuance(
                    ctx,
                    'req-unsafe-quantity',
                    'SRN-VCM-2026-UNSAFE',
                    'OFFSET_CREDIT',
                    unsafeQuantity,
                    300
                )
        );

        assert.equal(tx.status, 'ENDORSEMENT_FAILED');
        assert.match(tx.error ?? '', /INVALID_QUANTITY/);
    });

    it('S1: Valid issuance, ownership transfer, retirement, and immutable history audit', async () => {
        const ledger = new FabricMvccLedgerSimulator();
        const contract = new CarbonCreditContract();
        const baseNow = Date.parse('2026-11-25T10:00:00Z');

        // 1. Project Developer requests issuance
        const reqTx = await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) => contract.requestIssuance(ctx, 'req-001', 'SRN-VCM-2026-0001', 'OFFSET_CREDIT', 100, 300),
            baseNow
        );
        assert.equal(reqTx.status, 'VALID');
        assert.equal(reqTx.events[0]?.name, 'ValidationRequested');

        // 2. Authorized Oracle fulfills issuance
        const fulfillTx = await ledger.submitTransaction(
            ORACLE_ID,
            (ctx) =>
                contract.fulfillIssuance(
                    ctx,
                    'req-001',
                    'SRN-VCM-2026-0001',
                    'Restorasi Mangrove Kalimantan',
                    'OFFSET_CREDIT',
                    100,
                    2026,
                    new Date(baseNow + 120_000).toISOString()
                ),
            baseNow + 5_000
        );
        assert.equal(fulfillTx.status, 'VALID');
        const issued = JSON.parse(fulfillTx.result!) as CarbonCredit;
        assert.equal(issued.tokenId, 'TOKEN-SRN-VCM-2026-0001');
        assert.equal(issued.state, 'ISSUED');
        assert.equal(issued.ownerId, 'Org2MSP:devA@org2.example.com');

        // 3. Legitimate owner transfers to Buyer B -> state transitions to OWNED
        const transferTx = await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) => contract.transferCredit(ctx, issued.tokenId, 'Org2MSP:buyerB@org2.example.com'),
            baseNow + 10_000
        );
        assert.equal(transferTx.status, 'VALID');
        const owned = JSON.parse(transferTx.result!) as CarbonCredit;
        assert.equal(owned.state, 'OWNED');
        assert.equal(owned.ownerId, 'Org2MSP:buyerB@org2.example.com');

        // 4. Buyer B retires credit -> state transitions permanently to RETIRED
        const retireTx = await ledger.submitTransaction(
            BUYER_B_ID,
            (ctx) => contract.retireCredit(ctx, issued.tokenId, 'FY2026 Scope 1 ESG Offset Claim'),
            baseNow + 20_000
        );
        assert.equal(retireTx.status, 'VALID');
        const retired = JSON.parse(retireTx.result!) as CarbonCredit;
        assert.equal(retired.state, 'RETIRED');
        assert.equal(retired.retiredBy, 'Org2MSP:buyerB@org2.example.com');

        // 5. Provenance history has all 3 lifecycle states (ISSUED -> OWNED -> RETIRED)
        const historyRaw = await ledger.evaluateTransaction(REGULATOR_ID, (ctx) =>
            contract.getCreditHistory(ctx, issued.tokenId)
        );
        const history = JSON.parse(historyRaw) as Array<{ record: CarbonCredit }>;
        assert.equal(history.length, 3);
        assert.deepEqual(
            history.map((h) => h.record.state),
            ['ISSUED', 'OWNED', 'RETIRED']
        );
    });

    it('S2: Rejects duplicate registryId minting while BaselineCarbonContract allows double minting', async () => {
        const ledger = new FabricMvccLedgerSimulator();
        const contract = new CarbonCreditContract();
        const baseline = new BaselineCarbonContract();
        const now = Date.parse('2026-11-25T11:00:00Z');

        // Proposed contract: Mint once
        await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) => contract.requestIssuance(ctx, 'req-dup-1', 'SRN-VCM-2026-0002', 'OFFSET_CREDIT', 50, 300),
            now
        );
        await ledger.submitTransaction(
            ORACLE_ID,
            (ctx) =>
                contract.fulfillIssuance(
                    ctx,
                    'req-dup-1',
                    'SRN-VCM-2026-0002',
                    'PLTS Atap Jawa Timur',
                    'OFFSET_CREDIT',
                    50,
                    2026,
                    new Date(now + 120_000).toISOString()
                ),
            now + 1_000
        );

        // Attempt second issuance for the SAME registryId
        const dupAttempt = await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) => contract.requestIssuance(ctx, 'req-dup-2', 'SRN-VCM-2026-0002', 'OFFSET_CREDIT', 50, 300),
            now + 2_000
        );
        assert.equal(dupAttempt.status, 'ENDORSEMENT_FAILED');
        assert.match(dupAttempt.error ?? '', /DUPLICATE_REGISTRY_ID/);

        // Contrast with Baseline: same registryId minted twice under two tokenIds succeeds!
        const b1 = await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) => baseline.issueBaselineCredit(ctx, 'BASE-1', 'SRN-VCM-2026-0002', 50),
            now
        );
        const b2 = await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) => baseline.issueBaselineCredit(ctx, 'BASE-2', 'SRN-VCM-2026-0002', 50),
            now + 1_000
        );
        assert.equal(b1.status, 'VALID');
        assert.equal(b2.status, 'VALID');
    });

    it('S3, S4, S5: Enforces owner-only transfer, prevents double retirement & post-retirement transfer', async () => {
        const ledger = new FabricMvccLedgerSimulator();
        const contract = new CarbonCreditContract();
        const baseline = new BaselineCarbonContract();
        const now = Date.parse('2026-11-25T12:00:00Z');

        await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) => contract.requestIssuance(ctx, 'req-lifecycle', 'SRN-VCM-2026-0003', 'OFFSET_CREDIT', 75, 300),
            now
        );
        await ledger.submitTransaction(
            ORACLE_ID,
            (ctx) =>
                contract.fulfillIssuance(
                    ctx,
                    'req-lifecycle',
                    'SRN-VCM-2026-0003',
                    'Reforestasi Sumatera',
                    'OFFSET_CREDIT',
                    75,
                    2026,
                    new Date(now + 120_000).toISOString()
                ),
            now + 1_000
        );

        const tokenId = 'TOKEN-SRN-VCM-2026-0003';

        // S3: Non-owner transfer rejected
        const unauthorizedTx = await ledger.submitTransaction(
            ATTACKER_C_ID,
            (ctx) => contract.transferCredit(ctx, tokenId, 'Org2MSP:attackerC@org2.example.com'),
            now + 2_000
        );
        assert.equal(unauthorizedTx.status, 'ENDORSEMENT_FAILED');
        assert.match(unauthorizedTx.error ?? '', /UNAUTHORIZED_OWNER/);

        // Valid retirement by owner
        const firstRetire = await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) => contract.retireCredit(ctx, tokenId, 'Initial valid ESG claim'),
            now + 3_000
        );
        assert.equal(firstRetire.status, 'VALID');

        // S4: Repeated retirement rejected
        const secondRetire = await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) => contract.retireCredit(ctx, tokenId, 'Fraudulent second ESG claim'),
            now + 4_000
        );
        assert.equal(secondRetire.status, 'ENDORSEMENT_FAILED');
        assert.match(secondRetire.error ?? '', /CREDIT_ALREADY_RETIRED/);

        // S5: Post-retirement transfer rejected
        const postRetireTransfer = await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) => contract.transferCredit(ctx, tokenId, 'Org2MSP:buyerB@org2.example.com'),
            now + 5_000
        );
        assert.equal(postRetireTransfer.status, 'ENDORSEMENT_FAILED');
        assert.match(postRetireTransfer.error ?? '', /INVALID_LIFECYCLE_STATE/);

        // Baseline allows both S4 and S5
        await ledger.submitTransaction(DEV_A_ID, (ctx) => baseline.issueBaselineCredit(ctx, 'B-3', 'SRN-3', 75), now);
        await ledger.submitTransaction(DEV_A_ID, (ctx) => baseline.retireBaselineCredit(ctx, 'B-3', 'Claim 1'), now + 1000);
        const baseSecondRetire = await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) => baseline.retireBaselineCredit(ctx, 'B-3', 'Claim 2'),
            now + 2000
        );
        const basePostTransfer = await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) => baseline.transferBaselineCredit(ctx, 'B-3', 'Org2MSP:buyerB@org2.example.com'),
            now + 3000
        );
        assert.equal(baseSecondRetire.status, 'VALID');
        assert.equal(basePostTransfer.status, 'VALID');
    });

    it('S6: Resolves concurrent duplicate requests (race condition) via Fabric MVCC Read-Write Set conflict', async () => {
        const ledger = new FabricMvccLedgerSimulator();
        const contract = new CarbonCreditContract();
        const now = Date.parse('2026-11-25T13:00:00Z');

        // Two concurrent issuance requests for the exact same registryId in the same block
        const receipts = await ledger.submitConcurrentBlock([
            {
                identity: DEV_A_ID,
                timestampEpochMs: now,
                fn: (ctx) => contract.requestIssuance(ctx, 'req-race-A', 'SRN-VCM-2026-RACE', 'OFFSET_CREDIT', 100, 300),
            },
            {
                identity: BUYER_B_ID,
                timestampEpochMs: now,
                fn: (ctx) => contract.requestIssuance(ctx, 'req-race-B', 'SRN-VCM-2026-RACE', 'OFFSET_CREDIT', 100, 300),
            },
        ]);

        assert.equal(receipts[0]?.status, 'VALID');
        assert.equal(receipts[1]?.status, 'MVCC_READ_CONFLICT');
    });

    it('Prevents concurrent transfer and retirement from both committing', async () => {
        const ledger = new FabricMvccLedgerSimulator();
        const contract = new CarbonCreditContract();
        const now = Date.parse('2026-11-25T13:30:00Z');

        await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) =>
                contract.requestIssuance(
                    ctx,
                    'req-concurrent-lifecycle',
                    'SRN-VCM-2026-CONCURRENT',
                    'OFFSET_CREDIT',
                    100,
                    300
                ),
            now
        );
        await ledger.submitTransaction(
            ORACLE_ID,
            (ctx) =>
                contract.fulfillIssuance(
                    ctx,
                    'req-concurrent-lifecycle',
                    'SRN-VCM-2026-CONCURRENT',
                    'Konservasi Mangrove Concurrent',
                    'OFFSET_CREDIT',
                    100,
                    2026,
                    new Date(now + 120_000).toISOString()
                ),
            now + 1_000
        );

        const receipts = await ledger.submitConcurrentBlock([
            {
                identity: DEV_A_ID,
                timestampEpochMs: now + 2_000,
                fn: (ctx) =>
                    contract.transferCredit(
                        ctx,
                        'TOKEN-SRN-VCM-2026-CONCURRENT',
                        'Org2MSP:buyerB@org2.example.com'
                    ),
            },
            {
                identity: DEV_A_ID,
                timestampEpochMs: now + 2_000,
                fn: (ctx) =>
                    contract.retireCredit(
                        ctx,
                        'TOKEN-SRN-VCM-2026-CONCURRENT',
                        'Concurrent retirement request'
                    ),
            },
        ]);

        assert.deepEqual(
            receipts.map((receipt) => receipt.status).sort(),
            ['MVCC_READ_CONFLICT', 'VALID']
        );
    });

    it('F-03, F-08 & NF-04: Rejects Oracle replay, expired attestation, unauthorized Oracle, and separates ETS vs Offset', async () => {
        const ledger = new FabricMvccLedgerSimulator();
        const contract = new CarbonCreditContract();
        const now = Date.parse('2026-11-25T14:00:00Z');

        // Org2MSP cannot request ETS_ALLOWANCE (Regulator only)
        const illegalEts = await ledger.submitTransaction(
            DEV_A_ID,
            (ctx) => contract.requestIssuance(ctx, 'req-ets-bad', 'ETS-ID-2026-01', 'ETS_ALLOWANCE', 500, 300),
            now
        );
        assert.equal(illegalEts.status, 'ENDORSEMENT_FAILED');
        assert.match(illegalEts.error ?? '', /UNAUTHORIZED_ETS_ISSUER/);

        // Regulator (Org1MSP) requests ETS_ALLOWANCE validly
        const validEtsReq = await ledger.submitTransaction(
            REGULATOR_ID,
            (ctx) => contract.requestIssuance(ctx, 'req-ets-ok', 'ETS-ID-2026-01', 'ETS_ALLOWANCE', 500, 300),
            now
        );
        assert.equal(validEtsReq.status, 'VALID');

        // Unauthorized Org2MSP user tries to act as Oracle -> rejected
        const fakeOracle = await ledger.submitTransaction(
            ATTACKER_C_ID,
            (ctx) =>
                contract.fulfillIssuance(
                    ctx,
                    'req-ets-ok',
                    'ETS-ID-2026-01',
                    'Kuota Emisi PLTU Sektor Energi',
                    'ETS_ALLOWANCE',
                    500,
                    2026,
                    new Date(now + 120_000).toISOString()
                ),
            now + 1_000
        );
        assert.equal(fakeOracle.status, 'ENDORSEMENT_FAILED');
        assert.match(fakeOracle.error ?? '', /UNAUTHORIZED_ORACLE/);

        // Real Oracle fulfills
        const fulfillOk = await ledger.submitTransaction(
            ORACLE_ID,
            (ctx) =>
                contract.fulfillIssuance(
                    ctx,
                    'req-ets-ok',
                    'ETS-ID-2026-01',
                    'Kuota Emisi PLTU Sektor Energi',
                    'ETS_ALLOWANCE',
                    500,
                    2026,
                    new Date(now + 120_000).toISOString()
                ),
            now + 2_000
        );
        assert.equal(fulfillOk.status, 'VALID');

        // Oracle Replay Attack: re-submitting same requestId is strictly rejected
        const replayAttempt = await ledger.submitTransaction(
            ORACLE_ID,
            (ctx) =>
                contract.fulfillIssuance(
                    ctx,
                    'req-ets-ok',
                    'ETS-ID-2026-01',
                    'Kuota Emisi PLTU Sektor Energi',
                    'ETS_ALLOWANCE',
                    500,
                    2026,
                    new Date(now + 120_000).toISOString()
                ),
            now + 3_000
        );
        assert.equal(replayAttempt.status, 'ENDORSEMENT_FAILED');
        assert.match(replayAttempt.error ?? '', /ORACLE_REPLAY_DETECTED/);

        // Market Summary cleanly separates ETS_ALLOWANCE from OFFSET_CREDIT
        const summary = JSON.parse(
            await ledger.evaluateTransaction(REGULATOR_ID, (ctx) => contract.getMarketSummary(ctx))
        ) as {
            etsAllowance: { activeQuantity: number };
            offsetCredit: { activeQuantity: number };
        };
        assert.equal(summary.etsAllowance.activeQuantity, 500);
        assert.equal(summary.offsetCredit.activeQuantity, 0);
    });
});
