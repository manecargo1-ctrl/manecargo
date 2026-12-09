#!/usr/bin/env bash
set -e

echo "=== INSTALANDO DEPENDÊNCIAS DO MANÉ CARGO NO DIGITALOCEAN (UBUNTU) ==="
sudo apt-get update -y
sudo apt-get install -y curl git nginx certbot python3-certbot-nginx build-essential

# Instalar Node.js 22 LTS (suporte nativo a node:sqlite)
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

# Instalar PM2 globalmente
sudo npm install -g pm2

# Instalar dependências do projeto
npm install --omit=dev

# Iniciar servidor com PM2 e configurar reinício automático
pm2 start ecosystem.config.js
pm2 save
pm2 startup systemd -u $USER --hp $HOME || true

echo "=== PRONTO! Servidor rodando na porta 3000 via PM2 ==="
