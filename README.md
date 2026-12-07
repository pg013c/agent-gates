# agent-gates

**Agent mówi „gotowe”. Skąd wiesz, że to prawda?**

Plugin do Claude Code z czterema komendami: specyfikacja, plan, red/green TDD i review. Każda z nich kończy się bramką. O tym, czy wolno iść dalej, nie decyduje agent, tylko skrypt w hooku albo w CI. Agent produkuje kod i testy; dowody zbiera git.

| Bramka | Co sprawdza | Kto pilnuje |
|---|---|---|
| SPEC | wymaganie ma numerowane kryteria AC-n i zaakceptował je człowiek | `gates check-spec` |
| PLAN | każde kryterium ma krok i nazwany test | `gates check-plan` |
| RED | testy powstały i **padają**, zanim powstał kod | `gates red`, który sam robi commit |
| GREEN | testy są **nietknięte** od commita red i przechodzą | hook `PreToolUse` blokuje edycję testów, `gates green` sprawdza diff |
| STOP | agent nie zakończy pracy przy czerwonych testach | hook `Stop` |
| REVIEW | każde kryterium ma parę commitów red → green | `gates evidence` |
| CI | w każdym commicie red testy naprawdę padały, każde AC ma parę red/green, HEAD jest zielony | `gates verify` w GitHub Actions |

Zasada jest jedna: **dowód zamiast deklaracji**. Instrukcja w prompcie mówi agentowi, co ma robić. Bramka sprawdza, czy to zrobił.

## Instalacja

W Claude Code:

```
/plugin marketplace add pg013c/agent-gates
/plugin install agent-gates@agent-gates
```

Wymagania: Node 18+ i git. Bez innych zależności.

W projekcie, w którym chcesz używać bramek:

```
node ~/.claude/plugins/marketplaces/agent-gates/plugins/agent-gates/bin/gates.mjs init
```

albo po prostu uruchom `/agent-gates:spec`, a agent zrobi to za Ciebie. `init` tworzy `.gates/config.json` (komenda testów i ścieżki testów), kopiuje skrypt do `.gates/gates.mjs` dla CI i dodaje `.gates/state.json` do `.gitignore`. Hooki działają tylko w projektach, które mają `.gates/config.json`.

## Jak tego używać

```
/agent-gates:spec kody-rabatowe     wywiad → spec.md z AC-1, AC-2... (status: draft)
                                    ty zmieniasz status na approved
/agent-gates:plan kody-rabatowe     tabela: krok → AC → nazwa testu, sprawdzona skryptem
/agent-gates:tdd kody-rabatowe 1    test pada → commit red → kod → commit green
/agent-gates:tdd kody-rabatowe 2    ...
/agent-gates:review kody-rabatowe   tabela dowodów, potem przegląd jakościowy
```

Przykładowa tabela dowodów (`gates evidence kody-rabatowe`):

```
| AC   | Krok | Test                          | Red     | Green   | Wynik                |
|------|------|-------------------------------|---------|---------|----------------------|
| AC-1 | 1    | `ZIMA10 obniża sumę o 10%`    | 4dce02e | f9645bf | ✅ dowód             |
| AC-2 | 2    | `MINUS20 działa od 100 zł`    | -       | -       | ❌ brak commita red  |
```

## Jak działają bramki

**Stan fazy** leży w `.gates/state.json` (niecommitowany). `gates red` przełącza fazę na green i zapisuje, które pliki testów należą do kroku. `gates green` czyści stan.

**Blokada testów.** Hook `PreToolUse` na `Edit|Write|MultiEdit|NotebookEdit` odmawia zapisu do pliku pasującego do `testPaths`, gdy trwa faza green. Na `Bash` odmawia komend, które wyglądają na zapis (`sed -i`, `tee`, `mv`, `rm`, `git checkout`..., a także przekierowanie `>`/`>>` do zablokowanego pliku) i dotykają zablokowanego pliku. Przekierowania typu `2>&1` czy `> /tmp/wynik.txt` przechodzą. Blokada w Bashu to ochrona „best effort”: właściwym dowodem jest sprawdzenie `git diff red..green` w `gates green` i w CI.

