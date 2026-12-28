# Eine Partie analysieren

## Durch die Partie gehen { #move-through-the-game }

← und → gehen einen Zug vor oder zurück, ↑ und ↓ springen zum vorigen und nächsten
markierten Zug, Pos1 und Ende an Anfang und Ende. Die Leertaste setzt den besten Zug der
Engine aufs Brett – den der laufenden Engine, wenn sie an ist, sonst den der Analyse. ↵
spielt den nächsten Zug der Partie und verlässt dafür eine Variante, in der du gerade stehst:
Leertaste, Leertaste, ↵ – erst die Idee der Engine nachspielen, dann mit der Partie weiter.
`F` dreht das Brett, `[` und `]` öffnen die vorige und die nächste Partie deiner Liste. Die
vollständige Tastenliste steht unter [Einstellungen](settings.md).

Die Bedienelemente stehen rund um das Brett statt darunter. Die Zeile mit dem Namen deines
Gegners, über dem Brett, trägt die drei Dinge, die ändern, was das Brett *zeigt* – drehen,
Hinweise und die Tastatur zum Tippen eines Zuges, jedes hervorgehoben, solange es an ist –
und zuletzt, hinter einem dünnen Strich, die Bretteinstellungen; ihr **⌄** sagt, dass sie
ein Fenster öffnen. Die Zeile mit deinem eigenen Namen, unter dem Brett, trägt, wo du in der
Partie stehst und was die Stellung wert ist. Die Zeile darunter ist das, was du mit der
Partie machst – **Kommentieren**, **Üben …** –, und ganz rechts stehen zwei Gruppen
zusammenhängender Schaltflächen: **⏮ ◀ ▶ ⏭** gehen durch die Partie, **‹⚐ ⚐›** springen zum
vorigen und nächsten markierten Zug. Eine Schaltfläche, die nirgends hinführt (⏮ am
Anfang), verliert ihre Fläche und sagt dir, warum, wenn du auf sie zeigst. Was eine Partie
selten braucht, etwa der Weg zurück zum Explorer, liegt hinter dem **⋯**.

Die Linie zwischen dem Brett und der Spalte rechts davon lässt sich ziehen; zeigst du auf
sie, wird ihr Griff blau. Erreichst du sie mit Tab, verschieben die Pfeiltasten sie ein
Stück, und ein Doppelklick setzt sie auf den Anfang zurück. Die Breite merkt sich dieser
Browser. Brett und Zugspalte behalten jeweils eine Mindestbreite, keins von beiden lässt
sich also wegdrücken.

Die Titelleiste sagt, woher die Partie kommt und wer sie gespielt hat: zuerst die Liste,
aus der du sie geöffnet hast – **Partien**, ein gespeicherter Filter wie **Partien ›
Losses as black** oder **Sammlungen › Liga 2026** –, dann als Titel der Seite die
beiden Spieler. Ein Klick auf die Liste führt dorthin zurück, mit Filtern, Sortierung und
Seite, wie du sie verlassen hast. Auf dem Telefon steht in der Leiste stattdessen
**‹ Partien** (oder **‹ Sammlungen**).

