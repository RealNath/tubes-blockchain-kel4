import { test, expect } from '@playwright/test'

test('renders the CarbonLedger dashboard', async ({ page }) => {
  await page.route('http://localhost:3030/**', async (route) => {
    const url = new URL(route.request().url())
    const payload = url.pathname === '/api/wallets'
      ? {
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
        }
      : url.pathname === '/api/credits'
        ? {
            ok: true,
            credits: [],
            summary: {
              totalTokens: 0,
              offsetCredit: {
                activeTokens: 0,
                retiredTokens: 0,
                activeQuantity: 0,
                retiredQuantity: 0,
              },
              etsAllowance: {
                activeTokens: 0,
                retiredTokens: 0,
                activeQuantity: 0,
                retiredQuantity: 0,
              },
            },
          }
        : url.pathname === '/api/registry/certificates'
          ? {
              count: 0,
              certificates: [],
              registryHealth: { faultMode: 'NONE', storageMode: 'memory' },
            }
          : url.pathname === '/api/transactions'
            ? { ok: true, transactions: [] }
            : url.pathname === '/api/oracle/logs'
              ? { logs: [] }
              : { ok: true, ledgerMode: 'embedded-fabric-mvcc' }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(payload),
    })
  })

  await page.goto('/')
  await expect(page.locator('h1')).toContainText('CarbonLedger HLF')
  await expect(page.locator('#wallet-select')).toBeVisible()
  await expect(page.locator('#wallet-select')).toContainText('PT Hijau Nusantara')
})
