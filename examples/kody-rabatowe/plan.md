# Plan: kody-rabatowe

| Krok | AC | Test | Pliki |
|---|---|---|---|
| 1 | AC-1 | `ZIMA10 obniża sumę o 10%` | src/discounts.js, test/discounts.test.js |
| 2 | AC-2 | `MINUS20 działa od 100 zł` | src/discounts.js, test/discounts.test.js |
| 3 | AC-3 | `nieznany kod rzuca błąd` | src/discounts.js, test/discounts.test.js |
| 4 | AC-4 | `suma po rabacie nie jest ujemna` | src/discounts.js, test/discounts.test.js |

## Uwagi
- Rabaty jako mapa `kod → funkcja(suma) → nowa suma`, żeby nowy kod był jedną linijką.
- Kwoty w groszach, zaokrąglenie przez `Math.floor`.
