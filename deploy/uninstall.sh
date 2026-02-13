#!/usr/bin/env bash
set -euo pipefail

# ================================================================
#  Scale Collector — Uninstall
# ================================================================

SERVICE_NAME="scale-collector"
INSTALL_DIR="/opt/scale-collector"
SERVICE_USER="scale-collector"

[[ $EUID -eq 0 ]] || { echo "Run as root"; exit 1; }

echo "[*] Stopping service..."
systemctl stop "$SERVICE_NAME" 2>/dev/null || true
systemctl disable "$SERVICE_NAME" 2>/dev/null || true
rm -f /etc/systemd/system/"$SERVICE_NAME".service
systemctl daemon-reload

echo "[*] Removing $INSTALL_DIR ..."
rm -rf "$INSTALL_DIR"

echo "[*] Removing service user..."
userdel "$SERVICE_USER" 2>/dev/null || true

echo "[+] Scale Collector uninstalled."
