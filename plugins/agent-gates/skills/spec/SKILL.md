---
name: spec
description: Specyfikacja jednej funkcji przez krótki wywiad - cel, zakres, poza zakresem i numerowane, testowalne kryteria akceptacji (AC-1, AC-2...) w docs/features/<feature>/spec.md ze statusem draft. Status approved ustawia tylko człowiek. Użyj na początku każdej funkcji, przed /agent-gates:plan.
argument-hint: "<feature> [opis]"
---

# /agent-gates:spec <feature> [opis]

Bramka SPEC: wymaganie istnieje na piśmie i zaakceptował je człowiek. Agent nie zaczyna planu na podstawie tego, co „wydaje mu się”, że trzeba zrobić.

Skrypt bramek wywołujesz tak: `node "${CLAUDE_PLUGIN_ROOT}/bin/gates.mjs" <komenda>` (poniżej: `gates`).

## Kroki

1. Jeśli w projekcie nie ma `.gates/config.json`, uruchom `gates init` i zapytaj człowieka o komendę testów (`testCommand`) oraz o to, gdzie leżą testy (`testPaths`). Wpisz odpowiedzi do configu.
2. `<feature>` to krótki slug, np. `kody-rabatowe`. Przeczytaj kod, którego funkcja dotyczy.
3. Zadaj najwyżej 5 pytań, po jednym, tylko o to, czego nie da się ustalić z kodu: cel, przypadki brzegowe, co jest poza zakresem.
4. Zapisz `docs/features/<feature>/spec.md`:

   ```markdown
   ---
   status: draft
   ---
   # <Nazwa funkcji>

   ## Cel
   <1-3 zdania: po co i dla kogo>

   ## Kryteria akceptacji
   - **AC-1:** <jedno zachowanie, sprawdzalne testem: dane wejściowe → wynik>
   - **AC-2:** ...

   ## Poza zakresem
   - ...
   ```

   Każde kryterium to jedno zachowanie, które da się sprawdzić automatycznym testem. Bez słów „szybko”, „wygodnie”, „poprawnie”.
5. Pokaż kryteria człowiekowi. **Nie zmieniaj statusu na `approved` sam.** Poproś, żeby zrobił to człowiek po przeczytaniu.
6. Po akceptacji uruchom `gates check-spec <feature>` i pokaż wynik. Następny krok: `/agent-gates:plan <feature>`.
