#!/usr/bin/env bash
# Prints the full offline-evaluation script for #223 (see 223_ranking_eval.sql):
# BEFORE runs, migration 064, AFTER runs and metrics, in one transaction
# that ends in an exception carrying the results, so nothing is kept.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
eval_sql="$here/223_ranking_eval.sql"
echo "begin;"
sed -n '/^-- @@PART1@@$/,/^-- @@END1@@$/p' "$eval_sql"
grep -v "^notify pgrst" "$here/../migrations/064_taste_ranking.sql"
sed -n '/^-- @@PART2@@$/,/^-- @@END2@@$/p' "$eval_sql"
echo "rollback;"
