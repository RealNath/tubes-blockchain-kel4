# Carbon Credit Blockchain

A Hyperledger Fabric prototype for a carbon-credit market designed to prevent double-counting.

| Layer      | Stack                                             |
| ---------- | ------------------------------------------------- |
| Frontend   | Vue 3 + TypeScript + Tailwind CSS v4 + shadcn-vue |
| Backend    | Node.js + Express 5 + TypeScript                  |
| Oracle     | Node.js + Express + Axios + TypeScript            |
| Chaincode  | Hyperledger Fabric Node chaincode (TypeScript)    |
| Database   | PostgreSQL 18                                     |
| Blockchain | Hyperledger Fabric 3.1.x                          |

(Status: scaffold. The chaincode currently only exposes `creditExists`; issuance, transfer, retirement, and duplicate-prevention rules still need to be implemented.)

## Prerequisites

- Node.js 26, with npm 11+
- Docker and Docker Compose
- Git, curl, jq
- Fabric binaries, Docker images (installed in step 3)

## Platform support

- **Linux / macOS**
- **Windows:** use WSL2 (Ubuntu). Fabric's `network.sh`, `install-fabric.sh`, and chaincode lifecycle scripts are Bash scripts.

The Node/npm services can run in native PowerShell, but the Fabric network and chaincode deployment should stay in WSL.

### Windows (WSL2)

In an Administrator PowerShell:

```powershell
wsl --install -d Ubuntu
wsl --set-default-version 2
```

Install **Docker Desktop** and enable:

- Settings → General → **Use the WSL 2 based engine**
- Settings → Resources → WSL Integration → enable your Ubuntu distro

Open the Ubuntu terminal and install Node inside WSL:

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
source ~/.bashrc
nvm install 26
nvm use 26
```

Clone the project and `fabric-samples` inside the WSL home directory, not under `/mnt/c/...`:

```bash
git clone https://github.com/RealNath/tubes-blockchain-kel4
git clone https://github.com/hyperledger/fabric-samples.git
```

Then follow steps 1–7 from the Ubuntu terminal.

Windows notes:

- Use Linux paths in `backend/.env`, for example `/home/<user>/fabric-samples/...`, not `C:\...`.
- Open the frontend from Windows at <http://localhost:5173>; WSL2 forwards localhost ports.
- Install `jq` inside WSL with `sudo apt install jq`.
- For native PowerShell, install `jq` with `winget install jqlang.jq` or `choco install jq`, but keep the Fabric network in WSL.

## 1. Install dependencies

```bash
cp .env.example .env
cp backend/.env.example backend/.env
cp oracle/.env.example oracle/.env

(cd frontend && npm install)
(cd backend && npm install)
(cd oracle && npm install)
(cd chaincode && npm install)
```

Use `npm ci` instead when the lockfiles are present and you want a reproducible install.

## 2. Start PostgreSQL

```bash
docker compose up -d db
docker compose ps
```

Defaults: `localhost:5432`, database `carbon_credit`, user `admin`, password `secretpassword`. The backend reads `DATABASE_URL` from `backend/.env`.

## 3. Start the Fabric test network

The Fabric network is external to this repository.

```bash
# Do git clone somewhere else
git clone https://github.com/hyperledger/fabric-samples.git

curl -sSLO https://raw.githubusercontent.com/hyperledger/fabric/main/scripts/install-fabric.sh
chmod +x install-fabric.sh
./install-fabric.sh --fabric-version 3.1.5 --ca-version 1.5.22 docker binary

cd fabric-samples/test-network
./network.sh up createChannel -c carbon -ca
```

This creates channel `carbon` using Fabric CAs.

- For Fabric 2.5 LTS, use `--fabric-version 2.5.16` and the matching `fabric-samples` tag `v2.5.16`.
- Port `9443` is the orderer operations port. If Portainer or another service uses it, stop that service or change the orderer host port in `compose/compose-test-net.yaml`.

## 4. Configure the backend Fabric identity

The test network generates a new private key whenever it is reset. Find the Org1 User1 files:

```bash
ORG1="/path/to/fabric-samples/test-network/organizations/peerOrganizations/org1.example.com"

CERT="$ORG1/users/User1@org1.example.com/msp/signcerts/cert.pem"
KEY="$(find "$ORG1/users/User1@org1.example.com/msp/keystore" -type f -name '*_sk' | head -n1)"
TLS_CERT="$ORG1/peers/peer0.org1.example.com/tls/ca.crt"

echo "$CERT"; echo "$KEY"; echo "$TLS_CERT"
```

Put those paths into `backend/.env`:

```env
FABRIC_PEER_ENDPOINT=localhost:7051
FABRIC_CHANNEL=carbon
FABRIC_CHAINCODE=carbon
FABRIC_MSP_ID=Org1MSP
FABRIC_CERT=/absolute/path/to/users/User1@org1.example.com/msp/signcerts/cert.pem
FABRIC_KEY=/absolute/path/to/users/User1@org1.example.com/msp/keystore/<hash>_sk
FABRIC_TLS_CERT=/absolute/path/to/peers/peer0.org1.example.com/tls/ca.crt
```

Do not commit private keys or the generated `organizations/` directory.

## 5. Build and deploy the chaincode

```bash
cd /path/to/tubes-blockchain-kel4/chaincode
npm run package
```

This builds `dist/` and creates `npm-shrinkwrap.json`.

```bash
CC_PATH="/path/to/tubes-blockchain-kel4/chaincode"

cd /path/to/fabric-samples/test-network
./network.sh deployCC \
  -c carbon \
  -ccn carbon \
  -ccp "$CC_PATH" \
  -ccl typescript
```

`-c` is the channel and `-ccn` is the chaincode name. The default channel is `mychannel`, so always pass `-c carbon`.

For an update, add a new version and sequence: `-ccv 1.1 -ccs 2`.

## 6. Run the services

Use separate terminals from the repository root.

```bash
# Backend — http://localhost:3030/health
cd backend && npm run dev

# Oracle — http://localhost:4000/health
cd oracle && npm run dev

# Frontend — http://localhost:5173
cd frontend && npm run dev
```

## 7. Production builds

```bash
(cd frontend && npm run build)
(cd backend && npm run build && npm run typecheck)
(cd oracle && npm run build && npm run typecheck)
(cd chaincode && npm run build && npm run typecheck)
```

## Reset

```bash
docker compose down

cd /path/to/fabric-samples/test-network
./network.sh down
./network.sh up createChannel -c carbon -ca
```

`network.sh down` deletes the ledger and generated crypto. After restarting, update `backend/.env` with the new private-key filename.

## Troubleshooting

- **`Failed to parse channel configuration` / `jq` error**  
  `jq` is usually fine. Check `docker ps | grep orderer`; if the orderer is down, fix the port conflict and restart the network.

- **Deploy says channel `mychannel`**  
  Add `-c carbon` to `./network.sh deployCC`.

- **`ledger [carbon] already exists`**  
  Run `./network.sh down`, then `./network.sh up createChannel -c carbon -ca`.

- **Editor reports missing `@vue/tsconfig` or `@tsconfig/node26`**  
  Run `npm install` in `frontend`, then restart the editor's TypeScript server. Verify with `cd frontend && npm run type-check`.

- **`npm audit` reports dev-only vulnerabilities**  
  Do not run `npm audit fix --force`; it downgrades `shadcn-vue` and breaks the Tailwind CSS import.

## Layout

```text
frontend/    Vue application
backend/     Express API + Fabric Gateway
oracle/      Registry integration service
chaincode/   Fabric smart contract
```
