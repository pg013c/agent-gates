#!/usr/bin/env bash
# Przygotowuje świeży projekt demo do pokazu: kopia demo/ w nowym katalogu z własnym repo gita.
# Użycie: scripts/demo-setup.sh [katalog]   (domyślnie: ~/agent-gates-demo)
# --with-spec kopiuje też gotową specyfikację i plan z examples/ (plan B, gdy wywiad na żywo się przeciąga).
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
target="${HOME}/agent-gates-demo"
with_spec=false
for arg in "$@"; do
  case "$arg" in
    --with-spec) with_spec=true ;;
    *) target="$arg" ;;
  esac
done

if [[ -e "$target" ]]; then
  echo "Katalog $target już istnieje. Usuń go albo podaj inny." >&2
  exit 1
fi

cp -R "$here/demo" "$target"
cp "$here/plugins/agent-gates/bin/gates.mjs" "$target/.gates/gates.mjs"
if $with_spec; then
  mkdir -p "$target/docs/features"
  cp -R "$here/examples/kody-rabatowe" "$target/docs/features/kody-rabatowe"
fi

cd "$target"
git init -q
git add -A
git commit -q -m "Koszyk: pozycje i suma"
npm test --silent >/dev/null
echo "Demo gotowe w $target"
echo "Następnie: cd $target && claude"
