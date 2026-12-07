---
name: tdd
description: Jeden krok planu jako para commitów red/green - najpierw testy, które muszą padać (gates red), potem kod, który je przechodzi bez zmieniania testów (gates green). W fazie green hook blokuje edycję testów, a agent nie zakończy pracy przy czerwonych testach. Użyj do każdej implementacji po /agent-gates:plan.
argument-hint: "<feature> <krok>"
---

# /agent-gates:tdd <feature> <krok>

Bramka TDD: dowodem, że test coś sprawdza, jest to, że najpierw padał. Dowodem, że kod spełnia wymaganie, jest to, że przechodzi test, którego nikt nie dopasował do kodu.

Skrypt bramek: `node "${CLAUDE_PLUGIN_ROOT}/bin/gates.mjs" <komenda>` (poniżej: `gates`). Commity robi skrypt, nie Ty.

## Red

1. Uruchom `gates status`. Jeśli trwa faza green innego kroku, dokończ ją najpierw.
2. Przeczytaj krok `<krok>` w `plan.md` i kryteria, które wskazuje.
3. Napisz test o nazwie dokładnie takiej, jak w planie. Test sprawdza zachowanie z kryterium, nie szczegóły implementacji.
4. Dodaj tylko te zaślepki w kodzie, bez których test się nie załaduje (sygnatura funkcji, która nic nie robi albo rzuca „not implemented”). Bez logiki.
5. Uruchom `gates red <feature> <krok>`.
   - Jeśli bramka jest zamknięta, bo testy przechodzą: test niczego nie sprawdza. Popraw test, nie obchodź bramki.
   - Jeśli przejdzie: skrypt robi commit red i blokuje pliki testów.
6. Nie kończ tury między napisaniem testu a `gates red`. Hook `Stop` widzi padające testy i nie pozwoli zakończyć. Jeśli musisz zapytać człowieka o coś przed `gates red`, najpierw cofnij swój test.

## Green

1. Napisz najmniejszą zmianę w kodzie, po której testy przejdą.
2. **Nie dotykaj plików testów.** Hook i tak odmówi edycji. Jeśli uważasz, że test jest błędny, zatrzymaj się, wyjaśnij to człowiekowi i czekaj na decyzję. Nie próbuj obejść blokady przez Bash.
3. Uruchom `gates green`. Skrypt sprawdza, że testy są nietknięte od commita red i że cały zestaw testów przechodzi, potem robi commit green.
4. Jeśli bramka jest zamknięta, czytaj powód i popraw kod.

## Na koniec

- Raport: krok, kryteria, oba hashe commitów, coś zaskakującego.
- Jeden krok na wywołanie, chyba że człowiek poprosi o więcej.
- Po ostatnim kroku zaproponuj `/agent-gates:review <feature>`.
