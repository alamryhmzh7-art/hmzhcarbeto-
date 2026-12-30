#!/usr/bin/env bash
set -euo pipefail

echo "=================================================="
echo "  Hamza Al-Moharif Trading Bot - VPS Setup (PM2)"
echo "=================================================="

SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
fi

# 0. Ensure curl and basic build tools exist on minimal Ubuntu/Debian images
if command -v apt-get >/dev/null 2>&1; then
  if ! command -v curl >/dev/null 2>&1 || ! command -v git >/dev/null 2>&1; then
    echo "[0/6] Installing curl, git, and build prerequisites..."
    $SUDO apt-get update -y
    $SUDO apt-get install -y curl git ca-certificates build-essential
  fi
fi

# 1. Ensure Node.js >= 20 is installed
NEED_NODE=0
if ! command -v node >/dev/null 2>&1; then
  NEED_NODE=1
else
  NODE_MAJOR="$(node -v | sed 's/^v//' | cut -d'.' -f1)"
  if [ "${NODE_MAJOR:-0}" -lt 20 ]; then
    NEED_NODE=1
  fi
fi

if [ "$NEED_NODE" -eq 1 ]; then
  echo "[1/6] Installing Node.js 20 LTS..."
  if command -v apt-get >/dev/null 2>&1; then
    curl -fsSL https://deb.nodesource.com/setup_20.x | $SUDO -E bash -
    $SUDO apt-get install -y nodejs build-essential
  else
    echo "Please install Node.js 20+ manually and re-run this script."
    exit 1
  fi
else
  echo "[1/6] Node.js found: $(node -v)"
fi

# 2. Ensure PM2 is installed globally
if ! command -v pm2 >/dev/null 2>&1; then
  echo "[2/6] Installing PM2 globally..."
  $SUDO npm install -g pm2
else
  echo "[2/6] PM2 found: $(pm2 -v)"
fi

# 3. Prepare .env and logs directory
echo "[3/6] Preparing environment & logs directory..."
mkdir -p logs
if [ ! -f .env ]; then
  cp .env.example .env
  echo "  -> Created .env from .env.example. Set GEMINI_API_KEY inside .env before using AI features."
fi

# 4. Install dependencies & build production bundle (www/ + dist/server.cjs)
echo "[4/6] Installing npm dependencies..."
npm ci || npm install

echo "[5/6] Building production frontend & backend..."
NODE_ENV=production npm run build

# 5. Start or reload with PM2 (24/7 single-instance fork)
echo "[6/6] Starting/Reloading bot via PM2..."
if pm2 describe hamza-trading-bot >/dev/null 2>&1; then
  pm2 reload ecosystem.config.cjs --update-env
else
  pm2 start ecosystem.config.cjs
fi

pm2 save

PORT_VAL="$(grep -E '^PORT=' .env 2>/dev/null | cut -d'=' -f2 | tr -d '\"' || echo '3000')"
PORT_VAL="${PORT_VAL:-3000}"

# Open firewall port if UFW is active
if command -v ufw >/dev/null 2>&1 && $SUDO ufw status 2>/dev/null | grep -q "Status: active"; then
  $SUDO ufw allow "${PORT_VAL}/tcp" || true
fi

# Configure PM2 systemd boot persistence automatically when running as root
if [ "$(id -u)" -eq 0 ]; then
  pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || true
  pm2 save
fi

PUBLIC_IP="$(curl -s --max-time 5 https://api.ipify.org || echo 'YOUR_VPS_IP')"

echo ""
echo "✅ Bot is now running 24/7 under PM2!"
echo "--------------------------------------------------"
echo "Useful commands:"
echo "  pm2 status"
echo "  pm2 logs hamza-trading-bot"
echo "  curl -s http://127.0.0.1:${PORT_VAL}/api/health"
echo ""
echo "Mobile App Connection URL (Security tab -> VPS):"
echo "  http://${PUBLIC_IP}:${PORT_VAL}"
echo "--------------------------------------------------"
