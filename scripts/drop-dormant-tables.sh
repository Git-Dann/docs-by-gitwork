#!/usr/bin/env bash
# Drop the two tables nothing uses any more (§372): ChannelToken and CustomerIdentity.
#
# Run it ON THE VPS, from the app directory (where docker-compose.yml is):
#   bash scripts/drop-dormant-tables.sh           # shows the row counts, changes nothing
#   bash scripts/drop-dormant-tables.sh --drop    # snapshot first, then drops both, in one transaction
#
# Why by hand: `prisma db push` refuses any drop during a deploy, and refuses the WHOLE sync
# with it (CLAUDE.md §2). The order matters:
#   1. The code that read ChannelToken is already gone (§372), so dropping it breaks nothing.
#   2. Run this script with --drop.
#   3. Then merge the PR that deletes `model ChannelToken`, `model CustomerIdentity` and
#      `AccountConnection.channelTokens` from prisma/schema.prisma. The deploy's `db push` then
#      finds nothing to drop. (A deploy between steps 2 and 3 just recreates the two empty tables,
#      which is harmless.)
#
# Not included: DeskReminder (older iOS builds still write it: check its newest createdAt first,
# §362/§365) and WikiSheet/WikiSheetRow/WikiSheetFile (still in use: Board cards moved from Sheets
# link to their images through /api/wiki/files, §127).
set -euo pipefail

# A one-off container from the database image, not `docker exec`: exec into a container fails
# on the VPS (§378). Run from /opt/apps/foundry so compose finds the project and its .env.
pgtool() {
  docker compose run --rm --no-deps -T --entrypoint sh db \
    -c 'PGHOST=db PGPASSWORD="$POSTGRES_PASSWORD" exec "$@"' sh "$@"
}
PSQL=(pgtool psql -U foundry -d foundry -v ON_ERROR_STOP=1)

echo "Row counts:"
"${PSQL[@]}" -c 'SELECT (SELECT count(*) FROM "ChannelToken") AS channel_tokens, (SELECT count(*) FROM "CustomerIdentity") AS customer_identities;'

if [ "${1:-}" != "--drop" ]; then
  echo "Nothing changed. Re-run with --drop to snapshot the two tables and drop them."
  exit 0
fi

snap="dormant-tables-$(date -u +%Y%m%dT%H%M%SZ).sql"
pgtool pg_dump -U foundry -d foundry -t '"ChannelToken"' -t '"CustomerIdentity"' > "$snap"
echo "Snapshot of both tables written to $snap (keep it until you're sure)."

"${PSQL[@]}" <<'SQL'
BEGIN;
DROP TABLE IF EXISTS "ChannelToken";
DROP TABLE IF EXISTS "CustomerIdentity";
COMMIT;
SQL
echo "Dropped. Now merge the schema PR (step 3 above)."
