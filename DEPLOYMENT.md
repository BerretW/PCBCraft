# Nasazení na vlastní server

## Hotový image z GHCR

Na Linuxu amd64 potřebujete Docker s Compose v2 podporujícím `up --wait`, Bash, Python 3, curl a flock. Použijte stejný adresář, název Compose projektu, původní `.env` a stejného uživatele Dockeru jako dosud. Vlastní úpravy původního Compose (sítě, svazky, porty, vlastní název projektu) nejprve porovnejte s produkčním souborem. Na server nekopírujte zdrojový kód. Z ověřeného commitu stačí dva soubory a pro novou instalaci šablona `.env.example`.

```bash
cd /data/docker/elektron
# Použijte celý SHA prověřeného commitu z GitHubu.
rev=SEM_VLOZTE_SHA
url="https://raw.githubusercontent.com/BerretW/PCBCraft/$rev"
curl -fsSLo compose.production.yaml "$url/compose.production.yaml" &&
curl -fsSLo update.sh "$url/update.sh" &&
chmod +x update.sh
test -e .env || (umask 077 && curl -fsSLo .env "$url/.env.example")
```

Zkontrolujte `APP_DOMAIN` a soubory před spuštěním. Cloudflare Tunnel dál směrujte na `http://localhost:3004`. U soukromého balíčku použijte `sudo docker login ghcr.io -u UZIVATEL` a token classic s právem `read:packages`. Veřejný repozitář a viditelnost balíčku jsou samostatná nastavení.

```bash
sudo ./update.sh dev
sudo docker compose -f compose.production.yaml ps
curl -fsS http://127.0.0.1:3004/api/health
```

Po první instalaci ihned nastavte správce podle bodu 5 níže. Při přechodu z lokálního buildu nevytvářejte nový projekt ani nemažte volumes. Od přechodu používejte u příkazů Compose vždy `-f compose.production.yaml` včetně příkladů pro zálohu níže. Původní `compose.yaml` zůstává pro lokální build.

| Příkaz | Co se spustí |
| --- | --- |
| `sudo ./update.sh` | Hodnota `PCBCRAFT_TAG` v .env, výchozí je `latest` |
| `sudo ./update.sh dev` | Poslední prověřený vývojový build |
| `sudo ./update.sh 1.1.0` | Příklad konkrétní verze po vydání |
| `sudo ./update.sh sha-0123456789ab` | Příklad konkrétního buildu z main |
| `sudo ./update.sh rollback` | Předchozí lokálně uložený image, bez stahování aplikace |

Do prvního stabilního vydání nastavte pro běžné aktualizace v `.env` jeden řádek `PCBCRAFT_TAG=dev`. Pro stabilní kanál jej později změňte na `PCBCRAFT_TAG=latest`. Argument platí pro jedno spuštění. Skript neaktualizuje sám sebe, Compose ani běžící PostgreSQL. Před aktualizací zkontrolujte poznámky k vydání a zálohu. Pokud stažení selže, původní kontejner zůstane beze změny.

Při výměně image se uchová jedna předchozí verze lokálně. Po selhání startu nebo HTTP kontroly se skript pokusí obnovit tuto verzi a vrátí nenulový kód i při úspěšné obnově. Při první instalaci žádný starý image není. Návrat aplikace nevrací databázové migrace ani konfiguraci. Při nekompatibilním schématu použijte obnovu ze zálohy níže. Pro diagnostiku spusťte `sudo docker compose -f compose.production.yaml logs --tail=100 app db`.

## První instalace ze zdrojů

