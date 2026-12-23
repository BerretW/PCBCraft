# Od problému k vydání

Issue popíše konkrétní problém a akceptaci → Ready až po určení datových rizik → malá větev a regresní test → PR s výsledky → nezávislá revize a CI → schválený merge → ověřený verzovací tag → ruční provozní rozhodnutí o nasazení.

**Definition of Done:** prokázaná akceptace, zelené typy, sestavení, relevantní testy, kontrola bezpečnostních nálezů, žádná známá nová regrese, aktuální dokumentace a changelog, ověřená kompatibilita nebo otestovaná migrace s obnovou. Výsledky musí být reprodukovatelné a omezení přiznaná. Vygenerovaný kód není důkazem.

**Návrh pro vlastníka, bez změny administrace:** pro `main` vyžadovat PR, nejméně jednu nezávislou revizi, zrušení zastaralých schválení, vyřešení diskusí a úspěšné CI, E2E a bezpečnostní kontroly na aktuálním základu. Konkrétní názvy checků vybrat z prvního skutečného běhu. Zakázat force-push, smazání a běžné obcházení pravidel. Omezit vytváření/změnu release tagů na správce vydání, před publikací vyžadovat schválení. Dostupnost rulesetů a environment reviewers v soukromém repozitáři ověřit podle tarifu; není-li kontrola k dispozici, nevydávat automaticky.

**Navržený Projects board:** Backlog → Ready → In Progress → Code Review → Testing → Ready for Release → Released. P0 = únik, poškozování dat nebo blokující incident; P1 = vážná regrese či nekompatibilita; P2 = plánovaná funkce nebo údržba; P3 = odložitelná práce. Kategorie: CAD Engine, Schematic, PCB Editor, Autorouter, Library Management, EAGLE Compatibility, Backend, Security, Performance, UX/UI, Documentation, Technical Debt. Board ani pravidla větví tato větev nezřizuje.
