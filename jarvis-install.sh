#!/usr/bin/env bash
# JARVIS Home-Base Installer (Ubuntu). Ausführen als root.
set -euo pipefail
REPO="elmenchho/winterarc"
getsrc(){ if [ -s /etc/jarvis/github.token ]; then curl -fsSL -H "Authorization: Bearer $(cat /etc/jarvis/github.token)" -H "Accept: application/vnd.github.raw" "https://api.github.com/repos/$REPO/contents/$1?ref=main"; else curl -fsSL "https://elmenchho.github.io/winterarc/$1"; fi; }
if [ "${1:-}" = "lock" ]; then
  echo ">> GitHub-Schlüssel einfügen (github_pat_…). Man sieht beim Tippen NICHTS – das ist Absicht."
  read -rsp "   Schlüssel: " K </dev/tty; echo
  case "$K" in github_pat_*|ghp_*) ;; *) echo "   Das sieht nicht wie ein GitHub-Schlüssel aus. Abbruch."; exit 1;; esac
  printf '%s' "$K" > /etc/jarvis/github.token; unset K
  chown root:jarvis /etc/jarvis/github.token; chmod 640 /etc/jarvis/github.token
  getsrc jarvis-server.js > /opt/jarvis/jarvis-server.js.new || { echo "   ❌ Schlüssel klappt nicht (kein Zugriff aufs Repo)."; rm -f /opt/jarvis/jarvis-server.js.new; exit 1; }
  mv /opt/jarvis/jarvis-server.js.new /opt/jarvis/jarvis-server.js; chmod 644 /opt/jarvis/jarvis-server.js
  getsrc jarvis-install.sh > /root/jarvis-install.sh 2>/dev/null || true
  echo ">> App-Passwort festlegen (mind. 10 Zeichen). Man sieht beim Tippen NICHTS."
  read -rsp "   Passwort: " P </dev/tty; echo; read -rsp "   Nochmal:  " P2 </dev/tty; echo
  if [ "$P" != "$P2" ] || [ ${#P} -lt 10 ]; then echo "   ❌ Stimmt nicht überein oder zu kurz. Nochmal starten."; exit 1; fi
  JARVIS_NEWPASS="$P" runuser -u jarvis -- env JARVIS_NEWPASS="$P" node /opt/jarvis/jarvis-server.js setpass; unset P P2
  systemctl restart jarvis
  echo "   ✅ Gesperrt. Nur noch mit Passwort. JARVIS-LOCK FERTIG"; exit 0
fi
if [ "${1:-}" = "setvoice" ]; then
  [ -n "${2:-}" ] || { echo "   Voice-ID fehlt."; exit 1; }
  printf '%s' "$2" > /etc/jarvis/voice.id; chown root:jarvis /etc/jarvis/voice.id; chmod 640 /etc/jarvis/voice.id
  echo "   ✅ Stimme gewechselt. JARVIS-STIMME FERTIG"; exit 0
fi
if [ "${1:-}" = "openai" ]; then
  echo ">> OpenAI-Schlüssel einfügen (sk-…). Man sieht beim Tippen NICHTS – das ist Absicht."
  read -rsp "   Schlüssel: " K </dev/tty; echo
  case "$K" in sk-*) ;; *) echo "   Das sieht nicht wie ein OpenAI-Schlüssel aus (sk-…). Abbruch."; exit 1;; esac
  printf '%s' "$K" > /etc/jarvis/openai.key; unset K
  chown root:jarvis /etc/jarvis/openai.key; chmod 640 /etc/jarvis/openai.key
  getsrc jarvis-server.js > /opt/jarvis/jarvis-server.js && systemctl restart jarvis
  echo "   ✅ OpenAI-Stimme + Hören eingerichtet. JARVIS-OPENAI FERTIG"; exit 0
fi
if [ "${1:-}" = "groq" ]; then
  echo ">> Groq-Schlüssel einfügen (gsk_…). Man sieht beim Tippen NICHTS – das ist Absicht."
  read -rsp "   Schlüssel: " K </dev/tty; echo
  case "$K" in gsk_*) ;; *) echo "   Das sieht nicht wie ein Groq-Schlüssel aus (gsk_…). Abbruch."; exit 1;; esac
  printf '%s' "$K" > /etc/jarvis/groq.key; unset K
  chown root:jarvis /etc/jarvis/groq.key; chmod 640 /etc/jarvis/groq.key
  echo "   ✅ Hören eingerichtet. JARVIS-OHREN FERTIG"; exit 0
