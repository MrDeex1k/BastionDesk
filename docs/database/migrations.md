# Migracje schematu BastionDesk

Migrator jest narzędziem uruchamianym jawnie, niezależnie od startu backendu.
Pierwszy obsługiwany krok to adoptowanie dokładnego schematu 1.0.3: utworzenie
`bastiondesk_meta.migrations` i zapis baseline, bez zmiany danych aplikacji.
Po adoptowaniu runner stosuje migracje `0001–0011`, od fundamentów Core i auth
po YARA, Threat Intelligence, korelację, ocenę ryzyka i playbooki.
Nie stanowi to jeszcze wydanego upgrade do 2.0 ani obsługi dowolnego starego
schematu. Instrukcję przejścia auth zawiera [runbook fazy 5](../backend/phase-5-identity.md).

## Źródła

- `database/init-sql/` nadal inicjalizuje świeżą bazę 1.0.3.
- `database/versioned/baseline-1.0.3.json` zawiera zamrożony fingerprint
  schematu z PostgreSQL 18.6.
- `database/versioned/0001_core_operations.sql`, `0002_durable_jobs.sql`
  i `0003_auth_jwks.sql` są wymaganymi rozszerzeniami bieżącego stosu.
  `0004_wazuh_sources.sql` dodaje tabelę konfiguracji integracji Wazuh.
  `0005–0006` dodają YARA i sprawdzanie IOC, a `0007–0010` dodają
  incydenty analityczne, kolejki, historię ryzyka i wersjonowanie paginacji.
  `0011_playbooks.sql` dodaje trwały obieg playbooków i klasyfikację zasobów.
  Kolejne migracje otrzymują następne numery, bez luk i zmian istniejących plików.
- `database/migrations/001-*` oraz `002-*` to historyczne ręczne korekty
  Better Auth. Runner ich nie skanuje ani nie uruchamia automatycznie.

Nowa baza i istniejąca baza muszą przed adoptowaniem odpowiadać temu samemu
baseline. Dodatkowa kolumna `account.issuer` lub inne historyczne różnice
wymagają osobnej, przeglądanej ścieżki upgrade; nie są automatycznie usuwane.

## Połączenie i polecenia

Ustawić `MIGRATION_DATABASE_URL` dla **bezpośredniego PostgreSQL**, z kontem
uprawnionym do DDL. URL musi zawierać jawne dane logowania, host, port
i nazwę bazy. Połączenie aplikacyjne `DATABASE_URL` służy do dostępu przez
PgBouncer.

Dla zwykłego środowiska podać `MIGRATION_TLS_CA`, `MIGRATION_TLS_CERT` oraz
`MIGRATION_TLS_KEY` wskazujące pliki mTLS. Weryfikacja serwera jest włączona.
URL nie może zawierać parametrów, które mogłyby nadpisać konfigurację SSL.
Wyłącznie dla izolowanego localhost można jawnie ustawić
`MIGRATION_ALLOW_LOCAL_PLAINTEXT=true`.

```sh
bun run db:migrate:plan
bun run db:migrate:apply
bun run test:migrations
```

`plan` sprawdza baseline/historię i pokazuje oczekujące identyfikatory,
po czym wycofuje transakcję bez tworzenia rejestru. `apply` wykonuje cały
oczekujący pakiet w jednej transakcji. Pole `adopted` w wyniku opisuje stan
przed wywołaniem; `pending` to plan wybranego przebiegu. Powtórny `plan`
po udanym `apply` zwraca pustą listę.

## Procedura operatora

1. Zatrzymać zapisy i inne zmiany DDL w aktualizowanej instalacji.
2. Wykonać backup i zweryfikować restore w oddzielnej bazie.
3. Na kopii uruchomić `plan`, przejrzeć pliki SQL i zastosować `apply`.
4. Zweryfikować konta, izolację organizacji, workflow i dostęp do plików.
5. Dopiero potem wykonać tę samą procedurę dla wybranej instalacji.

Testy w tym zadaniu używają wyłącznie jednorazowego kontenera, nie `.env`
ani danych aplikacji użytkownika. Nie uruchamiano migratora na jego bazie.

## Kontrole i ograniczenia

Rejestr przechowuje ID, SHA-256 pliku SQL, fingerprint po migracji i czas
zastosowania. Brakująca/zmieniona historia, pusta istniejąca historia i
niezgodny schemat blokują wykonanie. Baseline ma checksum własnego fingerprintu.
Advisory lock obowiązuje przez całą transakcję; oczekiwanie na blokadę trwa
maksymalnie 10 s, a pojedyncze polecenie SQL maksymalnie 60 s. Timeout kończy
się rollbackiem; kolejne uruchomienie ponownie weryfikuje historię.

