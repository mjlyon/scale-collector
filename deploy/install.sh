#!/usr/bin/env bash
set -euo pipefail

# ================================================================
#  Scale Collector — Linux Install Script
#  Supports: Ubuntu 20+, Debian 11+, RHEL 8+, Rocky 8+, Alma 8+,
#            Fedora, Oracle Linux
#  Works with system Node.js or nvm-installed Node.js
# ================================================================

INSTALL_DIR="/opt/scale-collector"
SERVICE_USER="scale-collector"
SERVICE_NAME="scale-collector"
NODE_MIN_VERSION=18
PORT="${PORT:-3001}"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'

info()  { echo -e "${GREEN}[+]${NC} $*"; }
warn()  { echo -e "${YELLOW}[!]${NC} $*"; }
error() { echo -e "${RED}[✗]${NC} $*"; exit 1; }

# ---- Must run as root ----
[[ $EUID -eq 0 ]] || error "Run this script as root (sudo ./install.sh)"

# ---- Detect distro ----
if [ -f /etc/os-release ]; then
    . /etc/os-release
    DISTRO_FAMILY="unknown"
    # Match on ID and ID_LIKE for broadest coverage
    DISTRO_IDS="$ID ${ID_LIKE:-}"
    for d in $DISTRO_IDS; do
        case "$d" in
            ubuntu|debian) DISTRO_FAMILY="debian"; break ;;
            rhel|centos|fedora) DISTRO_FAMILY="rhel"; break ;;
        esac
    done
    # Catch specific IDs that include the family in their name
    if [[ "$DISTRO_FAMILY" == "unknown" ]]; then
        case "$ID" in
            pop|linuxmint|elementary|zorin|kali) DISTRO_FAMILY="debian" ;;
            almalinux|alma|rockylinux|rocky|ol|oraclelinux|scientific|amzn|eurolinux) DISTRO_FAMILY="rhel" ;;
        esac
    fi
else
    error "Cannot detect Linux distribution"
fi
info "Detected: $PRETTY_NAME ($DISTRO_FAMILY family)"

if [[ "$DISTRO_FAMILY" == "unknown" ]]; then
    warn "Unrecognized distro '$ID'. Will skip auto Node.js install."
    warn "Ensure Node.js >= $NODE_MIN_VERSION is installed."
fi

# ---- Install Node.js if missing or too old ----
install_node() {
    info "Installing Node.js 20.x LTS..."
    if [[ "$DISTRO_FAMILY" == "debian" ]]; then
        apt-get update -qq
        apt-get install -y -qq ca-certificates curl gnupg
        mkdir -p /etc/apt/keyrings
        curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
            | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg 2>/dev/null
        echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_20.x nodistro main" \
            > /etc/apt/sources.list.d/nodesource.list
        apt-get update -qq
        apt-get install -y -qq nodejs
    elif [[ "$DISTRO_FAMILY" == "rhel" ]]; then
        if command -v dnf &>/dev/null; then
            dnf install -y nodejs npm 2>/dev/null || {
                curl -fsSL https://rpm.nodesource.com/setup_20.x | bash -
                dnf install -y nodejs
            }
        else
            curl -fsSL https://rpm.nodesource.com/setup_20.x | bash -
            yum install -y nodejs
        fi
    else
        error "Unsupported distro for auto-install. Install Node.js >= $NODE_MIN_VERSION manually, then re-run."
    fi
}

if command -v node &>/dev/null; then
    NODE_VER=$(node -v | sed 's/v//' | cut -d. -f1)
    if (( NODE_VER < NODE_MIN_VERSION )); then
        warn "Node.js v$NODE_VER found, need >= $NODE_MIN_VERSION"
        install_node
    else
        info "Node.js $(node -v) found — OK"
    fi
else
    warn "Node.js not found"
    install_node
fi

# Verify node is actually available now
command -v node &>/dev/null || error "Node.js installation failed. Install manually and re-run."
command -v npm &>/dev/null  || error "npm not found. Install Node.js with npm and re-run."

# ---- Resolve the absolute path to node (handles nvm, fnm, volta, etc.) ----
NODE_BIN="$(command -v node)"
NODE_BIN="$(readlink -f "$NODE_BIN")"
info "Node binary: $NODE_BIN"

