#!/bin/bash
set -e
cd "$(dirname "$0")"

echo "========================================="
echo "  Pozos PWA — Arranque local en macOS"
echo "========================================="

if ! command -v node >/dev/null 2>&1; then
  echo "No se encontró Node.js. Instálalo con Homebrew:"
  echo "  brew install node"
  echo "o desde https://nodejs.org/"
  read -p "Pulsa Enter para salir..."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "Instalando dependencias..."
  npm install
fi

echo "Iniciando servidor local en http://localhost:5173 ..."
(sleep 2 && open "http://localhost:5173") &
npm run dev