**Stop.** Hook `Stop` uruchamia testy, gdy agent chce zakończyć. Jeśli padają, zwraca `decision: block` z wynikiem testów i agent pracuje dalej. Po 3 próbach oddaje sterowanie człowiekowi, żeby nie kręcić się w kółko, a licznik zaczyna od nowa. Blokuje także wtedy, gdy agent napisał już padający test, a jeszcze nie uruchomił `gates red`, dlatego skill `tdd` każe zrobić test i `gates red` w jednym ciągu.

**Commity z trailerami.** `gates red` i `gates green` same commitują z trailerem `Gates: red <feature>#<krok>` / `Gates: green <feature>#<krok>`. Po nich `evidence` i `verify` znajdują pary w historii.

**Verify w CI.** Dla każdej pary red/green w zakresie `--base..HEAD`:
1. sprawdza, że między red i green nie zmienił się żaden plik testów,
2. robi `git worktree` w commicie red i uruchamia testy: **muszą padać**,
3. sprawdza, że każde kryterium AC funkcji, której commity są w zakresie, ma parę red/green dla swojego kroku z planu,
4. na końcu uruchamia testy w HEAD: muszą przechodzić.

Punkt 3 oznacza, że PR z połową kroków funkcji nie przejdzie bramki. Funkcję dowozi się w całości albo dzieli na mniejsze specyfikacje.

Gotowy workflow: [examples/github-workflow.yml](examples/github-workflow.yml).

## Konfiguracja

`.gates/config.json`:

```json
{
  "testCommand": "npm test --silent",
  "testPaths": ["**/*.test.*", "test/**"],
  "featuresDir": "docs/features"
}
```

## Demo

```
scripts/demo-setup.sh ~/agent-gates-demo                # czysty koszyk sklepu, bez specyfikacji
scripts/demo-setup.sh ~/agent-gates-demo --with-spec    # z gotową specyfikacją i planem kodów rabatowych
cd ~/agent-gates-demo && claude
```

Do pokazu krok po kroku bez czekania na model:

```
scripts/demo-stages.sh ~/agent-gates-demo-stages        # demo-0, demo-2, demo-3; --force nadpisuje
```

- `demo-0`: świeży koszyk z gotową specyfikacją i planem (bramki SPEC, PLAN i RED na żywo),
- `demo-2`: krok 1 zrobiony, krok 2 po commicie red, trwa faza green (hooki PreToolUse i Stop),
- `demo-3`: kroki 1-3 zrobione, AC-4 bez dowodu (`evidence`, `/agent-gates:review`, `verify`).

Commity red/green w etapach robi `gates.mjs`, tak jak przy pracy agenta. Kod i testy kolejnych kroków leżą w [scripts/demo-stages](scripts/demo-stages).

Aplikacja demo to mały koszyk w czystym JavaScripcie (`demo/`), testy na `node:test`, zero zależności. Gotowa specyfikacja i plan funkcji „kody rabatowe” leżą w [examples/kody-rabatowe](examples/kody-rabatowe).

## Czego bramki nie załatwią

- Nie ocenią, czy test sprawdza **właściwą** rzecz. To nadal robi człowiek w review (i agent w drugim kroku `/agent-gates:review`).
- Nie zatrzymają zdeterminowanego obejścia w Bashu w czasie rzeczywistym. Zatrzyma je `gates green` i CI.
- `verify` uruchamia testy w każdym commicie red, więc przy wolnych testach CI trwa dłużej. Dla dużych projektów ustaw `testCommand` na szybki zestaw.

## Rozwój

```
node --test 'tests/*.test.mjs'
claude plugin validate .
```

Licencja: MIT.