1. Na serveru nainstalujte Docker Engine a Docker Compose v2.
2. Použijte existující Cloudflare Tunnel s konektorem `cloudflared` běžícím přímo na stejném serveru. Pro veřejný hostname nastavte **Service URL: `http://localhost:3004`** (nikoli `https://localhost:3004`). Zapněte **Always Use HTTPS** pro návštěvníky.
3. Nahrajte celý repozitář do adresáře na serveru a v něm spusťte:

   ```sh
   cp .env.example .env
   # Upravte APP_DOMAIN v .env, pokud používáte jinou doménu.
   docker compose up -d --build
   ```

   `docker compose -d --build` není platný příkaz; pro sestavení a spuštění použijte `docker compose up -d --build`.
4. Sledujte start pomocí `docker compose logs -f app db`. Při prvním startu se vygenerují trvalá tajemství, spustí se PostgreSQL a server provede databázové migrace.
5. Otevřete `https://<APP_DOMAIN>` a dokončete jednorázové **Nastavení správce**. Teprve poté je dostupná registrace dalších uživatelů. Po přihlášení se vždy otevře Control Panel.

Při aktualizaci starší instalace bez správce se rovněž zobrazí úvodní nastavení. Můžete vytvořit nový účet správce, nebo zadat e-mail a současné heslo existujícího účtu a nastavit jej jako správce. Současné projekty a knihovny zůstanou zachované. Nastavení může dokončit pouze první úspěšný požadavek; není automaticky znovu dostupné po restartu. Dokončete je hned po nasazení, dokud máte přístup k nově vystavené instalaci pod kontrolou.

Aplikace obsluhuje pouze HTTP na portu **3004**, publikovaném na **127.0.0.1:3004** serveru. HTTPS pro návštěvníky a šifrovaný tunel zajišťuje Cloudflare; lokální certifikát není potřeba. Porty 80/443 se nepublikují a není nutné je otevírat ve firewallu.

`APP_DOMAIN` musí odpovídat skutečnému veřejnému hostname v tunelu (například `elektron.tirorin.site`, pokud používáte tuto doménu místo výchozí `elektron.tirorin.cz`). Veřejná adresa zůstává HTTPS a produkční session cookies zůstávají `Secure`.

Pokud `cloudflared` běží v kontejneru, `localhost` označuje tento kontejner, nikoli hostitele. Připojte jej do stejné Docker sítě jako aplikaci a nastavte Service URL na `http://app:3004`; loopback publikace je určena pro konektor běžící na hostiteli.

## Aktualizace

Aktualizace je ruční změna schválená provozovatelem. Nejdřív ověřte tag, výsledky kontrol, kontrolní součty, release notes a kompatibilitu migrací. Zaznamenejte stávající tag, ID/digest obrazu, Compose project name, konfiguraci a názvy skutečných volumes. **Před aktualizací** dohodněte servisní okno, zastavte nové zápisy (`docker compose stop app`, nikoli databázi) a pořiďte konzistentní zálohu mimo adresář buildu, s omezenými právy a šifrovaným úložištěm. Příklad pro POSIX shell, s předem připraveným neveřejným `$BACKUP_DIR`:

```sh
set -eu
umask 077
: "${BACKUP_DIR:?Nastavte samostatny chraneny adresar pro tuto zalohu}"
docker compose exec -T db sh -ec 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$BACKUP_DIR/db.dump"
docker compose run --rm --no-deps -T --entrypoint tar initialize-secrets \
  -C / -cf - db_secrets app_secrets > "$BACKUP_DIR/secrets.tar"
```

Samostatně zajistěte `.env`, konfiguraci tunelu a předchozí Compose soubory. Archivy, hesla ani klíče neukládejte do Gitu nebo Actions artifacts. Ověřte seznam archivu (`pg_restore --list`) a hlavně **skutečnou obnovu** do prázdné izolované PostgreSQL 17 bez produkčních připojení. Obnovte SQL s `pg_restore --exit-on-error --no-owner` do této DB, zkontrolujte projekty, knihovny, oprávnění, migrace a otevření známého SCH/BRD. Ověřte obnovitelnost obou tajemství bez výpisu hodnot. Pokud zkouška selže, nepokračujte.

