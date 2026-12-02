#!/usr/bin/env bash
# Exercise Docker's real ignore rules using only harmless fixture files.
set -euo pipefail
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
context="$fixture/context"
mkdir -p "$context/src/__tests__/e2e" "$context/data" "$context/e2e-data" "$context/private"
cp .dockerignore "$context/"
for file in .env .env.local actual_budget_sync_id.txt actual_server_password.txt encryption_passwords.txt data/cache e2e-data/cache private/custom-secret vitest.config.local.mts src/__tests__/e2e/.env; do
  touch "$context/$file"
done
touch "$context/src/__tests__/e2e/control.ts" "$context/package.json"
docker buildx build --file - --output "type=local,dest=$fixture/out" "$context" <<'DOCKERFILE'
FROM scratch
COPY . /
DOCKERFILE
diff -u <(printf '%s\n' package.json src/__tests__/e2e/control.ts) \
  <(cd "$fixture/out" && find . -type f | sed 's|^./||' | LC_ALL=C sort)