Fingerprint obejmuje relacje public, kolumny, wartości domyślne, klucze,
indeksy, enumy, funkcje aplikacji, triggery i ich aktywność, definicje widoków,
podstawowe definicje polityk RLS oraz wersje rozszerzeń. Nie jest pełnym
audytem konfiguracji: nie porównuje właścicieli, grantów, innych schematów,
ustawień serwera ani bieżących wartości sekwencji. Nowe rodzaje obiektów
wymagają rozszerzenia kontraktu fingerprintu i testu kompatybilności.

Migrator obsługuje PostgreSQL 18 i 19. Testy migracji uruchamiają obrazy 18.7
i 19.0 z tym samym baseline i weryfikują odtworzenie danych oraz historii na 19.
Zmiana wersji rozszerzenia lub sposobu renderowania definicji przez PostgreSQL
może wymagać przeglądu zgodności. `SCHEMA_DRIFT` wymaga porównania definicji ze
zweryfikowanym schematem. Generowanie `--record-baseline` jest jednorazowym
narzędziem testowym i odmawia nadpisania istniejącego pliku.

SQL jest zaufanym, przeglądanym kodem repozytorium. Nie umieszczać w nim
`BEGIN`, `COMMIT`, `ROLLBACK`, zmian search_path ani operacji poza transakcją
(np. `CREATE INDEX CONCURRENTLY`). Runner nie jest sandboxem SQL. Każdy plik
musi przejść test błędu i powtórzenia. Automatyczne cofanie zmian danych nie
jest wspierane: użyć poprawki forward albo sprawdzonego restore w oknie serwisowym.

## Dowody testowe

`test:migrations` uruchamia PostgreSQL 18 i 19 na tmpfs, z losowym hasłem i portami
wyłącznie na loopback. Inicjalizuje świeże schematy, wypełnia bazę 18 danymi
dwóch organizacji i odtwarza dump na 19. Sprawdza:

- identyczność wszystkich wierszy public przed i po adoptowaniu;
- zgodność fingerprintu i historii migracji istniejącej bazy po przejściu z 18 na 19;
- plan bez zapisów, CLI apply i ponowne uruchomienie;
- rollback pierwszej migracji wraz z rejestrem oraz rollback późniejszego DDL;
- jednorazowy efekt dwóch równoczesnych runnerów;
- odrzucenie zmienionej/brakującej historii, zmienionego schematu i wyłączonego triggera;
- tenant-scoped odczyt, zachowanie kluczy plików, trigger audytu i datę rozwiązania.

Migracja testowa tworząca `migration_probe` jest fixture, nie produkcyjnym
plikiem SQL. Test zachowuje metadane/klucze plików; nie kopiuje bajtów S3.
Pełne E2E osobno sprawdza upload i pobieranie plików. Kontener jest usuwany
w `finally` oraz po SIGINT/SIGTERM; po SIGKILL może wymagać ręcznego sprzątnięcia
kontenera z prefiksem `bastiondesk-migrations-`.

## Rozszerzenie fazy 3

`0001_core_operations.sql` dodaje `core_command_receipts` i `core_audit` bez
zmiany danych incydentów lub tabel auth. Należy wykonać `plan` i `apply`
**przed uruchomieniem nowego Core**, również po świeżej inicjalizacji
bazy 1.0.3. Migrator i pliki SQL są dostępne w obrazie backendu; uruchomienie
migratora jest osobnym krokiem operatora, nie automatyczną migracją przy starcie.
Bieżący backend przed otwarciem portu sprawdza obecność tabel i wpisów 0001/0002
w historii, a auth wymaga magazynu JWKS z migracji 0003.
Bramka startu nie zastępuje pełnego sprawdzenia fingerprintu przez `plan`.

`MIGRATION_DIRECTORY` może wskazać zaufany katalog operatora z manifestem
baseline i plikami SQL; domyślny pozostaje `database/versioned`. Testy bazowego
runnera używają własnego manifestu, a integracja Core testuje rzeczywistą
migrację 0001 i jej bezpieczne powtórzenie.

Potwierdzenia komend są rozdzielone przez organizację, aktora, operację i klucz.
Bez nagłówka `Idempotency-Key` każde żądanie otrzymuje nowy klucz. Powtórzenie
tego samego klucza/payloadu zwraca zapisany rezultat; zmieniony payload daje
409. Nie ma automatycznego wygaszania: usunięcie receipt umożliwi ponowne
wykonanie starego klucza, więc retencja wymaga jawnej decyzji operatora.

