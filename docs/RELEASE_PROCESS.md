# Vydání PCBCraftu

**Vydání není nasazení.** Workflow publikuje soubory ke stažení a volitelně image; nepřistupuje k produkční databázi, nemění server a neslučuje PR. Aktualizaci instalace schvaluje její správce podle [DEPLOYMENT.md](../DEPLOYMENT.md).

## Před prvním vydáním: ke schválení vlastníkem

- Chraňte `main`: pouze zkontrolované PR, nezávislý review, aktuální povinné kontroly CI, Browser E2E a Security. Po prvním běhu vyberte všechny jejich skutečné názvy jobů v pravidlech větve. Změny workflow, Dockerfile, lockfilu a bezpečnostních výjimek vyžadují zvláštní pozornost. Nepovolujte automatický merge.
- Omezte **vytváření** tagů `v*` na správce vydání a zakažte jejich přepis i odstranění. Workflow pro tag pochází z označeného commitu: samotný YAML proti neoprávněnému autorovi tagu nestačí.
- Předem založte prostředí GitHub Actions **`release`**, nastavte povinné nezávislé schvalovatele, zakažte vlastní schválení a obcházení pravidel; povolte pouze odpovídající tagy. Nevkládejte produkční tajemství. Job navíc ověří záznam schválení tohoto prostředí v API pro konkrétní běh; pouhé vytvoření prázdného prostředí publikaci nepovolí.
- Ověřte, že tarif a nastavení **soukromého** repozitáře povinné schvalovatele podporují ([omezení prostředí](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)). Pokud ne, stabilní automatické vydání ponechte zablokované. Alternativou je vlastníkem schválený ruční proces s nezávisle zaznamenaným souhlasem, dokončenými kontrolami stejného commitu a ověřením kontrolních součtů — nikoli odstranění kontrol z workflow.
- V BerretW/PCBCraft je povolena publikace do GHCR. Proměnná `PUBLISH_GHCR=false` vypíná publikaci stabilního image. Viditelnost balíčku spravuje vlastník zvlášť. Zápis do GHCR má jen publikační job. GitHub Release má vlastní oprávnění k zápisu obsahu.

Tyto administrátorské změny workflow samo neprovádí. Před prvním tagem rovněž uzavřete incident popsaný ve [výchozím auditu](SDLC_AUDIT.md); samotné odstranění souboru ani zelený sken nenahrazují rotaci údajů.

## Vývojové image

Workflow `docker.yml` pro push do main kontroluje úspěch CI, Browser E2E a Security pro stejný SHA v původním repozitáři. Ze Security převezme prověřený image (artefakt je dostupný jeden den), nahraje `sha-<prvních 12 znaků>` a pro aktuální main také `dev`. Po opravě přechodné chyby zopakujte nejprve neúspěšnou kontrolu a poté publikaci. Při expiraci artefaktu zopakujte také Security. Tento postup nespouští stabilní vydání ani změny serveru.

## Číslo verze a příprava změny

Jediný zdroj verze je `package.json` (`version`, výchozí hodnota `1.0.0`); lockfile je jeho odvozená kopie. Používejte SemVer: **PATCH** pro opravu, **MINOR** pro zpětně kompatibilní funkci a **MAJOR** pro nekompatibilní změnu. Vývojové verze mohou mít např. `1.1.0-dev.1`, `1.1.0-alpha.1`, `1.1.0-beta.1` nebo `1.1.0-rc.1`. Stabilní workflow na ně nereaguje.

1. Na pracovní větvi aktualizujte verzi a lockfile společně, např. `npm version 1.0.1 --no-git-tag-version --ignore-scripts`. V PR doplňte `CHANGELOG.md`, změny datové kompatibility, dopady migrací a postup obnovy. Existující aplikované SQL migrace nepřepisujte; přidejte novou očíslovanou migraci. Při nekompatibilní migraci určete zálohu nutnou pro návrat.
2. Na nejnovějším Node 22 s npm `11.19.0` spusťte `npm ci --ignore-scripts`, `npx --no-install playwright install chromium` a `npm run check`. Na čistém Linuxu použijte `playwright install --with-deps chromium`. Výsledky browserových, bezpečnostních a obrazových kontrol ověřte v PR; nezveřejňujte vydání, pokud jsou zablokované.
3. Po ručním schválení a sloučení do `main` vyberte konkrétní prověřený commit. Před vytvořením tagu zkontrolujte jeho `package.json`, changelog a opravné migrace. **Jen oprávněný správce vydání** vytvoří nový anotovaný (případně podepsaný) tag a odešle právě ten: např. `git tag -a v1.0.1 <schválený-commit> -m "PCBCraft 1.0.1"` a `git push origin refs/tags/v1.0.1`. Již zveřejněný tag nepřesouvejte.

## Co se stane po vytvoření tagu

