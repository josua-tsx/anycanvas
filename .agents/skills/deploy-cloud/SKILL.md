---
name: deploy-cloud
description: Check Open Canvas Cloud production health, diagnose failed GitHub Actions deploys or VPS container logs, or trigger an approved production release or rollback.
---

# Deploy Cloud Ops

Operate the Open Canvas Cloud VPS deployment safely. Deterministic GitHub Actions (`deploy.yml`) and `deploy/deploy-release.sh` execute all builds, health checks, and rollbacks with zero LLM API keys in CI.

## 1. Run read-only checks first

Before proposing any change or restart, gather facts using read-only commands only:

1. **Public health & runtime endpoints:**
   - `curl -fsS https://<domain>/api/health`
   - `curl -fsS https://<domain>/api/runtime`
2. **GitHub Actions deploy history & failed logs:**
   - `gh run list --workflow deploy.yml --limit 5`
   - `gh run view <run-id> --log-failed`
3. **VPS container status & logs (when SSH access is configured):**
   - `ssh <user>@<host> "docker compose -f /opt/open-canvas/deploy/docker-compose.yml --env-file /opt/open-canvas/.env.cloud ps"`
   - `ssh <user>@<host> "docker compose -f /opt/open-canvas/deploy/docker-compose.yml --env-file /opt/open-canvas/.env.cloud logs --tail=100 open-canvas"`

## 2. Diagnose before mutating

- Summarize the failing step, container log error, or health-check mismatch and propose the smallest fix (such as opening a fix PR or rolling back to a known-good image tag).
- Treat `/opt/open-canvas/.env.cloud`, SSH private keys, OAuth client secrets, `GITHUB_TOKEN`, and `oc_pat_*` tokens as off-limits: never read, print, echo, or commit them.

## 3. Gate every mutating action on explicit user confirmation

Pause and ask the user to confirm the exact target (`main` HEAD or specific `image_tag`) before running any mutating command:

- **Deploy current `main`:**
  `gh workflow run deploy.yml --ref main`
- **Roll back to an earlier GHCR image tag (no rebuild):**
  `gh workflow run deploy.yml --ref main -f image_tag=<git-sha>`
- **Restart containers on VPS (only when a redeploy is not appropriate):**
  `ssh <user>@<host> "docker compose -f /opt/open-canvas/deploy/docker-compose.yml --env-file /opt/open-canvas/.env.cloud restart open-canvas"`
