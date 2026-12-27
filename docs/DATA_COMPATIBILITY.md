# Kompatibilita dat EAGLE

Testovaný formát je **EAGLE 9.6.2 XML**. PCBCraft není bezeztrátový editor libovolného souboru EAGLE. Originály uchovejte, pracujte na kopii a před výrobou nezávisle ověřte exportovanou desku, Gerbery i vrtání.

## Referenční projekty

Po `npm ci --ignore-scripts` a `npx playwright install chromium` spusťte
`node --test tests/eagle-roundtrip.test.mjs`. Produkční importér a exportér
pracují se skutečným XML DOM v Chromiu. Testy pouze čtou původní soubory
z `example data`; nepotřebují běžící server, databázi, síť ani přihlášení.

| Dvojice `.sch` + `.brd` | Listy / součástky schématu / osazené prvky | Signály / úseky tras / prokovy | Fyzický obrys |
| --- | ---: | ---: | --- |
| `PICO_VGA` | 1 / 40 / 32 | 103 / 716 / 47 | 99,06 × 99,06 mm; součást pouzdra `P65_Edge/EDGE` |
| `SBC_65C02_IRQ_BigBoard_v11-2-2` (Project65) | 4 / 139 / 77 | 151 / 3 694 / 282 | 196,85 × 132,08 mm; vrstva 20 přímo na desce |

**Import → model → export → opětovný import.** Porovnáváme umístění a hodnoty součástek, příslušnost k listům, segmenty sítí, štítky, uzly, mřížky, geometrii desky, průměr a rozsah vrstev prokovů, nastavení a pořadí vrcholů polygonů, třídy sítí a jejich izolační vzdálenosti. Velikost fyzické desky se počítá z uzavřeného obrysu včetně transformovaných prvků pouzder, bez náhradního obdélníku.

Nezávislá kontrola zdrojového a exportovaného XML navíc ověřuje, že shodná chyba při obou importech nezakryje ztrátu: pin musí patřit správné síti, segmentu, listu, součástce a hradlu; pad správnému signálu a prvku. Kontrola zachovává rovněž vrstvy, souřadnice, trasy, prokovy, polygony, geometrii padů/pinů, varianty zařízení, vazby hradlo–symbol a hradlo/pin–pad. Samotné počty by přehození dvou padů nezachytily.

Každou z 37 knihoven vložených ve schématech testujeme také samostatně exportem a reimportem `.lbr`: celkem 985 variant zařízení včetně názvů technologií, `uservalue` a mapování pinů na pady. Tři dodané `.dru` ověřují efektivní pravidla, matici vzdáleností, aktivní vrstvy a zachování původních párů klíč–hodnota. Dvě moderní úlohy JLCPCB `.cam` ověřují validaci JSON a přiřazení výstupů k obrysu i vnějším/vnitřním vrstvám.

## Hranice ověření a známé ztráty

- Interní ID a časy knihoven se regenerují. Rozložení XML není součástí kontraktu. Export geometrie používá čtyři desetinná místa (souřadnice v mm); rotace se mohou zaokrouhlit na celé stupně. Automatický průměr padu/prokovu se může zapsat vypočtenou hodnotou.
- Testujeme **čísla vrstev geometrie**, ne zachování celé tabulky vrstev, uživatelských barev, viditelnosti nebo výplní. Úseky na vrstvě 19 nepovažujeme za měď; vzdušné spoje se znovu počítají.
- Identita knihovny a definice je dána názvem, nikoliv managed URN. Project65 má dvě knihovny `rcl`; při společném exportu se sloučí a při kolizi názvů vyhrává poslední definice. Samostatný export rozliší obě knihovny. V projektu s kolizemi ověřte přiřazení definic ručně.
- Vložené schématické knihovny ztrácejí část metadat technologií, popisů a příznaků, které nese samostatný `.lbr`. Atributy technologií, polygony pouzder, zakřivené strany polygonů, libovolné atributy součástek, sběrnice, detailní značení rámečků, průchody autorouteru ani neznámé XML nemají garanci bezeztrátového přenosu. Binární EAGLE netestujeme.
- Pracovní `widthMm`/`heightMm` mohou být odvozeny z maximální souřadnice nebo výchozí velikosti; **nejde o fyzickou velikost obrysu**, zejména u záporných souřadnic a obrysů v pouzdrech.
- Export `.dru` může přidat výchozí klíče a lokalizované popisy. Zachování klíče neznamená, že DRC implementuje kontrolu výrobce. `.cam` lze validovat a stáhnout jako text; PCBCraft nespouští libovolnou CAM úlohu a negarantuje ekvivalenci výrobních výstupů. `.pro` není ověřovaný formát projektu.
- Nespouštíme Autodesk EAGLE, validátor DTD ani externí DRC/CAM. Ke každé závažné chybě importu/exportu přidejte regresi s nezávislým očekáváním elektrického propojení nebo rozměrů. Neaktualizujte pouze počty ve fixture.

[Výkonnostní měření](../benchmarks/README.md) nenahrazuje kontrolu interoperability.

- Nastavení přechodů tras na pady/via se zachovává v komentáři `PCBCraft-pad-transition` u třídy sítě, nikoli ve standardním atributu EAGLE. CAM Gerber z PCBCraft zahrnuje odvozenou měď. Přepočet CAM v externím EAGLE tento rozšířený tvar nezahrne.
