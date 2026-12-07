---
status: approved
---
# Kody rabatowe w koszyku

## Cel
Klient wpisuje kod rabatowy i widzi sumę po rabacie. Sklep chce prowadzić proste promocje bez zmian w kodzie przy każdej akcji.

## Kryteria akceptacji
- **AC-1:** kod `ZIMA10` obniża sumę o 10%, a rabat zaokrągla się w dół do pełnego grosza (klient nigdy nie dostaje więcej niż 10%): 7500 gr → 6750 gr, 1999 gr → 1800 gr (rabat 199 gr).
- **AC-2:** kod `MINUS20` odejmuje 20 zł, ale tylko od koszyka za co najmniej 100 zł; poniżej 100 zł suma się nie zmienia.
- **AC-3:** nieznany kod rzuca błąd „Nieznany kod rabatowy” i nie zmienia koszyka.
- **AC-4:** suma po rabacie nigdy nie jest ujemna.

## Poza zakresem
- Kilka kodów naraz.
- Daty ważności kodów.
