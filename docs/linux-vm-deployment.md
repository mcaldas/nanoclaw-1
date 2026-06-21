# NanoClaw v2 — Linux VM Deployment Plan

**Status:** ✅ **CUTOVER COMPLETE 2026-06-21.** NanoClaw is live on the Linux VM. Both Mac hosts (v1 `com.nanoclaw`, v2 `com.nanoclaw-v2-954ef71d`) stopped and `launchctl disable`d (won't auto-start on reboot). WhatsApp connected with migrated creds (no QR), stable, real send-back confirmed (`platformMsgId` returned). Backlog cleared (fresh start). Remaining: confirm real *inbound* from a phone message (network receive path) — everything else verified.

## Provisioned VM (actuals)

| Field | Value |
|---|---|
| Name / RG | `vm-nanoclaw` / `RG-NANOCLAW` |
| Region / Size | `uksouth` / `Standard_B4as_v2` (4 vCPU / 15 GiB / 60 GB free) |
| OS | Ubuntu 24.04.4 LTS |
| Public IP | `51.105.30.17` |
| SSH | `ssh az-nanoclaw-public` (user `nanoclaw`, key `~/.ssh/nanoclaw-vm`) |

### Progress

- ✅ **Phase 0 Provision** — VM live (above).
- ✅ **Phase 1 Base setup** — Docker 29.6.0, Node 22.23.0, pnpm; code rsynced (excl. node_modules + live state); `pnpm install` + host `tsc` build clean; agent image `nanoclaw-agent-v2-1e478a5f` built (790 MB); OneCLI gateway+CLI installed, vault has **Anthropic** secret (from `.env` `CLAUDE_CODE_OAUTH_TOKEN`); systemd user service `nanoclaw-v2-1e478a5f` enabled + linger; **validated across a reboot** — service + OneCLI auto-start, docker reachable from the user session, host idles clean, WhatsApp disabled.
- ✅ **OneCLI secrets** — all 7 migrated with correct per-service injection: Anthropic, OpenAI (type openai), Google AI (`generativelanguage.googleapis.com`, header `x-goog-api-key`), Azure OpenAI (`...cognitiveservices.azure.com`, header `api-key`), ElevenLabs (`xi-api-key`), Parallel (`x-api-key`), BrightData (Bearer). `main` agent set to `secret-mode all`.
- ✅ **Full-chain smoke test PASSED on the VM** — synced a consistent DB snapshot (`VACUUM INTO`), started service. Containers spawned (`main`, `theo`, `family-chat`), `OneCLI gateway applied` per container, and the OneCLI gateway log shows the make-or-break proof: `POST https://api.anthropic.com/v1/messages status=200 injections_applied=1`. Container→OneCLI reachability also verified directly (`host.docker.internal:10254` → HTTP 200). Service stopped + containers cleaned afterward; VM data is throwaway (re-synced at cutover).
- ✅ **Capability tests on the VM — all family-used capabilities PASS** (verified via agent output *and* OneCLI gateway logs):

| Capability | Result | Evidence |
|---|---|---|
| Claude / Anthropic | ✅ | `POST /v1/messages 200 injections_applied=1` |
| Chromium / agent-browser | ✅ | agent read example.com heading → "Example Domain" |
| Family memory mount (shared/parents/people) | ✅ (after fix) | agent read real family facts |
| ms-todo mount | ✅ (after fix) | agent read `creds.json`/`token.json` |
| MS To-Do (Graph) | ✅ | token refresh + `GET graph.microsoft.com/.../todo/lists 200`; real list "Shufersal: Aceite en spray" |
| Google media-generator | ✅ | image generated; `generativelanguage…:generateContent 200 injections_applied=1` (`x-goog-api-key`) |
| Google analyze_video | ✅ | reached Gemini API (failed only on an inaccessible video URL) |
| Azure voice TTS | ✅ | `.ogg` produced; `cognitiveservices.azure.com/…/chat/completions 200 injections_applied=1` (`api-key`) |
| Airbnb MCP (family-chat) | ✅ | real listings; live `www.airbnb.com 200`; MCP server spawns on Linux |

Registered-but-unexercised secrets (no installed skill calls them; carried from v1 `.env`): **ElevenLabs, Parallel, BrightData** (OpenAI only appears in the voice skill's Azure context). Vault entries are correct and will work if a skill is added.

- ✅ **OneCLI secret-mode** — all agents auto-create as `secretMode: all` in this OneCLI version (the CLAUDE.md "selective by default" gotcha does **not** apply here). No per-agent secret assignment needed at cutover.

- ⏳ **Remaining: Phase 2–6 cutover only** (steps below).

### Cutover sequence (refined from testing)

1. **Stop Mac host** (clean shutdown checkpoints the WAL into `v2.db`).
2. **Stop VM service**: `systemctl --user stop nanoclaw-v2-1e478a5f`.
3. **Re-sync from Mac → VM**: `data/` (now WAL-complete), `groups/`, `store/auth/`, `.env`. Exclude `*.sock`.
4. **Run `scripts/vm-fix-paths.sh`** on the VM — rewrites `container_configs.additional_mounts` Mac→VM paths, drops stale `groups/*/container.json`, (re)creates `~/.config/nanoclaw/mount-allowlist.json` with VM paths. **Mandatory** — re-syncing the Mac DB re-introduces Mac paths.
5. **Handle backlog** (pending unprocessed inbound) per decision: clear with `scripts/vm-msg-status.sh clear`, or leave to send catch-up replies.
6. **Enable WhatsApp** in VM `.env`: `WHATSAPP_ENABLED=true` + restore `WHATSAPP_PHONE_NUMBER`.
7. **Start VM service**; confirm `WhatsApp connection open` in the log (no QR). Fallback: re-link via QR/pairing (keep `store/auth/` backup).
8. **Verify** a live round-trip, then keep Mac host stopped.

**Ops helper scripts added** (`scripts/`): `vm-msg-status.sh` (show/clear pending), `vm-fix-paths.sh` (path rewrite + allowlist), `vm-agent-probe2.py` / `vm-agent-probe3.py` (drive an agent via the CLI socket and read its reply for testing).

### ⚠️ Cutover risk discovered: pending-message backlog will be processed (and sent)

The Mac's OneCLI has been **down** (Docker flaky), so the Mac NanoClaw has likely been **receiving WhatsApp messages but failing to process them** (no Claude access) — a backlog of genuinely-unprocessed inbound. During the smoke test the VM (with working OneCLI) immediately processed this backlog. **At cutover, with WhatsApp ENABLED, the VM will process the backlog and SEND catch-up replies to the family.** Decide before cutover: (a) accept catch-up replies, or (b) mark the backlog processed / clear pending inbound in the synced session DBs before enabling WhatsApp. Delivery safely no-ops while WhatsApp is disabled (`src/index.ts:154` returns undefined; `platformMsgId=undefined`), so the smoke test sent nothing.

**Gotchas found during base setup (recorded for the runbook):**
- `WHATSAPP_ENABLED=false` reads as **enabled** — the gate (`src/channels/whatsapp.ts:312`) treats any non-empty string as truthy. To disable, the var must be **empty/absent** *and* `WHATSAPP_PHONE_NUMBER` empty *and* no `store/auth/creds.json`.
- Freshly adding `nanoclaw` to the `docker` group leaves the **systemd user manager with a stale group** → service can't reach the daemon until a re-login or **reboot**. Reboot is the clean fix (also validates boot-autostart).
- OneCLI binds the docker-bridge IP (`172.17.0.1:10254`), not loopback. Set `ONECLI_URL` and `onecli config set api-host` to that. Local `onecli` CLI manages secrets without `auth login`.

---

Remaining: Phases 2–6 below (state migration → cutover → verify).

**Why:** Docker Desktop on the host Mac became unreliable (daemon dying), making the
local deployment unstable. Rather than migrate the container runtime to Apple `container`
(deferred — see [apple-container-assessment.md](apple-container-assessment.md)), move the
whole host to an always-on Linux VM. This is a **reliability upgrade**, not just a
workaround: a VM doesn't sleep and doesn't depend on Docker Desktop.

The codebase is already Linux-ready — systemd service generation, `--add-host=host.docker.internal`
for Linux Docker, XDG paths, and OneCLI on normal loopback all exist today. None of the
hard Apple-container blockers (no `--add-host`, virtiofs SQLite visibility) apply to Linux +
Docker, which uses bind mounts and preserves the load-bearing `journal_mode=DELETE`
cross-mount behavior.

---

## Decision 1 — Dedicated VM (not the OpenClaw box)

NanoClaw gets its **own** Azure VM, separate from `az-openclaw-public` (`vm-openclaw`).

Reasons:

1. **Blast radius.** `vm-openclaw` runs `cloud-sql-proxy` to **production databases**
   (`hydra-prod`, staging) on loopback. NanoClaw spawns autonomous agent containers with
   browser automation and broad tool use. An agent sandbox should not share a host with
   production DB proxies.
2. **Resources.** `vm-openclaw` is 2 vCPU / 7.7 GB with ~1.6 GB already used, running
   OpenClaw + zeroclaw + alfred-server + voice-bridge. Claude+Chromium agent containers
   spike to 1–2 GB each; co-tenancy risks OOM for both systems.
3. **Shared Docker daemon footgun.** NanoClaw maintenance suggests `docker ... prune` /
   builder cleanup. On a shared daemon that can destroy OpenClaw's containers. A dedicated
   host removes the hazard.
4. **Nothing is actually reused by sharing.** OpenClaw uses neither Docker (0 containers/
   images) nor OneCLI (port 10254 free, `onecli` not installed). The only shared asset would
   be the box itself.

### Collision check (reference — confirmed against the live OpenClaw box)

Even though we're not sharing, this is the verified state in case plans change:

| Resource | OpenClaw | NanoClaw needs | Collision |
|---|---|---|---|
| Docker | 0 containers, 0 images | full runtime | none (also per-checkout image tags) |
| Port 10254 (OneCLI) | free | OneCLI gateway | none |
| TCP ports | 18789, 42617, 8443, 5433–5438, tailscale | binds **no** public port; `ncl` uses a Unix socket file | none |
| systemd | `openclaw-gateway.service` | `nanoclaw.service` | none |
| User account | `openclaw` | should be its own `nanoclaw` user | **would collide if shared** |

---

## Decision 2 — VM sizing

| Param | Value | Rationale |
|---|---|---|
| Size | `Standard_B4as_v2` (4 vCPU / 16 GB, burstable AMD) | Family bot = low steady load, bursty. Burstable is cost-effective; 16 GB gives headroom for several concurrent Claude+Chromium containers. Same VM family as `vm-openclaw` (`B2as_v2`). |
| Region | `uksouth` | Same as `vm-openclaw`; low admin latency. |
| OS image | Ubuntu 24.04 LTS (`Canonical:ubuntu-24_04-lts:server:latest`) | Matches the verified-working OpenClaw OS. |
| Disk | 64 GB Premium SSD (default OS disk) | OpenClaw uses ~20 GB home; 64 GB leaves room for images + sessions. |
| Resource group | `RG-NANOCLAW` (new) | Clean lifecycle separation from `RG-OPENCLAW`. |
| Public IP | Static, SSH (22) only | No NanoClaw service port is public. |

---

## Capability delta vs the Mac host

Everything the family bot uses runs **inside the Linux agent container** and is unaffected:
WhatsApp, `analyze_video`, travel-planner, Airbnb MCP, To-Do, reactions/reply/mentions,
Chromium screenshots/PDF, CJK fonts, and all OneCLI-injected credentialed APIs
(Anthropic, Azure voice, Google media).

**Only real loss:** local iMessage mode (reads macOS `chat.db` + Full Disk Access) — not
used here (WhatsApp is the channel). macOS conveniences (menu-bar status, launchd) are
replaced by systemd. **Net functional loss for this install: none.**

---

## Migration: vault + WhatsApp creds are portable (no re-provisioning)

### WhatsApp / Baileys — copy `store/auth/`

Auth state is a directory of JSON files (`creds.json` + keys) at `store/auth/`
(`useMultiFileAuthState`, `src/channels/whatsapp.ts:102`). Copying it to the new host
resumes the session with **no QR re-link**.

**Hard rule:** WhatsApp multi-device allows only one live connection per credential set.
The Mac and VM must **not** both run with these creds simultaneously, or WhatsApp
invalidates the session. Do a clean cutover: stop Mac → copy → start VM.

### OneCLI vault — migrate the postgres volume + `.env` secrets

OneCLI is a docker-compose stack (`~/.onecli/docker-compose.yml`): a `postgres` container
(volume `onecli_pgdata`) stores the **encrypted** secrets; the `onecli` app decrypts with
`NEXTAUTH_SECRET` from `.env`. `~/.onecli/credentials/` is empty (not where secrets live).

Encryption is keyed on `NEXTAUTH_SECRET`, **not** machine-bound, so it restores on Linux as
long as the same secret travels with the data. Carry three things:

1. `.env` secrets: `NEXTAUTH_SECRET`, `POSTGRES_*` (and any provider keys).
2. Postgres data: `pg_dump` the `onecli` DB (or tar-copy the `onecli_pgdata` volume).
3. Pin the **same** `ONECLI_VERSION` on both ends.

---

## Runbook

### Phase 0 — Provision (host Mac, `az` CLI)

```bash
RG=RG-NANOCLAW REGION=uksouth VM=vm-nanoclaw SIZE=Standard_B4as_v2
az group create -n $RG -l $REGION
az vm create -g $RG -n $VM \
  --image Canonical:ubuntu-24_04-lts:server:latest \
  --size $SIZE --os-disk-size-gb 64 \
  --admin-username nanoclaw \
  --ssh-key-values ~/.ssh/nanoclaw-vm.pub \
  --public-ip-sku Standard --nsg-rule SSH
# add ~/.ssh/config entry: Host az-nanoclaw-public -> <public-ip>, user nanoclaw
```

### Phase 1 — Base host setup (on the VM)

```bash
# Docker
curl -fsSL https://get.docker.com | sh && sudo usermod -aG docker nanoclaw   # re-login after
# Node + pnpm (NanoClaw /setup also handles this)
# git already present; clone the repo
git clone <repo-url> ~/nanoclaw-v2 && cd ~/nanoclaw-v2
```

### Phase 2 — Stop the Mac instance (begin cutover window)

```bash
# On the Mac — stop host so WhatsApp + OneCLI have a single owner
launchctl unload ~/Library/LaunchAgents/com.nanoclaw.plist
```

### Phase 3 — Migrate state (Mac → VM)

```bash
# WhatsApp auth
rsync -az ~/Documents/code/mine/nanoclaw-v2/store/auth/  az-nanoclaw-public:~/nanoclaw-v2/store/auth/

# NanoClaw data dir (central DB, sessions, groups, env) — carries the full install state
rsync -az --exclude '*.sock' \
  ~/Documents/code/mine/nanoclaw-v2/data/    az-nanoclaw-public:~/nanoclaw-v2/data/
rsync -az ~/Documents/code/mine/nanoclaw-v2/groups/  az-nanoclaw-public:~/nanoclaw-v2/groups/
rsync -az ~/Documents/code/mine/nanoclaw-v2/.env     az-nanoclaw-public:~/nanoclaw-v2/.env

# OneCLI vault: dump on Mac, restore on VM
#   Mac:  docker exec onecli-postgres-1 pg_dump -U onecli onecli > /tmp/onecli.sql
#   copy: scp /tmp/onecli.sql az-nanoclaw-public:/tmp/
#   VM:   bring up onecli stack (same .env / NEXTAUTH_SECRET), then
#         docker exec -i onecli-postgres-1 psql -U onecli onecli < /tmp/onecli.sql
cp ~/.onecli/docker-compose.yml ...   # carry compose + .env; /init-onecli can scaffold fresh too
```

### Phase 4 — Bring up on the VM

```bash
cd ~/nanoclaw-v2
pnpm install --frozen-lockfile
./container/build.sh           # build agent image
# OneCLI: docker compose up -d (with migrated volume) — verify http://127.0.0.1:10254
pnpm run build
# systemd user service (NanoClaw setup generates this):
#   ~/.config/systemd/user/nanoclaw.service  + loginctl enable-linger nanoclaw
systemctl --user enable --now nanoclaw
```

### Phase 5 — Verify

- `onecli agents list` → confirm agent + `set-secret-mode --mode all` if needed.
- WhatsApp connects without QR (check host logs: "WhatsApp connection open").
- Send a test message in a wired group; confirm round-trip via `logs/nanoclaw.log`.
- Confirm OpenClaw on `vm-openclaw` is untouched.

### Phase 6 — Decommission Mac host

Once the VM is verified stable, keep the Mac host unloaded. Retain `store/auth/` +
`data/` backups until confident.

---

## Open risks / notes

- **Single-WhatsApp-connection rule** during cutover — do not run both hosts at once.
- **OneCLI version pin** must match across the migration.
- **VM right-sizing** — start at `B4as_v2`; if agent containers contend, resize up (Azure
  resize is a reboot, non-destructive).
- **Backups** — `data/v2.db`, `store/auth/`, and the OneCLI pgdata volume are the crown
  jewels; snapshot before cutover.
</content>
</invoke>
