#!/usr/bin/env bash
# preflight.sh — real end-to-end self-test of the agent container environment.
#
# Runs INSIDE an agent container. Probes are REAL: binaries are executed,
# mounts are written to, and connectors are hit over the network through the
# OneCLI proxy (which injects credentials), so a 200 means auth actually works
# — not just "configured".
#
# Output: one line per check, prefixed PASS / FAIL / WARN / SKIP, then a summary.
# Never aborts on a single failure — every check runs and reports independently.
#
# Maintenance: when a new skill is added that needs a binary or connector,
# add a row to the BINARIES or CONNECTORS tables below (see SKILL.md).
set -uo pipefail

pass=0; fail=0; warn=0
ok(){   echo "PASS  $*"; pass=$((pass+1)); }
no(){   echo "FAIL  $*"; fail=$((fail+1)); }
meh(){  echo "WARN  $*"; warn=$((warn+1)); }
skip(){ echo "SKIP  $*"; }

hr(){ echo; echo "### $* ###"; }

# ── 1. Runtime binaries (binary | needed-by-skill) ───────────────────────────
hr "Binaries"
# Format: "<bin>|<skill that needs it>|<crit|opt>"
BINARIES=(
  "node|capabilities,status,voice|crit"
  "bun|self-customize|crit"
  "chromium|agent-browser|crit"
  "pdftotext|pdf-reader|crit"
  "python3|travel-planner|crit"
  "git|vercel-cli,github|opt"
)
for row in "${BINARIES[@]}"; do
  IFS='|' read -r bin skill crit <<<"$row"
  # chromium may be chromium or chromium-browser or via PUPPETEER path
  if command -v "$bin" >/dev/null 2>&1 || { [ "$bin" = chromium ] && command -v chromium-browser >/dev/null 2>&1; }; then
    ok "$bin ($skill)"
  elif [ "$crit" = crit ]; then
    no "$bin MISSING — needed by: $skill"
  else
    meh "$bin missing (optional, $skill)"
  fi
done

# ── 2. Mounts ────────────────────────────────────────────────────────────────
hr "Mounts"
check_dir(){ # path | label | writable?
  IFS='|' read -r p label w <<<"$1"
  if [ -d "$p" ]; then
    if [ "$w" = w ]; then
      if touch "$p/.preflight_w" 2>/dev/null; then rm -f "$p/.preflight_w"; ok "$label ($p) writable"; else no "$label ($p) NOT writable"; fi
    else ok "$label ($p)"; fi
  else no "$label MISSING ($p)"; fi
}
check_dir "/workspace/agent|agent workspace|w"
# Extra mounts land under /workspace/extra/<name> or /workspace/<name>; probe both.
for name in ms-todo shared parents people; do
  if   [ -d "/workspace/extra/$name" ]; then ok "mount $name (/workspace/extra/$name)"
  elif [ -d "/workspace/$name" ];        then ok "mount $name (/workspace/$name)"
  else meh "mount $name not found (skip if not expected for this group)"; fi
done

# ── 3. OneCLI proxy ──────────────────────────────────────────────────────────
hr "OneCLI proxy"
if [ -n "${HTTPS_PROXY:-${https_proxy:-}}" ]; then
  ok "HTTPS_PROXY set (${HTTPS_PROXY:-$https_proxy})"
else
  no "HTTPS_PROXY not set — no credential injection; connectors will fail"
fi

# ── 4. Connectors (REAL calls through the proxy) ─────────────────────────────
# Format: "<label>|<url>|<good-codes-regex>"  — 2xx means auth injected & valid.
hr "Connectors (live)"
probe(){
  IFS='|' read -r label url good <<<"$1"
  code=$(curl -s -o /dev/null -m 15 -w "%{http_code}" "$url" 2>/dev/null || echo 000)
  if   [[ "$code" =~ $good ]]; then ok "$label — HTTP $code"
  elif [ "$code" = 401 ] || [ "$code" = 403 ]; then no "$label — HTTP $code (auth missing/not connected)"
  elif [ "$code" = 000 ]; then no "$label — no response (network/proxy)"
  else meh "$label — HTTP $code (reachable; check endpoint)"; fi
}
CONNECTORS=(
  "Google AI (generativelanguage)|https://generativelanguage.googleapis.com/v1beta/models|^2"
  "Gmail (OAuth)|https://gmail.googleapis.com/gmail/v1/users/me/profile|^2"
  "Google Calendar (OAuth)|https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1|^2"
  "GitHub (OAuth)|https://api.github.com/user|^2"
  "Parallel|https://api.parallel.ai/|^2"
)
for c in "${CONNECTORS[@]}"; do probe "$c"; done
# Azure endpoint is install-specific — only probe if provided in env.
if [ -n "${AZURE_OPENAI_ENDPOINT:-}" ]; then
  probe "Azure OpenAI|${AZURE_OPENAI_ENDPOINT%/}/openai/deployments?api-version=2024-10-21|^2"
else
  skip "Azure OpenAI (AZURE_OPENAI_ENDPOINT not in env — verify via voice tool instead)"
fi

# ── 5. Skills inventory + coverage ───────────────────────────────────────────
# Enumerate every mounted skill and check it against the matrix of skills that
# have a defined test (KNOWN_TESTED). Any skill present but not in the matrix is
# flagged so preflight never silently skips a capability. Keep KNOWN_TESTED in
# sync with the test matrix in SKILL.md.
hr "Skills inventory + coverage"
SKILLS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# skills with an explicit test (functional) or an intentional presence-only check
KNOWN_TESTED="agent-browser capabilities frontend-engineer media-generator onecli-gateway pdf-reader polls preflight-check reactions self-customize shopping slack-formatting status travel-planner vercel-cli voice welcome whatsapp-formatting"
if [ -d "$SKILLS_ROOT" ]; then
  for d in "$SKILLS_ROOT"/*/; do
    s=$(basename "$d")
    [ "$s" = preflight-check ] && continue
    if echo " $KNOWN_TESTED " | grep -q " $s "; then
      ok "skill present: $s (has matrix entry — run its test from SKILL.md)"
    else
      meh "skill present: $s — NOT in test matrix; add a test (SKILL.md) + to KNOWN_TESTED"
    fi
  done
else
  meh "skills root not found at $SKILLS_ROOT"
fi
echo "NOTE: MCP tools are enumerated by the agent (step 2 in SKILL.md) — list all"
echo "      mcp__* tools and test each against the MCP matrix; flag any not covered."

# ── 6. Summary ───────────────────────────────────────────────────────────────
hr "Summary"
echo "PASS=$pass  FAIL=$fail  WARN=$warn"
[ "$fail" -eq 0 ] && echo "RESULT: GREEN" || echo "RESULT: has FAILures — see above"
