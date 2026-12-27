# Einstellungen

**Einstellungen** ist der letzte Eintrag in der Seitenleiste, nach Bibliothek und Analyse.
Er öffnet **Allgemein**, und solange du auf einer seiner Seiten bist, stehen die Seiten
darunter: **Allgemein**, die App selbst; **Engines**, **Analyse** und **Fernschach**, was
rechnet und wie; und **KI / MCP**, die Schlüssel, mit denen dein Assistent hineinkommt.
Fernschach steht nur da, solange der Modus unter
[Funktionen](#features) eingeschaltet ist, KI / MCP nur, solange es der KI-Assistent ist.
Das `?` in der Ecke ganz unten in
der Leiste, neben den Engine-Zeilen, öffnet das [Hilfemenü](#the-help-menu).

Die Konten, aus denen deine Partien kommen, stellst du unter [Bibliothek](library.md) ein. Am Ende
dieses Kapitels steht, was du dort einstellst, wo du es brauchst: der Schalter **Engine
ausblenden**, das Brett, die Tour, die Befehlspalette und die Tastenkürzel.

## Allgemein { #general }

Die App selbst, auf einer Seite in drei Abschnitten: **Anzeige**, wie Blunderbase in diesem
Browser aussieht und spricht; **Funktionen**, die zuschaltbaren Teile und ihre Schalter; und
**Konto**, das Passwort und die Sitzung. Alles hier gilt sofort; zu speichern gibt es
nichts.

### Sprache wechseln { #change-the-language }

**Sprache** wechselt zwischen Deutsch und Englisch. Die Einstellung
gehört zum Browser, nicht zum Konto: das Handy auf Deutsch und der Rechner auf Englisch ist
also kein Problem. Die Seite lädt dabei neu, speichere eine offene Notiz vorher.

### Datumsformat wählen { #choose-the-date-format }

**Datumsformat** legt fest, wie Blunderbase jedes Datum schreibt: in der
Partienliste und im Kopf einer Partie, im Explorer, in den Notizen, bei den Sammlungen, in
der Suche, auf der Übersicht und in der Statistik, im Importverlauf und bei den
Fernpartien. Die Auswahl zeigt das heutige Datum in jedem Format, damit du siehst, was du
bekommst.

**Automatisch**, die Voreinstellung, schreibt es in Ziffern, so wie dein Browser es für
seine Sprache tut, etwa 08.10.2026. Der Browser richtet sich nach seiner eigenen Sprache,
nicht nach der Region deines Rechners – steht er auf amerikanischem Englisch, schreibt er
auch auf einem deutschen Rechner 10/08/2026. Dann wählst du 08.10.2026, 10/08/2026,
08/10/2026 oder 2026-10-08 einfach direkt. Die letzte Wahl schreibt den Monat als Wort,
8. Okt. 2026, in der Sprache, in der Blunderbase gerade angezeigt wird.

Ein Datum trägt sein volles Jahr, außer wo das Jahr ohnehin klar ist, etwa unter einem
Diagramm der letzten 90 Tage. Uhrzeiten schreibt dein Browser. Ein Diagramm über Jahre
ist weiterhin nach Monaten beschriftet, Okt. 2026, weil es Monate meint und keine Tage, und
die Datumsfelder in den Filtern sind die deines Browsers. Wie die Sprache bleibt das Format
in diesem Browser.

### Erscheinungsbild wechseln { #switch-the-theme }

**Erscheinungsbild**: **Dunkel**, **Hell** oder **System**. System richtet sich nach der
Einstellung deines Rechners und wechselt mit ihr. Dunkel ist die Voreinstellung. Dieselbe
Wahl ist auch die erste Zeile im Hilfemenü, damit du umschalten kannst, ohne die Seite zu
verlassen, auf der du gerade bist.

### Funktionen { #features }

Der Abschnitt **Funktionen** schaltet die Teile von Blunderbase ein, die du zum
Importieren und Nachlesen deiner Partien nicht brauchst. Auf einer neuen Installation sind
alle aus, damit der erste Blick nur zeigt, was alle benutzen; eine Installation, die
schon in Gebrauch war, als es diese Schalter noch nicht gab, hat den KI-Assistenten
behalten, und wer schon ein Repertoire angelegt hatte, behält auch das. Jeder Schalter wirkt, sobald du ihn umlegst – zu speichern oder neu zu starten
gibt es nichts.

| Funktion | Was du bekommst |
|---|---|
| **Fernschach** | Den [Fernschachmodus](correspondence.md): Partien über Tage oder Wochen, jede mit einem Baum von Kandidatenzügen, den deine Engines durchsuchen. Bringt **Fernschach** in die Seitenleiste, mit den Partien, in denen du am Zug bist, und seine Seite mit Zahlen unter Einstellungen |
| **KI-Assistent** | Lässt Claude oder jeden MCP-Client diese Datenbank so lesen wie die App, siehe [Dein KI-Assistent](coach.md). Bringt **KI / MCP** unter die Einstellungen, wo du seine Schlüssel erzeugst, und die Felder des Assistenten auf das [Brett](board.md), das dein Assistent dann steuern kann, während ihr redet – er zeigt Partien und Stellungen, spielt Züge und zeichnet darauf. Ist er aus, weist `/mcp` jeden Client ab, und es lässt sich kein Schlüssel erzeugen; vorhandene Schlüssel bleiben und gelten wieder, sobald er an ist |
| **Repertoire** | [Das Repertoire](repertoire.md): ein Baum der Eröffnungen, die du mit Weiß spielen willst, und einer für Schwarz, aufgebaut, indem du die Züge spielst, mit einem Kommentar zu jedem. Bringt **Repertoire** in die Seitenleiste unter **Explorer** und seinen Abschnitt in das Stellungsfeld auf dem [Brett](board.md#what-you-know-here). Abfragen oder Training gibt es dort nicht |
| **Notizen teilen** | Ein Link-Symbol an deinen Notizen, das einen Link zu dieser Notiz kopiert, siehe [Eine Notiz teilen](notes.md#share-a-note). Zum Öffnen braucht man dein Passwort. Nicht in der Desktop-App |
| **Linkvorschau** | Nur zu sehen, solange **Notizen teilen** an ist. Kopierte Links zeigen dann in Chat-Apps das Brett und den Anfang der Notiz. Wer einen kopierten Link hat, sieht diese Notiz und ihre Stellung ohne dein Passwort, und sonst nichts. Schaltest du **Notizen teilen** aus, geht auch die Linkvorschau aus. Nicht in der Desktop-App |

Schaltest du eine Funktion aus, verschwindet sie aus der Seitenleiste und der
Befehlspalette, und ihre Seiten schicken dich hierher.
Gelöscht wird nichts:
Fernschachpartien, ihre Bäume, dein Repertoire und deine Notizen sind alle wieder da, wenn
du sie einschaltest. Die öffentliche Demo hat keine Zeile **KI-Assistent**, denn sie bedient gar
kein MCP.

Die beiden Schalter zum Teilen haben keine eigenen Seiten. Ist **Notizen teilen** aus,
verschwindet das Link-Symbol; ein einfacher Link, den du vorher kopiert hast, bleibt eine
Adresse in der App und öffnet sich dort. Ist einer der beiden Schalter aus, zeigen die
öffentlichen Links, die du schon verschickt hast, nichts mehr: Sie führen nur noch in die
App, und die fragt nach dem Passwort.

### Konto { #account }

Nur wo Blunderbase ein Passwort hat – nicht in der Desktop-App, die ihr Fenster selbst
entsperrt, und nicht in der öffentlichen Demo. **Passwort ändern** fragt nach dem
derzeitigen Passwort und zweimal nach dem neuen; jeder andere Browser wird abgemeldet,
dieser bleibt angemeldet. **Abmelden** beendet die Sitzung in diesem Browser und lässt die
Bibliothek, wie sie ist.

## Engines { #engines }

**Einstellungen › Engines** zeigt, was installiert ist, wo es läuft und wie viel
gleichzeitig. Oben sagt *Welche Engine was macht*, welche Engine welche Aufgabe hat,
**Analyse** und **Menschliche Züge**. Darunter steht links eine Liste mit jeder Maschine und
ihren Engines darunter – **Dieser Server oder PC** (in der Desktop-App **Dieser
Computer**), und wo es Remote Runner gibt, dieser Browser und jeder Remote Runner –, und
rechts steht, was ausgewählt ist. Beim Öffnen ist die Maschine ausgewählt, auf der
Blunderbase läuft: In ihrem Bereich steht **Gleichzeitig laufend**, wie viele
Engine-Prozesse sie zusammen laufen lässt, und daneben die Rechnung gegen ihre Kerne. Der
Bereich einer Engine ist ihr Editor, und im Bereich eines Runners oder dieses Browsers wird
er eingerichtet oder wieder entfernt. **Engine hinzufügen** in der oberen Leiste richtet eine
über ihren Pfad dort ein, wo Blunderbase läuft, und **Externer Runner** am Fuß der Liste
meldet einen eigenen Rechner an, der Engine-Arbeit übernimmt. Analysiert wird erst, wenn
eine Engine die Rolle **Analyse** hat – deshalb hält die Tour hier. Ausführlich beschrieben
ist die Seite unter Betrieb, in [Engines](../operate/engines.md) und
[Maschinen](../operate/runners.md).

## Analyse { #analysis }

**Einstellungen › Analyse** legt fest, was die Engines mit jeder Partie tun: zuerst
**Engine-Durchläufe**, darunter **Maia**. Jeder Abschnitt hat sein eigenes **Speichern** –
eine Änderung im einen wird übernommen oder verworfen, ohne den anderen zu berühren.

### Wie viel rechnet ein Durchlauf? { #how-much-work-does-a-pass-do }

Die Karte **Analysedurchlauf** legt das Knotenbudget der Importanalyse fest (voreingestellt
500.000) und wie viele Varianten sie behält (1 bis 5, voreingestellt zwei); unter
**Zugklassifizierung** stehen die drei Schwellen, an denen gemessen wird, was ein Zug
[gekostet](analysis.md#what-did-a-move-cost) hat – sie müssen ansteigen. Budget und
Variantenzahl werden beim Einreihen auf den Durchlauf kopiert; eine Änderung gilt also für
den nächsten. Von hier nimmt auch **Analysieren …** seine Knotenzahl, wenn du Knoten wählst,
und die Variantenzahl, solange du keine eintippst. Ein leeres Feld heißt: die
Voreinstellung gilt.

### Die Engine bei neuen Partien ausblenden { #hide-the-engine-on-new-games }

Die Karte **Neue Partien** hat **Engine ausblenden bei**, und jede Auswahl nennt die
Bedenkzeiten, für die sie gilt: **Nichts**, **Jede Partie**, **Blitz, Schnellschach und
Klassisch**, **Schnellschach und Klassisch** oder **Nur Klassisch**. Eine Partie, die du von
da an mit einer dieser Bedenkzeiten importierst, wird wie gewohnt analysiert, kommt aber
stumm an: keine Bewertung, keine Markierung, kein Verlauf und keine Variante, bis du in der
Zeile unter dem Brett dieser Partie **Engine zeigen** drückst. Der Gedanke: erst die eigene
Partie lesen – wo ist sie gekippt? –, dann fragen; das lohnt bei einer Partie, über die du
nachgedacht hast, und nicht bei der Bullet-Partie, bei der du es nicht hast.

Eine Partie ganz ohne Bedenkzeit – ein PGN einer Partie am Brett – zählt als klassisch, wird
also von jeder Auswahl außer **Nichts** erfasst, und eine importierte Fernschachpartie
ebenso. Partien, die schon in der Bibliothek sind, bleiben, wie sie sind; ebenso die Partien
von Blunderbases eigenem Fernschach-Modus und Musterpartien aus dem Referenz-Explorer. In
der Partienliste und auf der Startseite zeigt so eine Partie ein Auge statt ihres
schlechtesten Zugs. `⇧E` blendet weiterhin alles überall aus, zusätzlich dazu; der
Unterschied ist, dass `⇧E` ein Schalter des Browsers ist und dies an jeder Partie
gespeichert wird.

### Was wird Maia gefragt? { #what-is-maia-asked }

Der Abschnitt **Maia** legt fest, welche Spielstärken gefragt werden – bis zu fünf
Wertungen zwischen 1100 und 2600, eine frische Installation fragt nur 2000. Trag eine unter
**Eine Stufe hinzufügen** ein und drück **Hinzufügen**, oder nimm eine mit dem × daran
heraus. Danach kommen zwei Schalter: **Maia beim Analysedurchlauf** – voreingestellt an;
dann schaut Maia bei jedem Durchlauf mit, bei der Importanalyse wie bei denen, die du
anforderst – und **Nach beiden Seiten fragen**: aus betrachtet nur deine Züge, an sagt auch
die des Gegners voraus. **Speichern** übernimmt die Änderungen. Eine Variante liefert Maia
nie: ein Blick ohne Suche ergibt eine Verteilung von Zügen, keine Fortsetzung (siehe
[Warum zwei Engines?](analysis.md#why-are-there-two-engines)). Neue Stufen gelten für
Partien, die danach analysiert werden; **Fehlende Stufen nachtragen** unter
[Analyse](analysis.md#what-is-left-to-analyse) ergänzt sie bei den Partien, die du schon
hast.

## Fernschach { #correspondence }

**Einstellungen › Fernschach** hält die Zahlen, mit denen eine neue Partie und eine neue
Suche starten. Die Seite gibt es nur, solange der Modus unter [Funktionen](#features)
eingeschaltet ist; ist er aus – die Voreinstellung –, steht **Fernschach** weder in der
Seitenleiste noch unter Einstellungen, und seine Seiten schicken dich zu den Funktionen.

| Einstellung | |
|---|---|
| **Linien pro Suche** | Wie viele Kandidatenvarianten eine Engine behält, wenn sie auf eine Stellung eines Fernschachbaums angesetzt wird, 1 bis 5, voreingestellt drei |
| **Knoten pro Aufgabe** | Was eine Aufgabe kostet, voreingestellt vierzig Millionen: ein bis zwei Minuten einer modernen Engine – gerade so, dass eine Erweiterung über ein Dutzend Stellungen fertig wird, während du noch aufs Brett schaust. Der Wert wird beim Einreihen auf die Aufgabe kopiert; änderst du ihn, gilt er für die nächste |
| **Linien pro Aufgabe** | Wie viele Kandidatenvarianten eine Aufgabe behält, 1 bis 5, voreingestellt drei – und damit, wie breit eine Erweiterung sein kann, denn die Kinder entstehen aus diesen Varianten |
| **Veraltet unter Tiefe** | Unter dieser Tiefe wird ein gespeichertes Urteil im Baum als veraltet markiert, 1 bis 100, voreingestellt dreißig. Die andere Hälfte braucht keine Zahl: Ein Urteil von einer Version der Engine, die nicht mehr installiert ist, ist veraltet, wie tief es auch ging |

Eine Engine-Einstellung gibt es nicht: Welche Engine sucht oder eine Aufgabe abarbeitet,
wählst du an der Stellung, im Dialog, aus allen eingeschalteten Engines – siehe
[Eine Stellung rechnen lassen](correspondence.md#search-a-position). Vorgeschlagen wird die
Engine mit der Rolle **Analyse**. Und es gibt hier keine Platzzahl: Wie viele Suchen
dieser Rechner gleichzeitig laufen lässt, ist eine Eigenschaft der Maschine: **Gleichzeitig
laufend**, die eine Obergrenze, gegen die jede Suche, jeder Durchlauf und jedes Brett zählt,
im Bereich der Maschine unter [Engines](#engines) (siehe
[Wie viel gleichzeitig](../operate/runners.md#how-much-at-once)).

Ein leeres Feld heißt: die Voreinstellung gilt. Was der Modus selbst tut, steht unter
[Fernschach](correspondence.md); wie du ihm eine eigene Engine gibst, unter
[Engines](../operate/engines.md).

## KI / MCP { #ai-mcp }

Unter **Einstellungen › KI / MCP** bindest du den KI-Assistenten an, den du ohnehin
benutzt: die Schlüssel, mit denen sich ein Client anmeldet, und der Befehl oder die
Konfiguration für jede Art von Client. Die Seite gibt es nur, solange der KI-Assistent
unter [Funktionen](#features) eingeschaltet ist und diese Installation überhaupt MCP
bedient; ist er aus – die Voreinstellung –, steht **KI / MCP** weder unter Einstellungen
noch in der Befehlspalette, und ihre Adresse schickt dich zu den Funktionen. Was auf der
Seite steht und was ein Assistent damit anfangen kann, erklärt
[Dein KI-Assistent](coach.md).

## Die Engine ausblenden { #hide-the-engine }

Der Schalter **Engine ausblenden** ganz rechts in der oberen Leiste, oder `⇧E` von
überall, blendet alles aus, was eine Engine über deine Partien gesagt hat – damit du eine
Partie erst selbst kommentierst und dich danach überprüfst. Er ist aus, bis du ihn
einschaltest. Dann bleibt er an, bis du ihn wieder ausschaltest, gilt für jede Partie und
übersteht das Neuladen. Er gehört zu diesem Browser. Auf dem Handy steht kein Wort neben
dem Schalter; ein Auge darin zeigt, wie er steht.

Ausgeblendet verliert die Partieansicht den Bewertungsbalken und die Bewertung, die
`??`-Markierungen und die eingefärbten Zeilen, den Bewertungsverlauf, die Bereiche von
Engine und Maia und die Live-Engine; die Partienliste verliert die Spalten **Verlust** und
**Symbole**, und die Übersicht verliert die schlimmsten Momente und bei jeder der neuesten
Partien den Verlust und das Symbol. Es bleibt die Partie selbst – die Züge, die Uhren, deine Notizen – und das,
was Blunderbase *getan* hat: die Markierung, die sagt, was gelaufen ist und wie weit es
geschaut hat, und **Analysieren …**. Genau das drückst du, wenn dein eigenes Urteil
geschrieben ist.

Wenn du die Ruhe nur bei *neuen* Partien willst – jede erst durchgehen, wie sie
hereinkommt, dann die Engine für sie einschalten –, ist das eine Einstellung der
Bibliothek und nicht des Browsers: **Einstellungen › Analyse › Neue Partien**,
beschrieben unter
[Die Engine bei neuen Partien ausblenden](#hide-the-engine-on-new-games).

## Das Brett einstellen { #set-up-the-board }

Das Zahnrad unter dem Brett oder `S` öffnet die **Bretteinstellungen**. Sie gelten nur in
diesem Browser und wirken, sobald du sie änderst. Der Dialog hat drei Seiten, links
untereinander aufgeführt (auf dem Handy oben nebeneinander); er öffnet wieder auf der
Seite, auf der du ihn geschlossen hast.

| Seite | Einstellung | Auswahl |
|---|---|---|
| **Brett** | **Notation** | Wie die Figuren geschrieben werden, auf jeder Seite: deutsche Buchstaben (`Sc3`), englische Buchstaben (`Nc3`) oder Figurinen (`♞c3`) |
| | **Pfeile** | Den Zug der Engine, den Zug von Maia und den gespielten Zug auf der gezeigten Stellung einzeichnen oder nicht |
| | **Ton** | Ein Klick bei jedem Zug, und wie laut |
| **Bewertungsverlauf** | **Bewertungsverlauf** | Gefüllte Kurve (Standard) oder Balken; und wie grobe Fehler und Fehler darauf markiert sind: mit Punkten (Standard), mit den Zeichen `??` und `?` oder gar nicht |
| **Variantenvorschau** | **Zeigen auf eine Variante** | Was beim Zeigen auf eine Engine-Variante passiert: Pfeile, Geisterfiguren, Abspielen auf dem Brett, ein kleines Brett neben der Variante oder nichts |
| | **Darstellung** | Wie viele Züge der Variante gezeichnet werden, nach Seite gefärbt oder nicht, verblassend oder nicht, und nummerierte Marken darauf |
| | **Ein einzelner Zug** | Ob das Zeigen auf einen Zug der Variante diese Stellung zeigt, und wie viele Züge danach gezeichnet werden |
| | **Abspielen**, **Planüberlagerung** | Tempo und Wiederholung beim Abspielen, oder ob die Figuren auf dem Brett unter den Geisterfiguren zurücktreten – nur bei diesen beiden zu sehen |

## Das Hilfemenü { #the-help-menu }

Das `?` in der Ecke ganz unten in der linken Leiste, neben den Engine-Zeilen, öffnet ein
Menü für das, wonach man mitten in der Arbeit greift: **Erscheinungsbild**, das Farbschema zum schnellen
Umschalten; **Tastenkürzel**;
**Handbuch zu dieser Seite**, das dieses
Handbuch beim Kapitel über den Bildschirm öffnet, auf dem du gerade bist; **Tour erneut
anzeigen**; und klein darunter die Version mit einem Link zu den Änderungen und zum
Quelltext.

## Die Tour wiederholen { #replay-the-tour }

**Tour erneut anzeigen** im Hilfemenü startet die Tour in fünf Schritten neu. **Zurück** und
**Weiter** führen hindurch, **Überspringen** oder `Esc` beendet sie. Schritte, deren
Bedienelement gerade nicht auf dem Bildschirm ist, werden ausgelassen.

## Die Befehlspalette { #the-command-palette }

⌘K oder **Alles durchsuchen** oben in der linken Leiste öffnet die Befehlspalette. Ohne
Eingabe listet sie die Seiten, jede mit ihrer Taste `⌘1`–`⌘6`, sofern sie eine hat; ab zwei Zeichen findet
sie auch Partien, Gegner, Eröffnungen und Notizen, deine gespeicherten Filter und deine
Sammlungen. Wer „Sammlung“ tippt, bekommt alle Sammlungen
aufgelistet. `↵` öffnet den markierten Eintrag.

## Alle Tastenkürzel { #every-keyboard-shortcut }

`?` oder **Tastenkürzel** im Hilfemenü zeigt die Tasten, die auf dem aktuellen Bildschirm
gelten.

### Überall { #anywhere }

| Taste | Wirkung |
|---|---|
| `⌘K` | Partien, Gegner, Eröffnungen und Notizen suchen |
| `⇧E` | Jedes Engine-Urteil ausblenden – die Partie ohne Hilfe lesen |
| `?` | Diese Liste |
| `⌘1` … `⌘6` | Übersicht, Partien, Explorer, Notizen, Statistiken, Sammlungen |
| `⌘⇧I` | Importieren |
| `Esc` | Schließen, was gerade offen ist |

### Eine Partie analysieren: Navigation { #analysing-a-game-moving-about-it }

| Taste | Wirkung |
|---|---|
| `←` `→` | Ein Zug zurück, ein Zug vor |
| `↵` | Der nächste Zug der Partie, auch aus einer Variante heraus |
| `↑` `,` | Der vorige markierte Zug |
| `↓` `.` | Der nächste markierte Zug |
| `⇧←` `⇧→` | Fünf Züge zurück, fünf Züge vor |
| `Pos1` `Ende` | Die Ausgangsstellung, der letzte Zug |
| `[` `]` | Vorige und nächste Partie deiner Liste, oder voriger und nächster grober Patzer, wenn du aus einer Liste grober Patzer kommst |

### Eine Partie analysieren: das Brett { #analysing-a-game-the-board }

| Taste | Wirkung |
|---|---|
| `F` | Brett drehen |
| `H` | Hinweise: die Pfeile auf dem Brett und die Engine-Spalten |
| `E` | Die Engine auf dieser Stellung rechnen lassen |
| `L` | Maia – alle Spielstärken nebeneinander, oder zurück zu einer |
| `V` | Der Bewertungsverlauf |
| `T` | Die Bedenkzeit je Zug |
| `B` | Dein Buch zu dieser Stellung |
| `Leertaste` | Den Zug der Engine aufs Brett spielen |
| `M` | Einen Zug tippen – `Sf3`, `exd5`, `O-O` – statt ihn zu ziehen |
| `S` | Bretteinstellungen |
| `Esc` | Zurück zur Partie |

### Eine Partie analysieren: die Partie selbst { #analysing-a-game-the-game-itself }

| Taste | Wirkung |
|---|---|
| `N` | Eine Notiz zu dieser Stellung schreiben |
| `⇧N` | Eine Notiz zur ganzen Partie schreiben |
| `1` – `6` | Den Zug mit `!`, `!!`, `!?`, `?!`, `?` oder `??` bewerten oder die Bewertung wegnehmen |
| `A` | Analysieren – genauer hinsehen lassen |
| `P` | Diese Stellung gegen den Computer ausspielen, oder aufhören |
| `R` | Deine Fehler in dieser Partie verbessern, oder aufhören |
| `C` | PGN kopieren |

### Die Partientabelle { #the-library-table }

| Taste | Wirkung |
|---|---|
| `↑` `↓` | Durch die Zeilen gehen |
| `Pos1` `Ende` | Erste und letzte Zeile |
| `↵` | Die Partie unter dem Cursor öffnen |
| `/` | In der Liste suchen |
| `Esc` | Das Suchfeld verlassen; der Suchtext bleibt stehen |

### Das Brett { #the-board }

Das [Brett](board.md) übernimmt die Tasten des Partie-Bildschirms, soweit sie ohne eine
gespeicherte Partie dahinter Sinn ergeben.

| Taste | Wirkung |
|---|---|
| `←` `→` | Ein Zug zurück, ein Zug vor |
| `⇧←` `⇧→` | Fünf Züge zurück, fünf Züge vor |
| `Pos1` `Ende` | Die Ausgangsstellung, der letzte Zug |
| `F` | Brett drehen |
| `E` | Die Engine auf dieser Stellung rechnen lassen |
| `Leertaste` | Den Zug der Engine aufs Brett spielen |
| `S` | Bretteinstellungen |

### Im Explorer und im Repertoire eine Variante entlanggehen { #walking-a-line-in-the-explorer-and-the-repertoire }

| Taste | Wirkung |
|---|---|
| `←` | Einen Zug zurück |
| `→` | Vor, entlang der Variante, die du gerade verlassen hast |
