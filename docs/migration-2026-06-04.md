# NanoClaw v1 → v2 migration record — 2026-06-04

Owner: Mathias (`whatsapp:972524469004@s.whatsapp.net`). Assistant: **Echo** (female).
v1 source (read-only): `/Users/mathias/Documents/code/mine/nanoclaw`.

## Outcome: success

End-to-end verified — WhatsApp messages route to per-session containers, agent replies with
OneCLI-injected Anthropic credentials. `setup verify` = success, all 6 groups registered.

## What the deterministic script (`migrate-v2.sh`) left, and how it was finished

The script failed two steps because **Docker was not running** at the time (OneCLI gateway and the
agent image both need it). Once Docker was started:

- **OneCLI gateway** installed + healthy (`http://127.0.0.1:10254`); Anthropic `CLAUDE_CODE_OAUTH_TOKEN`
  migrated from `.env` into the vault. Container creds now injected at the HTTPS-proxy boundary.
- **Agent image** built (`nanoclaw-agent-v2-954ef71d:latest`).

## Key decisions & deviations from a "stock" finish

- **Runtime: Docker + OneCLI** (not the v1 Apple Container + native-proxy). The `convert-to-apple-container`
  and `use-native-credential-proxy` skill branches are stale (pre-v2-rewrite, ~1100 commits behind) and
  un-mergeable into v2. Apple Container is a tracked follow-up.
- **Owner** granted (`user_roles`). Access policy left **public** on all 6 chats (owner's choice).
- **`.env` fix**: line-6 corruption (`OPENAI_API_KEY` had `PARALLEL_API_KEY=` concatenated — lost newline
  during the env merge) repaired.
- **WhatsApp**: the migration's keystore copy hadn't landed; copied from v1. That *copied* session was
  later logged out by WhatsApp (copied linked-device sessions are fragile) and the adapter wiped
  `store/auth/`. Recovered via a **fresh pairing-code re-link** (`WHATSAPP_ENABLED=true` +
  `WHATSAPP_PHONE_NUMBER=972584469005` in `.env`). Fresh session is stable.

## Tiered family memory (privacy-scoped, mount-enforced)

Root: `data/family-memory/` → `shared/` (+`profiles/`), `parents/`, `people/{person}/`.
Each agent group mounts only the tiers it may see (DB `container_configs.additional_mounts`;
allowlist at `~/.config/nanoclaw/mount-allowlist.json`, rewritten from dead v1 format):

| Chat | shared | parents | people | private (`/workspace/agent/memories`) |
|------|:--:|:--:|--|:--:|
| main (admin) | rw | rw | all | yes |
| Vanesa DM | rw | rw | own (`me`) | yes |
| Emma / Theo DM | rw | — | own (`me`) | yes |
| family group (משפחת קלדס) | rw | — | — | yes |
| Disney trip (adults: +Iliana) | rw | — | — | yes |

The family group and Disney group **cannot mount** `parents/` or personal `people/` — leak prevention
is enforced by the filesystem, not just instructions. All 6 `CLAUDE.local.md` files cleaned of v1
boilerplate/IPC, Echo identity preserved, write-by-sensitivity policy added.
Per-person memory copied from v1 `users/` (was a separate mount the script missed).

## Open follow-ups (not blocking)

1. **Aux creds + container-skill adaptation.** media-generator (Gemini/Veo), audio (ElevenLabs),
   search (Parallel/BrightData) skills were written for v1's file/env credential model
   (e.g. read `/tmp/.google_api_key`). OneCLI injects at the HTTPS-proxy layer instead, so each needs
   the right per-service secret type/injection format + a small skill edit. Keys remain in `.env`
   (not deleted). Until done, those media/audio features are offline.
2. **Apple Container** runtime — revisit when upstream rebases `skill/apple-container` onto v2, or
   hand-port (runtime is one file; the blocker is OneCLI needs Docker, so going Docker-free also needs
   a from-scratch v2 native credential proxy).

## WhatsApp adapter — fixes made + one known limitation

While verifying delivery we found and fixed real bugs, plus one platform limitation we could not fix:

**Fixed (kept):**
- **Session wiped on every restart** — `src/channels/whatsapp.ts` cleared `store/auth` on *any*
  non-reconnect disconnect, including graceful SIGTERM shutdown (`shouldReconnect=false` because
  `shuttingDown=true` fell into the logout branch). Every restart forced a re-pair. Fixed so auth is
  cleared **only** on a genuine `DisconnectReason.loggedOut`. Verified: sessions now survive restarts.
- **Baileys `7.0.0-rc.9` → `7.0.0-rc13`** — rc13 adds proper retry-receipt / sender-key
  redistribution handling for groups (rc.9 gave up silently).
- Baileys logger made env-overridable (`BAILEYS_LOG_LEVEL`, default `silent`) for future diagnosis.

**Known limitation (parked) — LID group `120363025187639082@g.us` (משפחת קלדס):**
- The group uses WhatsApp **LID addressing mode**. The bot builds each group send for a **mix** of
  phone-JIDs (Echo's own number + Mathias, known via DM) and LID-JIDs (other members). WhatsApp's
  server rejects the mixed envelope with **ack `error: 421`**, so the message never propagates
  (typing shows; text never lands / "waiting for this message").
- Root cause: Baileys (even rc13) does not resolve known phone-JIDs → LIDs for LID-mode group sends.
  NOT pairing/session/membership — confirmed by: re-pair ×3, re-add to group, and rc13 upgrade all
  leaving the 421. DMs and non-LID chats are unaffected.
- Revisit when a later Baileys release closes the phone↔LID addressing gap (actively developed), or
  via a dedicated adapter fix. These WhatsApp fixes should also be pushed upstream to the `channels`
  branch.
