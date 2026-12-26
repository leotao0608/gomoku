#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 server (DigitalOcean Droplet), run as root. See README.md here.
#   from the laptop:  scp deploy/setup-server.sh root@SERVER_IP:/root/
#                     ssh root@SERVER_IP "bash /root/setup-server.sh"
# Safe to run again: every step checks or overwrites instead of adding twice.
#
# What it does:
#   1. installs updates, and turns on automatic security updates (with a reboot at night if one needs it)
#   2. makes a normal user "gomoku" that logs in with the same SSH key as root
#   3. a firewall (ufw) that lets in only SSH, http and https; fail2ban blocks IPs that keep failing SSH
#   4. 2 GB of swap: disk used as spare memory, so a memory peak slows down instead of crashing
#   5. Docker (from Docker's own package source) and lets "gomoku" use it
#   6. LAST: SSH logins only with a key, and never as root
set -euo pipefail

APP_USER=gomoku

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this as root." >&2
  exit 1
fi
if [ ! -s /root/.ssh/authorized_keys ]; then
  echo "/root/.ssh/authorized_keys is empty: add your SSH key to the Droplet first." >&2
  exit 1
fi
export DEBIAN_FRONTEND=noninteractive # apt: never stop to ask questions

echo "== 1. updates"
apt-get update
apt-get -y upgrade
apt-get -y install ca-certificates curl ufw fail2ban unattended-upgrades
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
# some updates (the kernel) only take effect after a reboot: do it at 09:00 UTC = 4-5 am in Toronto.
# The containers have `restart: unless-stopped`, so the app comes back by itself.
cat > /etc/apt/apt.conf.d/52gomoku-reboot <<'EOF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "09:00";
EOF

echo "== 2. user $APP_USER"
if ! id "$APP_USER" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "$APP_USER" # no password at all: only the SSH key gets in
fi
install -d -m 700 -o "$APP_USER" -g "$APP_USER" "/home/$APP_USER/.ssh"
install -m 600 -o "$APP_USER" -g "$APP_USER" /root/.ssh/authorized_keys "/home/$APP_USER/.ssh/authorized_keys"
# sudo without a password (the user has none). Whoever has the key can become root anyway (also via
# the docker group below), so the key, with its passphrase, is what protects the server.
usermod -aG sudo "$APP_USER"
echo "$APP_USER ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-$APP_USER"
chmod 440 "/etc/sudoers.d/90-$APP_USER"
visudo -cf "/etc/sudoers.d/90-$APP_USER"
install -d -o "$APP_USER" -g "$APP_USER" "/home/$APP_USER/gomoku" # the app's folder (README.md step 3)
install -d -m 700 -o "$APP_USER" -g "$APP_USER" "/home/$APP_USER/gomoku/backups" # the database's backups (backup.sh)

echo "== 3. firewall + fail2ban"
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
# (Docker opens the ports it publishes by itself, past ufw. Only Caddy publishes any: 80 and 443.)
systemctl enable --now fail2ban # Ubuntu's default: the sshd "jail" is on

echo "== 4. swap"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
fi
grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
echo 'vm.swappiness=10' > /etc/sysctl.d/90-swappiness.conf # use swap only when memory is really short
sysctl -p /etc/sysctl.d/90-swappiness.conf

echo "== 5. Docker"
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
usermod -aG docker "$APP_USER"
systemctl enable --now docker

echo "== 6. SSH: key only, no root"
# sshd uses the FIRST value it reads for each setting, and reads sshd_config.d/ in name order, so
# 00-... wins over e.g. the cloud provider's 50-cloud-init.conf
cat > /etc/ssh/sshd_config.d/00-gomoku.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
EOF
sshd -t # check the configuration before using it
systemctl reload ssh

echo
echo "Done. Docker: $(docker --version)"
echo "Now, in a NEW window on your laptop, check that this works:  ssh $APP_USER@<this server's IP>"
echo "(root can't log in over SSH any more.)"