Audyt sukcesu oraz receipt powstają atomowo ze zmianą incydentu. Odrzucenie
przez politykę komendy jest zapisywane po rollbacku w osobnej transakcji;
awaria samego audytu nie zmienia pierwotnego błędu. Błędy przed wejściem do
repozytorium (np. brak sesji, niepoprawne HTTP) pozostają logami warstwy wejścia.
Audyt przechowuje metadane, bez treści dokumentów i notatek; nie jest jeszcze
zewnętrznym, odpornym na działania administratora archiwum.


## Rozszerzenie fazy 4

`0002_durable_jobs.sql` dodaje trwały rejestr outbox/inbox oraz retry/DLQ.
Backend i worker wymagają 0001 i 0002 przed startem. Migracja nie tworzy zadań
dla historycznych incydentów ani nie modyfikuje danych auth. Wykonaj backup,
`plan` i `apply` według tej samej procedury; nie pomijaj bramki startu.
Nowy backup musi obejmować `core_jobs` wraz z audytem i receipts.
[Obsługa zadań, replay i ograniczenia](../backend/messaging-runbook.md).

## Rozszerzenie fazy 5

`0003_auth_jwks.sql` tworzy magazyn kluczy Better Auth. Uruchom `plan` i `apply`
przed startem auth, także dla świeżej bazy. Auth odmawia startu bez tabeli
`jwks`; Core i worker nadal sprawdzają własne wymagania 0001/0002.

Klucz prywatny JWT jest szyfrowany sekretem dostępnym auth. Backup obejmuje
`jwks`, a odtworzenie wymaga zachowania właściwego sekretu Better Auth.
Migracja nie usuwa kont, sesji ani credentiali PassKey. Nie zmieniać sekretów,
originu ani RP ID przy przejściu istniejącej instalacji bez osobnej procedury.
[Upgrade, rollback, rotacja i historyczne wyniki](../backend/phase-5-identity.md).

## Rozszerzenie etapu 6

Przed podłączeniem Wazuh zastosuj `0004_wazuh_sources.sql` przez standardowe
`plan` i `apply`. Migracja dodaje tabelę konfiguracji. Core i worker nadal
sprawdzają przy starcie migracje 0001/0002, a auth wymaga 0003. Tabela z 0004
jest potrzebna przy korzystaniu z Wazuh.

Kopia PostgreSQL obejmuje `wazuh_sources` i zaszyfrowane hasła. Aby odtworzyć
połączenia, zachowaj odpowiadający im klucz `WAZUH_SOURCE_KEY_FILE` w magazynie
sekretów. Retencją i kopią dokumentów alertów zarządza instalacja Wazuh.
Test `bun run test:core:db` sprawdza zastosowanie migracji, zaszyfrowany zapis,
odczyt kluczem spoza bazy i usunięcie konfiguracji.
[Konfiguracja Wazuh](../integrations/wazuh-discovery.md#wdrożenie-etapu-6).

## Rozszerzenie fazy 8

Przed uruchomieniem backendu zastosuj `0007_correlation_cases.sql`,
`0008_correlation_jobs.sql`, `0009_correlation_risk.sql` i
`0010_correlation_queue_revision.sql` przez `plan` i `apply`.
Bramka startu sprawdza wpisy tych migracji. Migracje dodają incydenty, aktywne
powiązania, historię, kolejki korelacji i ryzyka oraz trwałe identyfikatory
istniejących źródeł Wazuh. Wersja kolejki unieważnia kursory po zmianie jej
składu, statusu lub kolejności. Migracja zachowuje dotychczasowe zgłoszenia i ich
statusy. Można je powiązać ręcznie lub zlecić korelację z ich widoku.
Kopia PostgreSQL obejmuje tabele `soc_*` i lokalne zapisy dołączonych alertów.
[Specyfikacja fazy 8](../integrations/stage-8-correlation-spec.md).

## Rozszerzenie fazy 9

Przed uruchomieniem backendu fazy 9 wykonaj `plan` i `apply` do
`0011_playbooks.sql`. Migracja dodaje definicje playbooków, plany, rejestr
ponowień i klasyfikacje zasobów z historią. Dane istniejących incydentów
pozostają dostępne po migracji. Agent bez klasyfikacji korzysta ze ścieżki
zatwierdzania przez drugą osobę. Kopia PostgreSQL obejmuje plany, decyzje i
postęp checklisty. [Specyfikacja fazy 9](../integrations/stage-9-playbooks-spec.md).