# If node lives under a home directory (nvm, fnm, volta), the service user
# won't be able to access it (/root is mode 0700). Copy it to /usr/local/bin.
NODE_DIR="$(dirname "$NODE_BIN")"
if [[ "$NODE_DIR" == /root/* ]] || [[ "$NODE_DIR" == /home/* ]]; then
    info "Node is in a home directory — copying to /usr/local/bin for service access..."
    cp -f "$NODE_BIN" /usr/local/bin/node
    chmod 755 /usr/local/bin/node
    NODE_BIN="/usr/local/bin/node"
    info "Node binary for service: $NODE_BIN"
fi

# ---- Create service user ----
if ! id "$SERVICE_USER" &>/dev/null; then
    info "Creating service user: $SERVICE_USER"
    useradd --system --shell /usr/sbin/nologin --home-dir "$INSTALL_DIR" "$SERVICE_USER"
else
    info "Service user '$SERVICE_USER' already exists"
fi

# ---- Determine project root ----
# This script lives in <project>/deploy/install.sh
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# Sanity check: make sure we can find the server and client dirs
[[ -d "$PROJECT_DIR/server" ]] || error "Cannot find server/ at $PROJECT_DIR/server — are you running from the right location?"
[[ -d "$PROJECT_DIR/client" ]] || error "Cannot find client/ at $PROJECT_DIR/client — are you running from the right location?"
info "Source: $PROJECT_DIR"

# ---- Copy application files ----
info "Installing to $INSTALL_DIR ..."
mkdir -p "$INSTALL_DIR"

if command -v rsync &>/dev/null; then
    rsync -a \
        --exclude='node_modules/' \
        --exclude='.git/' \
        --exclude='*.tar.gz' \
        --exclude='*.tgz' \
        --exclude='data/*.db' \
        "$PROJECT_DIR/" "$INSTALL_DIR/"
else
    info "(rsync not found, using cp)"
    cp -a "$PROJECT_DIR/." "$INSTALL_DIR/"
    rm -rf "$INSTALL_DIR/node_modules" \
           "$INSTALL_DIR/server/node_modules" \
           "$INSTALL_DIR/client/node_modules" \
           "$INSTALL_DIR/.git" \
           "$INSTALL_DIR/data/"*.db 2>/dev/null || true
fi

# Verify copy worked
[[ -d "$INSTALL_DIR/server/src" ]] || error "Copy failed — $INSTALL_DIR/server/src not found"
info "Files copied OK"

# ---- Create data directory ----
mkdir -p "$INSTALL_DIR/data"
chown -R "$SERVICE_USER:$SERVICE_USER" "$INSTALL_DIR"

# ---- Install dependencies ----
info "Installing server dependencies..."
cd "$INSTALL_DIR/server"
npm install --omit=dev 2>&1 | tail -1
npm install typescript 2>&1 | tail -1

info "Compiling server TypeScript..."
npx tsc

info "Installing client dependencies & building..."
cd "$INSTALL_DIR/client"
npm install 2>&1 | tail -1
npx vite build 2>&1 | tail -3

# Clean up build-time deps (not needed at runtime)
rm -rf "$INSTALL_DIR/client/node_modules"
rm -rf "$INSTALL_DIR/node_modules"
cd "$INSTALL_DIR/server"
npm prune --omit=dev 2>/dev/null || true

# Fix ownership after npm installs
chown -R "$SERVICE_USER:$SERVICE_USER" "$INSTALL_DIR"

# ---- Install systemd service ----
info "Installing systemd service..."
cp "$INSTALL_DIR/deploy/scale-collector.service" /etc/systemd/system/"$SERVICE_NAME".service

# Patch the node binary path into the service file
sed -i "s|__NODE_PATH__|${NODE_BIN}|g" /etc/systemd/system/"$SERVICE_NAME".service

# Patch port if non-default
if [[ "$PORT" != "3001" ]]; then
    sed -i "s/PORT=3001/PORT=$PORT/" /etc/systemd/system/"$SERVICE_NAME".service
fi


systemctl daemon-reload
systemctl enable "$SERVICE_NAME"
systemctl restart "$SERVICE_NAME"

# ---- Firewall (optional) ----
if command -v firewall-cmd &>/dev/null; then
    info "Opening port $PORT in firewalld..."
    firewall-cmd --permanent --add-port="$PORT/tcp" 2>/dev/null && firewall-cmd --reload 2>/dev/null || true
elif command -v ufw &>/dev/null; then
    info "Opening port $PORT in ufw..."
    ufw allow "$PORT/tcp" 2>/dev/null || true
fi

# ---- Done ----
sleep 2
if systemctl is-active --quiet "$SERVICE_NAME"; then
    echo ""
    info "==========================================="
    info "  Scale Collector is running!"
    info "  URL: http://$(hostname -I | awk '{print $1}'):$PORT"
    info "  Status: systemctl status $SERVICE_NAME"
    info "  Logs:   journalctl -u $SERVICE_NAME -f"
    info "==========================================="
else
    warn "Service may not have started yet. Check:"
    warn "  journalctl -u $SERVICE_NAME -e"
    warn "  systemctl status $SERVICE_NAME"
fi
