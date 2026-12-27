# První projekt

1. Na čerstvé vlastní instalaci nastavte správce, jinak se přihlaste ke svému účtu. Verzi PCBCraft najdete v přihlašovacím dialogu; není totožná s verzí XML EAGLE.
2. V Control Panelu založte projekt nebo importujte SCH/BRD. Před importem uchovejte nezměněné originály a přidružené knihovny.
3. Ve schématu použijte **ADD**, vyberte variantu a zkontrolujte symbol, pouzdro a pinout. Ve správci vrstev ověřte viditelnost a zámky před posunem, rotací nebo routováním.
4. Na desce ověřte Ratsnest, ERC/DRC, obrys a výsledek přelití mědi. Hlášení nástroje nejsou certifikací vyrobitelnosti.
5. Po změně vyčkejte na dokončení synchronizace. Při chybě nepřepisujte jinou kopii a nezavírejte jedinou otevřenou verzi; exportujte lokální soubory. Před předáním projektu jej znovu otevřete a porovnejte s originálem podle [pravidel kompatibility](DATA_COMPATIBILITY.md).
6. Odkaz ke **čtení** umožňuje veřejný náhled, odkaz k **editaci** po přihlášení uděluje oprávnění ke konkrétnímu projektu. Neposílejte odkazy do veřejných hlášení. Více v [provozní příručce](../DEPLOYMENT.md).

## Pravidla desky a autorouter

V editoru desky spusťte `AUTO`. V horní části nastavení se zobrazí aktuální profil, skladba vrstev a minimální rozměry z pravidel desky.

1. Klikněte na **Správa DRU**. Načtěte soubor EAGLE `.dru` nebo vyberte profil výrobce. Zkontrolujte minimální šířku, vrtání, mezikruží, odstup od hrany a skladbu vrstev. Na kartě **Rozestupy** lze zvlášť upravit mezery mezi vodiči, ploškami a prokovy.
2. **Export .dru** stáhne i dosud nepotvrzené úpravy. **Zrušit** ponechá dosavadní pravidla i vypočtené varianty.
3. **Použít pravidla v AUTO** uloží pravidla do desky a vrátí vás do nastavení. Při zapnutém převzetí parametrů se upraví také výchozí hodnoty autorouteru. Při vypnutém převzetí stále platí minima desky a omezení jednotlivých tříd.
4. Zkontrolujte novou předběžnou kontrolu DRC. Dříve vypočtené varianty se po uložení pravidel zruší. Stávající měď, poloha součástek i obrys desky zůstanou beze změny.

Pro prázdnou dvouvrstvou desku se sběrnicemi vyzkoušejte v části 5 **Předvolba pro sběrnice** a **Jemné trasování**. Na rozpracované desce použijte **Jemné doroutování**. Výsledek se přenese na desku až po potvrzení **Použít variantu (End Job)**. [Opakovatelný test na BigBoard](../benchmarks/README.md#automatické-trasování-od-nuly) uvádí nastavení, výsledky a omezení.

## Přechody vodičů na pady a prokovy

V dialogu Net Classes, na kartě tříd, zvolte pro každou třídu sítě Přímý (výchozí), Kapkový (teardrop), Zaoblený nebo Lineární přechod. Délka 0,05–5 mm určuje největší prodloužení za okraj kontaktu (výchozí 0,6 mm). Změna se projeví na stávajících i nově trasovaných spojích, bez změny původní šířky trasy. Přechody se odvozují pouze na koncích přímých tras v centru padu/prokovu na odpovídající vrstvě. Nekolidující přechody jsou skutečná měď na plátně, při rozlití polygonů i v Gerberu. Když není dost místa, zůstane přímý spoj a DRC oznámí přeskočený přechod. Autorouter zatím nehledá náhradní cestu kvůli přeskočenému přechodu.

Pravidla tříd jsou uložena v XML komentáři PCBCraft (SCH i BRD), obnoví se po otevření v PCBCraft. Externí EAGLE/Fusion přechody nevygeneruje; pro výrobu použijte Gerber přímo z PCBCraftu. Přechody nemění vrtání ani masku. Přechody na obloucích, mimo střed kontaktu, mezi trasami různé šířky a detailní předvolby podle druhu kontaktu zatím nejsou podporovány.
