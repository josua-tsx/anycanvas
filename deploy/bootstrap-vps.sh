#!/usr/bin/env bash
set -euo pipefail

# One-time idempotent Ubuntu 24.04 VPS setup for Open Canvas Cloud.

SSH_PUBKEY=""
VPS_HOST="<VPS_HOST>"
SSH_PORT="22"
DEPLOY_USER="deploy"
APP_DIR="/opt/open-canvas"
FORMAT_KNOWN_HOSTS_FILE=""

usage() {
  cat <<'EOF'
Usage: sudo bash deploy/bootstrap-vps.sh --ssh-pubkey "<pubkey>" [options]

Options:
  --ssh-pubkey <pubkey>            SSH public key for the deploy user (required)
  --host <vps_host>                VPS IP or hostname for known_hosts output (default: <VPS_HOST>)
  --ssh-port <port>                SSH port for known_hosts formatting (default: 22)
  --deploy-user <user>             Non-root deploy user name (default: deploy)
  --app-dir <dir>                  App directory on VPS (default: /opt/open-canvas)
  --format-known-hosts <pubfile>   Format a host public key file as a known_hosts entry and exit
  -h, --help                       Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --ssh-pubkey)
      SSH_PUBKEY="${2:-}"
      shift 2
      ;;
    --host)
      VPS_HOST="${2:-}"
      shift 2
      ;;
    --ssh-port)
      SSH_PORT="${2:-}"
      shift 2
      ;;
    --deploy-user)
      DEPLOY_USER="${2:-}"
      shift 2
      ;;
    --app-dir)
      APP_DIR="${2:-}"
      shift 2
      ;;
    --format-known-hosts)
      FORMAT_KNOWN_HOSTS_FILE="${2:-}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if ! [[ "$SSH_PORT" =~ ^[0-9]+$ ]] || [[ "$SSH_PORT" -lt 1 || "$SSH_PORT" -gt 65535 ]]; then
  echo "ERROR: --ssh-port must be a valid TCP port (1-65535)." >&2
  exit 1
fi

format_known_hosts_entry() {
  local key_file="$1"
  local host="$2"
  local port="$3"
  local host_prefix="$host"
  if [[ "$port" != "22" ]]; then
    host_prefix="[${host}]:${port}"
  fi
  awk -v host="$host_prefix" 'NF >= 2 { print host, $1, $2; exit }' "$key_file"
}

if [[ -n "$FORMAT_KNOWN_HOSTS_FILE" ]]; then
  if [[ ! -r "$FORMAT_KNOWN_HOSTS_FILE" ]]; then
    echo "ERROR: Host public key file not readable: $FORMAT_KNOWN_HOSTS_FILE" >&2
    exit 1
  fi
  format_known_hosts_entry "$FORMAT_KNOWN_HOSTS_FILE" "$VPS_HOST" "$SSH_PORT"
  exit 0
fi

if [[ -z "$SSH_PUBKEY" ]]; then
  echo "ERROR: --ssh-pubkey is required." >&2
  usage >&2
  exit 1
fi

if ! [[ "$SSH_PUBKEY" =~ ^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp[0-9]+)[[:space:]]+[A-Za-z0-9+/=]+([[:space:]].*)?$ ]]; then
  echo "ERROR: --ssh-pubkey must be a valid SSH public key (e.g. ssh-ed25519 AAAA...)." >&2
  exit 1
fi

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "ERROR: bootstrap-vps.sh must be run as root (use sudo)." >&2
  exit 1
fi

# 1. Install Docker Engine + Compose plugin if missing.
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
if command -v systemctl >/dev/null 2>&1; then
  systemctl enable --now docker
fi

# 2. Configure UFW firewall for SSH, HTTP, and HTTPS (TCP + UDP/HTTP3).
if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw allow 443/udp
  ufw --force enable
fi

# 3. Create non-root deploy user in the docker group.
if ! id -u "$DEPLOY_USER" >/dev/null 2>&1; then
  useradd --create-home --shell /bin/bash "$DEPLOY_USER"
fi
usermod -aG docker "$DEPLOY_USER"

# 4. Install SSH public key idempotently for the deploy user.
DEPLOY_HOME="$(eval echo "~${DEPLOY_USER}")"
SSH_DIR="${DEPLOY_HOME}/.ssh"
AUTH_KEYS="${SSH_DIR}/authorized_keys"
mkdir -p "$SSH_DIR"
touch "$AUTH_KEYS"
if ! grep -qxF "$SSH_PUBKEY" "$AUTH_KEYS"; then
  printf '%s\n' "$SSH_PUBKEY" >> "$AUTH_KEYS"
fi
chmod 700 "$SSH_DIR"
chmod 600 "$AUTH_KEYS"
chown -R "${DEPLOY_USER}:${DEPLOY_USER}" "$SSH_DIR"

# 5. Prepare /opt/open-canvas owned by the deploy user.
mkdir -p "${APP_DIR}/deploy"
chown -R "${DEPLOY_USER}:${DEPLOY_USER}" "$APP_DIR"

echo ""
echo "Bootstrap complete for ${DEPLOY_USER}@${VPS_HOST} (${APP_DIR})."
echo ""
if [[ -r /etc/ssh/ssh_host_ed25519_key.pub ]]; then
  echo "Add this line to GitHub repository secret VPS_SSH_KNOWN_HOSTS:"
  format_known_hosts_entry /etc/ssh/ssh_host_ed25519_key.pub "$VPS_HOST" "$SSH_PORT"
  if [[ "$VPS_HOST" == "<VPS_HOST>" ]]; then
    echo "(Replace <VPS_HOST> with your VPS IP/hostname, or use [<host>]:${SSH_PORT} for non-22 SSH ports.)"
  fi
fi
echo ""
echo "Next steps:"
echo "  1. Create ${APP_DIR}/.env.cloud (see .env.cloud.example) and chmod 600 it."
echo "  2. Set GitHub repository Actions secrets: VPS_HOST, VPS_USER=${DEPLOY_USER}, VPS_SSH_KEY, VPS_SSH_KNOWN_HOSTS."
