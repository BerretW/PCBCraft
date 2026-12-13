# Nasazení na vlastní server

## První instalace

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

Nahrajte novou verzi souborů repozitáře do stejného adresáře a spusťte:

```sh
docker compose up -d --build
```

Server před přijetím požadavků automaticky aplikuje dosud nepoužité migrace z `migrations/`. Již aplikované SQL migrace neupravujte; databázové změny přidávejte pod novým vzestupným číslem. Aplikace se při neúspěšné migraci nespustí a databáze zůstane zachována.

Před významnou aktualizací vytvořte zálohu:

```sh
docker compose exec -T db pg_dump -U pcbcraft pcbcraft > pcbcraft-backup.sql
```

Pokud jste změnili `DB_USER` nebo `DB_NAME` v `.env`, použijte jejich hodnoty také v příkazu `pg_dump`.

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

## Ověření změn při vývoji

Regresní testy výběru variant, pouzder, mapování pinů a exportu spusťte pomocí `npm run test:library`.

`npm run test:routing` ověřuje restrict zóny, průměr prokovů, oblouky, transformace pouzder a respektování zákazů autorouterem.

`npm run test:access` testuje skutečné API a migrace nad vloženým PostgreSQL enginem PGlite bez externí databáze. Obsahuje souběžné nastavení správce, izolaci dat, ověření přihlášení/CSRF a rozlišení prohlížecích a editačních odkazů. Dále spusťte `npm run lint`, `npm run build` a `npm run build:server`.
