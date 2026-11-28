# BastionDesk - API Documentation

Dokumentacja API dla aplikacji BastionDesk. Zawiera szczegółowe informacje o endpointach, strukturach JSON odpowiedzi oraz kodach błędów.

> Publiczny kontrakt zachowuje ścieżki workflow `1.0.3`. W bieżącym kodzie
> NGINX przekazuje `/api` i `/api/*` do Elysia 2 + Better Auth. Gateway obsługuje
> auth/CSRF i przekazuje API domenowe do Core z krótkim JWT przez mTLS.
> Przeglądarka korzysta z sesji HttpOnly; nie przechowuje tokenu Core.
> [Architektura](backend.md) i [kontrakt tożsamości](identity-contract.md).

> Publiczny entrypoint Compose to `http://localhost:4567`. Wewnętrzne sondy
> `/health` nie są publikowane przez proxy; publiczny `/healthz` sprawdza NGINX.

## Przegląd API

### Formaty danych

#### Daty i czas
Daty w odpowiedziach workflow są serializowane jako **ciągi ISO 8601**. Sufiks
`Z` w przykładach oznacza UTC. Typ kolumny PostgreSQL nie jest formatem JSON;
schemat zawiera zarówno historyczne `timestamp`, jak i `timestamptz` w nowych
tabelach Core:

```json
{
  "createdAt": "2024-01-01T12:00:00.000Z",
  "updatedAt": "2024-01-01T13:30:00.000Z",
  "dataZgloszenia": "2024-01-01T10:15:30.000Z"
}
```

**Uwagi:**
- Wszystkie daty są w UTC
- Format: `YYYY-MM-DDTHH:mm:ss.sssZ`
- Wysyłanie dat do API również powinno być w tym formacie

BastionDesk API jest podzielone na kilka głównych modułów:

### **Autoryzacja (Better-Auth)**
- **Ścieżka bazowa:** `/api/auth/*`
- **Opis:** Kompletne rozwiązanie autoryzacyjne z obsługą email/hasło, PassKeys, organizacji i zarządzania użytkownikami
- **Dokumentacja:** [Better-Auth Documentation](https://better-auth.com/)

### **Pracownicy (Employees)**
- **Ścieżka bazowa:** `/api/incidents/*`
- **Uprawnienia:** `pracownik`, `analityk`, `admin`
- **Funkcjonalności:**
  - Zgłaszanie incydentów
  - Przeglądanie własnych zgłoszeń
  - Pobieranie plików z własnych zgłoszeń

### **Analitycy (Analysts)**
- **Ścieżka bazowa:** `/api/analyst/*`
- **Uprawnienia:** `analityk`, `admin`
- **Funkcjonalności:**
  - Przeglądanie incydentów w organizacji
  - Analiza i rozwiązywanie problemów
  - Tworzenie raportów i sprawozdań

### **Administratorzy (Admins)**
- **Ścieżka bazowa:** `/api/admin/*`
- **Uprawnienia:** `admin`
- **Funkcjonalności:**
  - Przeglądanie wszystkich incydentów w organizacji (z filtrowaniem i paginacją)
  - Szczegółowe statystyki: liczba zgłoszeń, rozwiązań, średni czas
  - Szczegółowe metryki: serie czasowe, top użytkownicy i analitycy
  - Pełny dostęp do wszystkich plików w organizacji

### **System**
- **Health Check:** lokalne sondy usług; `/healthz` sprawdza publiczny NGINX
- **API Info:** `GET /api` - Informacje o dostępnych endpointach

## Spis treści

- [Health Check](#health-check)
- [CSRF dla endpointów aplikacyjnych](#csrf-dla-endpointów-aplikacyjnych)
- [Better-Auth Endpoints](#better-auth-endpoints)
  - [Sign Up (Rejestracja)](#sign-up-rejestracja)
  - [Sign In (Logowanie)](#sign-in-logowanie)
  - [Session (Sesja)](#session-sesja)
  - [Password Management (Zarządzanie hasłem)](#password-management-zarządzanie-hasłem)
  - [Organization (Organizacja)](#organization-organizacja)
  - [PassKey (Klucze sprzętowe)](#passkey-klucze-sprzętowe)
  - [Sign Out (Wylogowanie)](#sign-out-wylogowanie)
- [Incidents API - Pracownicy](#incidents-api---pracownicy)
  - [Zgłaszanie incydentu](#zgłaszanie-incydentu)
  - [Pobieranie własnych incydentów](#pobieranie-własnych-incydentów)
  - [Szczegóły incydentu](#szczegóły-incydentu)
- [Incidents API - Analitycy](#incidents-api---analitycy)
  - [Incydenty przypisane](#incydenty-przypisane)
  - [Incydenty nieprzypisane](#incydenty-nieprzypisane)
- [Incidents API - Administratorzy](#incidents-api---administratorzy)
  - [Wszystkie incydenty](#wszystkie-incydenty)
  - [Szczegóły incydentu](#szczegóły-incydentu-admin)
  - [Statystyki incydentów](#statystyki-incydentów)
  - [Szczegółowe metryki](#szczegółowe-metryki)
- [Wazuh API](#wazuh-api)
- [API korelacji](#api-korelacji)
- [API playbooków](#api-playbooków)
- [Pobieranie plików](#pobieranie-plików)
- [Kody błędów](#kody-błędów)

## Health Check

### `GET /health`

**Opis:** Lokalna sonda Core na `127.0.0.1:3335` sprawdza wyłącznie bazę
 danych. Zwraca HTTP `200`, gdy baza odpowiada, lub `503` przy błędzie.
W obu przypadkach body jest puste; sonda nie sprawdza SMTP. Endpoint nie jest
udostępniany przez publiczny reverse proxy.

**Przykład:**
```bash
docker compose exec backend wget -S -O- http://127.0.0.1:3335/health
```

Odpowiedź: `200 OK` lub `503 Service Unavailable`, bez JSON i bez body.

## CSRF dla endpointów aplikacyjnych

Przeglądarka uwierzytelnia żądania do publicznego API ciasteczkiem sesji Better Auth.
Żądania modyfikujące pod `/api/incidents`, `/api/admin` i `/api/analyst` wymagają
również dozwolonego `Origin`, ciasteczka `bd_csrf` i odpowiadającej mu wartości
w nagłówku `X-CSRF-Token`. `GET /api/csrf` ustawia ciasteczko i zwraca token w `data.token`.
Przykłady JavaScript poniżej korzystają z tego helpera:

```javascript
async function getCsrfToken() {
    const response = await fetch('/api/csrf', { credentials: 'include' });
    if (!response.ok) throw new Error(`Nie udało się pobrać tokenu CSRF: ${response.status}`);
    const { data } = await response.json();
    return data.token;
}
```

Obsługę odświeżania tokenu i ponawiania żądania w aplikacji opisuje kod
[csrf.ts](../../frontend/src/lib/csrf.ts) i [api.ts](../../frontend/src/lib/api.ts).

Przykłady `curl` korzystające z `cookies.txt` wymagają zapisania sesji
zgodnie z [przykładem logowania](#sign-in-logowanie). Przed żądaniem
modyfikującym pobierz w tym samym terminalu token dla zapisanej sesji:

```bash
csrf_token=$(curl -fsS -b cookies.txt -c cookies.txt http://localhost:4567/api/csrf \
  | jq -er '.data.token')
```

Standardowe trasy Better Auth korzystają z własnej walidacji originu. Własny
endpoint `/api/auth/sign-up-with-organization/email` korzysta dodatkowo z
middleware CSRF aplikacji. Klient pobiera token przed wysłaniem rejestracji.

## Better-Auth Endpoints

Wszystkie endpointy autoryzacji są dostępne pod ścieżką `/api/auth/*`. Better-Auth automatycznie zarządza sesjami poprzez HTTP cookies.

### Sign Up (Rejestracja)

#### `POST /api/auth/sign-up/email`

**Opis:** Rejestruje nowego użytkownika z adresem email i hasłem.

**Request Body:**
```json
{
  "email": "user@example.com",
  "password": "securepassword123",
  "name": "John Doe"
}
```

**Przykład curl:**
```bash
curl -X POST http://localhost:4567/api/auth/sign-up/email \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user@example.com",
    "password": "securepassword123",
    "name": "John Doe"
  }'
```

**Response (Success):**
```json
{
  "user": {
    "id": "user_abc123def456",
    "email": "user@example.com",
    "name": "John Doe",
    "emailVerified": false,
    "createdAt": "2024-01-01T12:00:00.000Z",
    "updatedAt": "2024-01-01T12:00:00.000Z"
  },
  "session": {
    "id": "session_xyz789",
    "userId": "user_abc123def456",
    "token": "session_token_here",
    "expiresAt": "2024-01-08T12:00:00.000Z",
    "ipAddress": "127.0.0.1",
    "userAgent": "Mozilla/5.0..."
  }
}
```

#### `POST /api/auth/sign-up-with-organization/email`

**Opis:** Rejestruje użytkownika oraz tworzy organizację w tym samym kroku. Użytkownik automatycznie otrzymuje rolę `admin` w utworzonej organizacji.

**Request Body:**
```json
{
  "email": "user@example.com",
  "password": "securepassword123",
  "name": "John Doe",
  "organizationName": "Moja Firma",
  "organizationSlug": "moja-firma",
  "organizationLogo": "https://example.com/logo.png"
}
```

**Przykład curl:**
```bash
csrf_token=$(curl -fsS -c signup-cookies.txt http://localhost:4567/api/csrf \
  | jq -er '.data.token')
curl -b signup-cookies.txt -X POST http://localhost:4567/api/auth/sign-up-with-organization/email \
  -H "Origin: http://localhost:4567" \
  -H "X-CSRF-Token: $csrf_token" \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user@example.com",
    "password": "securepassword123",
    "name": "John Doe",
    "organizationName": "Moja Firma",
    "organizationSlug": "moja-firma"
  }'
```

**Response (Success):**
```json
{
  "user": {
    "id": "user_abc123def456",
    "email": "user@example.com",
    "name": "John Doe"
  },
  "session": {
    "id": "session_xyz789",
    "userId": "user_abc123def456"
  },
  "organization": {
    "id": "org_123456",
    "name": "Moja Firma",
    "slug": "moja-firma"
  },
  "member": {
    "userId": "user_abc123def456",
    "organizationId": "org_123456",
    "role": "admin"
  }
}
```

**Uwagi:**
- Endpoint opakowuje standardowe funkcje Better-Auth: `signUpEmail` + `organization.create`
- Cookies sesyjne są ustawiane tak samo jak w standardowym `/api/auth/sign-up/email`
- Utworzona organizacja jest zapisywana w sesji jako aktywna (`session.activeOrganizationId`)
- Rola twórcy jest normalizowana do `admin` w tabeli `member`

### Sign In (Logowanie)

#### `POST /api/auth/sign-in/email`

**Opis:** Loguje istniejącego użytkownika używając adresu email i hasła.

**Request Body:**
```json
{
  "email": "user@example.com",
  "password": "securepassword123"
}
```

**Przykład curl:**
```bash
curl -c cookies.txt -X POST http://localhost:4567/api/auth/sign-in/email \
  -H "Origin: http://localhost:4567" \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user@example.com",
    "password": "securepassword123"
  }'
```

**Response (Success):**
```json
{
  "user": {
    "id": "user_abc123def456",
    "email": "user@example.com",
    "name": "John Doe",
    "emailVerified": true,
    "createdAt": "2024-01-01T12:00:00.000Z",
    "updatedAt": "2024-01-01T12:00:00.000Z"
  },
  "session": {
    "id": "session_xyz789",
    "userId": "user_abc123def456",
    "token": "session_token_here",
    "expiresAt": "2024-01-08T12:00:00.000Z",
    "ipAddress": "127.0.0.1",
    "userAgent": "Mozilla/5.0..."
  }
}
```

### Session (Sesja)

#### `GET /api/auth/get-session`

**Opis:** Pobiera informacje o aktualnej sesji użytkownika.

**Przykład curl:**
```bash
curl http://localhost:4567/api/auth/get-session \
  -H "Cookie: better-auth.session_token=session_token_here"
```

**Response (Success - zalogowany użytkownik):**
```json
{
  "user": {
    "id": "user_abc123def456",
    "email": "user@example.com",
    "name": "John Doe",
    "emailVerified": true,
    "createdAt": "2024-01-01T12:00:00.000Z",
    "updatedAt": "2024-01-01T12:00:00.000Z"
  },
  "session": {
    "id": "session_xyz789",
    "userId": "user_abc123def456",
    "token": "session_token_here",
    "expiresAt": "2024-01-08T12:00:00.000Z",
    "ipAddress": "127.0.0.1",
    "userAgent": "Mozilla/5.0..."
  }
}
```

**Response (Success - niezalogowany użytkownik):**
```json
null
```


### Password Management (Zarządzanie hasłem)

#### `POST /api/auth/request-password-reset`

**Opis:** Wysyła email z linkiem do resetowania hasła. Jeśli użytkownik o podanym adresie email istnieje, otrzyma wiadomość z linkiem do resetowania hasła.

**Request Body:**
```json
{
  "email": "user@example.com",
  "redirectTo": "https://app.example.com/reset-password"
}
```

**Przykład curl:**
```bash
curl -X POST http://localhost:4567/api/auth/request-password-reset \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user@example.com",
    "redirectTo": "https://app.example.com/reset-password"
  }'
```

**Response (Success):**
```json
{
  "status": true,
  "message": "If this email exists in our system, check your email for the reset link"
}
```

#### `POST /api/auth/reset-password`

**Opis:** Resetuje hasło użytkownika używając tokenu otrzymanego w emailu. Token jest zawarty w linku przesłanym na adres email użytkownika.

**Request Body:**
```json
{
  "newPassword": "newSecurePassword123!",
  "token": "reset_token_from_email_link"
}
```

**Przykład curl:**
```bash
curl -X POST http://localhost:4567/api/auth/reset-password \
  -H "Content-Type: application/json" \
  -d '{
    "newPassword": "newSecurePassword123!",
    "token": "reset_token_from_email_link"
  }'
```

**Response (Success):**
```json
{
  "message": "Hasło zostało pomyślnie zresetowane."
}
```

#### `POST /api/auth/change-password`

**Opis:** Zmienia hasło zalogowanego użytkownika. Wymaga podania aktualnego hasła w celu weryfikacji tożsamości.

**Request Body:**
```json
{
  "newPassword": "newSecurePassword123!",
  "currentPassword": "currentPassword123!",
  "revokeOtherSessions": false
}
```

**Przykład curl:**
```bash
curl -X POST http://localhost:4567/api/auth/change-password \
  -H "Content-Type: application/json" \
  -H "Cookie: better-auth.session_token=session_token_here" \
  -d '{
    "newPassword": "newSecurePassword123!",
    "currentPassword": "currentPassword123!",
    "revokeOtherSessions": false
  }'
```

**Response (Success):**
```json
{
  "message": "Hasło zostało pomyślnie zmienione."
}
```

### Sign Out (Wylogowanie)

#### `POST /api/auth/sign-out`

**Opis:** Wylogowuje aktualnego użytkownika i kończy sesję.

**Przykład curl:**
```bash
curl -X POST http://localhost:4567/api/auth/sign-out \
  -H "Cookie: better-auth.session_token=session_token_here"
```

**Response (Success):**
```json
{
  "success": true
}
```


### Organization (Organizacja)

#### `POST /api/auth/organization/create`

**Opis:** Tworzy nową organizację.

**Request Body:**
```json
{
  "name": "Moja Firma",
  "slug": "moja-firma"
}
```

**Przykład curl:**
```bash
curl -X POST http://localhost:4567/api/auth/organization/create \
  -H "Content-Type: application/json" \
  -H "Cookie: better-auth.session_token=session_token_here" \
  -d '{
    "name": "Moja Firma",
    "slug": "moja-firma"
  }'
```

**Response (Success):**
```json
{
  "organization": {
    "id": "org_abc123",
    "name": "Moja Firma",
    "slug": "moja-firma",
    "createdAt": "2024-01-01T12:00:00.000Z",
    "metadata": {}
  },
  "member": {
    "id": "member_xyz789",
    "userId": "user_abc123def456",
    "organizationId": "org_abc123",
    "role": "admin",
    "createdAt": "2024-01-01T12:00:00.000Z"
  }
}
```

#### `GET /api/auth/organization/list`

**Opis:** Pobiera listę organizacji użytkownika.

**Przykład curl:**
```bash
curl http://localhost:4567/api/auth/organization/list \
  -H "Cookie: better-auth.session_token=session_token_here"
```

**Response (Success):**
```json
[
  {
    "id": "org_abc123",
    "name": "Moja Firma",
    "slug": "moja-firma",
    "createdAt": "2024-01-01T12:00:00.000Z",
    "metadata": {},
    "role": "admin"
  }
]
```

#### `GET /api/auth/organization/get-full-organization`

**Opis:** Pobiera pełną informację o aktywnej organizacji wraz z członkami.

**Przykład curl:**
```bash
curl http://localhost:4567/api/auth/organization/get-full-organization \
  -H "Cookie: better-auth.session_token=session_token_here"
```

**Response (Success):**
```json
{
  "id": "org_abc123",
  "name": "Moja Firma",
  "slug": "moja-firma",
  "createdAt": "2024-01-01T12:00:00.000Z",
  "metadata": {},
  "members": [
    {
      "id": "member_xyz789",
      "userId": "user_abc123def456",
      "organizationId": "org_abc123",
      "role": "admin",
      "createdAt": "2024-01-01T12:00:00.000Z",
      "user": {
        "id": "user_abc123def456",
        "email": "user@example.com",
        "name": "John Doe",
        "emailVerified": true,
        "createdAt": "2024-01-01T12:00:00.000Z",
        "updatedAt": "2024-01-01T12:00:00.000Z"
      }
    }
  ]
}
```

#### `POST /api/auth/organization/invite-member`

**Opis:** Tworzy zaproszenie do dołączenia do organizacji. Aktualna konfiguracja
pluginu `organization()` nie przekazuje callbacku `sendInvitationEmail`, więc
sam endpoint nie wysyła wiadomości email. Aplikacja produkcyjna nie powinna
zakładać dostarczenia zaproszenia, dopóki taki callback nie zostanie dodany.

**Request Body:**
```json
{
  "email": "newuser@example.com",
  "role": "pracownik"
}
```

**Przykład curl:**
```bash
curl -X POST http://localhost:4567/api/auth/organization/invite-member \
  -H "Content-Type: application/json" \
  -H "Cookie: better-auth.session_token=session_token_here" \
  -d '{
    "email": "newuser@example.com",
    "role": "pracownik"
  }'
```

**Response (Success):**
```json
{
  "invitation": {
    "id": "inv_abc123",
    "email": "newuser@example.com",
    "role": "pracownik",
    "organizationId": "org_xyz789",
    "expiresAt": "2024-01-08T12:00:00.000Z",
    "status": "pending"
  }
}
```

#### `POST /api/auth/organization/add-member-by-email`

**Opis:** Dodaje istniejącego użytkownika bezpośrednio do organizacji (bez zaproszenia) na podstawie **adresu email**. Endpoint automatycznie znajduje userId na podstawie emaila i dodaje użytkownika do organizacji.

**Request Body:**
```json
{
  "email": "existing@example.com",
  "role": "pracownik",
  "organizationId": "org_xyz789"
}
```

**Parametry:**
- `email` (string, wymagane) - Adres email użytkownika do dodania
- `role` (string, wymagane) - Rola użytkownika: `"admin"`, `"analityk"`, lub `"pracownik"`
- `organizationId` (string, opcjonalne) - ID organizacji (domyślnie: aktywna organizacja)

**Przykład curl:**
```bash
curl -X POST http://localhost:4567/api/auth/organization/add-member-by-email \
  -H "Content-Type: application/json" \
  -H "Cookie: better-auth.session_token=session_token_here" \
  -d '{
    "email": "existing@example.com",
    "role": "pracownik"
  }'
```

**Response (Success):**
```json
{
  "member": {
    "id": "member_new456",
    "userId": "user_existing123",
    "organizationId": "org_xyz789",
    "role": "pracownik",
    "createdAt": "2024-01-01T12:00:00.000Z",
    "user": {
      "id": "user_existing123",
      "email": "existing@example.com",
      "name": "Existing User",
      "emailVerified": true,
      "createdAt": "2024-01-01T10:00:00.000Z",
      "updatedAt": "2024-01-01T10:00:00.000Z"
    }
  }
}
```

**Response (Error - użytkownik nie istnieje):**
```json
{
  "error": {
    "code": "USER_NOT_FOUND",
    "message": "Użytkownik o podanym adresie email nie istnieje w systemie"
  }
}
```

**Response (Error - użytkownik już jest członkiem):**
```json
{
  "error": {
    "code": "ALREADY_MEMBER",
    "message": "Użytkownik jest już członkiem tej organizacji"
  }
}
```

**Uwagi:**
- Użytkownik musi już istnieć w systemie (musi być zarejestrowany)
- Jeśli chcesz wysłać zaproszenie do nowego użytkownika, użyj endpointu `/invite-member`
- Endpoint sprawdza czy użytkownik nie jest już członkiem organizacji

#### `GET /api/auth/organization/list-members`

**Opis:** Pobiera paginowaną listę wszystkich członków organizacji.

**Query Parameters:**
- `limit` (number, optional) - Liczba członków do zwrócenia (domyślnie: 100)
- `offset` (number, optional) - Przesunięcie (domyślnie: 0)
- `sortBy` (string, optional) - Pole do sortowania (domyślnie: "createdAt")
- `sortDirection` ("asc" | "desc", optional) - Kierunek sortowania (domyślnie: "desc")

**Przykład curl:**
```bash
curl "http://localhost:4567/api/auth/organization/list-members?limit=10&sortBy=createdAt&sortDirection=desc" \
  -H "Cookie: better-auth.session_token=session_token_here"
```

**Response (Success):**
```json
{
  "members": [
    {
      "id": "member_xyz789",
      "userId": "user_abc123def456",
      "organizationId": "org_xyz789",
      "role": "admin",
      "createdAt": "2024-01-01T12:00:00.000Z",
      "user": {
        "id": "user_abc123def456",
        "email": "admin@example.com",
        "name": "Admin User",
        "emailVerified": true,
        "createdAt": "2024-01-01T10:00:00.000Z",
        "updatedAt": "2024-01-01T12:00:00.000Z"
      }
    },
    {
      "id": "member_new456",
      "userId": "user_existing123",
      "organizationId": "org_xyz789",
      "role": "pracownik",
      "createdAt": "2024-01-01T13:00:00.000Z",
      "user": {
        "id": "user_existing123",
        "email": "worker@example.com",
        "name": "Worker User",
        "emailVerified": true,
        "createdAt": "2024-01-01T11:00:00.000Z",
        "updatedAt": "2024-01-01T11:00:00.000Z"
      }
    }
  ],
  "total": 2,
  "limit": 10,
  "offset": 0
}
```

#### `POST /api/auth/organization/update-member-role`

**Opis:** Aktualizuje rolę członka organizacji.

**Request Body:**
```json
{
  "memberId": "member_new456",
  "role": "analityk"
}
```

**Przykład curl:**
```bash
curl -X POST http://localhost:4567/api/auth/organization/update-member-role \
  -H "Content-Type: application/json" \
  -H "Cookie: better-auth.session_token=session_token_here" \
  -d '{
    "memberId": "member_new456",
    "role": "analityk"
  }'
```

**Response (Success):**
```json
{
  "member": {
    "id": "member_new456",
    "userId": "user_existing123",
    "organizationId": "org_xyz789",
    "role": "analityk",
    "createdAt": "2024-01-01T13:00:00.000Z",
    "user": {
      "id": "user_existing123",
      "email": "worker@example.com",
      "name": "Worker User",
      "emailVerified": true,
      "createdAt": "2024-01-01T11:00:00.000Z",
      "updatedAt": "2024-01-01T13:00:00.000Z"
    }
  }
}
```

#### `POST /api/auth/organization/remove-member`

**Opis:** Usuwa członka z organizacji.

**Request Body:**
```json
{
  "memberIdOrEmail": "member_new456"
}
```

**Przykład curl:**
```bash
curl -X POST http://localhost:4567/api/auth/organization/remove-member \
  -H "Content-Type: application/json" \
  -H "Cookie: better-auth.session_token=session_token_here" \
  -d '{
    "memberIdOrEmail": "member_new456"
  }'
```

**Response (Success):**
```json
{
  "success": true,
  "message": "Członek został usunięty z organizacji"
}
```

#### `GET /api/auth/organization/get-active-member`

**Opis:** Pobiera informacje o aktualnym członkowstwie użytkownika w aktywnej organizacji.

**Przykład curl:**
```bash
curl http://localhost:4567/api/auth/organization/get-active-member \
  -H "Cookie: better-auth.session_token=session_token_here"
```

**Response (Success):**
```json
{
  "id": "member_xyz789",
  "userId": "user_abc123def456",
  "organizationId": "org_xyz789",
  "role": "admin",
  "createdAt": "2024-01-01T12:00:00.000Z"
}
```


### PassKey (Klucze sprzętowe)

#### `POST /api/auth/passkey/check-availability`

**Opis:** Sprawdza czy dla podanego adresu email istnieją zarejestrowane klucze PassKey. Endpoint publiczny, przydatny do budowania UX logowania (np. pokazywanie przycisku "Zaloguj kluczem" tylko gdy użytkownik ma zarejestrowane klucze).

**Request Body:**
```json
{
  "email": "user@example.com"
}
```

**Przykład curl:**
```bash
curl -X POST http://localhost:4567/api/auth/passkey/check-availability \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user@example.com"
  }'
```

**Response (Success):**
```json
{
  "hasPasskeys": true,
  "count": 2
}
```

**Uwagi:**
- Endpoint publiczny (nie wymaga autoryzacji)
- Dla bezpieczeństwa zwraca `hasPasskeys: false` zarówno gdy użytkownik nie istnieje, jak i gdy nie ma kluczy
- `count` zawiera liczbę zarejestrowanych kluczy (0 jeśli brak)

#### PassKey — rejestracja i logowanie

Aktualny plugin `@better-auth/passkey` realizuje WebAuthn jako operacje
dwustopniowe. Rejestracja korzysta z:

- `POST /api/auth/passkey/generate-register-options`,
- `POST /api/auth/passkey/verify-registration`.

Logowanie korzysta z:

- `POST /api/auth/passkey/generate-authenticate-options`,
- `POST /api/auth/passkey/verify-authentication`.

Repozytorium nie udostępnia tras `/api/auth/passkey/register` ani
`/api/auth/passkey/sign-in`. Frontend celowo nie wywołuje czterech tras
WebAuthn ręcznie: używa `authClient.passkey.addPasskey()` oraz
`authClient.signIn.passkey()`, które generują opcje, wywołują przeglądarkowe API
WebAuthn i wysyłają wynik do endpointu weryfikacyjnego.

Zarządzanie zarejestrowanymi kluczami odbywa się przez metody klienta
odpowiadające trasom `list-user-passkeys`, `update-passkey` i
`delete-passkey` pod `/api/auth/passkey/`.


## Incidents API - Pracownicy

Wszystkie endpointy dla pracowników wymagają autoryzacji z rolą `pracownik` lub wyższą. Dostęp mają tylko do własnych incydentów w ramach swojej organizacji.

### Zgłaszanie incydentu

#### `POST /api/incidents`

**Opis:** Tworzy nowe zgłoszenie incydentu przez pracownika z opcjonalnymi plikami.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>; bd_csrf=<csrf_token>
Origin: http://localhost:4567
X-CSRF-Token: <csrf_token>
Content-Type: multipart/form-data (ustawia się automatycznie)
```

**Request Body (multipart/form-data):**
```
userDescription: "Opis problemu - co się stało, jakie objawy..."  # wymagane
screenshot: File (opcjonalny)                                 # max 10MB, PNG/JPEG/JPG/WebP
attachment: File (opcjonalny)                                 # max 50MB, obrazki/PDF/ZIP/TXT/CSV
```

**Przykład JavaScript:**
```javascript
const formData = new FormData();
formData.append('userDescription', 'Aplikacja zawiesza się przy logowaniu');

// Screenshot (opcjonalny)
const screenshotFile = inputScreenshot.files[0];
if (screenshotFile) {
    formData.append('screenshot', screenshotFile);
}

// Załącznik (opcjonalny)
const attachmentFile = inputAttachment.files[0];
if (attachmentFile) {
    formData.append('attachment', attachmentFile);
}

const csrfToken = await getCsrfToken();
// Przeglądarka ustawia Content-Type dla FormData wraz z granicą części.
const response = await fetch('/api/incidents', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-CSRF-Token': csrfToken },
    body: formData
});
```

**Response (Success - 201):**
```json
{
  "success": true,
  "data": {
    "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
    "dataZgloszenia": "2024-01-01T12:00:00.000Z",
    "userId": "user_abc123",
    "organizationId": "org_xyz789",
    "status": "Nowe zgłoszenie",
    "userDescription": "Aplikacja zawiesza się przy logowaniu",
    "userScreenshotPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/screenshot_1704067200000_error.png",
    "userScreenshotMetadata": {
      "originalName": "error.png",
      "size": 245760,
      "mimeType": "image/png",
      "uploadedAt": "2024-01-01T10:30:00.000Z"
    },
    "userAttachmentPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/attachment_1704067201000_log.txt",
    "userAttachmentMetadata": {
      "originalName": "log.txt",
      "size": 15360,
      "mimeType": "text/plain",
      "uploadedAt": "2024-01-01T10:30:00.000Z"
    },
    "createdAt": "2024-01-01T12:00:00.000Z",
    "updatedAt": "2024-01-01T12:00:00.000Z"
  }
}
```

**Uwagi:**
- Backend automatycznie generuje ścieżki plików i przesyła je do MinIO
- Frontend wysyła tylko opis i pliki - ścieżki są tworzone przez backend
- Pliki są walidowane pod kątem rozmiaru i typu MIME
- Ścieżki mają format: `incidents/{incidentId}/{type}_{timestamp}_{filename}`

### Pobieranie własnych incydentów

#### `GET /api/incidents/my`

**Opis:** Pobiera listę własnych incydentów pracownika z paginacją i sortowaniem.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>
```

**Query Parameters:**
- `page` (number, optional) - Numer strony (domyślnie: 1)
- `limit` (number, optional) - Liczba wyników na stronę (domyślnie: 20, max: 100)

**Przykład curl:**
```bash
curl "http://localhost:4567/api/incidents/my?page=1&limit=10" \
  -H "Cookie: better-auth.session_token=session_token_here"
```

**Response (Success):**
```json
{
  "success": true,
  "data": [
    {
      "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
      "dataZgloszenia": "2024-01-01T12:00:00.000Z",
      "userId": "user_abc123",
      "organizationId": "org_xyz789",
      "status": "Zgłoszony",
      "userDescription": "Aplikacja zawiesza się przy logowaniu",
      "userScreenshotPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/screenshots/1704067200000_login_error.png",
      "userScreenshotMetadata": {
        "bucket": "bastiondesk-bucket",
        "filename": "login_error.png",
        "mimeType": "image/png",
        "size": 189440,
        "originalName": "login_error.png",
        "uploadedAt": "2024-01-01T10:30:00.000Z"
      },
      "userAttachmentPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/attachments/1704067201000_system_logs.txt",
      "userAttachmentMetadata": {
        "bucket": "bastiondesk-bucket",
        "filename": "system_logs.txt",
        "mimeType": "text/plain",
        "size": 25600,
        "originalName": "system_logs.txt",
        "uploadedAt": "2024-01-01T10:30:01.000Z"
      },
      "analystId": null,
      "analystNote": null,
      "czyRozwiazany": false,
      "dataRozwiazania": null,
      "analystReportPath": null,
      "analystReportMetadata": null,
      "analystReportData": null,
      "analystStatementPath": null,
      "analystStatementMetadata": null,
      "analystStatementData": null,
      "llmCategory": null,
      "createdAt": "2024-01-01T12:00:00.000Z",
      "updatedAt": "2024-01-01T12:00:00.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 10,
    "total": 5,
    "totalPages": 1
  }
}
```

### Szczegóły incydentu

#### `GET /api/incidents/:id`

**Opis:** Pobiera szczegółowe informacje o incydencie. Pracownicy widzą tylko własne incydenty.

Odczyt szczegółów przez analityka lub administratora zwraca również `indicators`.
Lista zawiera `kind`, znormalizowane `value` i `fields` wskazujące pola
źródłowe w opisie zgłoszenia lub metadanych załącznika. Dotyczy to także tras
`/api/analyst/incidents/:id` i `/api/admin/incidents/:id`.

`ipReputation` informuje, czy organizacja ma klucz do AbuseIPDB. Analityk lub
administrator może wysłać `POST /api/analyst/incidents/:id/ip-reputation` z
`{"address":"…"}` i tokenem CSRF. Adres musi być wskaźnikiem tego zgłoszenia.
Odpowiedź zawiera `status` o wartości `ready`, `not_public`, `not_configured`,
`rate_limited` lub `unavailable`. `ready` zawiera dostawcę, adres, ocenę
dostawcy, liczbę zgłoszeń oraz czas pobrania i wygaśnięcia wyniku.

`urlhaus` informuje, czy backend ma skonfigurowaną ścieżkę do klucza URLhaus.
Analityk i administrator mogą wysłać `POST /api/analyst/incidents/:id/urlhaus`
z `{"url":"…"}` i tokenem CSRF. Wartość musi odpowiadać wskaźnikowi `url`
z tego zgłoszenia. Odpowiedź zwraca `data.provider` o wartości `urlhaus`
oraz `data.status` o wartości `matched`, `not_found`, `not_configured`,
`rate_limited` lub `unavailable`. `matched` i `not_found` zawierają czasy
`fetchedAt` i `expiresAt` wykazu. `not_found` oznacza brak adresu w pobranym
wykazie. Audyt zapisuje wynik operacji bez adresu i klucza.

`lookupProviders` zawiera identyfikatory źródeł aktywnych dla organizacji.
Analityk i administrator mogą wysłać `POST /api/analyst/incidents/:id/ioc-enrichment`
z tokenem CSRF oraz `{"provider":"virustotal","kind":"sha256","value":"…"}`.
`provider` przyjmuje `otx`, `hybrid_analysis` lub `virustotal`. Backend sprawdza
zgodność `kind` i `value` z IOC zgłoszenia. Hybrid Analysis i VirusTotal obsługują
tylko `sha256`. OTX sprawdza IPv4, IPv6, domeny i hashe.
`data.status` może mieć wartość `ready`, `not_found`, `not_configured`,
`not_public`, `unsupported`, `unavailable` lub `rate_limited`. `ready` zawiera
`summary` typu `pulses`, `sandbox` lub `engines`. `ready` i `not_found` zwracają
`fetchedAt` i `expiresAt`. Każdy wynik zawiera identyfikator `provider`.

Nowe zgłoszenia automatycznie zlecają sprawdzenia w aktywnych źródłach.
`enrichmentChecks` w szczegółach dla analityka i administratora zwraca
`provider`, `kind`, `value`, `result` i `retryAt`. `result: null` oznacza
sprawdzenie oczekujące lub w trakcie. Endpointy ręczne zwracają `pending`,
gdy zlecą pracę w tle, lub poprzedni wynik z `retryAt`, jeśli ponowienie
musi poczekać. Po błędzie minimalny odstęp wynosi 60 sekund. Po udanym
sprawdzeniu hasha, również z wynikiem `not_found`, ten sam hash można
sprawdzić u tego samego dostawcy po 24 godzinach w obrębie organizacji.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>
```

**Path Parameters:**
- `id` (string, wymagane) - UUID incydentu

**Przykład curl:**
```bash
curl http://localhost:4567/api/incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d \
  -H "Cookie: better-auth.session_token=session_token_here"
```

**Response (Success):**
```json
{
  "success": true,
  "data": {
    "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
    "dataZgloszenia": "2024-01-01T12:00:00.000Z",
    "userId": "user_abc123",
    "organizationId": "org_xyz789",
    "status": "Raport w trakcie",
    "userDescription": "Aplikacja zawiesza się przy logowaniu",
    "userScreenshotPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/screenshots/1704067200000_error_screenshot.png",
    "userScreenshotMetadata": {
      "bucket": "bastiondesk-bucket",
      "filename": "error_screenshot.png",
      "mimeType": "image/png",
      "size": 245760,
      "originalName": "error.png",
      "uploadedAt": "2024-01-01T10:30:00.000Z"
    },
    "userAttachmentPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/attachments/1704067201000_error_logs.txt",
    "userAttachmentMetadata": {
      "bucket": "bastiondesk-bucket",
      "filename": "error_logs.txt",
      "mimeType": "text/plain",
      "size": 15360,
      "originalName": "logs.txt",
      "uploadedAt": "2024-01-01T10:30:01.000Z"
    },
    "analystId": "user_analyst456",
    "analystNote": "Sprawdzam logi systemowe...",
    "czyRozwiazany": false,
    "dataRozwiazania": null,
    "analystReportPath": null,
    "analystReportMetadata": null,
    "analystReportData": null,
    "analystStatementPath": null,
    "analystStatementMetadata": null,
    "analystStatementData": null,
    "llmCategory": "Żółty",
    "createdAt": "2024-01-01T12:00:00.000Z",
    "updatedAt": "2024-01-01T13:30:00.000Z"
  }
}
```

**Uwagi dla pracowników:**
- Pracownicy mogą przeglądać swoje incydenty i ich status
- Raporty i sprawozdania są dostępne w szczegółach incydentu jako metadane plików
- Pracownicy mogą [pobierać pliki](#pobieranie-plików) z własnych incydentów.

## Incidents API - Analitycy

Wszystkie endpointy dla analityków wymagają autoryzacji z rolą `analityk` lub wyższą. Dostęp do wszystkich incydentów w ramach swojej organizacji.

### Incydenty przypisane

#### `GET /api/analyst/incidents/assigned`

**Opis:** Pobiera incydenty przypisane do aktualnego analityka.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>
```

**Query Parameters:**
- `page` (number, optional) - Numer strony (domyślnie: 1)
- `limit` (number, optional) - Liczba wyników na stronę (domyślnie: 20, max: 100)
- `status` (string, optional) - Filtrowanie po statusie
- `sortBy` (string, optional) - Pole sortowania (`createdAt`, `updatedAt`, `status`, `dataZgloszenia`, `userId`, `analystId`) - domyślnie: `createdAt`
- `sortOrder` (string, optional) - Kierunek sortowania (`asc`, `desc`) - domyślnie: `desc`

Nieprawidłowe `sortBy` lub `sortOrder` zwraca `400 INVALID_SORT`.

**Przykład curl:**
```bash
curl "http://localhost:4567/api/analyst/incidents/assigned?page=1&limit=10&status=Raport w trakcie" \
  -H "Cookie: better-auth.session_token=session_token_here"
```

**Response (Success):**
```json
{
  "success": true,
  "data": [
    {
      "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
      "dataZgloszenia": "2024-01-01T12:00:00.000Z",
      "userId": "user_employee123",
      "organizationId": "org_xyz789",
      "status": "Raport w trakcie",
      "userDescription": "Aplikacja zawiesza się przy logowaniu",
      "userScreenshotPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/screenshots/1704067200000_login_error.png",
      "userScreenshotMetadata": {
        "bucket": "bastiondesk-bucket",
        "filename": "login_error.png",
        "mimeType": "image/png",
        "size": 189440,
        "originalName": "login_error.png",
        "uploadedAt": "2024-01-01T10:30:00.000Z"
      },
      "userAttachmentPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/attachments/1704067201000_debug_logs.txt",
      "userAttachmentMetadata": {
        "bucket": "bastiondesk-bucket",
        "filename": "debug_logs.txt",
        "mimeType": "text/plain",
        "size": 32768,
        "originalName": "debug_logs.txt",
        "uploadedAt": "2024-01-01T10:30:01.000Z"
      },
      "analystId": "user_analyst456",
      "analystNote": "Sprawdzam logi systemowe. Wydaje się, że problem jest związany z konfiguracją bazy danych. Przygotowuję szczegółową analizę.",
      "czyRozwiazany": false,
      "dataRozwiazania": null,
      "analystReportPath": null,
      "analystReportMetadata": null,
      "analystReportData": null,
      "analystStatementPath": null,
      "analystStatementMetadata": null,
      "analystStatementData": null,
      "llmCategory": "Żółty",
      "createdAt": "2024-01-01T12:00:00.000Z",
      "updatedAt": "2024-01-01T13:30:00.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 10,
    "total": 3,
    "totalPages": 1
  }
}
```

### Incydenty nieprzypisane

#### `GET /api/analyst/incidents/unassigned`

**Opis:** Pobiera nieprzypisane incydenty w organizacji analityka.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>
```

**Query Parameters:** takie same jak dla endpointu `/assigned`, włącznie z allowlistą pól `sortBy` i kierunków `sortOrder`.

**Przykład curl:**
```bash
curl "http://localhost:4567/api/analyst/incidents/unassigned?page=1&limit=5" \
  -H "Cookie: better-auth.session_token=session_token_here"
```

**Response (Success):**
```json
{
  "success": true,
  "data": [
    {
      "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
      "dataZgloszenia": "2024-01-01T12:00:00.000Z",
      "userId": "user_employee123",
      "organizationId": "org_xyz789",
      "status": "Zgłoszony",
      "userDescription": "Problem z synchronizacją danych - aplikacja nie aktualizuje rekordów w czasie rzeczywistym",
      "userScreenshotPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/screenshots/1704067200000_sync_issue.png",
      "userScreenshotMetadata": {
        "bucket": "bastiondesk-bucket",
        "filename": "sync_issue.png",
        "mimeType": "image/png",
        "size": 156000,
        "originalName": "sync_issue.png",
        "uploadedAt": "2024-01-01T10:30:00.000Z"
      },
      "userAttachmentPath": null,
      "userAttachmentMetadata": null,
      "analystId": null,
      "analystNote": null,
      "czyRozwiazany": false,
      "dataRozwiazania": null,
      "analystReportPath": null,
      "analystReportMetadata": null,
      "analystReportData": null,
      "analystStatementPath": null,
      "analystStatementMetadata": null,
      "analystStatementData": null,
      "llmCategory": null,
      "createdAt": "2024-01-01T12:00:00.000Z",
      "updatedAt": "2024-01-01T12:00:00.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 5,
    "total": 2,
    "totalPages": 1
  }
}
```

### Przypisanie incydentu

#### `POST /api/analyst/incidents/:id/assign`

**Opis:** Przypisuje nieprzypisane zgłoszenie do bieżącego analityka i zmienia status na "Raport w trakcie".

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>; bd_csrf=<csrf_token>
Origin: http://localhost:4567
X-CSRF-Token: <csrf_token>
```

**Path Parameters:**
- `id` (string, wymagane) - UUID incydentu

**Przykład curl:**
```bash
curl -b cookies.txt -X POST http://localhost:4567/api/analyst/incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/assign \
  -H "Origin: http://localhost:4567" \
  -H "X-CSRF-Token: $csrf_token"
```

**Response (Success - 200):**
```json
{
  "success": true,
  "message": "Zgłoszenie zostało przypisane do Ciebie",
  "data": {
    "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
    "analystId": "user_analyst456",
    "status": "Raport w trakcie"
  }
}
```

### Oddanie incydentu do puli

#### `POST /api/analyst/incidents/:id/unassign`

**Opis:** Oddaje przypisane zgłoszenie z powrotem do puli nieprzypisanych incydentów. Mogą to zrobić zarówno analityk (tylko własne incydenty) jak i administrator (wszystkie incydenty).

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>; bd_csrf=<csrf_token>
Origin: http://localhost:4567
X-CSRF-Token: <csrf_token>
```

**Path Parameters:**
- `id` (string, wymagane) - UUID incydentu

**Przykład curl:**
```bash
curl -b cookies.txt -X POST http://localhost:4567/api/analyst/incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/unassign \
  -H "Origin: http://localhost:4567" \
  -H "X-CSRF-Token: $csrf_token"
```

**Response (Success - 200):**
```json
{
  "success": true,
  "message": "Zgłoszenie zostało oddane do puli",
  "data": {
    "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
    "analystId": null,
    "status": "Zgłoszony"
  }
}
```

### Zmiana statusu

#### `PUT /api/analyst/incidents/:id/status`

**Opis:** Zmienia status zgłoszenia zgodnie z dozwolonymi przejściami.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>; bd_csrf=<csrf_token>
Origin: http://localhost:4567
X-CSRF-Token: <csrf_token>
Content-Type: application/json
```

**Path Parameters:**
- `id` (string, wymagane) - UUID incydentu

**Request Body:**
```json
{
  "status": "Raport złożony"
}
```

**Dozwolone przejścia statusów:**
- `Zgłoszony` → `Raport w trakcie`, `Odrzucone`
- `Raport w trakcie` → `Raport złożony`
- `Raport złożony` → `Sprawozdanie w trakcie`
- `Sprawozdanie w trakcie` → `Sprawozdanie złożone`

**Przykład curl:**
```bash
curl -b cookies.txt -X PUT http://localhost:4567/api/analyst/incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/status \
  -H "Origin: http://localhost:4567" \
  -H "X-CSRF-Token: $csrf_token" \
  -H "Content-Type: application/json" \
  -d '{"status": "Raport złożony"}'
```

**Response (Success - 200):**
```json
{
  "success": true,
  "message": "Status zgłoszenia został zaktualizowany",
  "data": {
    "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
    "oldStatus": "Raport w trakcie",
    "newStatus": "Raport złożony"
  }
}
```

### Zapisywanie notatek

#### `PUT /api/analyst/incidents/:id/notes`

**Opis:** Dodaje lub aktualizuje notatki analityka dotyczące zgłoszenia.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>; bd_csrf=<csrf_token>
Origin: http://localhost:4567
X-CSRF-Token: <csrf_token>
Content-Type: application/json
```

**Path Parameters:**
- `id` (string, wymagane) - UUID incydentu

**Request Body:**
```json
{
  "notes": "Sprawdziłem logi systemowe. Problem wydaje się być związany z konfiguracją bazy danych..."
}
```

**Przykład curl:**
```bash
curl -b cookies.txt -X PUT http://localhost:4567/api/analyst/incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/notes \
  -H "Origin: http://localhost:4567" \
  -H "X-CSRF-Token: $csrf_token" \
  -H "Content-Type: application/json" \
  -d '{"notes": "Sprawdziłem logi systemowe..."}'
```

**Response (Success - 200):**
```json
{
  "success": true,
  "message": "Notatki zostały zaktualizowane",
  "data": {
    "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
    "analystNote": "Sprawdziłem logi systemowe..."
  }
}
```

### Oznaczenie jako rozwiązane

#### `PUT /api/analyst/incidents/:id/resolve`

**Opis:** Oznacza zgłoszenie jako rozwiązane i ustawia datę rozwiązania. Rozwiązanie incydentu jest niezależne od statusu i może być wykonane w dowolnym momencie.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>; bd_csrf=<csrf_token>
Origin: http://localhost:4567
X-CSRF-Token: <csrf_token>
```

**Path Parameters:**
- `id` (string, wymagane) - UUID incydentu

**Przykład curl:**
```bash
curl -b cookies.txt -X PUT http://localhost:4567/api/analyst/incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/resolve \
  -H "Origin: http://localhost:4567" \
  -H "X-CSRF-Token: $csrf_token"
```

**Response (Success - 200):**
```json
{
  "success": true,
  "message": "Zgłoszenie zostało oznaczone jako rozwiązane",
  "data": {
    "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
    "czyRozwiazany": true,
    "dataRozwiazania": "2024-01-01T14:30:00.000Z"
  }
}
```

**Uwagi:**
- Rozwiązanie incydentu jest niezależne od raportu i sprawozdania
- Można oznaczyć jako rozwiązane w dowolnym statusie
- Po oznaczeniu jako rozwiązane, incydent nie może być ponownie otwarty

### Szczegóły incydentu

#### `GET /api/analyst/incidents/:id`

**Opis:** Pobiera szczegółowe informacje o dowolnym incydencie w organizacji analityka.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>
```

**Path Parameters:**
- `id` (string, wymagane) - UUID incydentu

**Przykład curl:**
```bash
curl http://localhost:4567/api/analyst/incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d \
  -H "Cookie: better-auth.session_token=session_token_here"
```

**Response (Success):**
```json
{
  "success": true,
  "data": {
    "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
    "dataZgloszenia": "2024-01-01T12:00:00.000Z",
    "userId": "user_employee123",
    "organizationId": "org_xyz789",
    "status": "Raport złożony",
    "userDescription": "Problem z synchronizacją danych - aplikacja nie aktualizuje rekordów w czasie rzeczywistym",
    "userScreenshotPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/screenshots/1704067200000/sync_issue.png",
    "userScreenshotMetadata": {
      "bucket": "bastiondesk-bucket",
      "filename": "sync_issue.png",
      "mimeType": "image/png",
      "size": 203400,
      "originalName": "sync_issue.png",
      "uploadedAt": "2024-01-01T10:30:00.000Z"
    },
    "userAttachmentPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/attachments/1704067201000/debug_logs.txt",
    "userAttachmentMetadata": {
      "bucket": "bastiondesk-bucket",
      "filename": "debug_logs.txt",
      "mimeType": "text/plain",
      "size": 32768,
      "originalName": "debug_logs.txt",
      "uploadedAt": "2024-01-01T10:30:01.000Z"
    },
    "analystId": "user_analyst456",
    "analystNote": "Problem rozwiązany poprzez restart serwera bazy danych. Przyczyną była utrata połączenia z bazą danych cache. Zaimplementowano automatyczne odzyskiwanie połączenia.",
    "czyRozwiazany": false,
    "analystReportPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/reports/analysis.pdf",
    "analystReportMetadata": {
      "bucket": "bastiondesk-bucket",
      "filename": "analysis_report.pdf",
      "mimeType": "application/pdf",
      "size": 245760,
      "originalName": "analysis.pdf",
      "uploadedAt": "2024-01-01T14:00:00.000Z"
    },
    "userName": "Jan Kowalski",
    "analystName": "Anna Nowak"
  }
}
```

### Wgrywanie raportu

#### `POST /api/analyst/incidents/:id/reports`

**Opis:** Przesyła raport analityka dotyczący zgłoszenia i zmienia status na "Raport złożony".

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>; bd_csrf=<csrf_token>
Origin: http://localhost:4567
X-CSRF-Token: <csrf_token>
Content-Type: application/json
```

**Path Parameters:**
- `id` (string, wymagane) - UUID incydentu

**Request Body:**
```json
{
  "reportData": {
    "filename": "analysis_report.pdf",
    "data": "base64_encoded_pdf_data",
    "mimeType": "application/pdf"
  }
}
```

**Przykład curl:**
```bash
curl -b cookies.txt -X POST http://localhost:4567/api/analyst/incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/reports \
  -H "Origin: http://localhost:4567" \
  -H "X-CSRF-Token: $csrf_token" \
  -H "Content-Type: application/json" \
  -d '{
    "reportData": {
      "filename": "analysis_report.pdf",
      "data": "base64_encoded_pdf_data_here",
      "mimeType": "application/pdf"
    }
  }'
```

**Response (Success - 200):**
```json
{
  "success": true,
  "message": "Raport został przesłany",
  "data": {
    "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
    "analystReportPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/reports/analysis.pdf",
    "analystReportMetadata": {
      "bucket": "bastiondesk-bucket",
      "filename": "analysis_report.pdf",
      "mimeType": "application/pdf",
      "size": 245760,
      "originalName": "analysis.pdf",
      "uploadedAt": "2024-01-01T14:00:00.000Z"
    },
    "analystReportData": "2024-01-01T14:00:00.000Z",
    "status": "Raport złożony"
  }
}
```

### Wgrywanie sprawozdania

#### `POST /api/analyst/incidents/:id/statements`

**Opis:** Przesyła sprawozdanie analityka dotyczące zgłoszenia i zmienia status na "Sprawozdanie złożone".

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>; bd_csrf=<csrf_token>
Origin: http://localhost:4567
X-CSRF-Token: <csrf_token>
Content-Type: application/json
```

**Path Parameters:**
- `id` (string, wymagane) - UUID incydentu

**Request Body:**
```json
{
  "statementData": {
    "filename": "final_statement.docx",
    "data": "base64_encoded_docx_data",
    "mimeType": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  }
}
```

**Przykład curl:**
```bash
curl -b cookies.txt -X POST http://localhost:4567/api/analyst/incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/statements \
  -H "Origin: http://localhost:4567" \
  -H "X-CSRF-Token: $csrf_token" \
  -H "Content-Type: application/json" \
  -d '{
    "statementData": {
      "filename": "final_statement.docx",
      "data": "base64_encoded_docx_data_here",
      "mimeType": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    }
  }'
```

**Response (Success - 200):**
```json
{
  "success": true,
  "message": "Sprawozdanie zostało przesłane",
  "data": {
    "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
    "analystStatementPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/statements/final_statement.docx",
    "analystStatementMetadata": {
      "bucket": "bastiondesk-bucket",
      "filename": "final_statement.docx",
      "mimeType": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "size": 189440,
      "originalName": "final_statement.docx",
      "uploadedAt": "2024-01-01T15:00:00.000Z"
    },
    "analystStatementData": "2024-01-01T15:00:00.000Z",
    "status": "Sprawozdanie złożone"
  }
}
```



## Incidents API - Administratorzy

Wszystkie endpointy dla administratorów wymagają autoryzacji z rolą `admin`. Administratorzy mają pełny dostęp do wszystkich incydentów w ramach swojej organizacji.

### Wszystkie incydenty

<a id="query-admin-incidents"></a>

#### `QUERY /api/admin/incidents`

**Opis:** Pobiera incydenty organizacji przy użyciu bezpiecznej i idempotentnej metody HTTP
`QUERY` zdefiniowanej przez RFC 10008. Złożone filtry, paginacja i sortowanie są przekazywane
w JSON body zamiast w URL.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>
Content-Type: application/json
Accept: application/json
```

**JSON body:**

- `pagination.page`: numer strony, domyślnie `1`;
- `pagination.limit`: liczba wyników, domyślnie `20`, maksymalnie `100`;
- `filters.statuses`: maksymalnie 6 statusów;
- `filters.search`: wyszukiwanie po ID, nazwie lub emailu użytkownika, maksymalnie 200 znaków;
- `filters.analystIds`: maksymalnie 50 identyfikatorów analityków;
- `filters.assignment`: `all`, `assigned` albo `unassigned`;
- `filters.resolved`: stan rozwiązania;
- `filters.createdAt`: zakres zawierający `from`, `to` albo oba pola, maksymalnie 366 dni;
- `filters.categories`: maksymalnie 3 kategorie LLM;
- `sort`: od 1 do 3 kryteriów z kierunkiem `asc` albo `desc`.

**Przykład curl:**
```bash
curl -X QUERY http://localhost:4567/api/admin/incidents \
  -H "Cookie: better-auth.session_token=session_token_here" \
  -H "Content-Type: application/json" \
  --data '{
    "pagination": { "page": 1, "limit": 10 },
    "filters": {
      "statuses": ["Zgłoszony", "Raport w trakcie"],
      "assignment": "unassigned",
      "createdAt": {
        "from": "2026-07-01T00:00:00Z",
        "to": "2026-08-01T00:00:00Z"
      }
    },
    "sort": [{ "field": "createdAt", "direction": "desc" }]
  }'
```

Odpowiedź zawiera `Accept-Query: application/json` oraz `Cache-Control: private, no-store`.

#### Przejściowy `GET /api/admin/incidents`

Dotychczasowy kontrakt `GET` pozostaje dostępny do 14 lutego 2027 i jest adapterem do tej samej
walidacji oraz logiki zapytań. Odpowiedź zawiera nagłówki `Deprecation`, `Sunset`, `Link` i
`Accept-Query`. Nowe integracje muszą używać `QUERY`.

Obsługiwane parametry przejściowe: `page`, `limit`, `status`, `userQuery`, `analystId`, `sortBy`
i `sortOrder`.

**Response (Success):**
```json
{
  "success": true,
  "data": [
    {
      "id": "0192d1f8-5c8e-7b1a-8f2d-4e5f6a7b8c9d",
      "dataZgloszenia": "2024-01-01T11:30:00.000Z",
      "userId": "user_employee456",
      "organizationId": "org_xyz789",
      "status": "Raport w trakcie",
      "userDescription": "Aplikacja zawiesza się przy logowaniu",
      "userScreenshotPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-4e5f6a7b8c9d/screenshots/1704064200000/login_error.png",
      "userScreenshotMetadata": {
        "bucket": "bastiondesk-bucket",
        "filename": "login_error.png",
        "mimeType": "image/png",
        "size": 245760,
        "originalName": "login_error.png",
        "uploadedAt": "2024-01-01T09:30:00.000Z"
      },
      "analystId": "user_analyst789",
      "analystNote": "Sprawdzam logi autoryzacji. Problem może być związany z konfiguracją LDAP.",
      "czyRozwiazany": false,
      "userName": "Anna Nowak",
      "analystName": "Piotr Wiśniewski",
      "createdAt": "2024-01-01T11:30:00.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 10,
    "total": 50,
    "totalPages": 5
  }
}
```

### Szczegóły incydentu (admin)

#### `GET /api/admin/incidents/:id`

**Opis:** Pobiera szczegółowe informacje o dowolnym incydencie w organizacji administratora.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>
```

**Path Parameters:**
- `id` (string, wymagane) - UUID incydentu

**Przykład curl:**
```bash
curl http://localhost:4567/api/admin/incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d \
  -H "Cookie: better-auth.session_token=session_token_here"
```

**Response (Success):**
```json
{
  "success": true,
  "data": {
    "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
    "dataZgloszenia": "2024-01-01T12:00:00.000Z",
    "userId": "user_employee123",
    "organizationId": "org_xyz789",
    "status": "Raport złożony",
    "userDescription": "Problem z aplikacją",
    "userScreenshotPath": null,
    "userScreenshotMetadata": null,
    "userAttachmentPath": null,
    "userAttachmentMetadata": null,
    "analystId": "user_analyst456",
    "analystNote": "Problem rozwiązany poprzez restart serwera",
    "czyRozwiazany": true,
    "dataRozwiazania": "2024-01-01T14:30:00.000Z",
    "analystReportPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/reports/analysis.pdf",
    "analystReportMetadata": {
      "path": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/reports/analysis.pdf",
      "bucket": "bastiondesk-bucket",
      "filename": "analysis.pdf",
      "mimeType": "application/pdf",
      "size": 245760
    },
    "userName": "Jan Kowalski",
    "analystName": "Anna Nowak"
  }
}
```

### Statystyki incydentów

#### `GET /api/admin/analytics/stats`

**Opis:** Pobiera podstawowe statystyki incydentów dla organizacji administratora.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>
```

**Przykład curl:**
```bash
curl http://localhost:4567/api/admin/analytics/stats \
  -H "Cookie: better-auth.session_token=session_token_here"
```

**Response (Success):**
```json
{
  "success": true,
  "data": {
    "totalIncidents": 150,
    "resolvedIncidents": 120,
    "resolvedPercentage": 80,
    "avgResolutionTime": {
      "days": 2,
      "hours": 4,
      "minutes": 30,
      "seconds": 15,
      "totalSeconds": 183015
    },
    "statusBreakdown": [
      { "status": "Zgłoszony", "count": 5 },
      { "status": "Raport w trakcie", "count": 10 },
      { "status": "Raport złożony", "count": 15 },
      { "status": "Sprawozdanie w trakcie", "count": 20 },
      { "status": "Sprawozdanie złożone", "count": 85 },
      { "status": "Odrzucone", "count": 15 }
    ],
    "categoryBreakdown": [
      { "category": "Zielony", "count": 50 },
      { "category": "Żółty", "count": 70 },
      { "category": "Czerwony", "count": 30 }
    ]
  }
}
```

### Szczegółowe metryki

<a id="query-admin-analytics-metrics"></a>

#### `QUERY /api/admin/analytics/metrics`

**Opis:** Pobiera szczegółowe metryki czasowe i rankingi dla organizacji administratora. Metoda
`QUERY` pozwala przekazać złożony zakres, grupowanie, zestaw metryk i filtry w JSON body.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>
Content-Type: application/json
Accept: application/json
```

**JSON body:**

- `range`: dokładnie `{ "lastDays": 1..365 }` albo `{ "from": ISO-8601, "to": ISO-8601 }`;
- `timezone`: poprawna strefa IANA, domyślnie `Europe/Warsaw`;
- `groupBy`: `day`, `week` albo `month`;
- `filters.statuses`, `filters.categories`, `filters.analystIds`: opcjonalne tablice filtrów;
- `metrics`: od 1 do 5 wartości spośród `incidentsCreated`, `incidentsResolved`,
  `averageResolutionTime`, `topUsers` i `topAnalysts`.

**Przykład curl:**
```bash
curl -X QUERY http://localhost:4567/api/admin/analytics/metrics \
  -H "Cookie: better-auth.session_token=session_token_here" \
  -H "Content-Type: application/json" \
  --data '{
    "range": { "lastDays": 30 },
    "timezone": "Europe/Warsaw",
    "groupBy": "day",
    "filters": { "categories": ["Czerwony", "Żółty"] },
    "metrics": [
      "incidentsCreated",
      "incidentsResolved",
      "averageResolutionTime",
      "topUsers",
      "topAnalysts"
    ]
  }'
```

Odpowiedź zawiera `Accept-Query: application/json` oraz `Cache-Control: private, no-store`.

#### Przejściowy `GET /api/admin/analytics/metrics`

Dotychczasowy parametr `period` pozostaje obsługiwany do 14 lutego 2027. `GET` jest adapterem do
nowej logiki, a jego odpowiedź zawiera nagłówki `Deprecation`, `Sunset`, `Link` i `Accept-Query`.

**Response (Success):**
```json
{
  "success": true,
  "data": {
    "period": {
      "days": 30,
      "startDate": "2024-11-10T00:00:00.000Z",
      "endDate": "2024-12-10T00:00:00.000Z",
      "timezone": "Europe/Warsaw",
      "groupBy": "day"
    },
    "timeSeries": {
      "incidentsCreated": [
        { "date": "2024-11-10", "count": 5 },
        { "date": "2024-11-11", "count": 8 }
      ],
      "incidentsResolved": [
        { "date": "2024-11-12", "count": 3 },
        { "date": "2024-11-13", "count": 6 }
      ],
      "avgResolutionTimeHours": [
        { "date": "2024-11-12", "avg_time_hours": 24.5 },
        { "date": "2024-11-13", "avg_time_hours": 18.2 }
      ]
    },
    "topUsers": [
      { "userId": "user_123", "userName": "Jan Kowalski", "count": 15 },
      { "userId": "user_456", "userName": "Anna Nowak", "count": 12 }
    ],
    "topAnalysts": [
      { "analystId": "user_789", "analystName": "Piotr Wiśniewski", "resolved": 25 },
      { "analystId": "user_101", "analystName": "Maria Jankowska", "resolved": 22 }
    ]
  }
}
```

## Wazuh API

Każde żądanie wymaga sesji i parametru `organizationId` zgodnego z aktywną
organizacją. Administrator i analityk mogą odczytać stan źródła i alerty.
Zmiany konfiguracji oraz test połączenia wymagają roli administratora i CSRF.
Udane odpowiedzi mają status 200 i postać `{ "success": true, "data": … }`.
Odpowiedzi Core używają `Cache-Control: private, no-store`.

| Metoda i ścieżka | Dane żądania | Pole `data` w odpowiedzi |
| --- | --- | --- |
| `GET /api/wazuh/source` | Parametr organizacji | `source` z `enabled`, `revision` i `sourceId` albo `null`, a także `refreshSeconds`. Administrator dodatkowo otrzymuje `settings` z adresem `origin`, `username` i publicznym `ca`, jeśli źródło istnieje. |
| `POST /api/wazuh/source/check` | JSON konfiguracji z `revision` | `{ "verified": true }` po sprawdzeniu bez zapisu. |
| `PUT /api/wazuh/source` | JSON konfiguracji z `revision` | `enabled: true`, `revision` i `sourceId` po sprawdzeniu i zapisaniu źródła. |
| `PATCH /api/wazuh/source` | JSON z `revision` i `enabled` | Aktualne `enabled`, nowa `revision` i `sourceId`. Włączenie ponawia test połączenia. |
| `DELETE /api/wazuh/source` | Parametr `revision` | `null` po usunięciu lokalnej konfiguracji. |
| `GET /api/wazuh/alerts` | `revision` oraz opcjonalnie `level`, `from`, `to`, `cursor`, `view` | `alerts`, `cursor` i `nextCursor`. |
| `GET /api/wazuh/alerts/detail` | `revision`, `indexName`, `documentId` | Podsumowanie alertu oraz tablice `indicators` i `fileObservations`. |
| `GET /api/wazuh/alerts/json` | `revision`, `indexName`, `documentId` | `_index`, `_id` i pełny dokument `_source` z Wazuh. |

JSON konfiguracji zawiera `origin` jako adres HTTPS z opcjonalnym portem,
`username`, `password` oraz opcjonalny `ca` w PEM. Hasło jest obowiązkowe
przy dodaniu źródła lub zmianie adresu bądź użytkownika. Jeśli adres i użytkownik
pozostają te same, pominięcie `password` zachowuje zapisane hasło. Odpowiedzi
API nie zawierają hasła.

Do sprawdzenia, zapisu, zmiany stanu i usunięcia przekaż `revision` otrzymaną
z `GET /api/wazuh/source`. Gdy źródło jeszcze nie istnieje, `POST` i `PUT`
wymagają `"revision": null`. Zmiana konfiguracji od czasu jej odczytu skutkuje
`409 WAZUH_STALE`. Pobierz wtedy bieżący stan przed ponowieniem operacji.
Wyszukiwanie, otwarcie i zamknięcie PIT podczas weryfikacji korzystają
ze wspólnego limitu 10 sekund. Po jego przekroczeniu backend zwraca `504`
i nie rozpoczyna zapisu konfiguracji.

Lista zwraca do 50 podsumowań z polami `indexName`, `documentId`, `agentId`,
`agentName` (może być `null`), `timestamp`, `ruleId`, `ruleLevel` i
`description`. Bez dat lista obejmuje ostatnie 24 godziny. Przy własnym
zakresie przekaż oba znaczniki w ISO 8601 UTC. Brak `level` obejmuje wszystkie
poziomy, a liczba całkowita w zakresie 0–16 oznacza dokładne dopasowanie.
Przekaż `nextCursor` jako `cursor` wraz z tymi samymi filtrami, sesją
i rewizją źródła. Wartość `null` w `nextCursor` oznacza koniec wyników.
Klient może podać `view` jako UUID używany przez pojedynczy widok listy.
Przekazuj tę samą wartość podczas odświeżania, zmiany filtrów i stronicowania.
Odczyt bez kursora zastępuje poprzedni kontekst PIT dla widoku i unieważnia
jego kursory. Bez `view` kontekst jest przypisany do zestawu filtrów w ramach
sesji, organizacji i rewizji źródła.

`indicators` wskazuje pola dokumentu, w których wystąpił dany wskaźnik.
`fileObservations` opisuje wyniki obecne w dokumencie. Wpis YARA zawiera regułę
dopasowania. Wpis VirusTotal rozróżnia dopasowanie, brak dopasowań, brak raportu
i błąd. Gdy Wazuh podaje identyfikator zdarzenia źródłowego, odpowiedź zawiera
go jako `sourceAlertId`.

| HTTP | Kody błędów Wazuh |
| --- | --- |
| 400 | `WAZUH_INVALID_ADDRESS`, `WAZUH_PASSWORD_REQUIRED` |
| 404 | `WAZUH_NOT_FOUND` dla niedostępnego dokumentu |
| 409 | `WAZUH_DISABLED`, `WAZUH_STALE` dla zmienionej konfiguracji lub nieaktualnego kursora |
| 502 | `WAZUH_NETWORK`, `WAZUH_TLS`, `WAZUH_AUTHENTICATION`, `WAZUH_PERMISSION`, `WAZUH_UNAVAILABLE` |
| 503 | `WAZUH_NOT_CONFIGURED` |
| 504 | `WAZUH_TIMEOUT` |

[Konfiguracja wdrożenia i diagnostyka](../integrations/wazuh-discovery.md#wdrożenie-etapu-6).

## Przesyłanie plików do MinIO

System umożliwia bezpieczne przesyłanie plików do MinIO (S3-compatible storage) z pełną walidacją i kontrolą dostępu. Wszystkie pliki są automatycznie organizowane w odpowiedniej strukturze katalogów.

### Architektura przechowywania plików

**Ścieżki w MinIO:**
```
incidents/{incidentId}/
├── screenshots/{timestamp}_{filename}    # Screenshoty pracowników
├── attachments/{timestamp}_{filename}    # Załączniki pracowników
├── reports/{filename}                    # Raporty analityków
└── statements/{filename}                 # Sprawozdania analityków
```

**Kontrola dostępu:**
- **Pracownicy**: Mogą przesyłać tylko własne pliki do swoich incydentów
- **Analitycy**: Mogą przesyłać raporty/sprawozdania tylko do przypisanych incydentów
- **Administratorzy**: Pełny dostęp do wszystkich plików w organizacji

### Tworzenie incydentu z plikami (Pracownicy)

#### `POST /api/incidents`

**Opis:** Tworzy nowe zgłoszenie incydentu. **Frontend wysyła tylko opis i pliki - backend automatycznie generuje ścieżki i metadane.**

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>; bd_csrf=<csrf_token>
Origin: http://localhost:4567
X-CSRF-Token: <csrf_token>
Content-Type: multipart/form-data (ustawia się automatycznie)
```

**Request Body (multipart/form-data):**
```
userDescription: "Opis problemu..."                    # wymagane
screenshot: File (opcjonalny)                         # max 10MB, PNG/JPEG/JPG/WebP
attachment: File (opcjonalny)                         # max 50MB, obrazki/PDF/ZIP/TXT/CSV
```

**Jak to działa dla frontend developera:**

1. **Zbierz dane od użytkownika:**
   ```javascript
   const description = "Aplikacja zawiesza się przy logowaniu";
   const screenshotFile = inputScreenshot.files[0];  // File object z <input type="file">
   const attachmentFile = inputAttachment.files[0];  // File object z <input type="file">
   ```

2. **Utwórz FormData i wyślij:**
   ```javascript
   const formData = new FormData();
   formData.append('userDescription', description);

   if (screenshotFile) {
       formData.append('screenshot', screenshotFile);
   }
   if (attachmentFile) {
       formData.append('attachment', attachmentFile);
   }

   const csrfToken = await getCsrfToken();
   const response = await fetch('/api/incidents', {
       method: 'POST',
       credentials: 'include',
       headers: { 'X-CSRF-Token': csrfToken },
       body: formData
   });

   const result = await response.json();
   ```

3. **Backend automatycznie:**
   - Generuje unikalny `incidentId`
   - Przesyła pliki do MinIO
   - Tworzy ścieżki: `incidents/{incidentId}/screenshots/{timestamp}_{filename}`
   - Zapisuje metadane w bazie danych
   - Zwraca informacje o przesłanych plikach

**Limity plików:**
- **Screenshot**: 10MB (PNG, JPEG, JPG, WebP)
- **Attachment**: 50MB (obrazy + PDF, ZIP, TXT, CSV)

### Przesyłanie raportów (Analitycy)

#### `POST /api/analyst/incidents/:id/reports`

**Opis:** Przesyła raport analityka dotyczący zgłoszenia.

**Nagłówki:**
```
Cookie: better-auth.session_token=<session_token>; bd_csrf=<csrf_token>
Origin: http://localhost:4567
X-CSRF-Token: <csrf_token>
Content-Type: application/json
```

**Request Body:**
```json
{
  "reportData": {
    "filename": "analysis_report.pdf",
    "data": "base64_encoded_pdf_data_without_prefix",
    "mimeType": "application/pdf"
  }
}
```

**Przykład JavaScript:**
```javascript
// Konwertuj plik na base64
const fileToBase64 = (file) => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => {
            // Usuń prefix "data:mime;base64,"
            const base64 = reader.result.split(',')[1];
            resolve(base64);
        };
        reader.onerror = reject;
    });
};

const uploadReport = async (incidentId, file) => {
    const base64Data = await fileToBase64(file);
    const csrfToken = await getCsrfToken();

    const response = await fetch(`/api/analyst/incidents/${incidentId}/reports`, {
        method: 'POST',
        credentials: 'include',
        headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({
            reportData: {
                filename: file.name,
                data: base64Data,
                mimeType: file.type
            }
        })
    });

    return response.json();
};
```

### Przesyłanie sprawozdań (Analitycy)

#### `POST /api/analyst/incidents/:id/statements`

**Opis:** Przesyła sprawozdanie analityka dotyczące zgłoszenia.

**Format identyczny jak dla raportów:**
```json
{
  "statementData": {
    "filename": "final_statement.docx",
    "data": "base64_encoded_docx_data",
    "mimeType": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  }
}
```

**Limity plików:**
- **Report**: 50MB (PDF, DOC, DOCX)
- **Statement**: 50MB (PDF, DOC, DOCX)

### Walidacja i bezpieczeństwo

**Automatyczna walidacja:**
- Rozmiar plików (wg typu)
- Typ MIME (dozwolone formaty)
- Nazwa pliku (sanitization)
- Unikalne nazwy z timestamp
- Kontrola dostępu wg roli

**Bezpieczeństwo:**
- Wszystkie pliki prywatne (acl: 'private')
- Dostęp tylko przez API z kontrolą uprawnień
- Metadane przechowywane w bazie danych
- Automatyczne czyszczenie nieprawidłowych uploadów

### Odpowiedzi API

**Sukces (utworzono incydent z plikami):**
```json
{
  "success": true,
  "data": {
    "id": "0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d",
    "userDescription": "Aplikacja zawiesza się przy logowaniu",
    "status": "Nowe zgłoszenie",
    "dataZgloszenia": "2024-01-01T10:30:00.000Z",
    "organizationId": "org_abc123",

    // Ścieżki i metadane plików (generowane automatycznie przez backend)
    "userScreenshotPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/screenshot_1704067200000_error.png",
    "userScreenshotMetadata": {
      "originalName": "error.png",
      "size": 245760,
      "mimeType": "image/png",
      "uploadedAt": "2024-01-01T10:30:00.000Z"
    },
    "userAttachmentPath": "incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/attachment_1704067201000_log.txt",
    "userAttachmentMetadata": {
      "originalName": "log.txt",
      "size": 15360,
      "mimeType": "text/plain",
      "size": 15360
    }
  }
}
```

**Jak frontend może wykorzystać zwrócone dane:**

```javascript
const result = await response.json();

// Zapisz ID incydentu do późniejszego użycia
const incidentId = result.data.id;

// Ścieżki plików są już gotowe - backend je wygenerował
const screenshotPath = result.data.userScreenshotPath; // "incidents/uuid/screenshot_1704067200000_error.png"
const attachmentPath = result.data.userAttachmentPath;   // "incidents/uuid/attachment_1704067201000_log.txt"

// Metadane zawierają informacje o plikach
console.log('Screenshot:', result.data.userScreenshotMetadata.originalName, result.data.userScreenshotMetadata.size, 'bytes');
console.log('Attachment:', result.data.userAttachmentMetadata.mimeType);
```

**Błędy walidacji:**
```json
{
  "success": false,
  "error": {
    "code": "FILE_TOO_LARGE",
    "message": "Plik jest za duży. Maksymalny rozmiar: 10MB"
  }
}
```

## Pobieranie plików

System umożliwia pobieranie plików (screenshotów, załączników, raportów i sprawozdań) z odpowiednią kontrolą dostępu.

### Kontrola dostępu do plików

| Rola | Dostęp do plików |
|------|------------------|
| **Pracownik** | Pliki z własnych incydentów w aktywnej organizacji |
| **Analityk** | Pliki z incydentów w aktywnej organizacji, niezależnie od przypisania |
| **Administrator** | Pliki z incydentów w aktywnej organizacji |

Dostęp obejmuje wszystkie cztery typy plików dostępne w danym incydencie.

### Typy plików

- `screenshots` - Screenshoty przesłane przez pracowników
- `attachments` - Załączniki przesłane przez pracowników
- `reports` - Raporty przesłane przez analityków
- `statements` - Sprawozdania przesłane przez analityków

### Endpointy pobierania plików

| Role | Endpoint |
|------|----------|
| Pracownik, analityk, administrator | `GET /api/incidents/:id/files/:type/:filename` |
| Analityk, administrator | `GET /api/analyst/incidents/:id/files/:type/:filename` |
| Administrator | `GET /api/admin/incidents/:id/files/:type/:filename` |

W ścieżce wspólnej `filename` odpowiada `originalName` z metadanych pliku
lub `filename`, gdy metadane nie zawierają oryginalnej nazwy. Zakoduj nazwę
jako segment URL. Odpowiedź zawiera treść pliku i nagłówek `Content-Disposition`.

### Przykład użycia - pobieranie plików

Przykład pobiera pierwszy raport z incydentu dostępnego w bieżącej sesji.

```javascript
const incidentUrl = `/api/incidents/${incidentId}`;
const response = await fetch(incidentUrl, { credentials: 'include' });
if (!response.ok) throw new Error(`Nie udało się pobrać incydentu: ${response.status}`);

const { data } = await response.json();
const metadata = data.analystReportMetadata;
const report = Array.isArray(metadata) ? metadata[0] : metadata;
const filename = report?.originalName ?? report?.filename;

if (filename) {
    const link = document.createElement('a');
    link.href = `${incidentUrl}/files/reports/${encodeURIComponent(filename)}`;
    link.download = filename;
    link.click();
}
```

**cURL przykłady:**
```bash
# Pobieranie screenshotu z własnego incydentu przez pracownika
curl -b cookies.txt "http://localhost:4567/api/incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/files/screenshots/error.png" \
  --output error.png

# Pobieranie raportu przez analityka
curl -b cookies.txt "http://localhost:4567/api/analyst/incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/files/reports/analysis.docx" \
  --output analysis.docx

# Pobieranie sprawozdania przez administratora
curl -b cookies.txt "http://localhost:4567/api/admin/incidents/0192d1f8-5c8e-7b1a-8f2d-3e4f5a6b7c8d/files/statements/final_report.pdf" \
  --output final_report.pdf
```

### Odpowiedzi błędów

- `404 NOT_FOUND` dla nieistniejącego incydentu lub incydentu poza zakresem dostępu.
- `403 FORBIDDEN`, gdy rola nie może użyć wybranej ścieżki analityka lub administratora.

**Plik nie znaleziony:**
```json
{
  "success": false,
  "error": {
    "code": "FILE_NOT_FOUND",
    "message": "Plik nie został znaleziony"
  }
}
```

## Kody błędów

### Ogólne kody błędów

| Kod | Status HTTP | Opis |
|-----|-------------|------|
| `UNAUTHORIZED` | 401 | Brak autoryzacji - użytkownik niezalogowany |
| `FORBIDDEN` | 403 | Brak uprawnień do wykonania akcji |
| `NOT_FOUND` | 404 | Zasób nie został znaleziony |
| `VALIDATION_ERROR` | 400 | Błędne dane wejściowe |
| `INTERNAL_ERROR` | 500 | Błąd serwera |

### Kody błędów aplikacji (Incidents)

| Kod | Status HTTP | Opis |
|-----|-------------|------|
| `NO_ORGANIZATION` | 400 | Użytkownik nie należy do żadnej organizacji |
| `MISSING_ID` | 400 | Brak wymaganego identyfikatora |
| `INVALID_ID` | 400 | Nieprawidłowy format identyfikatora (UUID) |
| `INVALID_SORT` | 400 | Nieprawidłowe sortowanie w endpointach analityka |
| `INVALID_SORT_FIELD` | 400 | Nieprawidłowe pole sortowania |
| `INVALID_SORT_ORDER` | 400 | Nieprawidłowy kierunek sortowania |
| `INCIDENT_NOT_FOUND` | 404 | Zgłoszenie nie zostało znalezione lub brak dostępu |
| `CREATE_INCIDENT_ERROR` | 500 | Nie udało się utworzyć zgłoszenia |
| `GET_INCIDENTS_ERROR` | 500 | Nie udało się pobrać zgłoszeń |
| `GET_INCIDENT_ERROR` | 500 | Nie udało się pobrać szczegółów zgłoszenia |
| `GET_REPORTS_ERROR` | 500 | Nie udało się pobrać raportów |
| `GET_STATEMENTS_ERROR` | 500 | Nie udało się pobrać sprawozdań |
| `GET_ASSIGNED_INCIDENTS_ERROR` | 500 | Nie udało się pobrać przypisanych zgłoszeń |
| `GET_UNASSIGNED_INCIDENTS_ERROR` | 500 | Nie udało się pobrać nieprzypisanych zgłoszeń |
| `ORGANIZATION_ACCESS_DENIED` | 403 | Brak dostępu do zgłoszenia z innej organizacji |
| `ORGANIZATION_CHECK_ERROR` | 500 | Błąd sprawdzania dostępu do organizacji |
| `MISSING_INCIDENT_ID` | 400 | Brak identyfikatora incydentu |
| `INSUFFICIENT_PERMISSIONS` | 403 | Niewystarczające uprawnienia |
| `MISSING_PARAMETERS` | 400 | Brak wymaganych parametrów |
| `INVALID_FILE_TYPE` | 400 | Nieprawidłowy typ pliku |
| `FILE_NOT_FOUND` | 404 | Brak pliku w metadanych incydentu lub w storage |
| `INVALID_SORT_FIELD` | 400 | Nieprawidłowe pole sortowania |
| `INVALID_SORT_ORDER` | 400 | Nieprawidłowy kierunek sortowania |
| `GET_STATS_ERROR` | 500 | Nie udało się pobrać statystyk |
| `INVALID_PERIOD` | 400 | Nieprawidłowy okres czasu |
| `GET_METRICS_ERROR` | 500 | Nie udało się pobrać metryk |
| `INCIDENT_ALREADY_ASSIGNED` | 409 | Zgłoszenie jest już przypisane do innego analityka |
| `INVALID_INCIDENT_STATUS` | 400 | Zgłoszenie ma nieodpowiedni status do przypisania |
| `ASSIGN_INCIDENT_ERROR` | 500 | Nie udało się przypisać zgłoszenia |
| `INCIDENT_NOT_ASSIGNED` | 403 | Zgłoszenie nie jest przypisane do Ciebie |
| `CANNOT_UNASSIGN_FINAL_STATUS` | 400 | Nie można oddać zgłoszenia w końcowym statusie |
| `UNASSIGN_INCIDENT_ERROR` | 500 | Nie udało się oddać zgłoszenia do puli |
| `MISSING_STATUS` | 400 | Brak nowego statusu |
| `INVALID_STATUS` | 400 | Nieprawidłowy status |
| `INVALID_STATUS_TRANSITION` | 400 | Nieprawidłowe przejście statusu |
| `CANNOT_MODIFY_STATUS` | 403 | Brak uprawnień do zmiany statusu tego zgłoszenia |
| `UPDATE_STATUS_ERROR` | 500 | Nie udało się zaktualizować statusu zgłoszenia |
| `INVALID_NOTES` | 400 | Notatki muszą być tekstem |
| `NOTES_TOO_LONG` | 400 | Notatki mogą mieć maksymalnie 10000 znaków |
| `CANNOT_MODIFY_NOTES` | 403 | Brak uprawnień do edycji notatek tego zgłoszenia |
| `UPDATE_NOTES_ERROR` | 500 | Nie udało się zaktualizować notatek |
| `CANNOT_RESOLVE_INCIDENT` | 403 | Brak uprawnień do oznaczenia zgłoszenia jako rozwiązanego |
| `ALREADY_RESOLVED` | 400 | Zgłoszenie jest już oznaczone jako rozwiązane |
| `RESOLVE_INCIDENT_ERROR` | 500 | Nie udało się oznaczyć zgłoszenia jako rozwiązanego |
| `MISSING_REPORT_DATA` | 400 | Brak danych raportu |
| `CANNOT_UPLOAD_REPORT` | 403 | Brak uprawnień do uploadu raportu dla tego zgłoszenia |
| `REPORT_UPLOAD_ERROR` | 500 | Nie udało się przesłać raportu |
| `UPLOAD_REPORT_ERROR` | 500 | Nie udało się przesłać raportu |
| `MISSING_STATEMENT_DATA` | 400 | Brak danych sprawozdania |
| `CANNOT_UPLOAD_STATEMENT` | 403 | Brak uprawnień do uploadu sprawozdania dla tego zgłoszenia |
| `CANNOT_UPLOAD_STATEMENT_WITH_STATUS` | 400 | Sprawozdanie można uploadować tylko gdy raport jest już złożony |
| `STATEMENT_UPLOAD_ERROR` | 500 | Nie udało się przesłać sprawozdania |
| `UPLOAD_STATEMENT_ERROR` | 500 | Nie udało się przesłać sprawozdania |

### Kody błędów Better-Auth

| Kod | Status HTTP | Opis |
|-----|-------------|------|
| `EMAIL_NOT_VERIFIED` | 403 | Email użytkownika nie został zweryfikowany |
| `INVALID_EMAIL_OR_PASSWORD` | 401 | Nieprawidłowy email lub hasło |
| `EMAIL_ALREADY_EXISTS` | 409 | Użytkownik z tym adresem email już istnieje |
| `PASSWORD_TOO_WEAK` | 400 | Hasło jest zbyt słabe (minimum 10 znaków) |
| `PASSWORD_COMPROMISED` | 400 | Hasło zostało znalezione w wyciekach danych |
| `INVALID_CREDENTIALS` | 401 | Nieprawidłowe dane logowania |
| `SESSION_EXPIRED` | 401 | Sesja wygasła |
| `ORGANIZATION_NOT_FOUND` | 404 | Organizacja nie została znaleziona |
| `USER_NOT_MEMBER` | 403 | Użytkownik nie jest członkiem organizacji |
| `ROLE_NOT_ALLOWED` | 403 | Użytkownik nie ma wymaganej roli |
| `INVALID_RESET_TOKEN` | 400 | Nieprawidłowy lub wygasły token resetowania hasła |
| `PASSWORD_RESET_TOO_MANY_REQUESTS` | 429 | Zbyt wiele próśb resetowania hasła |
| `CURRENT_PASSWORD_INCORRECT` | 400 | Aktualne hasło jest nieprawidłowe |
| `PASSWORD_RESET_SUCCESS` | 200 | Hasło zostało pomyślnie zresetowane |

## API korelacji

Trasy `/api/correlation` wymagają sesji analityka lub administratora w aktywnej
organizacji. Zapis wymaga tokenu CSRF. Zmiany w istniejącym incydencie wykonuje
przypisany analityk lub administrator. Przeniesienie wymaga prawa zapisu do
obu incydentów. Zmiana powiązania zgłoszenia wymaga także uprawnień jego
przypisanego analityka albo administratora. Nieprzypisane zgłoszenie może
powiązać dowolny analityk organizacji. Referencja alertu w zapisie zawiera `revision`, `indexName`
i `documentId`, uzyskane ze źródła aktywnej organizacji.

| Trasa | Parametry lub działanie |
| --- | --- |
| `GET /cases` | `sort=recent` domyślnie lub `sort=risk`, opcjonalnie `status=open\|closed` oraz `cursor`. Filtr `pendingApproval=true` zwraca incydenty z oczekującym planem. Wyniki zawierają `pendingApproval`. Do 50 wyników w odpowiedzi. |
| `GET /cases/:id` | Bieżący stan incydentu, dowody i sugestie. |
| `GET /cases/:id/history` | `kind=operations\|risk` i opcjonalne `before`. Do 25 wpisów w odpowiedzi. |
| `GET /reports`, `GET /alerts`, `GET /agents` | Wyszukiwanie z opcjonalnym `query`. |
| `GET /reports/:id` | Aktywne powiązanie, potwierdzony zasób i sugestie. |
| `GET /alert-case` | Referencja alertu jako parametry zapytania. Zwraca jego aktywny incydent. |
| `POST /cases` | `title`, opcjonalne `note` i co najmniej jedno z pól `reportId`, `alert`. Tytuł i notatka dotyczą nowego incydentu. |
| `POST /links` | `reportId` i `alert`. Łączy dowody w istniejącym lub nowym incydencie. |
| `POST /reports/:id/asset` | `sourceId` i `agentId`. Potwierdza zasób na podstawie danych aktywnego Indexera. |
| `POST /reports/:id/refresh`, `POST /cases/:id/refresh` | Zleca ponowną korelację. |
| `POST /suggestions/:id` | `decision` równe `accepted` lub `rejected`. |
| `POST /cases/:id/actions` | `action` równe `take`, `close`, `reopen`, `unlink`, `move`, `attachReport` lub `attachAlert`. |

Akcje `reopen`, `unlink` i `move` wymagają `reason`. Odpięcie i przeniesienie
wskazują `evidenceId`, a przeniesienie także `targetCaseId`. Dołączenie podaje
`reportId` lub obiekt `alert` zgodnie z akcją. Konflikt aktywnego powiązania
lub stanu incydentu zwraca HTTP 409. Niedostępny Indexer zwraca HTTP 503 dla
operacji wymagających odczytu Wazuh. [Specyfikacja fazy 8](../integrations/stage-8-correlation-spec.md).

Strony kolejki i historii zwracają `data.items` i `data.nextCursor`.
Przekaż `nextCursor` kolejki jako `cursor`, a historii jako `before`.
Po zmianie wersji kolejki odpowiedź HTTP 409 z kodem `CASE_QUEUE_CHANGED`
oznacza, że trzeba pobrać pierwszą stronę z tymi samymi filtrami.
Akceptacja sugestii z nieaktualną podstawą dopasowania zwraca HTTP 409.
Zmiana źródła Wazuh podczas potwierdzania zasobu zwraca `409 WAZUH_STALE`.
W tym przypadku ponownie wybierz agenta z aktualnego źródła.

## API playbooków

Trasy dziedziczą sesję, aktywną organizację i CSRF z API korelacji. Zapis
planów korzysta z uprawnień edycji incydentu, a decyzja z polityki
zatwierdzania. Klasyfikacja zasobów wymaga administratora organizacji.

| Trasa pod `/api/correlation` | Parametry lub działanie |
| --- | --- |
| `GET /cases/:id/playbooks` | Zwraca `recommendation` z definicją, zakresem i tokenem podglądu lub `null` oraz `active` z aktualnymi planami oczekującymi lub zatwierdzonymi i polem `mayDecide`. |
| `POST /cases/:id/playbooks` | Przyjmuje `commandId` w formacie UUID i obiekt `command`. Zwraca `data.id` planu. |
| `GET /assets/classification` | Przyjmuje `sourceId`, `agentId` oraz opcjonalny `revision` i zwraca `classification` lub `null`. |
| `POST /assets/classification` | Przyjmuje ten sam klucz i `classification` równe `ordinary` albo `critical`. `revision` identyfikuje obowiązującą konfigurację Indexera. Dla zasobu odczytanego z dowodu incydentu wystarczą `sourceId` i `agentId`. |

`GET /cases/:id/playbooks` wygasza przeterminowane wnioski w danym incydencie
i unieważnia plany, których zakres lub reguła zatwierdzania uległy zmianie.
Lista `active` pomija te plany. Gdy zakres i reguła pozostają zgodne, plan
oczekujący pokazuje aktualną klasyfikację zasobów. `mayDecide` jest prawdziwe
tylko dla planu oczekującego, gdy użytkownik może podjąć decyzję zgodnie z jego
regułą zatwierdzania.

`sourceId` identyfikuje źródło użyte do klasyfikacji agenta. Zachowuje wartość
przy aktualizacji konfiguracji tego samego adresu Indexera i zmianie stanu
włączenia. Zmiana adresu lub utworzenie źródła po usunięciu nadaje nowy
`sourceId`. Bieżącą `revision` i `sourceId` zwraca `GET /api/wazuh/source`.

W poleceniu `submit` podaj `token` z podglądu. Pozostałe polecenia wskazują
`planId`. Polecenia `approve` i `cancel` wymagają samego identyfikatora.
`reject` wymaga `reason`, `step` wymaga `stepId` i `value` równego `done`,
`skipped` albo `null`. Polecenie `complete` wymaga oznaczenia wszystkich
kroków jako wykonane lub pominięte. `note` jest wymagane przy co najmniej
jednym pominiętym kroku. Pole `command.action` wybiera polecenie.

Ponowienie tego samego `commandId` z tymi samymi danymi zwraca ten sam plan.
HTTP 409 z kodem `PLAYBOOK_PREVIEW_CHANGED`, `PLAYBOOK_EVIDENCE_BUSY` lub
`PLAYBOOK_INACTIVE` oznacza, że widok należy odświeżyć. Kod
`PLAYBOOK_EVIDENCE_BUSY` oznacza trwającą zmianę dowodu. Przy `complete`
serwer zwraca HTTP 409 z kodem `PLAYBOOK_STEPS_INCOMPLETE`, jeśli któryś krok
pozostaje nieoznaczony, lub `PLAYBOOK_NOTE_REQUIRED`, jeśli pominięto krok
i brakuje notatki. Zdarzenia audytu są dostępne w historii incydentu.
[Specyfikacja fazy 9](../integrations/stage-9-playbooks-spec.md).