Na ověřeném tagu sestavte `docker compose build app` nebo použijte schválený verzovaný obraz připnutý na digest v lokálním Compose override. Uchovejte starý obraz pod samostatným tagem. Spusťte `docker compose up -d --no-build` ve **stejném Compose projektu**. Server před nasloucháním aplikuje každou dosud nepoužitou migraci samostatně transakčně; při selhání se nespustí, dříve dokončené migrace ale již mohou být zapsané. Aplikované SQL neupravujte, přidávejte nové číslované soubory.

Ověřte `docker compose ps`, `curl --fail http://127.0.0.1:3004/api/health`, veřejné HTTPS přes tunel, login a otevření kontrolního projektu. Na vyhrazeném smoke projektu ověřte zápis, znovunačtení, oprávnění a export. Až poté povolte běžné zápisy a zaznamenejte výsledek, čas, digest a použitou zálohu.

### Rollback

Zastavte příjem zápisů a uschovejte stav po incidentu. Pokud je stará aplikace **prokazatelně kompatibilní s aktuálním schématem**, spusťte předchozí ověřený image s původní konfigurací a opakujte health a smoke test. Jinak obnovte předaktualizační dump a obě tajemství do **nových oddělených volumes** v izolované instalaci se starou verzí aplikace. Neobnovujte přes jedinou živou kopii. Ověřte projekty a přihlášení, dohodněte s vlastníkem zachování nebo řízené přehrání změn od zálohy a teprve po schválení přepněte provoz na obnovenou instanci. Původní volumes nemažte; prosté spuštění starého obrazu nevrátí SQL migrace.

Při přechodu ze starší Compose verze s Caddy použijte `docker compose up -d --build --remove-orphans`. Databázové volumes zůstanou zachované.

## Trvalá data a konfigurace

- PostgreSQL data: Docker volume `postgres_data`.
- Databázové a aplikační tajemství: Docker volumes `db_secrets` a `app_secrets`; vytvoří se automaticky při prvním spuštění.
- Doména: `APP_DOMAIN` v `.env`.
- Volitelná integrace Gemini/GitHub OAuth: odpovídající položky v `.env`.

Neodstraňujte volumes při běžné aktualizaci. Příkaz `docker compose down -v` smaže databázi i aplikační tajemství a nepoužívejte jej při nasazení ani aktualizaci. Zálohujte také `app_secrets`; ztráta aplikačního klíče zneplatní uložené Git tokeny.

## Přihlášení a sdílení

- Běžné používání aplikace vyžaduje přihlášení. Odhlášení nebo vypršení relace uzavře pracovní prostředí.
- Vlastník vytvoří přes **Sdílet** v detailu projektu odkaz **k prohlížení** nebo **k úpravám**.
- Prohlížecí odkaz otevře samostatný náhled desky a schématu bez přihlášení. Nezpřístupní knihovny ani ostatní projekty účtu a neumožňuje zápis.
- Editační odkaz nejprve vyžaduje přihlášení (případně registraci), pak udělí tomuto účtu právo upravovat daný projekt. Projekt se objeví v Control Panelu. Příjemce nesmí projekt smazat ani generovat další odkazy.
- Vytvoření nového odkazu stejného typu zneplatní předchozí odkaz. Již udělená oprávnění účtům zůstanou zachována. Odkazy považujte za důvěrné: jejich držitel může získat příslušný přístup.
- Zůstává dostupné přímé pozvání účtů podle e-mailu (adresát se může registrovat i později). Knihovny zůstávají soukromé vlastníkovi.

## Varianty součástek v knihovnách

EAGLE deviceset může obsahovat více variant zařízení s různými pouzdry a mapováním pinů. V dialogu **ADD** rozbalte součástku a vyberte variantu (např. rovný konektor nebo `/90`); hledání zahrnuje i názvy variant a pouzder. Variantu lze přepnout také v náhledu knihovny, editoru knihovny a inspektoru vložené součástky. Každá varianta má vlastní propojení pinů; u vícebranových zařízení vybírejte při úpravě CONNECT také bránu. XML import i export zachovávají všechny varianty. Starší projekty s názvem pouzdra místo identifikátoru varianty zůstávají čitelné.