1. `release.yml` ověří přesný formát `vX.Y.Z` bez předních nul, shodu s oběma záznamy verze v lockfilu a příslušnost commitu k historii `main`.
2. Na označeném commitu opět spustí celé `ci.yml`, `e2e.yml` a `security.yml` pomocí `workflow_call`. Žádná z těchto kontrol nemá zápis do repozitáře ani produkční tajemství. CI sestaví `dist/`, `server.js`, ověří Compose a Docker build. CI archivuje konzolové testovací reporty; E2E poskytuje vlastní report a diagnostiku.
3. Schvalovatel zkontroluje commit, rozdíl od poslední stabilní verze, kompatibilitu a výsledky **tohoto běhu**. Teprve poté schválí prostředí `release`. Bez schválení se nic nepublikuje.
4. Schválený stabilní image po kontrole Trivy získá tagy `vX.Y.Z` a `X.Y.Z`. Jen nejvyšší stabilní Git tag aktualizuje také `latest`. Kontroluje se ID image po stažení.
5. GitHub Release obsahuje generované release notes, `pcbcraft-vX.Y.Z.tar.gz` (frontend, server, migrace a npm manifesty), `SHA256SUMS` a při GHCR také `image-reference.txt` s odkazem podle digestu. Balíček neobsahuje `node_modules`, DB ani tajemství; pro běh mimo image do něj nainstalujte produkční závislosti `npm ci --omit=dev --ignore-scripts`. Vestavěné zdrojové archivy GitHubu nejsou vlastními distribučními artefakty tohoto workflow.

Stáhněte všechny vydané assets do jednoho adresáře a před rozbalením spusťte `sha256sum --check SHA256SUMS`. Odkaz z `image-reference.txt` použijte pro stažení konkrétního obsahu, nikoli jiné sestavy stejné verze. Kontrolní součet detekuje poškození souboru; nenahrazuje kontrolu původu vydání. Po síťovém selhání zopakujte selhané joby původního běhu až po kontrole stavu GitHub Release/GHCR. Publikované vydání neopravujte přepsáním souborů: opravte kód přes PR a vydejte další verzi.

## Co kontroly pokrývají

| Brána | Rozhodnutí a dostupné podklady |
| --- | --- |
| `npm audit` | Blokuje známé HIGH/CRITICAL v lockfilu včetně vývojových závislostí; JSON v artefaktu `dependency-reports`. Nespouští automatické opravy. |
| Licence | Kontroluje i volitelné platformní balíčky. Neznámé, chybějící nebo dosud neposouzené licence selžou; přesná výjimka pro `clipper-lib@6.4.2` ověřuje text Boost licence. Inventář `licenses.tsv` vyžaduje lidské posouzení distribučních povinností, nejde o právní stanovisko. |
| Statická analýza | Semgrep Community Edition, připnutá pravidla JS/TS/Express/React, nálezy závažnosti `ERROR` blokují vydání. Sken probíhá lokálně v runneru bez sítě; výsledek v `static-analysis`. Nejde o úplnou analýzu všech toků aplikace. |
| Tajemství | Gitleaks CLI pro prohledání dostupné Git historie včetně větví/tagů. Výstup je redigován; při nálezu nejprve tajemství odvolejte, teprve pak řešte historii s vlastníkem. Nespoléhejte na odhalení každé přístupové fráze. |
| Image | Trivy porovnává OS i aplikační balíčky vytvořeného image s databází známých zranitelností. HIGH/CRITICAL blokují (i bez opravy), JSON v `image-scan`. Selhání stažení databáze není úspěšný sken. |
| Nightly | Denně ve 02:23 UTC na výchozí větvi nebo ručně: coverage včetně regresí referenčních projektů, CAD benchmarky, znovu browserové E2E. Výsledky měření a coverage ukládá `nightly-regressions` na 30 dní. |

Bezpečnostní joby používají lokálně spouštěné nástroje a běžné Actions artefakty, neplacenou alternativu k placeným funkcím GitHub Code Security/Secret Protection a ke komerčnímu hostovanému skenování. Zdrojový kód neodesílají externímu skeneru; npm audit komunikuje s registry o balíčcích. Platí limity minut, úložiště artefaktů, registry a GHCR dle tarifu. Dependabot týdně připravuje PR pro npm, akce a Dockerfile; **neslučuje je**. Digests skenovacích image uvnitř shellových kroků a commit s pravidly Semgrep aktualizujte zvlášť kontrolovaným PR.

## Docker Hub

Vlastník připraví veřejný repozitář `pcbcraft`, proměnnou GitHub Actions `DOCKERHUB_USERNAME` s Docker ID a repository secret `DOCKERHUB_TOKEN` s oprávněním čtení a zápisu. Přihlašovací údaje nepatří do Git historie, issue ani Portaineru. Po publikaci do GHCR se stejný zkontrolovaný image nahraje se stejnými tagy na Docker Hub a po stažení se ověří ID. Chybějící údaje způsobí výslovné varování a přeskočení zrcadla. Chybné přihlášení nebo neshoda image ukončí úlohu chybou. Po doplnění konfigurace spusťte znovu workflow `docker.yml` na main, dokud je dostupný odpovídající artefakt Security. Stabilní tagy dál vyžadují schválení vydání.
