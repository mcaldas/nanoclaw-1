#!/usr/bin/env bash
# host-preflight.sh — HOST-layer self-test (run ON the VM host, not in a container).
# Covers what the container preflight can't see: host binaries the host process
# itself uses (ffmpeg for voice-note transcription), OneCLI gateway, WhatsApp
# connectivity, the service, and the scheduled-task engine.
#
# Companion to the container `preflight-check` skill (which tests the agent
# runtime). Run both for a full-system check.
set -uo pipefail
cd "$HOME/nanoclaw-v2" 2>/dev/null || cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$PATH"
pass=0; fail=0; warn=0
ok(){ echo "PASS  $*"; pass=$((pass+1)); }
no(){ echo "FAIL  $*"; fail=$((fail+1)); }
meh(){ echo "WARN  $*"; warn=$((warn+1)); }
UNIT=nanoclaw-v2-$(printf %s "$PWD" | shasum | cut -c1-8)

echo "### Host binaries ###"
# ffmpeg: host transcodes inbound voice notes before Azure transcription (src/voice-transcribe.ts)
command -v ffmpeg >/dev/null 2>&1 && ok "ffmpeg ($(ffmpeg -version 2>/dev/null|head -1|cut -d' ' -f1-3)) — voice transcription" || no "ffmpeg MISSING — voice-note transcription will silently fail"
for b in node pnpm docker; do command -v $b >/dev/null 2>&1 && ok "$b" || no "$b MISSING"; done

echo "### Transcription auth (Azure, host-side) ###"
grep -qE '^AZURE_OPENAI_API_KEY=.' .env && grep -qE '^AZURE_OPENAI_ENDPOINT=.' .env && ok "AZURE_OPENAI_* in .env" || no "AZURE_OPENAI_API_KEY/ENDPOINT missing — no transcription"

echo "### Service ###"
[ "$(systemctl --user is-active "$UNIT" 2>/dev/null)" = active ] && ok "service $UNIT active" || no "service $UNIT not active"

echo "### OneCLI gateway ###"
docker ps --format '{{.Names}} {{.Status}}' 2>/dev/null | grep -q "onecli .*healthy\|onecli .*Up" && ok "onecli container up" || no "onecli container not up"
docker run --rm --add-host=host.docker.internal:host-gateway curlimages/curl:latest -s -m8 -o /dev/null -w '%{http_code}' http://host.docker.internal:10254/ 2>/dev/null | grep -qE '^[23]' && ok "gateway reachable from containers" || meh "gateway probe non-2xx (check OneCLI)"

echo "### WhatsApp ###"
if grep -aq "Connected to WhatsApp" logs/nanoclaw.log 2>/dev/null; then
  last_conn=$(grep -a "Connected to WhatsApp" logs/nanoclaw.log | tail -1)
  last_qr=$(grep -ac "QR code" logs/nanoclaw.log)
  ok "WhatsApp connected (last: ${last_conn##*INFO })"
  [ "${last_qr:-0}" -gt 0 ] && meh "QR codes seen in history ($last_qr) — fine if pre-link only"
else
  no "no 'Connected to WhatsApp' in log — adapter not linked"
fi
grep -aiE "stream error|logged out|conflict|connection closed.*restartRequired" logs/nanoclaw.error.log 2>/dev/null | tail -1 | grep -q . && meh "recent WhatsApp error in error.log — inspect" || true

echo "### Scheduled tasks ###"
tot=0
for db in data/v2-sessions/*/*/inbound.db; do
  n=$(pnpm -s exec tsx scripts/q.ts "$db" "SELECT count(*) FROM messages_in WHERE status='pending' AND kind='task'" 2>/dev/null || echo 0)
  tot=$((tot + ${n:-0}))
done
[ "$tot" -gt 0 ] && ok "pending scheduled tasks: $tot" || meh "no pending scheduled tasks (recurrences may be stopped)"

echo "### Summary ###"
echo "PASS=$pass FAIL=$fail WARN=$warn"
[ "$fail" -eq 0 ] && echo "HOST: GREEN" || echo "HOST: has FAILures"