Dialog **ADD** se při každém otevření zobrazí se sbalenými knihovnami. Hledání odpovídající větve rozbalí; dostupný je filtr THT, SMD a součástek bez pouzdra, samostatné náhledy symbolu a pouzdra a tlačítko **Sbalit vše**.

Ruční rozbalení zůstává zachované při pravidelné synchronizaci knihoven a projektu; nové interní ID importované knihovny nezpůsobí sbalení stromu.

### Vlastní virtuální footprint

V **ADD** vyberte součástku a otevřete **Vlastní footprint a mapování pinů**. U již vložené součástky použijte **Změnit / vlastní footprint** v inspektoru nebo **Pouzdro / vlastní footprint** v kontextovém menu desky. Lze přepnout původní variantu nebo vybrat pouzdro z jiné načtené knihovny:

- Vyberte pin (včetně brány) vlevo a klikáním na pady nastavte jeho propojení. Jeden pin může být spojen s více pady; opakovaný klik propojení odebere.
- **Přiřadit shodná jména** nahradí mapování podle jednoznačných shod názvů pinů a padů. Opakované názvy pinů různých bran přiřaďte ručně. Před použitím musí být přiřazeny všechny piny kromě NC.
- **Upravit rozmístění padů** umožní vybrat pad a přesunout jej kliknutím do náhledu nebo zadáním X/Y v mm.
- Vznikne projektová knihovna s vlastní variantou `CUSTOM`; původní knihovna, její varianty i jiné součástky se nemění. Pouzdro a mapování se ukládají do EAGLE XML projektu, včetně automatického ukládání a sdílení.
- Na samostatné desce bez schématu lze stejně vybrat a upravit pouzdro, bez schématického mapování. Po změně pouzdra zůstávají staré trasy zachované; zkontrolujte Ratsnest a DRC a případně přeroutujte.

### Vrstvy a pravidla routování

Horní inženýrská lišta zpřístupňuje ADD, vrstvy, mřížku, třídy spojů, ERC/DRC a na desce také Ratsnest, autorouter a Ripup. Správce vrstev podporuje hledání, kategorie, zobrazení/skrytí filtrovaných vrstev, solo, ztlumení ostatních vrstev, barvy, zámky a vlastní presety.

Ruční trasy i oblouky respektují `41 tRestrict`, `42 bRestrict` a frézování `46 Milling`. Prokovy navíc respektují `43 vRestrict`; kontroluje se celý průměr prokovu, nikoli jen jeho střed. Neplatné vložení se odmítne s upozorněním a nepřepne routovací vrstvu. Importované či přesunuté kolize najde DRC jako `DRC-RESTRICT`. Stejné zóny používá autorouter; platí i ve skrytých nebo zamčených vrstvách a uvnitř natočených/zrcadlených pouzder. Keepout 39/40 slouží pro umisťování součástek, nikoli jako zákaz měděných spojů.

Pravým klikem na hranu polygonu nebo polygonové zóny otevřete **Vlastnosti polygonu**: vrstva, šířka a vrcholy; u měděného polygonu navíc signál, izolace, výplň, rozteč, priorita, thermals a ostrůvky.

#### Výběr a úpravy objektů desky