fi
if [ "${1:-}" = "voice" ]; then
  echo ">> ElevenLabs-Schlüssel einfügen. Man sieht beim Tippen NICHTS – das ist Absicht."
  read -rsp "   Schlüssel: " K </dev/tty; echo
  [ -n "$K" ] || { echo "   Leer – Abbruch."; exit 1; }
  printf '%s' "$K" > /etc/jarvis/elevenlabs.key; unset K
  chown root:jarvis /etc/jarvis/elevenlabs.key; chmod 640 /etc/jarvis/elevenlabs.key
  if [ -n "${2:-}" ]; then printf '%s' "$2" > /etc/jarvis/voice.id; chown root:jarvis /etc/jarvis/voice.id; chmod 640 /etc/jarvis/voice.id; fi
  echo "   ✅ Stimme eingerichtet. JARVIS-STIMME FERTIG"; exit 0
fi
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
SRC="https://elmenchho.github.io/winterarc"
IP=$(curl -fsS4 https://api.ipify.org || hostname -I | awk '{print $1}')
HOST="${JARVIS_HOST:-${IP//./-}.sslip.io}"

echo ">> Pakete installieren (Node.js, Caddy) …"
apt-get update -qq
apt-get install -y -qq nodejs npm caddy curl python3-venv >/dev/null
node -e 'const v=+process.versions.node.split(".")[0]; if(v<20){console.error("Node zu alt: "+process.version); process.exit(1)}'

echo ">> Benutzer & Ordner …"
id jarvis &>/dev/null || useradd --system --home /var/lib/jarvis --shell /usr/sbin/nologin jarvis
install -d -m 700 -o jarvis -g jarvis /var/lib/jarvis
install -d -m 750 -o root -g jarvis /etc/jarvis
install -d -m 755 /opt/jarvis
getsrc jarvis-server.js > /opt/jarvis/jarvis-server.js
chmod 644 /opt/jarvis/jarvis-server.js
echo ">> Gratis-Stimme (Microsoft Neural) …"
[ -x /opt/jarvis/venv/bin/edge-tts ] || python3 -m venv /opt/jarvis/venv
/opt/jarvis/venv/bin/pip install -q --upgrade edge-tts >/dev/null 2>&1 || echo "   ⚠️  Stimme konnte nicht installiert werden"
echo ">> Push-Modul …"
( cd /opt/jarvis && [ -d node_modules/web-push ] || npm install --silent --no-audit --no-fund web-push@3 >/dev/null )

if [ ! -s /etc/jarvis/master.key ]; then
  head -c 32 /dev/urandom | base64 > /etc/jarvis/master.key
fi
chown root:jarvis /etc/jarvis/master.key; chmod 640 /etc/jarvis/master.key

if [ ! -s /etc/jarvis/anthropic.key ]; then
  echo
  echo ">> Jetzt deinen Claude-API-Schlüssel einfügen (sk-ant-…). Man sieht beim Tippen NICHTS – das ist Absicht."
  read -rsp "   Schlüssel: " K </dev/tty; echo
  case "$K" in sk-ant-*) ;; *) echo "   Das sieht nicht wie ein Claude-Schlüssel aus. Abbruch."; exit 1;; esac
  printf '%s' "$K" > /etc/jarvis/anthropic.key; unset K
fi
chown root:jarvis /etc/jarvis/anthropic.key; chmod 640 /etc/jarvis/anthropic.key

echo ">> Dienst einrichten …"
cat > /etc/systemd/system/jarvis.service <<'UNIT'
[Unit]
Description=JARVIS Home-Base
After=network-online.target
Wants=network-online.target
[Service]
User=jarvis
Group=jarvis
ExecStart=/usr/bin/node /opt/jarvis/jarvis-server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
MemoryDenyWriteExecute=false
ReadWritePaths=/var/lib/jarvis
ReadOnlyPaths=/etc/jarvis /opt/jarvis
CapabilityBoundingSet=
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now jarvis
systemctl restart jarvis

echo ">> HTTPS (Caddy) für $HOST …"
cat > /etc/caddy/Caddyfile <<CADDY
$HOST {
	encode gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options nosniff
		Referrer-Policy no-referrer
		-Server
	}
	reverse_proxy 127.0.0.1:8787
}
CADDY
ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
systemctl enable --now caddy; systemctl reload caddy || systemctl restart caddy

sleep 3
echo ">> Test …"
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS "https://$HOST/api/health" >/dev/null 2>&1; then OK=1; break; fi; sleep 3
done
echo
if [ "${OK:-}" = 1 ]; then echo "   ✅ JARVIS ist online:  https://$HOST"; else echo "   ⚠️  HTTPS noch nicht bereit – in 1 Min nochmal: curl https://$HOST/api/health"; fi
if [ "${1:-}" != "update" ]; then sudo -u jarvis node /opt/jarvis/jarvis-server.js pair; fi
echo "   Server-Adresse für die App:  https://$HOST"
echo "   JARVIS-INSTALL FERTIG"