Die Zeile darunter beschreibt die Partie: die Eröffnung, ihr ECO-Kürzel, die Herkunft, die
Bedenkzeit, das Datum, an dem sie gespielt wurde, und den Ausgang. Bei einer Lichess- oder
Chess.com-Partie ist die Herkunft ein Link, erkennbar am **↗**, der die Partie auf der
Seite in einem neuen Tab öffnet; auf dem Telefon ist derselbe Link der Pfeil neben der
Schaltfläche **PGN kopieren**.
Hast du die Partie aus einer Liste geöffnet, führen **‹ ›** am Anfang der Zeile zur
vorigen und nächsten Partie dieser Liste (`[` und `]`); in einem breiten Fenster steht der
Name der Liste daneben.
Kommst du aus einer [Liste grober Patzer](stats.md#open-the-blunders-behind-a-row), führen
sie stattdessen zum vorigen und nächsten groben Patzer; daneben steht, wo du in der Liste
bist (**4 / 66**).
Steckt die Partie in einer [Sammlung](collections.md), steht auch deren Chip dort
und öffnet die Partienliste, auf diese Sammlung gefiltert. Wie die übrigen Angaben der Zeile weichen die Chips, wenn
das Fenster zu schmal für sie wird.

Eine Chess960-Partie oder eine, die aus einer aufgebauten Stellung begann, beginnt auch auf
dem Brett in dieser Stellung, und ihre Züge werden von dort an gezählt: Ist in der
Ausgangsstellung Schwarz am Zug, und zwar im 12. Zug, beginnt die Zugliste mit `12…`.
**PGN kopieren** schreibt die Ausgangsstellung mit in den Export (`SetUp` und `FEN`), damit
ein anderes Programm die Partie genauso wieder einliest.

## Was die Markierungen bedeuten { #what-the-badges-mean }

Jede Zeile der Zugspalte trägt die Zugnummer in einem schattierten Rand, daneben den Zug
von Weiß und den von Schwarz in je einer Zelle. Wurde mit Uhr gespielt, steht am rechten
Rand jeder Zelle die Uhr, wie sie nach diesem Zug stand – unter 20 Sekunden in Orange. Der
Zug, auf dem das Brett steht, füllt seine Zelle blau, und die Nummer seiner Zeile wird
ebenfalls blau.

**Zeit | Eval** in der Titelleiste der Spalte zeigt statt der Uhr die Bewertung nach jedem Zug.
Die Wahl gilt auch für die nächste Partie. Auf dem Handy findest du sie hinter dem **⋯** unter
dem Brett. Es gibt sie, sobald die Partie analysiert ist, aber nicht, solange die Engine
ausgeblendet ist, du Fehler verbesserst oder eine Übungspartie spielst.

Die Zugspalte kennzeichnet Züge mit `??`, `?`, `?!` oder `!` und färbt die betroffenen
Züge ein. Von einem zum nächsten kommst du mit ↑ und ↓ oder den Schaltflächen unter dem
Brett, oder mit einem Klick auf eine Markierung im Bewertungsverlauf; auf dem Handy listet
sie außerdem der Reiter **Bewertung**, ihre Zahl steht auf dem Reiter. Wann ein Zug welche
Markierung bekommt, steht unter [Analyse](analysis.md). Ein Zeichen, das [du selbst](#symbols)
einem Zug gibst, ersetzt das der Engine. Die Titelleiste der Spalte,
**Züge**, nennt die Zahl der Halbzüge und trägt ganz rechts **PGN kopieren** (das
Kopiersymbol, oder `C`): Es legt die ganze Partie als PGN in die
Zwischenablage, und das Symbol wird zum Haken, sobald das geklappt hat. Deine Kommentare,
Symbole, Pfeile und angehefteten Varianten zu dieser Partie kommen mit, so geschrieben, wie
andere Schachprogramme sie lesen. Die Bedenkzeiten bleiben weg. Willst du eine Partie ohne deine Notizen
weitergeben, nimm **PGN ohne Notizen kopieren** hinter dem **⋯** unter dem Brett; den Eintrag gibt
es, sobald es etwas wegzulassen gibt.

## Der Bewertungsverlauf { #read-the-evaluation-graph }

Die Kurve unter dem Brett ist die Bewertung Zug für Zug, auf dem Reiter **Bewertung**
dieses Felds; ein Klick darauf springt an die Stelle. Drei feine Linien geben ihr einen
Maßstab in Bauern, derselben Einheit wie die Zahl, die beim Darüberfahren erscheint: `0`
auf der Mittellinie, `+3` und `−3` auf den Linien darüber und darunter. Gezeichnet wird
die Gewinnchance, darum läuft ein Vorsprung von mehr als drei Bauern zum Rand hin flach
aus, statt über ihn hinauszuschießen. **nur meine**, rechts neben den Reitern, markiert auf der Kurve nur deine eigenen Fehler. Form und Markierungen der Kurve
sind Bretteinstellungen. Als Balken gezeichnet trägt eine Säule, deren Stellung ein
erzwungenes Matt ist, ein `#` an der Spitze, sofern sie breit genug dafür ist.

## Die Bedenkzeit je Zug { #see-how-long-each-move-took }

Wurde die Partie mit Uhr gespielt, hat das Feld einen zweiten Reiter, **Bedenkzeit**: eine
Säule je Zug, Weiß nach oben und Schwarz nach unten, so hoch, wie der Zug an Bedenkzeit
gekostet hat, mit denselben Markierungen für Fehler und grobe Fehler wie beim
Bewertungsverlauf. Die Skala ist gestaucht: Ein kurzer und ein langer Zug unterscheiden
sich in der Höhe, aber ein einzelnes sehr langes Nachdenken drückt den Rest nicht platt;
mehr als zwei Minuten werden als zwei Minuten gezeichnet. Eine feine Linie auf jeder Seite
zeigt das Inkrement; eine Säule darunter ist ein Zug, der Zeit gewonnen hat. Neben dem
Diagramm stehen statt der Genauigkeitswerte für jeden Spieler die durchschnittliche
Bedenkzeit, die längste Bedenkzeit und die Restzeit am Ende – wer auf Zeit verloren hat,
steht bei `0:00` –, und zeigst du auf eine Säule, siehst du die Zugnummer und die
Bedenkzeit; der Zug selbst und seine Uhr stehen in der Zugliste daneben. Der erste Zug
jeder Seite fällt vor dem Start der Uhr und zählt nicht. Ein Klick springt an die Stelle,
wie beim Bewertungsverlauf. `T` öffnet diesen Reiter, `V` führt zurück zur **Bewertung**.

## Engine-Varianten und die Vorschau { #engine-lines-and-the-preview }

Die Varianten unter dem Brett stammen aus der gespeicherten Analyse, so viele, wie sie
behalten hat: voreingestellt zwei bei der Analyse, die jede Partie beim Import bekommt, bei
einer angeforderten so viele, wie du gewählt hast. Fahr mit der Maus über eine, und sie
wird auf dem Brett gezeigt, so wie du es eingestellt hast: Das Auswahlfeld mit dem Auge in
der Titelzeile des Felds (**Pfeile**, **Überlagerung**, **Abspielen**, **Vorschaubrett**
oder **Aus**) legt das fest, alles Weitere steht unter **Variantenvorschau** in den
Bretteinstellungen.

## Genauer hinsehen lassen { #ask-for-a-deeper-look }

**Analysieren …** rechts in der Titelzeile des Engine-Felds auf dem Reiter **Analyse**, oder
`A`, öffnet einen Dialog, der eine eigene Analyse dieser Partie einreiht. Ist die Engine ausgeblendet, fehlt das Feld, und die
Schaltfläche rückt in die Zeile unter dem Brett. Die Analyse zieht an jeder Importanalyse
vorbei, die noch wartet, und die Schaltfläche dreht sich, bis sie fertig ist. Bis dahin
öffnen weder die Schaltfläche noch `A` den Dialog ein zweites Mal. Das Quadrat daneben
bricht die Analyse ab, ob sie noch wartet oder schon rechnet, und nichts davon bleibt
übrig — die Partie ist so, wie sie vor der Anfrage war. Ist die Analyse-Warteschlange
angehalten, zeigt eine Analyse, die noch nicht begonnen hat, **Pausiert** statt sich zu
drehen, und startet, sobald die Warteschlange weiterläuft; eine, die schon rechnet, läuft
weiter.

| | |
|---|---|
| **Engine** | Jede Engine, die eingeschaltet ist und UCI spricht, auf diesem Rechner und auf deinen Runnern. Beim Öffnen ist die mit der Rolle **Analyse** gewählt; eine, die nicht rechnen kann – ihr Programm fehlt, Maia liegt auf einem anderen Rechner –, ist ausgegraut, und der Grund steht unter den Engines |
| **Varianten** | Wie viele Kandidatenvarianten je Zug behalten werden, 1 bis 5. Leer nimmt die Variantenzahl der Importanalyse aus [Einstellungen › Analyse](settings.md#how-much-work-does-a-pass-do) |
| **Jeden Zug beenden bei** | Nach einer Zahl **Sekunden**, bei einer **Tiefe** oder nach einer Zahl **Knoten**. Der Dialog öffnet mit Tiefe 24; wechselst du zu Sekunden, stehen dort 5, bei Knoten das Budget der Importanalyse |
| **Züge** | **Dieser Zug** – der Zug, der zur Stellung auf dem Brett geführt hat, also der, dessen Markierung du gerade siehst; **Ab hier** – dieser Zug bis zum Ende; **Ganze Partie**, damit öffnet der Dialog. Die ersten beiden sind in der Ausgangsstellung ausgegraut |

Eine Analyse über die ganze Partie ist danach das, woraus die Partie gelesen wird,
Statistiken eingeschlossen; eine über einen Teil gilt für diese Züge und lässt den Rest,
wie er war. Die Titelzeile des Reiters **Analyse** sagt dann, was gelaufen ist, mit
den Voreinstellungen `d24` und `MPV 2`. Was der Dialog nicht einreihen kann – die Engine
ist ausgeschaltet, ein Runner ist weg –, sagt er in sich selbst, und nichts wird
eingereiht. Gibt es gar keine Engine, bietet er stattdessen an, Stockfish in diesem Browser
einzurichten; siehe [Engines](../operate/engines.md#the-engine-in-your-browser).

## Einen eigenen Zug ausprobieren { #try-a-move-of-your-own }

Spiel einen Zug auf dem Brett, und du bist in einer Variante; `Esc` bringt dich zur Partie
zurück. In der Zugliste steht sie unter dem Zug, den sie ersetzt: Was du statt `21.Sh2`
probierst, steht unter `21.Sh2`, und du siehst es, solange du auf diesem Zug bist. **Diese
Variante anheften** speichert sie mit der Partie: Dann steht sie immer in der Liste, ist beim
nächsten Mal wieder da und kommt mit in den PGN-Export.

Bist du ein paar Züge zu tief geraten, klick mit der rechten Maustaste auf einen Zug der Variante
oder halte ihn auf dem Handy gedrückt:

- **Bis hierher anheften** behält die Variante bis zu diesem Zug. Die Züge dahinter kannst du
  noch anklicken, bis du die Seite neu lädst.
- **Züge danach entfernen** behält diesen Zug und nimmt alles weg, was danach kommt.
- **Variante entfernen** nimmt die ganze Variante weg.

Zeigst du auf einen der beiden letzten Einträge, werden die Züge durchgestrichen, die wegfallen
würden. Hängt an einem davon eine Notiz, ein Symbol oder ein Pfeil, fragt Blunderbase erst nach:
Text und Pfeile bleiben dann als Notiz zur Partie erhalten, die Symbole nicht. Während du übst
oder deine Fehler verbesserst, gibt es das Menü nicht.

Schreibst du eine Notiz zu einem Zug in einer Variante oder gibst ihm ein Symbol oder einen
Pfeil, wird die Variante von selbst bis zu diesem Zug angeheftet.

Stehst du auf einer Ungenauigkeit, einem Fehler oder einem Patzer, zeigt die Liste darunter die
bessere Variante der Engine mit ihrer Bewertung. Ein Klick auf einen ihrer Züge bringt ihn aufs
Brett, ohne dass du vorher einen Zug zurückgehen musst.

Du kannst die Züge auch tippen. `M`, oder die Tastatur-Schaltfläche neben **Hinweise** über
dem Brett, öffnet ein kleines Feld in der Zeile darunter: Tipp `Sf3`, `exd5`, `O-O` oder `e8=D` – oder
schlicht `g1f3` –, und der Zug wird gespielt, sobald er nur noch eines bedeuten kann; eine
ganze Variante geht so als eine Folge von Zügen hinein. Schlagzeichen, Schach und `=` sind
freiwillig, die englischen Figurenbuchstaben gehen genauso (`Nf3`), und ein Zug, den zwei
Figuren machen könnten (`Sd2` mit zwei Springern), wird als mehrdeutig gemeldet, bis du die
Linie dazuschreibst. `↵` spielt das Getippte, wenn das Feld noch auf mehr wartet, `Esc`
schließt es. Solange das Feld den Cursor hat, bewegen die Pfeiltasten den Cursor und nicht
die Partie.

## Die eigenen Fehler verbessern { #retry-your-mistakes }

**Fehler verbessern** unter dem Brett, oder `R`, führt dich nacheinander zu jedem Fehler und
jedem groben Patzer zurück, der dir in dieser Partie unterlaufen ist, und fragt nach etwas
Besserem. Auf dem Telefon steht die Schaltfläche in der Leiste unter dem Brett. Das geht bei
jeder analysierten Partie, in der du selbst gespielt hast, ob die Engine ausgeblendet ist oder
nicht. Bei einer Partie, deren Urteil noch
[zurückgehalten](#read-a-game-without-the-engine) wird, suchst du deine Fehler so, bevor sie
dir jemand verrät.

**Alle** und **Grobe Patzer** oben in der Leiste legen fest, wonach gefragt wird: nach allen
Fehlern und groben Patzern oder nur nach den groben Patzern. Die Wahl gilt in diesem Browser
auch für die nächste Partie. Du kannst sie mitten in der Runde ändern; was du schon gelöst hast,
bleibt gelöst. Hat eine Partie Fehler, aber keinen groben Patzer, sagt die Leiste das und bietet
dir für diese eine Partie die Fehler an.

Schalte in der Leiste **Notizen** ein, um beim Durchgehen deiner Fehler mitzuschreiben. Das
[Notizfeld](#write-a-note) steht dann unter den Zügen (auf dem Handy unter der Leiste), beim
Zug, den du gespielt hast, und
zeigt, was du dazu schon geschrieben hast. Ist die Aufgabe beantwortet, wählst du mit **Dein
Zug** und **Besser** über dem Text, über welchen der beiden Züge du schreibst: warum du den
einen gespielt hast und warum der andere besser ist. Das Brett geht mit, und der bessere Zug
bleibt als Variante bei der Partie. Der Browser merkt sich den Schalter.

Auf dem Brett steht die Stellung vor dem Fehler, ein Pfeil zeigt den Zug, den du gespielt hast.
Die Züge danach fehlen in der Liste, ebenso Bewertung, Engine, Maia und Verlauf. Auch eine
Notiz oder eine Variante, die du dir zu dieser Stellung gemerkt hast, wartet so lange, denn oft
steht die Lösung darin. Der Reiter **Buch** zeigt weiter, wie oft du welchen Zug gespielt hast
und wie es ausging, lässt aber **Ø verschenkt** leer. Spiel einen Zug auf dem Brett, tipp ihn
mit `M` oder klick ihn im Buch an.

Ein Zug zählt, wenn er weniger verschenkt als die Schwelle für **Ungenauigkeit** unter
[Einstellungen › Analyse](settings.md#how-much-work-does-a-pass-do); die erste Wahl der Engine
muss es also nicht sein. Ein Zug, der nicht zählt, geht zurück, und die Leiste sagt, wie viel
Gewinnchance er gekostet hat. **Antwort zeigen** führt vor, was darauf gefolgt wäre; mit **▶**
oder `→` geht es von dort weiter, `Esc` bringt dich zur Aufgabe zurück. Hat die Analyse der Partie einen Zug nie betrachtet, rechnet
die Engine ein paar Sekunden live. Kann keine Engine antworten, sagt die Leiste das, und der
Versuch zählt nicht.

- **Tipp** kreist die Figur ein, die ziehen sollte.
- **Lösung zeigen** verrät den Zug.
- **Überspringen** hebt den Fehler für später auf. Was du dort notiert hast, bleibt bis dahin
  verborgen.

Ein Zug, der zählt, bleibt auf dem Brett stehen, und `→` geht weiter in die Fortsetzung. Hast du
einen Zug gefunden oder dir die Lösung zeigen lassen, stehen in der Leiste die beste Variante,
deine und die aus der Partie. Zeigst du auf eine davon, erscheint die Vorschau so, wie du sie für
die [Engine-Varianten](#engine-lines-and-the-preview) eingestellt hast; ein Klick auf einen Zug
darin bringt das Brett dorthin. Die Variante aus der Partie endet vor einem späteren Fehler, den
du noch nicht gelöst hast, denn sie würde dir die Lösung zeigen. Darunter stehen die [Art des Fehlers](stats.md#what-kind-of-blunder), was er gekostet
hat und wie lange du überlegt hast. **Erneut versuchen** fragt dieselbe Stellung noch einmal,
**Weiter** geht zur nächsten. Die Zahlen oben in der Leiste sind die Fehler: grün für im ersten
Versuch gefunden, gelb für später gefunden, ein Strich für gezeigt oder übersprungen. Ein Klick
führt hin.

Am Ende steht eine Liste, wie es bei jedem gelaufen ist und was du dazu geschrieben hast; von dort kannst du die verpassten noch
einmal angehen. **Stoppen**, oder `R`, beendet die Runde jederzeit. Gespeichert wird das
Ergebnis nicht.

## Von einer Stellung aus üben { #practise-from-a-position }

**Üben …** in der Leiste unter dem Brett, oder `P`, spielt die Stellung auf dem Brett gegen
den Computer aus. Der Dialog fragt drei Dinge:

| | |
|---|---|
| **Du spielst** | Weiß oder Schwarz. Er öffnet mit der Seite, die unten auf dem Brett steht |
| **Gegen** | Maia, oder jede eingeschaltete Suchengine – auf diesem Server, auf einem Runner oder in diesem Browser. Er öffnet mit Maia, wenn Maia antworten kann. Eine Engine, die gerade nicht antworten kann, ist ausgegraut, und der Grund steht unter der Liste |
| **Spielstärke** | Bei einer Engine mit Wertungsbegrenzung eine Wertung zwischen der niedrigsten und der höchsten, die sie annimmt, oder **Volle Stärke**. Er öffnet mit deiner Maia-Zielwertung. Die Begrenzung von Stockfish ist auf etwa eine Sekunde pro Zug abgestimmt. Eine Engine ohne Begrenzung spielt mit voller Stärke. Bei Maia steht hier stattdessen die **Maia-Stufe**, aus den Stufen, die unter [Einstellungen › Analyse](settings.md#what-is-maia-asked) eingestellt sind |
| **Bedenkzeit** | Wie lange eine Engine je Zug rechnet: eine halbe bis fünf Sekunden |

Ist der Computer am Zug, zieht er zuerst. Deine Züge spielst du auf dem Brett oder tippst
sie mit `M`. Die Engine rechnet die Bedenkzeit lang und spielt den Zug, den ihre
Wertungsbegrenzung auswählt. Maia spielt einen Zug, den Menschen ihrer Stufe in der Stellung
spielen, ausgewählt danach, wie oft sie ihn spielen – und macht deshalb auch ihre Fehler.

Solange du übst, sind Bewertung, Engine-Feld, Maia, Verlauf und Pfeile verborgen. Eine Leiste
an ihrer Stelle sagt, wer am Zug ist. **Engine zeigen**, oder `H`, holt sie zurück, ohne die
Partie zu beenden, und lässt die Engine live auf der Stellung rechnen, auf dem Reiter
**Live**. Verbirgst du sie wieder, hält sie an. **Zurücknehmen** nimmt deinen letzten Zug und die Antwort darauf zurück.
Die Partie endet von selbst bei Matt, Patt, zu wenig Material, der Fünfzig-Züge-Regel oder
dreifacher Stellungswiederholung.

**Stoppen**, `P` oder `Esc` beendet das Üben. Die Züge bleiben als Variante auf dem Brett:
Du kannst die Engine live rechnen lassen und nachsehen, wo es schiefging, oder die Variante
mit **Diese Variante anheften** behalten. Verlässt du die Variante oder gehst zur Partie
zurück, endet das Üben ebenfalls. Gespeichert wird nichts, solange du nichts anheftest.

## Die Engine live rechnen lassen { #run-the-live-engine }

Das Engine-Feld hat zwei Reiter, **Analyse** und **Live**: was die gespeicherte Analyse
gefunden hat, und was eine Engine jetzt gerade findet, ohne etwas zu speichern. Ein Klick
auf **Live**, oder `E` von überall auf dem Bildschirm, lässt die Engine auf der aktuellen
Stellung rechnen und wechselt auf **Live**. Solange sie rechnet, steht neben den Reitern ein
Quadrat: Ein Klick darauf, oder noch einmal `E`, hält die Suche an und wechselt zurück auf
**Analyse**. Du kannst auch einfach auf **Analyse** klicken, um dir die gespeicherten
Varianten anzusehen, während die Engine weiterrechnet – der grüne Punkt auf dem Reiter
**Live** pulsiert, bis du sie anhältst.

Auf dem Reiter **Live** sind der Name der Engine und die Variantenzahl in der Titelzeile
Auswahlfelder: Klick auf den Namen, um die Engine zu wählen, auf die Zahl, um
einzustellen, wie viele Varianten sie zeigt. Die Leertaste spielt ihren besten Zug aufs Brett.
Sobald du die Partie verlässt, wechselt das Feld von selbst auf **Live**, solange eine
Suche läuft – die gespeicherte Analyse hat die Stellung, in der du jetzt stehst, nie
gesehen.

Rechnet die Suche zehn Sekunden an derselben Stellung, steht sie auch in der Titelleiste,
neben der Analyse-Warteschlange: ein grüner Punkt, wie lange die Engine schon an dieser
Stellung rechnet, und wie viele Knoten sie sich angesehen hat. Zeigst du darauf, nennt sie
Engine und Tiefe. Hältst du die Suche an oder ziehst weiter, verschwindet die Anzeige und
kommt nach zehn Sekunden auf der neuen Stellung wieder. Auf dem [Brett](board.md) genauso.

## Was ein Mensch ziehen würde { #what-a-human-would-play }

Das Maia-Feld zeigt fünf Züge mit ihrer jeweiligen Wahrscheinlichkeit auf der gewählten
Spielstärke, nicht den besten Zug. Eine Variante gibt es dazu nicht; warum, steht unter
[Analyse](analysis.md). Die Stufe in der Titelzeile des Felds ist ein Auswahlfeld: Wähl dort
eine andere Stufe, oder **Alle Stufen nebeneinander**, um alle Spielstärken nebeneinander zu
sehen. `L` tut dasselbe, ein zweiter Druck kehrt zur gewählten zurück.

## Eine Partie ohne Engine lesen { #read-a-game-without-the-engine }

`⇧E` oder der Schalter **Engine ausblenden** in der Titelleiste nimmt jedes Engine-Urteil von diesem Bildschirm: den
Bewertungsbalken und die Bewertung, die `??`-Markierungen und die eingefärbten Zeilen, den
Verlauf, die Bereiche von Engine und Maia. Die Züge, die Uhren und deine Notizen bleiben,
und ebenso **Analysieren …**: Schreib erst auf, was deiner Meinung nach schiefging, dann
lass rechnen und vergleiche. Der Modus bleibt an, bis du ihn wieder
ausschaltest; alles dazu steht unter [Einstellungen](settings.md#hide-the-engine).

Eine Partie kann auch von selbst stumm ankommen: Ist unter
[Einstellungen › Analyse](settings.md#hide-the-engine-on-new-games) bei **Engine ausblenden bei** eine
Auswahl getroffen, wird eine neu importierte Partie mit einer dieser Bedenkzeiten analysiert,
zeigt aber nichts davon, und in der Zeile unter dem Brett steht eine Schaltfläche **Engine
zeigen**. Lies die Partie, dann drück sie –
von da an spricht diese Partie, und die anderen bleiben unberührt.

## Eine Notiz schreiben { #write-a-note }

Mit **Kommentieren** unter dem Brett oder mit `N` schreibst du Notizen, während du die Partie
durchgehst. Das Notizfeld steht dann unter den Zügen, bis du noch einmal auf die Schaltfläche,
auf das **×** im Feld oder auf `Esc` drückst. Nach einem Klick auf die Schaltfläche gehört die
Tastatur weiter dem Brett: Du gehst mit den Pfeiltasten durch die Züge und bewertest sie mit
`1` bis `6`. `N` setzt den Cursor in den Text. **Enter** speichert, **Shift+Enter** ist eine
neue Zeile. Notizen erscheinen in jeder Partie, die diese Stellung erreicht – siehe
[Notizen](notes.md).

Das Feld nennt den Zug, um den es geht. Geht das Brett weiter, zeigt es, was du dort
geschrieben hast. Gespeichert wird mit **Enter**, mit einem Klick irgendwo anders und wenn du zu einem
anderen Zug gehst, immer bei dem Zug, zu dem du geschrieben hast. Schlägt das Speichern fehl,
sagt das Feld es und behält deinen Text; **Notiz speichern** versucht es noch einmal. Bist du
schon weitergegangen, nennt eine Meldung den Zug: Geh dorthin zurück, und dein Text steht noch da,
solange du die Partie nicht verlassen hast. Die
Schlagwörter stehen unter dem Text. Leerst du den Text, bleiben Symbole, Pfeile und Schlagwörter
stehen; der Papierkorb löscht die ganze Notiz mit allem, was dazugehört. Bei einer Partie, die nicht in deiner Bibliothek ist, fehlt die Schaltfläche
**Kommentieren**, und der Reiter **Notizen** erklärt, warum. Auf dem Handy musst du nichts
einschalten: Das Feld steht oben im Reiter **Notizen**, und **Notiz** unter dem Brett bringt
dich dorthin.

Ist **Notizen teilen** eingeschaltet, hat eine gespeicherte Notiz neben dem Papierkorb ein
Link-Symbol. Es kopiert einen Link zu dieser Partie bei genau diesem Zug oder dieser
Variante – siehe [Eine Notiz teilen](notes.md#share-a-note).

### Symbole { #symbols }

Die sechs Zeichen über dem Text bewerten den Zug auf dem Brett: `!` gut, `!!` brillant, `!?`
interessant, `?!` zweifelhaft, `?` Fehler, `??` grober Patzer. Klick eines an oder drück `1`
bis `6`; dieselbe Taste nimmt es wieder weg. Ein Zug hat immer nur eines davon. In der
Zugliste ersetzt dein Zeichen das der Engine, in denselben Farben. Die Tasten wirken, solange
das Feld zu sehen ist.

Daneben stehen die Symbole, die du angepinnt hast, am Anfang `□` einziger Zug, `=` ausgeglichen,
`∞` unklar und `⊕` Zeitnot. Das **+** dahinter öffnet alle übrigen mit ihrer Bedeutung. Ein
Klick auf ein Symbol setzt es zum Zug, ein Klick auf die Nadel rechts daneben hält es neben den
sechs Zeichen fest, und ein zweiter nimmt es dort wieder weg. Angepinnt ist es auf allen deinen
Geräten. Unter der Liste legst du **eigene Symbole** an, die gleich angepinnt sind: bis
zu drei Zeichen und was sie für dich bedeuten, zum Beispiel `★` für *noch einmal ansehen*.
Nimmst du eines aus der Liste, bleibt es bei den Notizen stehen, die es schon tragen.

Ein Symbol braucht keinen Text. Es gehört zu diesem Zug in dieser Partie: Erreicht eine andere
Partie dieselbe Stellung, zeigt sie deinen Text und deine Pfeile, aber nicht das Symbol. Löst du
eine angeheftete Variante oder entfernst Züge daraus, verschwinden die Symbole an diesen Zügen mit
ihnen.

### Pfeile und Kreise { #arrows-and-circles }

Zieh mit der rechten Maustaste, um einen Pfeil auf das Brett zu zeichnen, oder klick ein Feld
rechts an, um es einzukreisen. `Shift`, `Alt` oder beide zusammen wechseln die Farbe, und wer
dasselbe noch einmal zeichnet, löscht es. Was du zeichnest, wird mit der Notiz gespeichert und
ist wieder da, sobald das Brett in dieser Partie auf der Stellung steht. Auf Handy und Tablet
schaltest du vorher im Notizfeld **Zeichnen** ein; der Finger zeichnet dann, statt Figuren zu
ziehen, bis du zu einem anderen Zug gehst.

Beim [Üben](#practise-from-a-position) und solange beim
[Verbessern der Fehler](#retry-your-mistakes) eine Aufgabe offen ist, helfen Pfeile nur beim
Denken und werden nicht gespeichert.

### Eine Notiz zur ganzen Partie { #a-note-about-the-whole-game }

Nicht jeder Gedanke gehört zu einem Feld. „Unausgeschlafen gespielt“, „der Plan war von der
Eröffnung an falsch“ – das ist über die Partie, und im ersten Zug geschrieben käme es in
jeder Partie wieder, die genauso begonnen hat. Deshalb gehört die erste Zeile im Reiter
**Notizen** immer dieser Partie selbst: ihre Notiz zur ganzen Partie, unter dem Etikett
*Partie*, oder – solange es keine gibt – eine leere Zeile, die fragt, worum es in der Partie
ging. Ein Klick darauf (oder `⇧N`) öffnet das Notizfeld für **die ganze Partie**. Eine
Partienotiz nennt keine Stellung und bleibt darum bei dieser Partie; Symbole und Pfeile hat
sie nicht. Ein Zug auf dem Brett, ein Klick auf die Notiz eines Zuges oder `N` richten das
Feld wieder auf die Stellung.

Eine Notiz, die aus einer anderen Partie stammt, weil jene dieselbe Stellung erreicht hat,
sagt das unter ihrem Text: **aus** jener Partie (**aus der Musterpartie**, wenn es nicht
deine ist) und, falls jene Partie über eine andere Zugfolge dorthin kam, mit dem Zug, an
dem sie geschrieben wurde. Diese Zeile ist ein Link und öffnet die andere Partie an genau
diesem Zug. Eine Notiz, die nur an der Stellung hängt, nennt stattdessen, wo sie entstanden
ist – **aus dem Explorer**, **vom Brett** oder **über MCP** – und führt zu dieser
Stellung im Explorer.

In beiden Fällen kommst du direkt zurück. Der Explorer bietet **← Zurück zur Partie**; eine
andere Partie zeigt in der Zeile unter dem Brett einen Knopf mit dem Namen der Partie, aus
der du kamst – **← phib — Hubert2001** –, und beide führen genau in die Stellung zurück, in
der du warst.

Beide Reiter tragen eine Zahl, damit du siehst, was hinter dem geschlossenen steckt:
**Notizen** zählt die Notizen zu dieser Partie, **Buch** die Züge, die das gewählte Buch von
der Stellung auf dem Brett kennt – **Buch 0** heißt, keine dieser Partien kam hierher.
Bei **Meister** und **Lichess** erscheint die Zahl, sobald das Brett auf einer Stellung stehen
bleibt und das Buch geantwortet hat.

Der Reiter **Buch** neben **Notizen** zeigt, wie es von der Stellung auf dem Brett aus
weiterging; `B` öffnet ihn. Die Auswahl in seiner Titelzeile bestimmt, aus welchen Partien:
**Meine Partien** (die Voreinstellung), **Meister** (Turnierpartien von Spielern ab 2200)
oder **Lichess** (gewertete Partien auf Lichess). Deine Wahl merkt sich dieser Browser.

Bei **Meine Partien** steht oben der Name der Eröffnung, in der die Partie gerade ist, und
ein Zug, der in eine benannte Eröffnung führt, zeigt ihren Namen in der Spalte
**Eröffnung**. Bei **Meister** und **Lichess** zeigt jeder Zug, wie viele Partien ihn
gespielt haben und wie sie für Weiß und Schwarz ausgingen; darunter stehen einige dieser
Partien, und ein Klick öffnet sie in derselben Ansicht wie im [Explorer](explorer.md). Ist
**Lichess** gewählt, öffnet der Regler-Knopf neben der Auswahl die Filter: welche
Bedenkzeiten und welche Wertungsbereiche zählen. Ist die Spalte schmal, treten erst
**Eröffnung** und dann **Ø verschenkt** zur Seite.

Beide fremden Datenbanken antworten erst, wenn Lichess verbunden ist; bis dahin bietet der
Reiter **Mit Lichess verbinden** an.

## Sammlungen { #collections }

**Sammlungen …** hinter dem **⋯** unter dem Brett legt diese Partie in eine
[Sammlung](collections.md) oder nimmt sie heraus. Es ist dieselbe Liste zum Abhaken wie
**Hinzufügen zu…** in der Partienliste, nur für diese eine Partie: Ein Haken nimmt sie in die
Sammlung auf, ein entfernter Haken nimmt sie heraus. **+ Neue Sammlung …** legt eine an, die
mit dieser Partie beginnt. Nimmst du eine Partie von Hand heraus, bleibt sie draußen, auch
wenn die Regel der Sammlung sie beim Import hineingelegt hatte.

## Der Fernschachbaum { #the-correspondence-tree }

Eine Partie, die du im Fernschach gespielt hast, trägt hinter dem **⋯** unter dem Brett den
Eintrag **Fernschachbaum**. Er öffnet den Baum, der während der Partie entstanden ist – die
Zugkandidaten, die Kommentare und das, was die Engines zu jeder Stellung gesagt haben – zum
Lesen, nicht zum Ändern: Der Baum ist mit der Partie eingefroren. Den Eintrag gibt es
nur bei diesen Partien und nur, solange der Fernschachmodus an ist; der Modus steht unter
[Fernschach](correspondence.md).
