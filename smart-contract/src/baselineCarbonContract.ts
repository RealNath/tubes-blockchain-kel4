import { Context, Contract, Info, Returns, Transaction } from 'fabric-contract-api';
import { getCallerInfo, getDeterministicTxTime } from './identity';
import { BaselineCredit } from './models';

const BASELINE_PREFIX = 'BASELINE_';

/**
 * Baseline Comparison Contract (Evaluation Control):
 * Models a naive ownership-tracking token prototype WITHOUT:
 * 1. Authorized Oracle attestation / registry validation prerequisite,
 * 2. Uniqueness lock on `registryId` (keys only by `tokenId`, permitting double minting of the same certificate),
 * 3. Complete retirement state-lock (permits repeated retirement claims and post-retirement transfers),
 * 4. Separation between OFFSET_CREDIT and ETS_ALLOWANCE.
 *
 * Used strictly under identical initial conditions in comparative evaluation experiments.
 */
@Info({
    title: 'BaselineCarbonContract',
    description: 'Ownership-only baseline contract without registryID uniqueness or terminal retirement lock',
})
export class BaselineCarbonContract extends Contract {
    public constructor() {
        super('BaselineCarbonContract');
    }

    @Transaction()
    @Returns('string')
    public async issueBaselineCredit(
        ctx: Context,
        tokenId: string,
        registryId: string,
        quantityRaw: number
    ): Promise<string> {
        const cleanTokenId = (tokenId ?? '').trim();
        const cleanRegistryId = (registryId ?? '').trim();
        const quantity = Number(quantityRaw);
        if (!cleanTokenId || !cleanRegistryId || !Number.isInteger(quantity) || quantity <= 0) {
            throw new Error('INVALID_INPUT: tokenId, registryId, and positive integer quantity are required');
        }

        const key = `${BASELINE_PREFIX}${cleanTokenId}`;
        const existing = await ctx.stub.getState(key);
        if (existing && existing.length > 0) {
            throw new Error(`DUPLICATE_TOKEN_ID: Baseline token '${cleanTokenId}' already exists`);
        }

        const caller = getCallerInfo(ctx);
        const txTime = getDeterministicTxTime(ctx);

        // Intentionally lacks REGISTRY_LOCK_<registryId> check & Oracle verification (baseline vulnerability)
        const record: BaselineCredit = {
            docType: 'baselineCredit',
            tokenId: cleanTokenId,
            registryId: cleanRegistryId,
            quantity,
            ownerId: caller.callerId,
            retired: false,
            retireCount: 0,
            lastRetirementReason: null,
            updatedAt: txTime.iso,
        };

        await ctx.stub.putState(key, Buffer.from(JSON.stringify(record)));
        return JSON.stringify(record);
    }

    @Transaction()
    @Returns('string')
    public async transferBaselineCredit(ctx: Context, tokenId: string, newOwnerId: string): Promise<string> {
        const cleanTokenId = (tokenId ?? '').trim();
        const cleanNewOwner = (newOwnerId ?? '').trim();
        const caller = getCallerInfo(ctx);
        const txTime = getDeterministicTxTime(ctx);

        const record = await this.readOrThrow(ctx, cleanTokenId);

        // Enforces basic ownership check (S3 rejected), but lacks post-retirement transfer lock (S5 vulnerability)
        if (record.ownerId !== caller.callerId) {
            throw new Error(`UNAUTHORIZED_OWNER: Caller '${caller.callerId}' does not own '${cleanTokenId}'`);
        }

        record.ownerId = cleanNewOwner;
        record.updatedAt = txTime.iso;
        await ctx.stub.putState(`${BASELINE_PREFIX}${cleanTokenId}`, Buffer.from(JSON.stringify(record)));
        return JSON.stringify(record);
    }

    @Transaction()
    @Returns('string')
    public async retireBaselineCredit(ctx: Context, tokenId: string, reason: string): Promise<string> {
        const cleanTokenId = (tokenId ?? '').trim();
        const caller = getCallerInfo(ctx);
        const txTime = getDeterministicTxTime(ctx);

        const record = await this.readOrThrow(ctx, cleanTokenId);
        if (record.ownerId !== caller.callerId) {
            throw new Error(`UNAUTHORIZED_OWNER: Caller '${caller.callerId}' does not own '${cleanTokenId}'`);
        }

        // Intentionally lacks check for `record.retired === true` (S4 repeated retirement vulnerability)
        record.retired = true;
        record.retireCount += 1;
        record.lastRetirementReason = reason ?? '';
        record.updatedAt = txTime.iso;

        await ctx.stub.putState(`${BASELINE_PREFIX}${cleanTokenId}`, Buffer.from(JSON.stringify(record)));
        return JSON.stringify(record);
    }

    @Transaction(false)
    @Returns('string')
    public async getBaselineCredit(ctx: Context, tokenId: string): Promise<string> {
        const record = await this.readOrThrow(ctx, (tokenId ?? '').trim());
        return JSON.stringify(record);
    }

    @Transaction(false)
    @Returns('string')
    public async getAllBaselineCredits(ctx: Context): Promise<string> {
        const iterator = await ctx.stub.getStateByRange(BASELINE_PREFIX, `${BASELINE_PREFIX}\uffff`);
        const results: BaselineCredit[] = [];
        try {
            while (true) {
                const res = await iterator.next();
                if (res.value && res.value.value.toString()) {
                    results.push(JSON.parse(res.value.value.toString()) as BaselineCredit);
                }
                if (res.done) {
                    break;
                }
            }
        } finally {
            await iterator.close();
        }
        return JSON.stringify(results);
    }

    private async readOrThrow(ctx: Context, tokenId: string): Promise<BaselineCredit> {
        const bytes = await ctx.stub.getState(`${BASELINE_PREFIX}${tokenId}`);
        if (!bytes || bytes.length === 0) {
            throw new Error(`CREDIT_NOT_FOUND: Baseline token '${tokenId}' does not exist`);
        }
        return JSON.parse(bytes.toString()) as BaselineCredit;
    }
}
