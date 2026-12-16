#!/usr/bin/env bash
set -euo pipefail

container=$(docker run --rm -d --read-only --tmpfs /tmp -p 127.0.0.1::8080 "${1:?image required}")
trap 'docker stop "$container" >/dev/null' EXIT
base="http://$(docker port "$container" 8080/tcp)"

curl -fsS --retry 5 --retry-connrefused "$base/" | grep 'lang="zh-CN"' >/dev/null
curl -fsS "$base/en/" | grep 'lang="en"' >/dev/null
headers=$(curl -fsSI "$base/catalog/v1/index.json")
grep -iF 'Content-Type: application/json; charset=utf-8' <<<"$headers"
grep -iF 'Cache-Control: no-cache' <<<"$headers"
grep -iF "script-src 'self'" <<<"$headers"
grep -iF 'X-Content-Type-Options: nosniff' <<<"$headers"
grep -iF 'Referrer-Policy: no-referrer' <<<"$headers"
asset=$(curl -fsS "$base/" | sed -n 's/.*href="\(\/assets\/[^"]*\.css\)".*/\1/p')
test -n "$asset"
curl -fsSI "$base$asset" | grep -iF 'Cache-Control: public, max-age=31536000, immutable'
missing=$(curl -sSI "$base/packages/missing.json")
grep -F '404 Not Found' <<<"$missing"
grep -iF 'Cache-Control: no-store' <<<"$missing"
test "$(curl -sS -o /dev/null -w '%{http_code}' "$base/missing/")" = 404
