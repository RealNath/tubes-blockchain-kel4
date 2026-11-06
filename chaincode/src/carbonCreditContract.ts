import { Context, Contract, Info, Transaction } from 'fabric-contract-api';

@Info({
    title: 'CarbonCreditContract',
    description: 'Carbon credit issuance, transfer, and retirement',
})
export class CarbonCreditContract extends Contract {
    @Transaction(false)
    public async creditExists(ctx: Context, creditId: string): Promise<boolean> {
        const credit = await ctx.stub.getState(creditId);
        return credit.length > 0;
    }
}