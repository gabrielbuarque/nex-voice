#!/usr/bin/env bash
# Ajudante de diagnóstico no macOS: ./scripts/mac.sh <reset|cert|build|install|log|status>
set -euo pipefail
ID="us.nnex.voice"
CERT="Nex Voice Dev"
APP="src-tauri/target/release/bundle/macos/Nex Voice.app"

case "${1:-}" in
reset) # mata instâncias antigas e zera permissões presas (TCC)
  pkill -f -i "nex-voice|Nex Voice" || true
  for s in Accessibility Microphone ListenEvent PostEvent; do tccutil reset "$s" "$ID" || true; done
  echo "Pronto. Abra o app, conceda as permissões de novo e reinicie o app."
  ;;
cert) # cria 1x um certificado autoassinado: assinatura estável = permissões sobrevivem aos builds
  if security find-identity -p codesigning | grep -q "$CERT"; then echo "Certificado '$CERT' já existe."; exit 0; fi
  T=$(mktemp -d)
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=$CERT" \
    -addext "keyUsage=critical,digitalSignature" -addext "extendedKeyUsage=critical,codeSigning" \
    -keyout "$T/k.pem" -out "$T/c.pem" 2>/dev/null
  # OpenSSL 3 cifra o .p12 de um jeito que o Keychain rejeita; -legacy corrige (LibreSSL não tem a flag)
  openssl pkcs12 -export -legacy -inkey "$T/k.pem" -in "$T/c.pem" -out "$T/c.p12" -passout pass:nex 2>/dev/null ||
    openssl pkcs12 -export -inkey "$T/k.pem" -in "$T/c.pem" -out "$T/c.p12" -passout pass:nex
  security import "$T/c.p12" -k ~/Library/Keychains/login.keychain-db -P nex -T /usr/bin/codesign
  rm -rf "$T"
  echo "Criado. O aviso NOT_TRUSTED pode ser ignorado: assinar e manter as permissões funciona assim mesmo."
  ;;
build) # build assinado com a identidade estável (cai para ad-hoc se o cert não existir)
  pkill -f -i "nex-voice|Nex Voice" || true
  if security find-identity -p codesigning | grep -q "$CERT"; then export APPLE_SIGNING_IDENTITY="$CERT"; fi
  npm run tauri -- build
  codesign -dv "$APP" 2>&1 | grep -E "Identifier|Signature|TeamIdentifier" || true
  ;;
install) # instala o .dmg do último build em /Applications (substitui o antigo), limpa permissões e abre
  DMG=$(ls -t src-tauri/target/release/bundle/dmg/*.dmg | head -1)
  pkill -f -i "nex-voice|Nex Voice" || true
  sleep 1
  for sv in Accessibility Microphone ListenEvent PostEvent; do tccutil reset "$sv" "$ID" >/dev/null || true; done
  VOL=$(hdiutil attach -nobrowse "$DMG" | grep -o '/Volumes/.*' | head -1)
  rm -rf "/Applications/Nex Voice.app"
  cp -R "$VOL/Nex Voice.app" /Applications/
  hdiutil detach -quiet "$VOL"
  open "/Applications/Nex Voice.app"
  echo "Instalado e aberto. Acompanhe com: npm run mac -- log"
  ;;
log)
  mkdir -p ~/Library/Logs/NexVoice; touch ~/Library/Logs/NexVoice/app.log
  tail -f ~/Library/Logs/NexVoice/app.log
  ;;
status) # quem está rodando e como o app está assinado
  pgrep -fl -i "nex-voice|Nex Voice" || echo "nenhuma instância rodando"
  [ -d "$APP" ] && codesign -dv "$APP" 2>&1 | grep -E "Identifier|Signature|Authority" || echo "sem build em $APP"
  ;;
*) echo "uso: $0 reset|cert|build|install|log|status"; exit 1 ;;
esac
