# 📒 Trading Journal – dziennik tradingowy z Bybit

Lokalna aplikacja w przeglądarce. Sama pobiera Twoje trejdy z Bybit, śledzi otwarte pozycje na żywo, a Ty dopisujesz opis, setup, emocje, błędy, SL/TP i screeny wykresu.

## Start

Potrzebujesz **Node.js 18+** (https://nodejs.org).

- **Windows:** kliknij dwa razy `start.bat`
- **Mac/Linux:** `./start.sh`
- albo ręcznie: `npm install` i potem `npm start`

Otwórz **http://localhost:3777**.

Chcesz najpierw zobaczyć, jak to wygląda? Uruchom `npm run demo`: włączy się wersja z 140 przykładowymi trejdami (osobny folder `data-demo/`, prawdziwe dane zostają nietknięte).

## Podłączenie Bybit

1. Bybit → **API Management** → *Create New Key* → *System-generated*.
2. Uprawnienia: **Read-Only**. Zaznacz *Contract / Unified Trading* (Orders, Positions) i *Wallet*. Do dziennika uprawnienia do handlu nie są potrzebne.
3. Wklej API Key i Secret w **Ustawieniach** → *Zapisz*. Pełny import historii (do 2 lat) uruchomi się sam.

Klucz zapisuje się tylko lokalnie, w `data/db.json`, i nigdy nie trafia do przeglądarki. Jeśli `api.bybit.com` nie odpowiada, wybierz w ustawieniach sieć **bytick**.

## Co działa automatycznie

| Funkcja | Jak |
|---|---|
| Import zamkniętych trejdów | `closed-pnl` + `execution/list` z Bybit, auto-sync co X minut |
| Czas otwarcia, opłaty, funding | wyliczane z egzekucji |
| Częściowe zamknięcia | łączone w jeden trejd (można wyłączyć) |
| Pozycje na żywo | prywatny WebSocket (pozycje, egzekucje, portfel) + tickery mark price |
| Notatki do otwartej pozycji | piszesz plan, dodajesz screeny w zakładce *Pozycje live*; po zamknięciu wszystko przechodzi do trejdu |
| SL / TP i ryzyko → **R** | SL ustawiony na Bybit zapisuje się sam, R liczy się automatycznie |
| Szczyt/dołek uPnL | zapisywane w trakcie trwania pozycji |
| Wykres trejdu | świece z Bybit z oznaczonym wejściem, wyjściem, SL i TP; MFE/MAE i efektywność wyjścia |
| Zdjęcie wykresu | przycisk 📸 zapisuje wykres jako PNG; **Ctrl+V** wkleja screena; link TradingView `tradingview.com/x/...` pobiera snapshot |
| Sync po zamknięciu pozycji | uruchamia się sam + powiadomienie w przeglądarce |

## Widoki

- **Dashboard:** Net PnL, win rate, profit factor, expectancy, średni R, drawdown, serie, krzywa kapitału, dzienny PnL, symbole.
- **Pozycje live:** equity, uPnL na bieżąco, odległość do SL/TP, pasek SL–cena–TP, plan trejdu.
- **Dziennik:** tabela z filtrami (symbol, notatki, kierunek, wynik, setup, tag/błąd, daty, „bez opisu”), sortowanie, eksport CSV. Kliknięcie otwiera szczegóły (←/→ przełącza trejdy, Esc zamyka).
- **Kalendarz:** PnL dzień po dniu i tydzień po tygodniu.
- **Statystyki:** podział wg symboli, setupów, **kosztu błędów**, emocji, tagów, dnia tygodnia, godziny, czasu trzymania, oceny i zgodności z planem. Do tego histogram wyników.

## Dane i backup

Wszystko jest w folderze `data/`: `db.json` (trejdy i notatki), `executions.json` oraz `uploads/` (zdjęcia). Na backup wystarczy skopiować ten folder. W ustawieniach jest też eksport CSV i backup/przywracanie JSON.

## Ograniczenia

- Importowane są kontrakty **USDT/USDC perpetual** (opcjonalnie inverse). Spot nie ma „zamkniętego PnL” w API, więc trejdy spot dodajesz ręcznie (**+ Trejd**).
- Bybit API udostępnia historię z maksymalnie **2 lat**.
- Czas otwarcia jest wyliczany dla trybu **one-way**. W trybie hedge może być nieprecyzyjny.
- Domyślnie serwer słucha tylko na `127.0.0.1`. Dostęp z telefonu w sieci domowej: `HOST=0.0.0.0 npm start`. Nie wystawiaj aplikacji do internetu, bo nie ma logowania.
- Docker: `docker build -t journal . && docker run -p 3777:3777 -v $PWD/data:/app/data journal`
