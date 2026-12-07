---
name: review
description: Przegląd funkcji oparty na dowodach - najpierw tabela z gates evidence (każde kryterium AC → test → commit red → commit green → wynik), dopiero potem przegląd jakościowy kodu. Kryterium bez dowodu jest niezaliczone, niezależnie od tego, jak wygląda kod. Użyj po ostatnim kroku /agent-gates:tdd.
argument-hint: "<feature>"
---

# /agent-gates:review <feature>

Bramka REVIEW: przegląd zaczyna się od faktów z gita, a nie od wrażenia „kod wygląda dobrze”.

Skrypt bramek: `node "${CLAUDE_PLUGIN_ROOT}/bin/gates.mjs" <komenda>` (poniżej: `gates`).

## Kroki

1. Uruchom `gates evidence <feature>` i wklej tabelę do raportu bez zmian. Kryterium z ❌ albo ⏳ jest niezaliczone. Nie interpretuj go na korzyść kodu.
2. Dla każdego kryterium z ✅ przeczytaj test i sprawdź, czy naprawdę sprawdza to, co mówi kryterium w `spec.md`. Test, który przechodzi, ale sprawdza coś innego, to znalezisko.
3. Przejrzyj diff funkcji (`git diff <pierwszy red>^..HEAD`): błędy, przypadki brzegowe spoza kryteriów, bezpieczeństwo, czytelność.
4. Zapisz `docs/features/<feature>/review.md`:

   ```markdown
   # Review: <feature>

   ## Dowody
   <tabela z gates evidence>

   ## Znaleziska
   | # | Waga | Plik:linia | Co jest nie tak | Propozycja |
   |---|---|---|---|---|

   ## Werdykt
   <gotowe do merge / do poprawy: co konkretnie>
   ```

5. Werdykt „gotowe” tylko wtedy, gdy wszystkie kryteria mają ✅ i nie ma znalezisk o wadze wysokiej. Ostateczną decyzję podejmuje człowiek.
6. Przypomnij, że w CI ta sama kontrola działa jako `gates verify --base <gałąź bazowa>` i dodatkowo uruchamia testy w każdym commicie red. Odrzuca też funkcję, w której choć jedno kryterium nie ma pary red/green.