- **Move (M)**: uchopení vrcholu polygonu posune pouze tento vrchol; uchopení hrany posune oba její konce, včetně poslední uzavírací hrany. **Ctrl + Move** přesune celý polygon. Funguje tažení i klik–posun–klik; **Esc** zruší nedokončený posun.
- **Delete (D)** smaže objekt kliknutím; polygony, obdélníky a kružnice vybírejte za obrys, nikoli vyplněnou plochu. Polygon/prokov/otvor lze smazat také z kontextové nabídky nebo klávesou **Delete** po výběru. Velké pouzdro/rám již nepřebírá přesný zásah jejich obrysu.
- **Info/Show** vybírá také měděné polygony, mechanické tvary a otvory; polygon a prokov mají vlastní dialog vlastností. **Name** přejmenuje signál polygonu, prokovu nebo trasy, nikoli součástku pod nimi.
- **Rotate/Mirror** podporují vedle pouzder a textů také trasy, polygony, prokovy, otvory a mechanické tvary, jednotlivě i ve skupině. Zrcadlení přepíná odpovídající horní/spodní vrstvy a rozsah blind/buried prokovu. Při skupinové transformaci je středem bod kliknutí.
- Skupinový výběr respektuje skryté a zamčené vrstvy i zamčená pouzdra. Posun, mazání a transformace skupin kontrolují zámky znovu při provedení; zamčená cílová vrstva blokuje zrcadlení příslušného objektu.
- **Undo/Redo** změny také automaticky ukládají. Klávesy při zadávání do formuláře nemění objekty na pozadí. Stav výběru se zobrazuje nad plochou, aby jeho zobrazení neposouvalo desku během tažení.
- Specializované příkazy zůstávají typově omezené: **Route/Ripup** pracují se spoji (Ripup také s prokovy), **Smash/Value/Lock pouzdra** se součástkami. Nejde o univerzální transformace všech objektů.

### Groundplane a čitelnost desky

1. Zvolte **GND Plane**, měděnou vrstvu (např. 16 Bottom) a signál přesně odpovídající síti, obvykle `GND`.
2. Nakreslete **Polygon** a uzavřete jej dvojklikem, případně použijte vytvoření plochy přes celou desku. **Ratsnest** přepočítá propojení a vypíše počet nepropojených spojů. Výpočet se provádí také průběžně při editaci.
3. Výplň respektuje skutečný uzavřený obrys Dimension včetně kružnic a výřezů, odstup od hrany, izolaci polygonu i odstupy DRC/tříd spojů, cizí trasy/pady/prokovy, otvory, restrict a milling zóny z desky i pouzder, cutout, prioritu polygonů, minimální šířku, šrafování a tepelná připojení. Dimension se načítá také z vložených pouzder/rámů (např. knihovna 19inch), včetně jejich posunu, otočení a zrcadlení; není nutné obrys překreslovat přímo na desku. Bez připojeného padu, prokovu, trasy nebo navazující plochy stejného signálu se ostrůvek při vypnuté volbě **Ponechat ostrůvky** odstraní; aplikace to vysvětlí nad deskou.
4. Ratsnest a DRC počítají skutečné měděné ostrovy a respektují vrstvy SMD i rozsah prokovů. Stejná vypočtená geometrie se používá ve výrobním Gerber exportu; neexportuje se původní neizolovaný obrys polygonu. Neuzavřený Dimension blokuje rozlití a výrobní export.

Živý výpočet mědi a spojů i tlačítko **Ratsnest** běží v samostatném Web Workeru, aby nezablokovaly otevření ani ovládání desky. Během výpočtu je vidět stavová zpráva a místo počtu airwires `…`; stará výplň se při změně geometrie dočasně skryje. Další změna nebo zavření desky zruší předchozí živý výpočet. Do workeru se předávají pouze pouzdra skutečně použitá na desce, nikoli celý katalog knihoven. Chyby výpočtu se zobrazí přímo v aplikaci i v konzoli prohlížeče.

**Popisky mědi** zapínají názvy signálů opakované podél tras; při větším přiblížení také čísla padů, jejich signály a rozsahy vrstev prokovů. V náhledu fyzické DPS se tyto CAD informace nevykreslují.

