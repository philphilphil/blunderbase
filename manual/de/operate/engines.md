# Engines

Für die Analyse braucht es eine Engine. Engines sind Zeilen in der Datenbank, keine
Konfigurationsdateien: Du gibst einen Pfad an, Blunderbase startet die Datei, liest aus,
welche Optionen sie meldet, und behält die Zeile. Beim Start wird nichts aus einer Datei
gelesen, und nichts braucht einen Neustart.

Das Docker-Image bringt **Stockfish** unter `/usr/games/stockfish` mit; `stockfish` im
`PATH` führt zur selben Datei, und beide Schreibweisen funktionieren im Pfadfeld. **Maia**
ist in jedem Fall ein eigener Download.

## Stockfish beim ersten Start { #stockfish-on-first-start }

Eine neue Installation trägt Stockfish selbst ein und analysiert so schon ihren ersten
Import, ohne dass du diese Seite öffnen musst. Beim ersten Start sucht der Server nach
`stockfish` im `PATH` (unter Windows `stockfish.exe`), danach unter `/usr/games/stockfish`,
`/opt/homebrew/bin/stockfish` und `/usr/local/bin/stockfish`. Den ersten Fund fügt er genau
so hinzu wie **Engine hinzufügen**: abgefragt, mit der ID `stockfish`, ohne gesetzte
Optionen. Als erste UCI-Engine übernimmt dieses Stockfish die Rolle Analyse.

Im Docker-Image klappt das immer. Die Desktop-App bringt kein Stockfish mit; sie findet eines,
das installiert ist, etwa über Homebrew. Gesucht wird nur einmal:

- Hat die Installation schon eine Engine, gleich welcher Art und auf welcher Maschine, bleibt
  alles, wie es ist.
- Ist Stockfish einmal eingetragen, ist Entfernen endgültig: Beim nächsten Start kommt es
  nicht zurück.
- Ein Stockfish, das gefunden wird, aber nicht als Engine antwortet, steht mit seinem Pfad im
  Log und wird nicht noch einmal versucht.
- Wird nichts gefunden, steht das in einer Zeile im Log, und der nächste Start sucht wieder.
  Stockfish installieren und neu starten genügt also.

Alles andere trägst du von Hand ein: Maia, eine andere Engine, Stockfish mit eigenen
`Threads` und `Hash` (oder du setzt sie im Bereich der Engine `stockfish`), oder Stockfish
unter einem Pfad, der nicht in dieser Liste steht.

## Die Engines-Seite { #the-engines-page }

**Einstellungen › Engines** ist die eine Seite für die Engines und die Maschinen, auf denen
sie laufen: was installiert ist, welche Engine was macht und wie viel gleichzeitig läuft.
**Engine hinzufügen** ist der Knopf in der Titelleiste.

*Welche Engine was macht* steht oben und bleibt immer sichtbar: je eine Auswahl für
**Analyse** und **Menschliche Züge**, jede mit einer Zeile dazu, was die Aufgabe ist, und
mit der Engine, die sie hält. Kann diese Engine nicht laufen, wird die Auswahl orange und
sagt das, mit **Den Grund zeigt die Engine**, einem Link zum Bereich der Engine, wo der
Grund ausgeschrieben steht.

