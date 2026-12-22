#!/bin/bash
# ──────────────────────────────────────────────────────────────────────────────
# Spheronix Attendance System — one-time server setup on AWS EC2
#
# Server: t4g.medium (ARM, 2 CPU, 4 GB), Ubuntu 24.04 LTS, region ap-south-1 (Mumbai).
# Database: MongoDB Atlas Flex (Mumbai) — NOT on this server. Put its address in apps/api/.env.
# Websites: built by GitHub Actions (.github/workflows/deploy-ec2.yml) and copied here,
#           so this small server never runs the 4 GB website build.
#
# Run as the ubuntu user:  bash deploy.sh
# Safe to run again: every step checks what is already done.
# Full walkthrough: docs/aws-launch.md
# ──────────────────────────────────────────────────────────────────────────────
set -Eeuo pipefail

PROJECT_DIR="/home/ubuntu/attendance-system"
REPO_URL="${REPO_URL:-https://github.com/spheronixtechnology-wq/company-employee-attendence.git}"
DOMAINS=(admin.spheronixtechnology.in manager.spheronixtechnology.in employee.spheronixtechnology.in api.spheronixtechnology.in)
CERT_EMAIL="${CERT_EMAIL:-admin@spheronixtechnology.in}"
WEB_ROOT="/var/www/attendance"

step() { echo -e "\n📦 $*"; }

step "[1/10] System updates and basic tools"
sudo apt-get update -y
sudo DEBIAN_FRONTEND=noninteractive apt-get upgrade -y
sudo apt-get install -y curl git rsync unzip ufw

step "[2/10] 2 GB swap (keeps the API alive if memory runs short)"
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
  sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
fi

step "[3/10] Node.js 22 LTS and PM2"
if ! node -v 2>/dev/null | grep -q '^v22'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
sudo npm install -g pm2@latest
node --version && pm2 --version

step "[4/10] Nginx, Certbot and firewall"
sudo apt-get install -y nginx certbot python3-certbot-nginx
sudo systemctl enable --now nginx
sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw --force enable

step "[5/10] Code"
if [ -d "$PROJECT_DIR/.git" ]; then
  git -C "$PROJECT_DIR" pull --ff-only
else
  git clone "$REPO_URL" "$PROJECT_DIR"
fi

step "[6/10] API dependencies (production only)"
cd "$PROJECT_DIR/apps/api"
npm ci --omit=dev

step "[7/10] API settings file"
if [ ! -f "$PROJECT_DIR/apps/api/.env" ]; then
  cp "$PROJECT_DIR/apps/api/.env.example" "$PROJECT_DIR/apps/api/.env"
  chmod 600 "$PROJECT_DIR/apps/api/.env"
  echo "⚠️  Created apps/api/.env from the template. Fill it in now (Atlas address, secrets, SMTP):"
  echo "    nano $PROJECT_DIR/apps/api/.env"
  echo "    Then run this script again."
  exit 0
fi
grep -q '^NODE_ENV=production' "$PROJECT_DIR/apps/api/.env" || echo "⚠️  Set NODE_ENV=production in apps/api/.env"

step "[8/10] Website folders (filled by the GitHub deploy workflow)"
sudo mkdir -p "$WEB_ROOT"/{admin,manager,employee}
sudo chown -R ubuntu:ubuntu "$WEB_ROOT"
for app in admin manager employee; do
  [ -f "$WEB_ROOT/$app/index.html" ] || echo "<p>Deploying…</p>" > "$WEB_ROOT/$app/index.html"
done

step "[9/10] Free SSL certificates (Let's Encrypt) and the Nginx site"
# nginx.conf expects one certificate per name, so get any that are missing first.
missing=()
for d in "${DOMAINS[@]}"; do
  sudo test -f "/etc/letsencrypt/live/$d/fullchain.pem" || missing+=("$d")
done
if [ "${#missing[@]}" -gt 0 ]; then
  echo "Getting certificates for: ${missing[*]} (the DNS names must already point at this server)"
  sudo systemctl stop nginx
  for d in "${missing[@]}"; do
    sudo certbot certonly --standalone -d "$d" --non-interactive --agree-tos --email "$CERT_EMAIL" || \
      { sudo systemctl start nginx; echo "❌ No certificate for $d. Check its DNS A record, then run this script again."; exit 1; }
  done
  sudo systemctl start nginx
fi
sudo test -f /etc/letsencrypt/options-ssl-nginx.conf || sudo tee /etc/letsencrypt/options-ssl-nginx.conf >/dev/null <<'SSL'
ssl_session_cache shared:le_nginx_SSL:10m;
ssl_session_timeout 1440m;
ssl_session_tickets off;
ssl_protocols TLSv1.2 TLSv1.3;
ssl_prefer_server_ciphers off;
SSL
sudo test -f /etc/letsencrypt/ssl-dhparams.pem || sudo openssl dhparam -out /etc/letsencrypt/ssl-dhparams.pem 2048
sudo cp "$PROJECT_DIR/nginx.conf" /etc/nginx/sites-available/attendance-system
sudo ln -sf /etc/nginx/sites-available/attendance-system /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
# Renewal: certbot's systemd timer renews; this hook reloads Nginx afterwards.
echo -e '#!/bin/sh\nsystemctl reload nginx' | sudo tee /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh >/dev/null
sudo chmod +x /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh

step "[10/10] Start the API with PM2 (restarts on crash and on reboot)"
sudo mkdir -p /var/log/pm2 && sudo chown ubuntu:ubuntu /var/log/pm2
cd "$PROJECT_DIR"
pm2 startOrReload ecosystem.config.json --only attendance-api
pm2 save
sudo env PATH="$PATH" pm2 startup systemd -u ubuntu --hp /home/ubuntu >/dev/null
pm2 install pm2-logrotate >/dev/null 2>&1 || true
pm2 set pm2-logrotate:max_size 20M >/dev/null 2>&1 || true
pm2 set pm2-logrotate:retain 14 >/dev/null 2>&1 || true

echo ""
echo "════════════════════════════════════════════════════════════"
echo "✅ Server ready."
echo "   Health check:  curl -s https://api.spheronixtechnology.in/health"
echo "   Logs:          pm2 logs attendance-api"
echo "   First admin:   see docs/engineering/DEPLOYMENT_GUIDE.md (you choose the password; it is never printed)"
echo "   Websites:      run the 'Deploy to EC2' workflow in GitHub Actions"
echo "   Next:          docs/aws-launch.md — uptime alerts, backups, staging"
echo "════════════════════════════════════════════════════════════"
