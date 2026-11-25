import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import DashboardView from '../views/DashboardView.vue'

vi.stubGlobal(
  'fetch',
  vi.fn(async () => ({
    ok: true,
    json: async () => ({
      ok: true,
      ledgerMode: 'embedded-fabric-mvcc',
      wallets: [
        {
          walletKey: 'developer-org2',
          label: 'PT Hijau Nusantara (Project Developer)',
          organization: 'Org2',
          mspId: 'Org2MSP',
          commonName: 'User1@org2.example.com',
          onChainId: 'Org2MSP:User1@org2.example.com',
          role: 'developer',
          description: 'Developer',
        },
      ],
      credits: [],
      summary: {
        totalTokens: 0,
        offsetCredit: { activeTokens: 0, retiredTokens: 0, activeQuantity: 0, retiredQuantity: 0 },
        etsAllowance: { activeTokens: 0, retiredTokens: 0, activeQuantity: 0, retiredQuantity: 0 },
      },
      certificates: [],
      registryHealth: { faultMode: 'NONE', storageMode: 'memory' },
      transactions: [],
      logs: [],
    }),
  }))
)

describe('DashboardView', () => {
  it('renders CarbonLedger HLF header and KPI summary cards', () => {
    const wrapper = mount(DashboardView)
    expect(wrapper.text()).toContain('CarbonLedger HLF')
    expect(wrapper.text()).toContain('Offset Credit Aktif')
    expect(wrapper.text()).toContain('ETS Allowance Aktif')
  })
})
