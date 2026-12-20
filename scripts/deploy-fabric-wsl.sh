#!/usr/bin/env bash
# ==============================================================================
# Automated Deployment Script for Hyperledger Fabric Test-Network + CouchDB
# IF4035 Blockchain â€” Kelompok 4 (WSL2 Ubuntu / Linux)
# ==============================================================================
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FABRIC_SAMPLES_DIR="${FABRIC_SAMPLES_DIR:-$HOME/fabric-samples}"
TEST_NETWORK_DIR="$FABRIC_SAMPLES_DIR/test-network"
CHANNEL_NAME="carbon"
CC_NAME="carbon"

echo "[0/5] Checking required tools..."
for tool in node npm docker; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Error: required tool '$tool' was not found in PATH."
    exit 1
  fi
done

if ! docker compose version >/dev/null 2>&1; then
  echo "Error: Docker Compose v2 is required."
  exit 1
fi

echo "[1/5] Checking fabric-samples at $TEST_NETWORK_DIR..."
if [ ! -d "$TEST_NETWORK_DIR" ]; then
  echo "Error: fabric-samples/test-network not found at $TEST_NETWORK_DIR"
  echo "Clone hyperledger/fabric-samples and install binaries first (see README.md)."
  exit 1
fi

echo "[2/5] Building & packaging TypeScript Chaincode in $REPO_ROOT/smart-contract..."
cd "$REPO_ROOT/smart-contract"
npm install
npm run package

echo "[3/5] Starting Hyperledger Fabric test-network with Fabric CA & CouchDB on channel '$CHANNEL_NAME'..."
cd "$TEST_NETWORK_DIR"
./network.sh down
./network.sh up createChannel -c "$CHANNEL_NAME" -ca -s couchdb

echo "[4/5] Deploying '$CC_NAME' Chaincode (CarbonCreditContract + BaselineCarbonContract)..."
./network.sh deployCC \
  -c "$CHANNEL_NAME" \
  -ccn "$CC_NAME" \
  -ccp "$REPO_ROOT/smart-contract" \
  -ccl typescript

echo "[5/5] Validating Oracle X.509 material & generating .env files..."
ORG1_DIR="$TEST_NETWORK_DIR/organizations/peerOrganizations/org1.example.com"
ORACLE_CERT="$ORG1_DIR/users/Admin@org1.example.com/msp/signcerts/cert.pem"
ORACLE_KEY="$(find "$ORG1_DIR/users/Admin@org1.example.com/msp/keystore" -type f | head -n 1)"
ORACLE_TLS="$ORG1_DIR/peers/peer0.org1.example.com/tls/ca.crt"

if [ ! -f "$ORACLE_CERT" ] || [ ! -f "$ORACLE_TLS" ] || [ -z "$ORACLE_KEY" ]; then
  echo "Error: Oracle X.509 certificate/key/TLS material was not found."
  echo "Verify the test-network users and rerun the deployment script."
  exit 1
fi

cat > "$REPO_ROOT/backend/.env" <<EOF
PORT=3030
DATABASE_URL=postgres://admin:secretpassword@localhost:5432/carbon_credit
ORACLE_URL=http://localhost:4000
REGISTRY_URL=http://localhost:4001
FABRIC_ENABLED=true
FABRIC_CHANNEL=$CHANNEL_NAME
FABRIC_CHAINCODE=$CC_NAME
FABRIC_TEST_NETWORK_PATH=$TEST_NETWORK_DIR
FABRIC_ORG1_PEER_ENDPOINT=localhost:7051
FABRIC_ORG2_PEER_ENDPOINT=localhost:9051
EOF

cat > "$REPO_ROOT/oracle/.env" <<EOF
PORT=4000
REGISTRY_PORT=4001
DATABASE_URL=postgres://admin:secretpassword@localhost:5432/carbon_credit
REGISTRY_BASE_URL=http://localhost:4001
FABRIC_ENABLED=true
FABRIC_PEER_ENDPOINT=localhost:7051
FABRIC_PEER_HOST_ALIAS=peer0.org1.example.com
FABRIC_CHANNEL=$CHANNEL_NAME
FABRIC_CHAINCODE=$CC_NAME
FABRIC_MSP_ID=Org1MSP
FABRIC_CERT=$ORACLE_CERT
FABRIC_KEY=$ORACLE_KEY
FABRIC_TLS_CERT=$ORACLE_TLS
ORACLE_HTTP_TIMEOUT_MS=2500
ORACLE_MAX_RETRIES=3
ORACLE_ATTESTATION_TTL_SECONDS=180
EOF

echo "Deployment complete! backend/.env and oracle/.env have been configured for live Hyperledger Fabric."
