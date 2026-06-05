# Apple Containers on v2 — Migration Assessment

**Status:** Deferred. v2 runs on **Docker + OneCLI** and is stable. This document captures the
effort, risks, and a de-risking plan for moving the agent-container runtime from Docker to Apple's
native `container` framework, so the decision can be revisited later without re-deriving it.

_Assessed 2026-06-05. Apple `container` CLI v0.11.0 is installed on the host._

## Why this is even a question

v1 ran on Apple Container + a native credential proxy. v2 was rebuilt on Docker + the OneCLI gateway.
Apple containers are lighter (no Docker Desktop, native virtualization, lower RAM/overhead, no Docker
licensing). But **the bot works perfectly on Docker today**, so the benefit is marginal and this is a
"nice to have," not a fix.

## What's easy (mechanical — ~1–1.5 days)

Apple's `container run` is mostly Docker-compatible. The flags v2 actually uses map ~1:1:
`-e/--env`, `-v/--volume`, `--rm`, `--name`, `-l/--label`, `--entrypoint`, `-u/--user`.

- `src/container-runtime.ts` — flip `CONTAINER_RUNTIME_BIN` from `docker` and adjust the
  `stop` / `ps --filter` / `info` helpers. This file is the intended single seam ("swapping runtimes
  means changing one file") — but in practice the hard parts below leak past it.
- `container/build.sh` — `container build` instead of `docker build` (Apple supports OCI builds and
  can run standard OCI/Docker images, so the **Dockerfile and image are reusable**).
- `src/container-runner.ts` — spawn-arg assembly (the `args` array in `buildRunArgs`).

## What's hard — the credential proxy ("auth")  ⚠️ make-or-break

The spawn path calls `onecli.applyContainerConfig(args, { addHostMapping: false })`
(`container-runner.ts:429`). The OneCLI SDK injects the credential proxy using Docker constructs —
confirmed it emits **`--add-host` + `host.docker.internal`**. Two hard blockers:

1. **Apple `container run` has no `--add-host`** and **no `host.docker.internal`.** That entire
   host-reachability mechanism is gone.
2. **OneCLI binds `127.0.0.1:10254`.** An Apple container is on its own vmnet (e.g. `192.168.64.x`);
   it cannot reach the host's loopback.

So the proxy must be re-plumbed by hand:
- Bind OneCLI on the vmnet gateway (or `0.0.0.0`) instead of loopback.
- Inject `HTTPS_PROXY=http://<gateway-ip>:10254` manually (the gateway IP must be discovered from
  the container network — fiddly, can vary).
- Mount the CA cert (runtime-agnostic — this part is fine).
- **Bypass the SDK's Docker-only host-mapping** and hand-roll the env injection, since the SDK does
  not expose a non-Docker mode.

If this isn't solved, **no agent gets API keys** — Anthropic, Azure (voice), Google (media/video),
and MS To-Do all break. This is the single biggest risk and is squarely the "auth image" concern.

## The other hidden risk — the two-DB IO surface  ⚠️ could be a wall

v2's entire architecture is "everything is a message," carried through **two SQLite files
bind-mounted host↔container**, with `journal_mode=DELETE` load-bearing for cross-mount visibility
(see `container/agent-runner/src/db/connection.ts`). Docker uses its bind driver; **Apple containers
mount via virtiofs.** SQLite locking + prompt write-visibility over virtiofs is unproven here. If
writes aren't promptly visible across the mount, or file locking misbehaves, the IO surface breaks
and there is no fallback (no IPC, no stdin — the two DBs are the only channel).

## Effort & risk summary

| Work | Effort | Risk |
|------|--------|------|
| Mechanical CLI port (runtime.ts, build.sh, spawn args) | 1–1.5 days | Low |
| **Spike 1:** OneCLI proxy reachable from a vmnet container | 1–2 days | **High** |
| **Spike 2:** session DBs visible cross-mount over virtiofs | 0.5–1 day | **High (possible wall)** |
| Productionize (orphan cleanup, restart, per-group image builds, setup flow) | 1–2 days | Medium |
| **Total** | **~1 week** | front-loaded with two make-or-break spikes |

## What does NOT break

- **WhatsApp auth** — lives in `store/auth/` on the host, just a mount. Runtime-agnostic.
- **The image** — Apple `container` runs standard OCI images; the Dockerfile is reusable.
- **Host code** — the Node host, router, delivery, sweep are all runtime-agnostic; only the
  container spawn/runtime seam changes.

## Recommendation

**Don't commit to the port** unless there's a concrete driver (ditching Docker Desktop / licensing /
Mac resource pressure). If exploring, do a **1-day de-risking spike first**, by hand, before touching
any code:

1. `container run` one agent image with the two session-DB mounts + a manually-wired `HTTPS_PROXY`
   pointing at OneCLI on the vmnet gateway.
2. Verify exactly two things:
   - the container **sees host-written session-DB rows** (and vice-versa) promptly, and
   - **an API call gets a credential injected** through the proxy.

If both pass, the rest is tractable (~1 week). If either fails, you've spent a day instead of a week
to learn it isn't worth it.

## Stale v1 assets — do NOT reuse

The v1 `skill/apple-container` and `skill/native-credential-proxy` branches are ~1100 commits behind
the v2 rewrite and un-mergeable. A port would be net-new against the v2 architecture, not a revival
of those.
