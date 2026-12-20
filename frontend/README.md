# CarbonLedger HLF Frontend

Dashboard Vue 3 + TypeScript untuk mengoperasikan CarbonLedger HLF.

## Setup

```bash
npm ci
cp .env.example .env
npm run dev
```

`VITE_API_BASE_URL` menunjuk ke backend REST API; default-nya adalah
`http://localhost:3030`.

## Perintah

```bash
npm run dev          # development server
npm run build        # typecheck + production build
npm run type-check   # vue-tsc only
npm run test:unit    # Vitest
npm run lint         # ESLint
npm run test:e2e     # Playwright
```

Untuk instalasi browser Playwright pertama kali:

```bash
npx playwright install chromium
npm run test:e2e -- --project=chromium
```
