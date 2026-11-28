# Deployment Guide

Dokument opisuje uruchomienie kodu po fazie 9, z manifestami w wersji `1.0.3`.
Procedura obejmuje PostgreSQL 19, migracje do `0011`, gateway auth oraz
usługi klasyfikacji i skanowania załączników.

## Supported Mode

Bazową ścieżką pozostaje self-hosted Docker Compose i świeża instalacja
całego stosu. Wydany baseline `1.0.3` miał model `fresh install only`.
Bieżący kod ma jawny migrator oraz procedurę przejścia auth z fazy 4 do 5,
ale nie deklaruje obsługi upgrade z dowolnej historycznej rewizji.

Dla nowej instalacji przygotuj nową bazę, wolumeny i sekrety/certyfikaty.
Dla działającego PostgreSQL 18 wykonaj
[aktualizację bazy do 19](backup.md#aktualizacja-postgresql-18-do-19)
przed uruchomieniem nowego obrazu serwera.
Dla istniejącej instalacji zachowaj sekrety, dane i tożsamości zgodnie z
[instrukcją migracji](../database/migrations.md) i
[runbookiem fazy 5](../backend/phase-5-identity.md); najpierw zweryfikuj
zgodność schematu oraz procedurę na kopii. Generator certyfikatów świeżej
instalacji nie jest procedurą rotacji działającego środowiska.

Częściowe wdrożenia i alternatywne orkiestratory nie są oficjalną ścieżką
wydania.

## What Gets Deployed

Docker Compose uruchamia następujące usługi:

- `database` - PostgreSQL
- `pgbouncer` - pooler połączeń do PostgreSQL
- `postgres-backup` - harmonogram backupów bazy do MinIO
- `storage-1` do `storage-4` - distributed MinIO po HTTPS
- `llm_service` - klasyfikacja incydentów przez lokalny model
- `backend` - NestJS Core/Effect hostowany przez Express, API domenowe po mTLS
- `auth-service` - Elysia 2 + Better Auth, publiczny gateway API i wewnętrzne JWT/JWKS
- `rabbitmq` - dostarczanie zadań przez AMQPS
- `classifier-worker` - relay i trwała klasyfikacja incydentów
- `yara-worker` - odczyt załączników z MinIO i obsługa zadań skanowania
- `yara-scanner` - lokalny skaner YARA w osobnej sieci
- `frontend` - statyczny build SPA
- `nginx` - główny reverse proxy i punkt wejścia do aplikacji

## Prerequisites

Minimalnie potrzebujesz:

- Docker i Docker Compose,
- lokalnej kopii repozytorium,
- przygotowanego pliku `.env`,
- wygenerowanych certyfikatów TLS/mTLS,
- zasobów hosta wystarczających do uruchomienia `llm_service`.

`llm_service` ma w Compose ustawiony limit pamięci `10GB`, więc host powinien mieć wyraźny zapas ponad tę wartość.

## Environment Configuration

Punktem wyjścia jest:

- [`.env.example`](../../.env.example)

Przed uruchomieniem skopiuj go do `.env` i uzupełnij co najmniej:

- `POSTGRES_USER`
- `POSTGRES_PASSWORD`
- `POSTGRES_DB`
- `BETTER_AUTH_SECRET`
- `CSRF_SECRET`
- `RABBITMQ_USER` i `RABBITMQ_PASSWORD`
- `MINIO_ROOT_USER`
- `MINIO_ROOT_PASSWORD`
- `S3_ACCESS_KEY`
- `S3_SECRET_KEY`
- `YARA_S3_ACCESS_KEY` i `YARA_S3_SECRET_KEY` dla odrębnego konta MinIO.
  Sekret workera ma co najmniej 16 znaków. Konto ma prawo odczytu załączników.
- `SMTP_HOST`
- `SMTP_PORT`
- `SMTP_USER`
- `SMTP_APP_PASSWORD`
- `EMAIL_FROM_ADDRESS`

W lokalnym Compose domyślne adresy wewnętrzne są już przygotowane, m.in.:

- `S3_ENDPOINT=https://storage-1:9000`
- `LLM_GRPC_TARGET=llm_service:8443`
- `PGBOUNCER_HOST=pgbouncer`
- `FRONTEND_URL=http://localhost:4567`

Dla frontendu i Better Auth lokalny model uruchomienia zakłada jeden publiczny origin:

- `BETTER_AUTH_URL=http://localhost:4567`
- `BETTER_AUTH_TRUSTED_ORIGINS=http://localhost:4567`

Aplikacja wymaga jawnych wartości `PGBOUNCER_HOST`, `PGBOUNCER_PORT`,
`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` i ścieżek `DB_TLS_*`.
W `DATABASE_URL` podaj użytkownika, hasło, host, port i nazwę bazy.
Znaki specjalne w danych zapisanych w URL zakoduj procentowo. Pula aplikacji
używa TLS skonfigurowanego przez ścieżki certyfikatów z pliku `.env`.

## TLS and Certificates

### Development / Local Compose

Dla lokalnego Compose używany jest generator certyfikatów developerskich:

- [`infra/tls/generate-dev-certs.sh`](../../infra/tls/generate-dev-certs.sh)

Generuje on lokalne CA i certyfikaty dla:

- `backend`
- `llm_service`
- `database`
- `pgbouncer`
- `rabbitmq`
- `storage-1` do `storage-4`

Generator tworzy także oddzielne samopodpisane tożsamości `backend` i
`auth-service` w `identity/` oraz publiczne certyfikaty peerów w
`identity/trust/`. Ta granica mTLS nie korzysta ze wspólnego CA usług danych.

Instrukcja i układ plików są opisane w:

- [tls.md](./tls.md)

### Production

W środowisku produkcyjnym generator developerski nie powinien być traktowany
jako docelowe PKI. Należy przygotować certyfikaty i model zaufania dla:

- PostgreSQL / PgBouncer
- classifier-worker -> `llm_service`
- backend -> MinIO
- MinIO nodes
- worker -> RabbitMQ
- auth-service <-> Core, z przypiętymi tożsamościami peerów według runbooka fazy 5

## Build and Start

Z katalogu głównego repo, po przygotowaniu `.env`:

```bash
sh infra/tls/generate-dev-certs.sh
docker compose build
docker compose up -d --wait database
```

Przed startem stosu zastosuj migracje `0001–0011` zgodnie z
[instrukcją migracji](../database/migrations.md), również dla świeżej bazy.
Core i worker klasyfikacji sprawdzają `0001–0002`, auth wymaga magazynu JWKS
z `0003`, a integracja Wazuh korzysta z tabeli z `0004`. Backend i worker
YARA sprawdzają `0005`. Backend wymaga również `0006` dla zadań TI oraz
`0007–0010` dla korelacji, oceny ryzyka i paginacji kolejki incydentów.
Migracja `0011_playbooks` jest wymagana dla rekomendacji, zatwierdzania
i checklist. Obieg wykorzystuje istniejącą bazę i sesje organizacji.
[Specyfikacja fazy 9](../integrations/stage-9-playbooks-spec.md).

Migrator potrzebuje bezpośredniego połączenia do PostgreSQL. Dla Compose użyj
hosta i portu z `POSTGRES_HOST` i `POSTGRES_PORT` oraz certyfikatu klienta
zgodnego z użytkownikiem PostgreSQL. Przykład uruchomienia
w sieci Compose po przygotowaniu chronionego pliku `.env.migrator` i certyfikatów:

```bash
docker compose run --rm --no-deps --env-from-file .env.migrator \
  --volume /absolute/path/migrator:/certs/migrator:ro \
  backend bun src/migrations/cli.ts plan
```

Po weryfikacji planu zastosuj migracje i uruchom stos:

```bash
docker compose run --rm --no-deps --env-from-file .env.migrator \
  --volume /absolute/path/migrator:/certs/migrator:ro \
  backend bun src/migrations/cli.ts apply &&
docker compose up -d
```

Plik migratora zawiera `MIGRATION_DATABASE_URL`, `MIGRATION_TLS_CA`,
`MIGRATION_TLS_CERT` i `MIGRATION_TLS_KEY` (nazwy sprawdź w instrukcji migracji).
Certyfikaty muszą być czytelne dla użytkownika kontenera. Nie zapisuj sekretów
w repozytorium.

Generator nie wczytuje automatycznie pliku `.env`. Jeśli zmienisz
`POSTGRES_USER` względem wartości domyślnej, przekaż tę samą nazwę podczas
generowania certyfikatu klienta PgBouncera:

```bash
POSTGRES_USER=<wartość-z-.env> sh infra/tls/generate-dev-certs.sh
```

Po starcie stan usług sprawdzisz przez:

```bash
docker compose ps
```

## Entry Points and Ports

Główny punkt wejścia dla użytkownika:

```text
http://localhost:4567
```

Mapowanie hosta używane obecnie przez Compose:

- `4567 -> nginx:8080` - główna aplikacja

Pozostałe usługi są dostępne wyłącznie wewnątrz sieci Docker Compose. Dzięki temu użytkownik końcowy korzysta z jednego publicznego entrypointu, a backend, baza, PgBouncer, LLM i storage nie są bezpośrednio publikowane na hoście.

Całe `/api` i `/api/*` trafia przez NGINX do `auth-service:3340`. Gateway
przekazuje żądania domenowe do `backend:3333` przez mTLS; Core pobiera JWKS
i świeżą tożsamość z wewnętrznego listenera auth na `3443`.
Szczegóły: [runbook tożsamości](../backend/phase-5-identity.md) oraz
[sekrety RabbitMQ, telemetria i replay](../backend/messaging-runbook.md).

## Runtime Verification

Po wdrożeniu warto sprawdzić:

1. `docker compose ps` pokazuje zdrowe usługi krytyczne.
2. Frontend otwiera się pod `http://localhost:4567`.
3. Logowanie i Better Auth działają przez publiczny origin `http://localhost:4567`.
4. Nowy załącznik przechodzi skan YARA. Plik z wynikiem bez dopasowań można
   pobrać przez aplikację.
5. Zapis zgłoszenia kończy się bez oczekiwania na inferencję; działający worker
   następnie zapisuje kategorię. Sondy Core/auth nie potwierdzają pracy workera.
6. `postgres-backup` ma status `healthy`.
7. Przy skonfigurowanym Wazuh analityk może utworzyć incydent z alertu,
   powiązać zgłoszenie i otworzyć historię oceny ryzyka.

## Storage

Warstwa storage używa distributed MinIO po HTTPS.

Najważniejsze założenia:

- bucket `S3_BUCKET` jest tworzony automatycznie przez `storage-1`,
- versioning bucketa jest włączany przy bootstrapie,
- backend korzysta z natywnego `Bun.S3Client`,
- upload i download plików zostały zweryfikowane praktycznie w Docker Compose.

Szczegóły znajdują się w:

- [storage.md](./storage.md)

## Wazuh Indexer

Opcjonalna integracja łączy backend z zewnętrznym Indexerem po HTTPS.
Kontener backendu potrzebuje trasy do prywatnego adresu Indexera
i pliku z kluczem szyfrowania wskazanego przez `WAZUH_SOURCE_KEY_FILE`.
Po zastosowaniu migracji skonfiguruj źródło w zakładce **Alerty Wazuh**
w panelu administratora. Zmianę `WAZUH_REFRESH_INTERVAL_SECONDS` wprowadź
przez ponowne uruchomienie backendu z nowym środowiskiem.
[Klucz, CA, uprawnienia Indexera i test](../integrations/wazuh-discovery.md#wdrożenie-etapu-6).

Backend używa `CORRELATION_WINDOW_HOURS` do ustalenia półszerokości okna
automatycznej korelacji. Domyślna wartość to ±24 godziny, a dozwolone wartości
to całkowite godziny od 1 do 168. Zmiana wymaga odtworzenia kontenera backendu
z nowym środowiskiem. [Specyfikacja korelacji](../integrations/stage-8-correlation-spec.md).

## Backups and Restore

Serwis `postgres-backup`:

- wykonuje backup `pg_dump --format=custom --compress=9`,
- uruchamia pierwszy backup po starcie,
- wykonuje backup cyklicznie według `BACKUP_CRON`,
- wysyła dump do MinIO po HTTPS,
- usuwa stare backupy zgodnie z retencją i versioningiem bucketa.

Restore backupu został zweryfikowany praktycznym testem. Dla instalacji z Wazuh
zachowaj klucz szyfrowania źródeł w magazynie sekretów. Dump PostgreSQL zawiera
zaszyfrowaną konfigurację. Kopie samych alertów wykonuje instalacja Wazuh.

Szczegóły znajdują się w:

- [backup.md](./backup.md)

## Known Limitations

- Świeża instalacja Compose pozostaje bazową ścieżką wdrożenia.
- Migracje i runbook fazy 5 obejmują określone schematy; nie gwarantują upgrade
  dowolnej wcześniejszej instalacji.
- Start Core i workera w Compose zależy od zdrowego LLM; obsługa awarii modelu
  w działającym workflow nie usuwa tego warunku pierwszego uruchomienia.
- `llm_service` ma limit pamięci `10GB` w Compose i może mieć zauważalny cold start podczas ładowania modelu.
- Publiczny dostęp jest domyślnie ograniczony do reverse proxy; bezpośrednie debugowanie usług wewnętrznych z hosta wymaga tymczasowego wystawienia portów lub wejścia do sieci Docker.
- Dokumentacja `1.0.3` opisuje wspierany deployment Compose, a nie pełny matrix środowisk i orkiestratorów.

## Related Documents

- [Release 1.0.3](../releases/v1.0.3.md)
- [proxy.md](./proxy.md)
- [tls.md](./tls.md)
- [storage.md](./storage.md)
- [backup.md](./backup.md)
