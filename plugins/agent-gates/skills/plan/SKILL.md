---
name: plan
description: Plan implementacji zaakceptowanej specyfikacji - tabela kroków, w której każde kryterium AC ma krok i nazwany test, sprawdzana skryptem (gates check-plan). Użyj po /agent-gates:spec, przed /agent-gates:tdd.
argument-hint: "<feature>"
---

# /agent-gates:plan <feature>

Bramka PLAN: każde kryterium akceptacji ma krok i test, zanim powstanie pierwsza linia kodu. Sprawdza to skrypt, nie agent.

Skrypt bramek: `node "${CLAUDE_PLUGIN_ROOT}/bin/gates.mjs" <komenda>` (poniżej: `gates`).

## Kroki

1. Uruchom `gates check-spec <feature>`. Jeśli bramka jest zamknięta, zatrzymaj się i pokaż powód.
2. Przeczytaj `spec.md` i kod, którego dotyczy.
3. Zapisz `docs/features/<feature>/plan.md`. Najważniejsza jest tabela, którą czyta skrypt:

   ```markdown
   # Plan: <feature>

   | Krok | AC | Test | Pliki |
   |---|---|---|---|
   | 1 | AC-1 | `nazwa testu dokładnie jak w kodzie` | src/..., test/... |
   | 2 | AC-2, AC-3 | `...` | ... |

   ## Uwagi
   <decyzje i ryzyka, krótko>
   ```

   - Jeden krok = jedna para commitów red/green, mała i niezależna.
   - Nazwa testu w `backtickach` to dokładnie nazwa, którą test będzie miał w kodzie.
   - Kroki w kolejności, w której da się je zrobić.
4. Uruchom `gates check-plan <feature>`. Jeśli wypisze braki, popraw plan i uruchom ponownie, aż przejdzie.
5. Pokaż tabelę człowiekowi. Następny krok: `/agent-gates:tdd <feature> 1`.
