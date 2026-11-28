# Faza 9 — playbooki i human-in-the-loop

Pierwszy playbook, **Weryfikacja alertu Wazuh**, zamienia dowody z incydentu
analitycznego w plan do ręcznej realizacji. BastionDesk przedstawia
rekomendację (`suggest_only`), czeka na decyzję (`human_approval`), a po
zatwierdzeniu udostępnia checklistę. Wykonanie akcji zewnętrznych należy do
[fazy 10](../future-soar-platform.md#faza-10--kontrolowana-active-response).
Punktem wyjścia są [incydenty i dowody z fazy 8](stage-8-correlation-spec.md).

## Katalog i rekomendacja

- Aplikacja dostarcza wersjonowaną [definicję JSON playbooka Wazuh](../../backend/src/playbooks/wazuh-verification.json).
  [Schemat katalogu](../../backend/src/playbooks/catalog.ts) wymaga pól
  `id`, `version`, `title`, `trigger`, `approvalHours` i `steps`. Kroki
  mają unikalne identyfikatory i etykiety. Wyzwalaczem jest otwarty incydent
  z alertami Wazuh, a termin zatwierdzenia wynosi 24 godziny. SIGMA pozostaje
  językiem detekcji. PostgreSQL zachowuje definicję i wersję użytego
  playbooka. Rekomendacja, plan i decyzja wskazują tę samą wersję.
- BastionDesk automatycznie pokazuje rekomendację w szczegółach otwartego
  incydentu z co najmniej jednym aktywnie powiązanym alertem Wazuh.
  Powiązane zgłoszenia i ocena ryzyka wzbogacają uzasadnienie, gdy są dostępne.
  Do doboru wystarczą dane alertu zapisane z dowodem incydentu.
- Plan obejmuje wszystkie aktywnie powiązane alerty Wazuh i wskazanych przez
  nie agentów. Analityk widzi listę przed wysłaniem. Podgląd (dry-run) pokazuje
  alerty, zasoby, powód rekomendacji, wymaganą ścieżkę zatwierdzenia i skutek
  akceptacji, czyli udostępnienie checklisty. Analityk osobno przekazuje plan
  do zatwierdzenia.

## Krytyczność zasobu i uprawnienia

Administrator organizacji jawnie oznacza agenta Wazuh jako zwykłego lub
krytycznego. BastionDesk zapisuje klasyfikację dla pary źródło–agent w obrębie
organizacji i audytuje zmianę. Klasyfikacja zasobu i ocena ryzyka incydentu
są osobnymi danymi. Dla całego planu obowiązuje najbardziej restrykcyjna
ścieżka wynikająca z zasobów w jego zakresie.

| Zakres planu | Kto może zatwierdzić |
| --- | --- |
| Wszystkie zasoby są zidentyfikowane i jawnie oznaczone jako zwykłe. | Analityk może zatwierdzić plan, który sam przekazał. |
| Co najmniej jeden zasób jest krytyczny, bez klasyfikacji albo niezidentyfikowany, bo alert nie wskazuje agenta. | Wymagana jest druga osoba. Decyzję podejmuje inny analityk lub administrator z tej samej organizacji. |

Dry-run wyjaśnia, co wymaga udziału drugiej osoby. Analityk może podjąć taką
decyzję bez przejmowania incydentu. Anulowanie i realizacja checklisty podlegają
bieżącym uprawnieniom do edycji incydentu. System sprawdza aktualną politykę
i uprawnienia przy przyjmowaniu decyzji. W istniejącej kolejce incydentów
oznaczenie i filtr **Oczekuje na zatwierdzenie** pomagają znaleźć wnioski.
Osoba podejmuje decyzję w szczegółach incydentu, obok uzasadnienia i dry-run.

## Cykl życia planu

| Zdarzenie | Skutek |
| --- | --- |
| Analityk przekazuje plan do zatwierdzenia. | Wniosek oczekuje na decyzję. Dla danego playbooka w incydencie może istnieć jeden plan oczekujący lub w realizacji. Kolejna próba wysłania otwiera istniejący plan. |
| Uprawniona osoba zatwierdza plan. | BastionDesk zapisuje zatwierdzony plan i udostępnia checklistę. |
| Uprawniona osoba odrzuca plan. | Podaje krótkie uzasadnienie widoczne w historii incydentu. Nowy wniosek ma osobny zapis decyzji. |
| Mija 24 godziny od wysłania wniosku oczekującego na decyzję. | Wniosek wygasa. Analityk może ponownie przesłać aktualny plan. |
| Zmienia się zakres planu, znika dowód, na którym się opierał, lub zmienia się wymagana ścieżka zatwierdzenia. | Plan oczekujący lub w realizacji staje się nieaktualny. BastionDesk zachowuje decyzję i dotychczasowy postęp. Dalsza praca wymaga zatwierdzenia nowego planu. |
| Pojawia się dodatkowy dowód, który nie zmienia zakresu ani wymaganej ścieżki zatwierdzenia. | Dowód jest dostępny w incydencie, a plan zachowuje swój stan. |
| Osoba z prawem edycji anuluje plan lub incydent zostaje zamknięty. | Plan oczekujący lub w realizacji przechodzi w stan anulowany. Po ponownym otwarciu incydentu można przesłać nowy plan. |
| Analityk kończy checklistę. | BastionDesk zapisuje wynik ręcznej weryfikacji. Zamknięcie incydentu wymaga osobnej decyzji w dotychczasowym obiegu. |

Każdy zakończony, odrzucony, wygasły, nieaktualny lub anulowany plan zachowuje
własną historię. Po zakończeniu obiegu można rozpocząć kolejny.

## Ręczna weryfikacja

1. Przejrzeć alerty i ich reguły detekcji.
2. Zweryfikować zasoby i dostępne dowody, w tym powiązane zgłoszenia pracowników.
3. Zapisać wynik weryfikacji.

Analityk może oznaczyć każdy krok jako wykonany lub pominięty. Może zakończyć
weryfikację z pominiętymi krokami, jeśli uzupełni jedną końcową notatkę. Gdy
wszystkie kroki wykonano, notatka jest opcjonalna. BastionDesk zapisuje postęp
przy planie. Po zmianie przypisania osoba z aktualnymi uprawnieniami kontynuuje
tę samą checklistę. Historia zachowuje autora każdej zmiany.

## Trwałość i audyt

PostgreSQL przechowuje definicję i wersję playbooka, dane wejściowe, stan i termin
oczekiwania, decyzję wraz z aktorem i czasem oraz postęp i wynik checklisty.
Historia planu pozwala odtworzyć zakres i wymaganą ścieżkę w momencie decyzji.
Restart zachowuje stan wniosku oraz wykonane kroki. Ponowienie tej samej
operacji zachowuje jeden zapis decyzji lub zmiany postępu. Po utracie
odpowiedzi przycisk ponowienia wysyła tę samą operację z tym samym identyfikatorem.
Po upływie terminu system odrzuca zatwierdzenie. Zdarzenie wygaśnięcia zapisuje
przy następnym odczycie kolejki, planu lub historii albo przy zmianie stanu.
Odczyt szczegółów pobiera dowody, klasyfikację i plany w jednej migawce
PostgreSQL. Blokadę zapisu organizacji pobiera tylko przy wygaszaniu lub
unieważnianiu planu w oglądanym incydencie.

## Kryteria odbioru

- Otwarty incydent z jednym lub kilkoma powiązanymi alertami pokazuje właściwy
  playbook, pełny zakres i uzasadnienie, także bez zgłoszenia i oceny ryzyka.
  Podgląd rekomendacji pozostawia decyzję o wysłaniu analitykowi.
- Gdy wszystkie zasoby są zwykłe, autor może zatwierdzić plan. Zasób krytyczny
  lub nieznany wymaga odrębnej uprawnionej osoby z tej samej organizacji.
  Weryfikacja obejmuje obie role zatwierdzające, próbę zatwierdzenia przez
  autora oraz próbę spoza organizacji.
- Testy obejmują ponowienie i równoległe wysłanie planu, ponowienie decyzji,
  odmowę z powodem, wygaśnięcie po 24 godzinach, anulowanie oraz zamknięcie
  i ponowne otwarcie incydentu.
- Zmiana zakresu, usunięcie dowodu użytego w planie lub zmiana ścieżki
  zatwierdzenia wymaga nowego planu. Dodatkowy dowód w dotychczasowym zakresie
  pozwala kontynuować pracę, jeśli ścieżka zatwierdzenia pozostaje taka sama.
- Po restarcie oczekujący wniosek i częściowo wykonana checklista zachowują
  stan. Zmiana przypisania pozwala uprawnionej osobie kontynuować pracę.
  Ukończenie z pominiętym krokiem wymaga notatki, a wynik zostaje w historii
  incydentu.

## Weryfikacja

- `bun run test:core:db` sprawdził migrację, izolację organizacji, ponowienia,
  wygaśnięcie oraz zmianę klasyfikacji przy jednoczesnej decyzji i przeliczaniu
  ryzyka. Test objął też usuwanie dowodu podczas wysyłania planu. Odtworzenie
  instancji adaptera potwierdziło trwałość wniosku i postępu w PostgreSQL.
  Odczyt szczegółów zakończył się przy zajętych blokadach organizacji i
  incydentu, a równoległe odczyty zapisały jedno zdarzenie wygaśnięcia.
- `bun run test:e2e --playbooks` przeszedł w Chromium na izolowanym stosie.
  Scenariusz użył zapisanej migawki alertu Wazuh. Objął klasyfikację zasobu,
  odmowę z uzasadnieniem, zatwierdzenie przez drugą osobę, filtr kolejki,
  restart backendu w trakcie weryfikacji i zapis notatki końcowej w historii.
