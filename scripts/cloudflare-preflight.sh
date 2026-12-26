#!/usr/bin/env bash
# Checks that CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID can do what a
# Tapes deploy needs, and says in plain words how to fix whatever is missing.
# Alchemy's own errors at this stage hide the cause, so the Deploy workflow
# runs this first.
#
# A deploy needs, on the account: Workers Scripts (edit), D1 (edit), Secrets
# Store (edit, where Alchemy keeps its state), Account Settings (read). For
# the custom domain (TAPES_DOMAIN, default tapes.audetic.link) it also needs,
# on that domain's zone: Zone (read), DNS (edit) and Workers Routes (edit).
# No R2: the relay keeps everything in D1, and audio never touches Tapes.
#
# Usage: CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... [TAPES_DOMAIN=...] scripts/cloudflare-preflight.sh
# Exits 1 when a deploy would fail. Needs curl and jq.
set -uo pipefail

API="${CLOUDFLARE_API_BASE:-https://api.cloudflare.com/client/v4}"
token="${CLOUDFLARE_API_TOKEN:-}"
# Pasted secrets often carry a trailing newline or spaces.
account="$(printf '%s' "${CLOUDFLARE_ACCOUNT_ID:-}" | tr -d '[:space:]')"
# Unset means the default domain; set but empty means workers.dev only.
domain="$(printf '%s' "${TAPES_DOMAIN-tapes.audetic.link}" | tr -d '[:space:]')"
problems=()

TOKENS_URL="https://dash.cloudflare.com/profile/api-tokens"
PERMISSIONS="Account → Workers Scripts → Edit, Account → D1 → Edit, Account → Secrets Store → Edit, Account → Account Settings → Read, and for the zone: Zone → Zone → Read, Zone → DNS → Edit, Zone → Workers Routes → Edit"
FIX_TOKEN="Edit the token at $TOKENS_URL (or create a new one) with these permissions: $PERMISSIONS. Then paste it into the CLOUDFLARE_API_TOKEN secret."
ACCOUNT_ID_HINT="In the Cloudflare dashboard, press Ctrl K (⌘ K on a Mac), type \"copy account id\" and press Enter, then paste it into the CLOUDFLARE_ACCOUNT_ID secret."

say() { printf '%s\n' "$*"; }
problem() {
  problems+=("$1")
  say "  ✗ $1"
}

# GET a path; sets $status (HTTP code) and $body.
get() {
  local out
  out="$(curl -sS -w '\n%{http_code}' -H "Authorization: Bearer $token" "$API$1" 2>&1)" || true
  status="${out##*$'\n'}"
  body="${out%$'\n'*}"
}
errors() { jq -r '[.errors[]? | "\(.code): \(.message)"] | join("; ")' <<<"$body" 2>/dev/null; }

if [ -z "$token" ]; then
  say "✗ The CLOUDFLARE_API_TOKEN secret is empty."
  exit 1
fi
if [ -z "$account" ]; then
  say "✗ The CLOUDFLARE_ACCOUNT_ID secret is empty."
  say "  $ACCOUNT_ID_HINT"
  exit 1
fi
if ! [[ "$account" =~ ^[0-9a-f]{32}$ ]]; then
  say "✗ CLOUDFLARE_ACCOUNT_ID doesn't look like an account ID (32 characters, 0-9 and a-f)."
  say "  $ACCOUNT_ID_HINT"
  exit 1
fi

say "Checking the Cloudflare token and account…"

# 1. The token itself. User tokens verify at /user, account tokens at /accounts.
get "/user/tokens/verify"
if [ "$status" != 200 ]; then
  get "/accounts/$account/tokens/verify"
fi
if [ "$status" = 200 ] && [ "$(jq -r '.result.status' <<<"$body")" = active ]; then
  say "  ✓ Token is valid and active"
else
  problem "The API token is invalid, expired or disabled ($(errors)). $FIX_TOKEN"
  say ""
  say "Deploy can't continue."
  exit 1
fi

# 2. Workers in this account.
get "/accounts/$account/workers/scripts"
case "$status" in
  200) say "  ✓ Token can manage Workers in this account" ;;
  403 | 404)
    problem "The token can't manage Workers in account $account ($(errors)). Either CLOUDFLARE_ACCOUNT_ID is another account ($ACCOUNT_ID_HINT) or the token is missing permissions. $FIX_TOKEN"
    ;;
  *) problem "Unexpected response listing Workers (HTTP $status: $(errors))." ;;
esac

# 3. Account settings: Alchemy reads the workers.dev subdomain.
get "/accounts/$account/workers/subdomain"
case "$status" in
  200) say "  ✓ Token can read the account's Workers settings" ;;
  404) say "  ✓ Token can read the account's Workers settings (no workers.dev subdomain; the custom domain is used)" ;;
  *) problem "The token can't read the account's Workers settings ($(errors)). $FIX_TOKEN" ;;
esac

# 4. Secrets Store: Alchemy keeps its deploy state behind a secret there.
get "/accounts/$account/secrets_store/stores"
case "$status" in
  200) say "  ✓ Token can use the Secrets Store" ;;
  *) problem "The token can't use the Secrets Store ($(errors)). $FIX_TOKEN" ;;
esac

# 5. D1 holds the Locker relay: encrypted batches, nothing readable.
get "/accounts/$account/d1/database"
case "$status" in
  200) say "  ✓ Token can use D1" ;;
  *) problem "The token can't use D1 databases ($(errors)). $FIX_TOKEN" ;;
esac

# 6. The custom domain's zone. Alchemy creates the DNS record and the edge
#    certificate for it on the first deploy.
if [ -z "$domain" ]; then
  say "  · TAPES_DOMAIN is empty: deploying to workers.dev only, no custom domain"
else
  # The zone is the domain's last two labels (tapes.audetic.link → audetic.link).
  zone_name="$(awk -F. '{ if (NF >= 2) print $(NF-1) "." $NF }' <<<"$domain")"
  get "/zones?name=$zone_name&account.id=$account"
  zone_id="$(jq -r '.result[0].id // empty' <<<"$body" 2>/dev/null)"
  if [ "$status" = 200 ] && [ -n "$zone_id" ]; then
    say "  ✓ Token can see the zone $zone_name"
    get "/zones/$zone_id/dns_records?per_page=1"
    case "$status" in
      200) say "  ✓ Token can use DNS on $zone_name" ;;
      *) problem "The token can't use DNS on $zone_name ($(errors)), which the custom domain $domain needs. $FIX_TOKEN" ;;
    esac
    get "/zones/$zone_id/workers/routes"
    case "$status" in
      200) say "  ✓ Token can use Workers Routes on $zone_name" ;;
      *) problem "The token can't use Workers Routes on $zone_name ($(errors)), which the custom domain $domain needs. $FIX_TOKEN" ;;
    esac
  elif [ "$status" = 200 ]; then
    problem "The token can't see the zone $zone_name in this account. Either the zone isn't in account $account, or the token isn't allowed on it: add the zone under Zone Resources. $FIX_TOKEN"
  else
    problem "The token can't list zones ($(errors)). $FIX_TOKEN"
  fi
fi

say ""
if [ "${#problems[@]}" -eq 0 ]; then
  say "Cloudflare is ready."
  exit 0
fi

say "Fix these, then run Deploy again:"
for p in "${problems[@]}"; do say "  • $p"; done
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### Cloudflare isn't ready to deploy"
    for p in "${problems[@]}"; do echo "- $p"; done
  } >>"$GITHUB_STEP_SUMMARY"
fi
exit 1
