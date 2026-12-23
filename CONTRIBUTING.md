# Jak přispět

1. Významnou změnu spojte s Issue: popište problém, reprodukci (bez soukromých dat), očekávání a měřitelné akceptační kritérium. Pro nekompatibilitu přiložte minimální anonymní fixture.
2. Z aktuální `main` vytvořte `feature/*`, `fix/*`, `refactor/*` nebo `hotfix/*`. Pracujte po nezávisle ověřitelných krocích.
3. Používejte Conventional Commits, např. `fix(drc): detect invalid via clearance` nebo `test(xml): cover board outline roundtrip`.
4. Změnu pokryjte regresním testem a spusťte [před-PR kontroly](docs/TESTING.md). U dopadu na data uveďte kompatibilitu a obnovu; u měřitelné změny výkonu přiložte srovnatelné hodnoty před/po.
5. Otevřete PR do `main` s odkazem `Closes #…`, výsledky kontrol a známými omezeními. Bez nezávislé revize a zelených povinných kontrol neslučujte. Hotfix nemá výjimku z kontrol.

Nesdílejte produkční XML, výpisy databází, cookies, odkazy pro sdílení ani klíče v Issues, testech či přílohách. Bezpečnostní problémy hlaste [soukromě](SECURITY.md).
