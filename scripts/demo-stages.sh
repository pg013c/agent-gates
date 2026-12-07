#!/usr/bin/env bash
# Stawia katalogi startowe do pokazu kodów rabatowych, bez modelu i zawsze tak samo:
#   demo-0  świeży koszyk z gotową specyfikacją i planem (bramki SPEC, PLAN, RED na żywo)
#   demo-2  krok 1 zrobiony, krok 2 po commicie red, trwa faza green (hooki PreToolUse i Stop)
#   demo-3  kroki 1-3 zrobione, AC-4 bez dowodu (evidence, review, verify w CI)
# Każdy etap ma prawdziwe commity red/green zrobione przez gates.mjs.
# Użycie: scripts/demo-stages.sh [katalog] [--force]   (domyślnie: ~/agent-gates-demo-stages)
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
stages="$here/scripts/demo-stages"
base="${HOME}/agent-gates-demo-stages"
force=false
for arg in "$@"; do
  case "$arg" in
    --force) force=true ;;
    *) base="$arg" ;;
  esac
done

mkdir -p "$base"
for d in demo-0 demo-2 demo-3; do
  if [[ -e "$base/$d" ]]; then
    if $force; then rm -rf "${base:?}/$d"; else
      echo "Katalog $base/$d już istnieje. Usuń go albo dodaj --force." >&2
      exit 1
    fi
  fi
done

# Jeden krok TDD tak, jak zrobiłby go agent: test i zaślepka, gates red, kod, gates green.
red() { # <krok> <plik testu do dopisania>
  cat "$stages/$2" >> test/discounts.test.js
  node .gates/gates.mjs red kody-rabatowe "$1" >/dev/null
}
green() { # <plik z kodem>
  cp "$stages/$1" src/discounts.js
  node .gates/gates.mjs green >/dev/null
}

build() { # <katalog> <ile kroków> [red następnego]
  "$here/scripts/demo-setup.sh" "$1" --with-spec >/dev/null
  cd "$1"
  if (( $2 >= 1 )); then
    cp "$stages/discounts-stub.js" src/discounts.js
    : > test/discounts.test.js
    red 1 krok-1.test.txt
    green discounts-1.js
  fi
  if (( $2 >= 2 )) || [[ "${3:-}" == 2 ]]; then red 2 krok-2.test.txt; fi
  if (( $2 >= 2 )); then green discounts-2.js; fi
  if (( $2 >= 3 )); then red 3 krok-3.test.txt; green discounts-3.js; fi
  cd - >/dev/null
}

build "$base/demo-0" 0
build "$base/demo-2" 1 2
build "$base/demo-3" 3

echo "Etapy gotowe w $base:"
echo "  demo-0  spec i plan, bez kodu"
echo "  demo-2  faza green kroku 2 (testy zablokowane, MINUS20 czeka na kod)"
echo "  demo-3  kroki 1-3 zrobione, AC-4 bez dowodu"
