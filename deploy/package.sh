#!/usr/bin/env bash
set -euo pipefail

# ================================================================
#  Scale Collector — Package for deployment
#  Run this on your dev machine to create a deployable tarball.
#  Usage:  ./deploy/package.sh
# ================================================================

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
VERSION=$(node -e "console.log(require('$PROJECT_DIR/package.json').version)" 2>/dev/null || echo "1.0.0")
TARBALL="scale-collector-${VERSION}.tar.gz"

echo "[+] Packaging Scale Collector v${VERSION}..."
echo "    Source: $PROJECT_DIR"

cd "$PROJECT_DIR"

# Create tarball excluding stuff the target doesn't need
tar czf "$PROJECT_DIR/$TARBALL" \
    --exclude='node_modules' \
    --exclude='.git' \
    --exclude='*.tar.gz' \
    --exclude='*.tgz' \
    --exclude='data/*.db' \
    --exclude='client/dist' \
    -C "$(dirname "$PROJECT_DIR")" \
    "$(basename "$PROJECT_DIR")"

SIZE=$(du -h "$PROJECT_DIR/$TARBALL" | cut -f1)
echo ""
echo "[+] Created: $TARBALL ($SIZE)"
echo ""
echo "    Deploy to a Linux host:"
echo "      scp $TARBALL user@host:~/"
echo "      ssh user@host"
echo "      tar xzf $TARBALL"
echo "      cd scale\ collector"
echo "      sudo ./deploy/install.sh"
echo ""