V nástroji **Info / Výběr** klikněte na prokov, nebo pravým klikem otevřete **Vlastnosti prokovu**. Lze změnit pouze jeho signál (bez přejmenování celé sítě), X/Y, vrtání, průměr, tvar a rozsah vrstev např. `1-16` či `2-15`, případně jej odstranit. Platí DRC minimum vrtání/mezikruží a zákazové oblasti. Změna signálu nepřepojí okolní trasy; po úpravě spusťte DRC. Blind/buried prokovy musí podporovat skladba DPS i výrobce.

### Lokální oblasti autorouteru

**Pravidla oblasti** přepnou na kreslení polygonu ve vrstvě `201 limits1`; v nabídce vrstev kreslení jsou dostupné také `202 limits2` až `205 limits5`. Po uzavření polygonu otevřete jeho vlastnosti pravým klikem na hranu:

- zákaz prokovů kontroluje celý jejich průměr, platí pro automatické i ruční vkládání;
- lokální minimální šířka nesnižuje globální/síťové minimum; autorouter rezervuje potřebný prostor a rozšíří místní úseky, příliš tenké ruční trasy se odmítnou;
- styl Standard / Rounded / Hand-drawn je místní preference; bezpečné odstupy mají přednost před zakřivením;
- překrývající se oblasti sčítají zákazy, používají největší minimální šířku a styl z vyššího čísla limits; platí na všech měděných vrstvách i při skrytí vrstvy oblasti.

Pravidla se ukládají do XML komentáře `PCBCraft-routing` uvnitř příslušného polygonu. Přežijí uložení, sdílení a opětovný import v této aplikaci. Jde o rozšíření PCBCraft: původní EAGLE lokální pravidla nevynucuje a může komentáře při přeuložení odstranit. Importované/přesunuté kolize lokálních šířek a prokovů hlásí `DRC-LIMITS`.

Sběrnice EAGLE `BUS` zatím není podporovaná (ani její elektrické odbočky). `NET` je elektrický spoj a `WIRE` dokumentační čára, nikoli náhrada sběrnice.

## Ověření změn při vývoji

### Výkon a synchronizace knihoven

Synchronizace po třech sekundách kontroluje pouze malý katalog metadat, nikoli XML všech knihoven. Katalog není omezen na 200 položek. XML se načte a parsuje pouze při prvním načtení nebo změně konkrétní knihovny, nejvýše ve čtyřech souběžných požadavcích. Nezměněné knihovny zachovávají objektovou identitu, takže nevyvolávají nové výpočty desky. Odhlášení nebo uzavření předplatného přeruší rozpracované přenosy.

Otevřený projekt používá podmíněné HTTP požadavky s ETag; beze změny se vrací `304` bez XML. Oprávnění se kontrolují při každém požadavku, odpovědi zůstávají `no-store` a pracovní cache existuje jen v paměti daného předplatného. Vyhledávání pouzder používá index katalogu místo opakovaného třídění všech knihoven při každém překreslení. Zavřené dialogy autorouteru a vrstev neprovádějí DRC ani počítání objektů.

`npm run test:sync` ověřuje 212 knihoven, opakované kontroly beze změn bez stahování/parsování XML, stažení pouze změněné knihovny, přidání/odebrání, zachování referencí, vzdálené změny projektu a přerušení požadavků.

### Regresní testy

Regresní testy výběru variant, pouzder, mapování pinů a exportu spusťte pomocí `npm run test:library`.

`npm run test:routing` ověřuje restrict zóny, průměr prokovů, oblouky, transformace pouzder, propojení a izolaci groundplane, thermals/cutout, rozsah prokovů, skutečný obsah Gerberů a lokální pravidla autorouteru.

`npm run test:access` testuje skutečné API a migrace nad vloženým PostgreSQL enginem PGlite bez externí databáze. Obsahuje souběžné nastavení správce, izolaci dat, ověření přihlášení/CSRF a rozlišení prohlížecích a editačních odkazů. Dále spusťte `npm run lint`, `npm run build` a `npm run build:server`.
