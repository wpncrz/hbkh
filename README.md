# 📒 Trading Journal – dziennik tradingowy z Bybit

Dziennik działa w całości w przeglądarce, więc pójdzie na **Chromebooku** bez instalowania czegokolwiek. Można go też zainstalować jako aplikację z ikoną.

Sam pobiera Twoje trejdy z Bybit i pokazuje otwarte pozycje na żywo. Do każdego trejdu dopisujesz opis, setup, emocje, błędy, SL/TP i zdjęcia wykresu.

## Uruchomienie (raz, ok. 5 minut, wszystko w przeglądarce)

Aplikację hostuje darmowy Cloudflare. Na jednym koncie stoją tam strona i mały proxy do Bybit.

1. Załóż darmowe konto na **https://dash.cloudflare.com/sign-up**.
2. W menu wybierz **Workers & Pages** → **Create** → **Import a repository**.
3. Połącz GitHub i wybierz repo **hbkh**, a jako gałąź tę, na której jest kod. Ustawienia budowania zostaw domyślne (`npx wrangler deploy`) i kliknij **Deploy**.
4. Po minucie dostaniesz adres w stylu `https://trading-journal.twoja-nazwa.workers.dev`. Otwórz go w Chrome.
5. Zainstaluj jako aplikację: ikona ⊕ *Zainstaluj* po prawej stronie paska adresu. Dziennik pojawi się w launcherze Chromebooka jak normalna apka.

Każda zmiana w repo wdraża się na Cloudflare sama.

Chcesz najpierw zobaczyć, jak to wygląda? W **Ustawieniach** jest przycisk *Wczytaj dane demo*.

### Alternatywa: GitHub Pages + osobny proxy
Repo → **Settings → Pages** → *Deploy from a branch* → gałąź z kodem, folder **/docs**. Strona będzie pod `https://<login>.github.io/hbkh/`. GitHub Pages nie obsługuje proxy, więc załóż go osobno na Cloudflare: instrukcja jest w aplikacji w **Ustawienia → Proxy** (wklejasz gotowy kod i kopiujesz adres).

## Podłączenie Bybit

1. Bybit → **API Management** → *Create New Key* → *System-generated*.
2. Uprawnienia **Read-Only**. Zaznacz *Contract / Unified Trading* (Orders, Positions) i *Wallet*. **Bez ograniczenia IP.**
3. W aplikacji: **Ustawienia** → wklej API Key i Secret → *Zapisz*. Pełny import historii (do 2 lat) rusza sam.

Klucz jest zapisany tylko w Twojej przeglądarce. Zapytania podpisuje przeglądarka, a proxy jedynie przekazuje je dalej do Bybit, więc klucza nie zna.

## Kilka kont i eval (np. Crypto Fund Trader)
**Ustawienia → Konta Bybit → + Dodaj konto.** Każde konto ma swój klucz (live i demo to osobne klucze). Konto demo możesz oznaczyć jako **eval** i ustawić zasady (gotowy preset: CFT 1 Phase PRO: cel 12%, dzienna strata 3%, max strata 5%).
Przełącznik konta jest na górze strony. Zakładka **Eval** pokazuje: ile brakuje do zdania, zapas do dziennego limitu i do maksymalnej straty (na żywo, z otwartymi pozycjami), ile strat przy Twoim ryzyku na trejd dzieli Cię od oblania oraz krzywą salda z liniami granicznymi.

## Dlaczego proxy?
Bybit nie pozwala stronom internetowym wołać swojego REST API (blokada CORS). Dlatego:
- **pozycje na żywo, saldo i egzekucje** idą WebSocketem prosto z przeglądarki i działają zawsze;
- **historia trejdów** (closed PnL, egzekucje) idzie przez proxy: plik `docs/proxy-worker.js`, ok. 50 linijek, nic nie zapisuje.

## Co robi samo

| Funkcja | Jak |
|---|---|
| Import zamkniętych trejdów | przy otwarciu aplikacji, co X minut i po powrocie do karty |
| Czas otwarcia, opłaty, funding | wyliczane z egzekucji |
| Częściowe zamknięcia | łączone w jeden trejd |
| Pozycje na żywo | WebSocket Bybit: uPnL, ROE, likwidacja, odległość do SL/TP |
| Plan do otwartej pozycji | notatki, SL i screeny z *Pozycji live* po zamknięciu przechodzą do trejdu |
| Wynik w **R** | z SL ustawionego na Bybit, liczony automatycznie |
| Wykres w rozwijanej zakładce | świece z wejściem/wyjściem, **przeciągane linie SL / TP / Inwalidacji**, narzędzia: poziom, promień, linia trendu, prostokąt, Fibonacci, pozycja long/short (R:R), tekst. Rysunki zapisują się przy trejdzie |
| TradingView | druga zakładka: oficjalny wykres TradingView z pełnym paskiem narzędzi (snapshot 📷 → wklej link w Zdjęcia) |
| Zdjęcia | 📸 zapis wykresu, **Ctrl+V** wkleja screena, link TradingView `tradingview.com/x/...` |
| Powiadomienia | o zamknięciu pozycji |
| Zakładka **Wykres** | dowolny symbol z Twoją pozycją, SL/TP, likwidacją, otwartymi zleceniami i strzałkami wejść/wyjść – jak TradingView podpięty do brokera |
| Zarządzanie z wykresu (opcja) | przeciągnij SL/TP/zlecenie → zmiana na Bybit po potwierdzeniu; anulowanie zleceń, zamknięcie pozycji. Wymaga klucza „Odczyt i zapis” |
| Eksport do TradingView | przycisk ⛰ na pasku narzędzi kopiuje skrypt Pine z poziomami i rysunkami → wklejasz w Pine Editor |

Aplikacja śledzi pozycje tylko wtedy, gdy jest otwarta. Wszystko, co zamkniesz w międzyczasie, pobierze się przy następnym uruchomieniu.

## Dane i backup
Trejdy, notatki i zdjęcia są zapisane **w przeglądarce** (IndexedDB) na Twoim urządzeniu. Co jakiś czas zrób **Ustawienia → Backup** (plik .json ze zdjęciami) i zapisz go np. na Dysku Google. Z tego pliku przywrócisz dane po wyczyszczeniu przeglądarki albo na innym komputerze.

## Ograniczenia
- Automatycznie importowane są kontrakty USDT/USDC perpetual (opcjonalnie inverse). Trejdy spot dodajesz ręcznie (**+ Trejd**).
- Bybit API udostępnia historię z maksymalnie 2 lat.
- Czas otwarcia jest wyliczany dla trybu **one-way**.