Darunter, unter *Maschinen und Engines*, ist die Seite zweigeteilt. Links steht eine Liste: Jede Maschine ist eine
Überschriftszeile, und ihre Engines stehen als Zeilen darunter – zuerst die Maschine, auf
der Blunderbase läuft, dann, wo es Remote Runner gibt (überall außer in der Desktop-App),
dieser Browser und jeder Remote Runner. Die Zeile einer Maschine sagt, wie viele
Durchläufe gerade auf ihr laufen (*2 laufen*), solange es welche gibt, und sonst nichts; die
Zeile einer Engine zeigt die Aufgabe, die sie hält, **Analyse** oder
**Menschliche Züge**, oder *aus*, wenn sie abgeschaltet ist. Rechts steht, was in der Liste
ausgewählt ist. Beim
Öffnen ist die Maschine ausgewählt, auf der Blunderbase läuft; was in ihrem Bereich steht und
in denen des Browsers und eines Runners, steht unter
[Maschinen](runners.md#the-machine-panes).

Die Zeile einer Engine öffnet ihren Bereich, den Editor der Engine; oben steht, auf welcher
Maschine sie läuft, als Link zu deren Bereich. Eine Engine, die nicht laufen kann, nennt den
Grund in einer orangen Zeile über dem Editor: Ihr Programm oder Modell liegt nicht mehr
unter ihrem Pfad (im Kopf steht dann *Nicht gefunden* statt *An*, ob die Engine eine Aufgabe
hält oder nicht), sie ist abgeschaltet, obwohl ihr eine Aufgabe zugewiesen ist, oder ihr
Runner ist nicht verbunden. Der Schalter **Aktiviert** schaltet die
Engine ein und aus; **Änderungen speichern** übernimmt einen geänderten Namen, Pfad oder
eine Option; **Engine entfernen …**, rot umrandet, fragt nach, bevor die Zeile gelöscht
wird, und erst **Entfernen** an ihrer Stelle löscht sie. `Threads` und `Hash` sind Optionen
der Engine selbst und stehen in ihrem Bereich: Sie sind, was ein *Prozess* der Engine
kostet. Bei einer Engine, die dort läuft, wo Blunderbase läuft, sind sie eigene Felder unter
**Name** und **Pfad** – dieselben Werte wie in der Optionsliste unter **Mehr
Einstellungen**, übernommen von demselben **Änderungen speichern**, und jedes erst nutzbar,
wenn die Abfrage ergeben hat, dass die Engine die Option meldet. Wie viele Prozesse eine
Maschine gleichzeitig laufen lässt, gehört zur Maschine und wird in deren Bereich
eingestellt – die Überschriftszeile über der Engine in derselben Liste, und die Zeile unter
den beiden Feldern verlinkt dorthin.

Der **Name** im Bereich der Engine ist das, wie die Engine überall heißt – in der Leiste, in den
Auswahllisten, bei den Rollen, am Analysebrett, in den Fernschach-Bereichen –, und du kannst
ihn bei jeder Engine ändern, auch bei einer, die ein Runner anbietet. Er liegt über der
**ID** der Engine, dem Namen, mit dem sie hinzugefügt wurde oder den ihr das `runner.yaml`
ihres Runners gibt, und diese ID ändert sich hier nie: Sie steht als Platzhalter im Feld und
darunter, und nach ihr richten sich `runner.yaml` und die
[Kommandozeile](#from-the-command-line). Leerst du das Feld, heißt die Engine wieder wie
ihre ID. Zwei Engines können nicht unter demselben Namen erscheinen.

## Eine Engine hinzufügen { #adding-an-engine }

**Engine hinzufügen**, in der Titelleiste der Engines-Seite, öffnet ein Formular im
rechten Bereich, das drei Dinge fragt; ist die Engine hinzugefügt, zeigt der Bereich sie.
Eine Engine über ihren Pfad läuft immer dort, wo
Blunderbase läuft: Die Engines eines [Remote Runners](runners.md) kommen aus dessen eigenem
yaml, und die Engine in deinem Browser ist eine Installation mit einem Klick im Bereich
dieses Browsers.

| Feld | Was hineingehört |
|---|---|
| Name | Deine Wahl, und eindeutig. Er wird zur ID der Engine, und so heißt sie, bis du ihr in ihrem Bereich einen anderen Namen gibst |
| Pfad | Eine Datei, eine vollständige Kommandozeile mit Argumenten oder ein Name im `PATH` |
| Art | `uci` für eine Suchengine, `maia` für ein Modell menschlicher Züge |

Blunderbase fragt die Datei ab, bevor die Zeile gespeichert wird; ein falscher Pfad oder
eine Option, die die Engine nicht meldet, wird also jetzt abgelehnt und nicht erst bei der
Analyse. UCI-Optionen bearbeitest du im Bereich der Engine unter **Mehr Einstellungen**,
geprüft gegen das, was die Datei gemeldet hat.

Die erste Engine ihrer Art, die registriert wird, übernimmt die Rollen, zu denen sie passt,
damit eine frische Installation ohne einen Besuch im Rollen-Formular funktioniert. Eine
bereits vergebene Rolle übernimmt sie nie.

## Die zwei Rollen { #the-two-roles }

| Rolle | Was sie ausführt |
|---|---|
| Analyse | Den Durchlauf, den jede importierte Partie bekommt; außerdem schlagen **Analysieren …** in einer Partie und die Auswahl im Fernschach diese Engine vor |
| Menschliche Züge | Maia – was ein Spieler deiner Wertung gezogen hätte |

Eine Analyse, die du mit **Analysieren …** anforderst, darf jede eingeschaltete UCI-Engine
nehmen; die Rolle entscheidet nur, mit welcher der Dialog öffnet.

Vergeben werden sie oben auf der Engines-Seite. **Es gibt keinen Ersatz.** Ist die Engine, die
eine Rolle hält, abgeschaltet, gelöscht oder auf einer Maschine, die nicht verbunden ist,
läuft diese Rolle nicht, und die App sagt, welche Engine und warum. Keine andere Engine
übernimmt stillschweigend.

Eine Installation ohne Maia verliert etwas, statt zu scheitern: Dir fehlen die Vorhersagen
menschlicher Züge, nicht die Bewertung.

Was jede Rolle kostet und wann sie läuft, steht unter [Analyse](../guide/analysis.md).

## Eine Engine testen { #testing-an-engine }

**Abfragen**, neben **Pfad** im Bereich einer Engine, startet, was im Feld steht, und sagt,
was geantwortet hat: den Namen der Engine und wie viele Optionen sie meldet – oder warum sie
nicht gestartet ist. Geprüft wird der Pfad, wie er im Feld steht; du kannst also einen neuen
ausprobieren, bevor du **Änderungen speichern** drückst. Nimm es auch, nachdem die Engine
aktualisiert wurde: Es liest die gemeldeten Optionen neu ein. Ein Maia-Modell lädt zuerst
sein Netz, die Abfrage dauert dort einen Moment.

Der Rest steht im Bereich unter **Mehr Einstellungen**.

- **UCI-Optionen** listet, was die Datei meldet. Das Suchfeld über der Liste filtert nach
  Namen, und **Nur gesetzte** zeigt nur die Optionen, die für diese Engine gespeichert sind.
- **Testlauf** lässt diese Engine eine Stellung rechnen und zeigt, was zurückkam. Stell
  **Stellung**, **Knoten** und **Varianten** ein; eine Maia-Engine bietet stattdessen
  **Wertungen**.

Eine Engine, die ein Runner anbietet, ist hier bis auf ihren Namen nur lesbar, und ihr
Testlauf wird abgelehnt, statt zu starten, was *dieser* Host unter dem Pfad liegen hat.
Maßgeblich ist die Konfigurationsdatei des Runners.

## Kapazität { #capacity }

Wie viele Engine-Prozesse eine Maschine gleichzeitig laufen lässt, ist eine Eigenschaft der
Maschine, und deshalb wird es im Bereich der Maschine eingestellt, nicht in dem einer
Engine: **Gleichzeitig laufend** für die Maschine, auf der Blunderbase läuft, die Slots
jedes Remote Runners, und eine Bilanzzeile, die das gegen die Kerne aufrechnet, mit den
`Threads`, die die Engines verlangen. Der Bereich einer Engine legt nur fest, was ein Prozess
kostet. Das Ganze steht unter [Wie viel gleichzeitig](runners.md#how-much-at-once).

## Eine Engine fürs Fernschach { #an-engine-for-correspondence }

Eine Fernschachsuche ist kein Auftrag aus der Warteschlange: Sie ist eine Engine, die
stunden- oder tagelang auf einer Stellung sitzt. Sie belegt, solange sie läuft, einen der
Prozesse, die **Gleichzeitig laufend** dieser Maschine erlaubt
([Wie viel gleichzeitig](runners.md#how-much-at-once)) – dieselben Plätze, die die
Analysedurchläufe nutzen; eine Suche, die tagelang läuft, ist also ein Platz, ohne den die
Warteschlange auskommt, bis du sie pausierst oder stoppst. Der Bereich dieser Maschine und
die Kapazitätsleiste der Fernschachseite zählen sie beide, das Warten der Warteschlange
hinter einer Suche ist also
nie ein Rätsel. Gib dem Fernschach **eine eigene Engine-Zeile** statt der, die deine
Durchläufe benutzen: eine Zeile mit hohem `Threads` und so viel `Hash`, wie du entbehren
kannst, und wähl sie unter **Suchen mit …** an der Stellung. Ändern der Optionen startet
ohnehin einen frischen Prozess, die beiden Zeilen kommen sich also nie in die Quere.

Weil jeder Platz gerade die Fernschach-Engine halten kann, bemisst die Bilanzzeile im
Bereich dieser Maschine jeden Platz mit der schwersten hier eingeschalteten Engine, solange der
Modus an ist: Vier Prozesse einer Zeile mit acht Threads sind zweiunddreißig Threads, und
die Zeile sagt, wann das mehr ist, als die Maschine hat. Setz `Threads` in der
Fernschach-Zeile mit dieser Summe im Kopf, oder senk die Obergrenze.

Zwei Dinge zum Speicher, bevor du `Hash` groß setzt. Eine **pausierte** Suche behält ihren
Prozess samt Hash, damit das Fortsetzen Sekunden statt Stunden kostet – die Kapazitätsleiste
der Fernschachseite sagt, wie viele geparkt sind und was jede hält, und Stoppen ist, was den
Speicher zurückgibt. Und **ein Neustart verliert jeden Hash**: Die Suchen kommen wieder, die
Bewertungen im Baum kommen wieder, aber jede Engine beginnt bei der Tiefe, die ihr letzter
Checkpoint festgehalten hat. Am Baum geht so oder so nichts verloren; das Ganze steht unter
[Fernschach](../guide/correspondence.md#pause-stop-and-what-survives).

Eine GPU-Engine wird genauso gezählt und teilt sich anders. Zwei Leela-Suchen gleichzeitig
sind zwei `lc0`-Prozesse auf einer Karte; sie teilen sich deren Speicher und deren Zeit,
jede ist also langsamer als eine allein, und eine Karte, die ein Netz bequem hält, hält
zwei vielleicht nicht. Verhindert wird es nicht – für eine lokale Engine gibt es keine
Grenze, wie viele Kopien laufen –, aber der Aufbau, der funktioniert, ist eine CPU-Engine
und eine GPU-Engine, die gleichzeitig suchen, jede auf ihrer eigenen Hardware.

**Aufgaben sind die andere Hälfte des Modus, und sie sind gewöhnliche
Warteschlangenarbeit.** Eine Aufgabe – ein begrenzter Blick auf eine Stellung, und das,
woraus eine [Erweiterung](../guide/correspondence.md#tasks-and-expansion) besteht – ist ein
`AnalysisRun` wie jeder andere: Sie zählt zusammen mit den Analysedurchläufen
und den Suchen gegen **Gleichzeitig laufend**, gibt ihren Platz nach ein, zwei
Minuten zurück, wo eine Suche ihn behält, und sie läuft auf dem Host, dem die Warteschlange
sie gibt – [Remote Runner](runners.md) eingeschlossen. Die
Engine, die du für eine Aufgabe wählst – in **Aufgabe einreihen …**, **Erweitern …** oder
**Teilbaum auffrischen …** –, darf also auf einem Runner liegen, und wo du einen Runner
hast, gehört sie dorthin: Die Aufgaben gehen auf die andere Maschine, und diese behält ihre
Kerne für die Suchen und die Durchläufe. Aufgaben stehen in der Mitte der Warteschlange, vor der
Analyse jeder importierten Partie und hinter einer, die jemand mit **Analysieren …**
angefordert hat und auf die er wartet, und untereinander gilt: die nächste Frist zuerst. **Warteschlange leeren** auf der
Analyseseite wirft die noch wartenden Aufgaben mit allem anderen hinaus, und jeder betroffene
Knoten sagt es.

Ideal ist eine eigene Maschine, und ein [Remote Runner](runners.md) ist der Weg dorthin:
Aufgaben werden ihm wie jeder Durchlauf zugeteilt, und eine Suche, die auf eine seiner
Engines gesetzt wird, läuft ebenfalls dort drüben und belegt einen seiner Slots. Nur ein
Runner, der über Polling verbunden ist, oder ein Browser-Tab nimmt keine Suche – seine
Verbindung trägt Warteschlangenarbeit und sonst nichts –, und die Auswahl sagt es. Gib dem
Runner dieselbe Sorgfalt wie einer lokalen Fernschach-Engine: eine Zeile in seiner
`runner.yaml` mit `Threads` und `Hash` für eine lange Suche bemessen, und Slots, bei denen
die Suchen mitgezählt sind.

## Die Engine im Browser { #the-engine-in-your-browser }

Gibt es gar keine Engine, bietet der Partiebildschirm **Browser-Engine einrichten** an –
anstelle des Dialogs **Analysieren …** und wenn du die fortlaufende Analyse einschaltest.
Das richtet diesen Browser als Runner ein, wartet, bis sein Stockfish registriert ist, und
gibt ihm die Rolle Analyse, falls sie noch frei ist. Die fortlaufende Analyse startet dann
von selbst; für eine eigene Analyse öffnet sich der Dialog **Analysieren …** mit der neuen
Engine, und eingereiht wird erst, wenn du darin **Analysieren** drückst. Du verlässt das
Brett dabei nie.

Eine Browser-Engine will Cross-Origin-Isolation, um mit mehreren Threads zu laufen. Hinter
einem Proxy ist das [`BLUNDERBASE_CROSS_ORIGIN_ISOLATION`](deploy.md#settings-worth-knowing).

## Maia { #maia }

Maia ist ein Modell menschlicher Züge im Stil von lc0: Es antwortet mit dem, was ein Spieler
einer bestimmten Wertung tatsächlich ziehen würde, nicht mit dem Besten. Es ist bewusst
nicht mitgeliefert, denn es ist ein Python-Paket samt Gewichten, die heruntergeladen und
nicht paketiert werden.

So verwendest du es:

1. Installier einen Maia-Build auf der Maschine, die ihn ausführen soll. In einem Container
   mountest du ihn hinein.
2. Registrier ihn mit **Art** `maia` und im Pfadfeld mit der ganzen Kommandozeile –
   einschließlich des Verzeichnisses mit den Gewichten, damit er seinen Cache liest und nie
   ins Netz geht:

   ```
   /engines/maia3/bin/maia3-5m --use-uci-history --cache-dir /engines/maia3/models --local-files-only
   ```

3. Gib ihm die Rolle **Menschliche Züge**.

Die Wertung, nach der Maia gefragt wird, ist eine einzige Einstellung der Anwendung,
**Einstellungen › Analyse**, und keine je Engine, damit nie nach zwei verschiedenen Spielern gefragt
wird. Sie ist auf 1100–2600 begrenzt, und eine Engine, die eigene Grenzen meldet, engt das
weiter ein.

Eine Maia steuert nie das Analysebrett – sie liefert eine Verteilung von Zügen, keine Suche.

## Von der Kommandozeile { #from-the-command-line }

Dasselbe ohne Browser, für eine Maschine ohne Bildschirm oder für ein Skript.

```console
$ blunderbase engines add sf-local stockfish --option Threads=4 --role analysis
engine 'sf-local' Stockfish 18 registered: uci at stockfish
serves the analysis role
$ blunderbase engines list
$ blunderbase engines remove sf-local
```

`add` fragt die Datei genauso ab wie die Seite. `--replace` aktualisiert die Engine dieses
Namens, statt abzulehnen; damit lässt sich der Befehl gefahrlos erneut ausführen, und so
folgst du einer Datei, die umgezogen ist. `--role` nimmt eine Rolle dem weg, der sie hält;
ohne die Option werden nur freie Rollen besetzt. Eine Engine, die ein Runner anbietet, lässt
sich hier nicht ändern.

Die Kommandozeile kennt jede Engine nur unter ihrer ID, nie unter dem Namen, den du ihr auf
der Seite gegeben hast: `add`, `remove` und `--engine` nehmen die ID, und `list` zeigt den
Namen der Seite und, wo beide sich unterscheiden, die ID in Klammern daneben.

Alle Optionen stehen unter [Kommandozeile](cli.md#engines).

## Engines auf einer anderen Maschine { #engines-on-another-machine }

Eine Maschine mit freien Kernen kann Engines für diese Installation ausführen, ohne eine
zweite Installation zu sein. Siehe [Maschinen](runners.md).
