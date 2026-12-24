# Instalace PCBCraftu

Pro novou instalaci stačí Docker a webový prohlížeč. Doménu, údaje GitHub OAuth i účet správce nastavíte v průvodci. Žádný soubor `.env` nemusíte vytvářet. Aplikace sama připraví databázi, databázové heslo a šifrovací klíč.

## 1. Vyberte adresu

| Kde aplikaci otevřete | Adresa v prohlížeči | Jak se připojit |
| --- | --- | --- |
| Na stejném počítači | `http://localhost:3004` | Přímo přes místní port |
| V privátní síti nebo VPN | Např. `https://cad.intra.example.com` | Interní DNS a HTTPS proxy s certifikátem důvěryhodným na klientovi |
| Na vlastní doméně | Např. `https://cad.example.com` | Caddy, Nginx nebo jiná HTTPS proxy |
| Přes spravovaný tunel | HTTPS adresa přidělená tunelu | Např. Cloudflare Tunnel s konektorem na hostiteli |

Adresu vybírejte podle toho, jak budete aplikaci používat. Pokud ji chcete používat pod doménou, dokončete průvodce přímo na této doméně. Podporovaný je kořen webu, včetně případného nestandardního portu. Cesta jako `/pcbcraft` podporovaná není. Pro každou samostatnou instalaci doporučujeme vlastní GitHub OAuth App.

## Portainer

Tato cesta nahrazuje krok 2. Pro Docker Standalone na Linuxu amd64 zvolte jednu z následujících možností. Zastavte případnou starou aplikaci používající místní port 3004. Nové instalaci dejte vlastní jméno, aby používala nové svazky.

### Stack přes webové rozhraní

1. V Portaineru vyberte Docker prostředí a **Stacks → Add stack**. Zadejte například `pcbcraft`.
2. Ve **Web editor** vložte celý [portainer-stack.yml](https://raw.githubusercontent.com/BerretW/PCBCraft/main/portainer-stack.yml). Alternativně vyberte **Repository**, URL `https://github.com/BerretW/PCBCraft`, referenci `refs/heads/main` a cestu `portainer-stack.yml`.
3. Klikněte na **Deploy the stack**. Stažení veřejného image z GHCR probíhá automaticky. Služba initialize-secrets skončí s kódem 0. Počkejte na zdravý stav db a app.
4. V **Containers** otevřete kontejner aplikace (např. `pcbcraft-app-1`), **Console**, zvolte `/bin/sh` a **Connect**. Spusťte `printf '\n[%s]\n' "$(cat /tmp/pcbcraft-setup-code)"`. Zkopírujte pouze 32 znaků uvnitř hranatých závorek (malá písmena a–f a číslice 0–9). Samotný `cat` může v konzoli Portaineru bez koncového odřádkování zobrazit neúplný kód. Restart před dokončením změní kód.
5. Pokračujte krokem 3 a průvodcem. Pro vzdálenou instalaci použijte HTTPS proxy nebo tunel. Port na 127.0.0.1 je dostupný jen z hostitele. Otevření adresy Portaineru na portu 3004 z jiného počítače nestačí.

### Šablona aplikace

V **Settings → General → App Templates** uložte URL katalogu:

```text
https://raw.githubusercontent.com/BerretW/PCBCraft/main/portainer.json
```

Změna zdroje šablon může nahradit výchozí katalog. Pokud jej chcete zachovat, použijte výše uvedený Stack nebo přidejte položku ze seznamu templates do vlastního katalogu s unikátním ID. V **App Templates** vyberte PCBCraft, vyplňte jméno Stacku a spusťte nasazení. Šablona používá Docker Compose, nepoužívejte ji ve Swarmu.

### Volitelné nastavení

- `PCBCRAFT_IMAGE` určuje celý název image. Výchozí je `ghcr.io/berretw/pcbcraft:dev`. U publikovaného zrcadla na Docker Hubu lze zadat `docker.io/berretw01/pcbcraft:dev`. Pro předvídatelnou verzi použijte zveřejněný tag `sha-…`.
- `PCBCRAFT_LOG_SETUP_CODE` je ve výchozím stavu `false`. Jen pokud nemáte konzoli a logy jsou soukromé, můžete před prvním startem zvolit `true`. Pak v **Logs** aplikace vyhledejte poslední řádek `PCBCraft setup code`. Kdokoli s přístupem k logům včetně jejich vzdálených kopií může použít platný kód. Po dokončení přestane platit. Vypněte volbu a nesdílejte logy.
- Pro aktualizaci zachovejte stejný Stack a svazky, zvolte požadovaný tag a opětovné stažení image při aktualizaci Stacku. Pro návrat vyberte předchozí konkrétní tag. Portainer nespouští `update.sh`, automatická obnova z tohoto skriptu se proto nepoužije.

## 2. Čistá instalace z GHCR

Na Linuxu amd64 připravte Docker Engine s Compose v2 podporujícím `up --wait`, Bash, curl, Python 3 a flock. Potřebujete volný místní port 3004, účet na GitHubu pro založení OAuth aplikace a práva k Dockeru. Veřejný image stáhnete bez přihlášení.

Pro novou instalaci zvolte prázdný adresář s jedinečným názvem. Compose odvozuje jméno projektu od adresáře. Pokud už máte starou instalaci, nejprve ji v jejím původním adresáři zastavte příkazem `sudo docker compose stop` (u produkčního souboru `sudo docker compose -f compose.production.yaml stop`). Zachovejte původní adresář a svazky. Nepoužívejte stejné `COMPOSE_PROJECT_NAME`. Při návratu stačí zastavit novou instalaci a původní spustit příkazem `start` se stejnou volbou souboru.

```bash
mkdir -p "$HOME/pcbcraft-clean"
cd "$HOME/pcbcraft-clean"
url=https://raw.githubusercontent.com/BerretW/PCBCraft/main
curl -fsSLo compose.production.yaml "$url/compose.production.yaml" &&
curl -fsSLo install.sh "$url/install.sh" &&
curl -fsSLo update.sh "$url/update.sh" &&
chmod +x install.sh update.sh
```

Před spuštěním soubory zkontrolujte. Pro reprodukovatelnou instalaci nahraďte v URL `main` celým prověřeným SHA a jako argument použijte `sha-` s prvními 12 znaky téhož SHA. Nejprve ověřte, že publikace pro daný commit prošla.

```bash
sudo ./install.sh dev
```

Výchozí kanál instalačního skriptu je `dev`, poslední prověřený build z main. Po stabilním vydání lze zvolit `sudo ./install.sh latest` nebo zveřejněné číslo verze. Skript odmítne existující kontejnery projektu nebo databázový svazek. Při chybě neodstraňujte data a nejprve zkontrolujte stav a logy.

Po úspěšném startu se v terminálu zobrazí **soukromý instalační kód**. Ponechte si ho pro první krok v prohlížeči. Pokud terminál zavřete nebo se před dokončením restartuje kontejner, aktuální kód přečtete takto:

```bash
sudo docker compose -f compose.production.yaml exec -T app cat /tmp/pcbcraft-setup-code
```

Kód se po restartu mění a po dokončení instalace přestane platit. Neukládejte ho do issue ani do screenshotů.

## 3. Zpřístupnění aplikace

Pro místní použití přejděte přímo na [localhost](http://localhost:3004). Na vzdáleném počítači znamená localhost tento počítač, nikoli váš VPS. Pro vzdálené použití nastavte HTTPS. Všechny následující příklady používají stejný interní cíl `http://127.0.0.1:3004`. PostgreSQL není potřeba vystavit. Produkční cookies zůstávají Secure.

### Caddy na hostiteli

Nasměrujte DNS na server a zajistěte dostupnost portů pro HTTPS a ověření certifikátu. Nahraďte ukázkovou doménu vlastní adresou. Do Caddyfile přidejte:

```caddyfile
cad.example.com {
    reverse_proxy 127.0.0.1:3004
}
```

Po kontrole konfigurace ji znovu načtěte. Průvodce otevřete na `https://cad.example.com`.

### Nginx na hostiteli

Do existujícího HTTPS serveru se správným certifikátem a `server_name` vložte:

```nginx
location / {
    client_max_body_size 40m;
    proxy_pass http://127.0.0.1:3004;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

Zkontrolujte `sudo nginx -t` a načtěte změnu. U jiné proxy zachovejte veřejný hostname včetně případného portu a přepisujte příchozí hlavičky předávané proxy. Neotevírejte nešifrovaný port 3004 do internetu.

### Kontejnerová proxy či tunel

Pokud proxy běží v kontejneru, připojte ji do Compose sítě `frontend` aplikace a použijte cíl `http://app:3004`. Adresa 127.0.0.1 uvnitř proxy míří do jejího vlastního kontejneru. V případě Cloudflare Tunnel na hostiteli stačí směrovat veřejný hostname na `http://127.0.0.1:3004`. Cloudflare není podmínkou instalace.

## 4. Průvodce prvním spuštěním

1. **Adresa.** Otevřete cílový web. Průvodce převezme protokol, doménu a port z prohlížeče. Zadejte instalační kód ze serveru a potvrďte adresu. Je-li chybná, otevřete správnou adresu a začněte tam.
2. **GitHub.** Otevřete [registraci GitHub OAuth App](https://github.com/settings/applications/new). Do Application name zadejte například PCBCraft. Do Homepage URL a Authorization callback URL zkopírujte hodnoty z průvodce. Například pro `https://cad.example.com` je návratová adresa `https://cad.example.com/auth/github/callback`. Vyberte **Register application**, zkopírujte **Client ID**, zvolte **Generate a new client secret** a vložte obě hodnoty do průvodce. Jde o údaje OAuth App, nikoli GitHub App, heslo k účtu nebo osobní token. Průvodce kontroluje vyplnění a formát. Platnost vůči GitHubu ověříte při prvním připojení.
3. **Správce.** Zadejte jméno, e-mail a heslo dlouhé alespoň 12 znaků. Klikněte na **Dokončit instalaci**. Při převodu účtu ve starší databázi bez správce použijte původní heslo. Po dokončení se otevře Control Panel. Pro další přihlášení používejte místní účet. OAuth slouží k připojení GitHubu.

Adresa, Client ID a šifrované tajemství se zapíší společně se správcem do PostgreSQL. Předchozí instalace se správcem průvodce znovu nezobrazují a při absenci uloženého nastavení využijí dosavadní konfiguraci. Zálohujte také svazek `app_secrets`. Bez jeho klíče nelze dešifrovat Client Secret ani uložené Git tokeny.

## 5. Kontrola a řešení potíží

```bash
sudo docker compose -f compose.production.yaml ps -a
sudo docker compose -f compose.production.yaml logs --tail=80 app db
curl -fsS http://127.0.0.1:3004/api/health
```

- **Instalační kód neodpovídá formátu.** V konzoli aplikace použijte výše uvedený příkaz `printf`. Formát ověřte bez zveřejnění kódu příkazem `grep -Eq '^[a-f0-9]{32} Zkontrolujte nejprve místní health endpoint a poté cíl proxy. Stav Exited (0) služby initialize-secrets je očekávaný.
- **Otevře se přihlášení.** V připojené databázi již existuje správce. Ověřte název projektu a použité svazky.
- **GitHub odmítá callback.** Porovnejte protokol, veřejnou doménu, port a cestu s údaji OAuth App. Prohlížeč musí používat stejnou adresu jako při instalaci.
- **Chybí manifest.** Ověřte dostupnost tagu v [GHCR](https://github.com/BerretW/PCBCraft/pkgs/container/pcbcraft). Před prvním stabilním vydáním použijte `dev`.

## Alternativa ze zdrojů

V checkoutu spusťte `sudo docker compose up -d --build --wait` a přečtěte kód příkazem `sudo docker compose exec -T app cat /tmp/pcbcraft-setup-code`. Ostatní kroky jsou stejné. Pro provoz bez Dockeru potřebujete samostatnou databázi a trvalý klíč před startem serveru, viz [vývojové prostředí](docs/DEVELOPMENT.md). Bez kontejneru není automaticky aktivní instalační kód. První spuštění proto omezte na správce.

## Aktualizace

Pro instalaci z GHCR použijte `sudo ./update.sh dev` nebo explicitní vydanou verzi. Bez argumentu se použije `latest`, pokud není v prostředí nastaveno jinak. `sudo ./update.sh rollback` obnoví předchozí lokální image aplikace. Nevrací databázové změny. V následujících příkladech nahraďte pro GHCR příkaz `docker compose` za `docker compose -f compose.production.yaml`.

Aktualizace je ruční změna schválená provozovatelem. Nejdřív ověřte tag, výsledky kontrol, kontrolní součty, release notes a kompatibilitu migrací. Zaznamenejte stávající tag, ID/digest obrazu, Compose project name, konfiguraci a názvy skutečných volumes. **Před aktualizací** dohodněte servisní okno, zastavte nové zápisy (`docker compose stop app`, nikoli databázi) a pořiďte konzistentní zálohu mimo adresář buildu, s omezenými právy a šifrovaným úložištěm. Příklad pro POSIX shell, s předem připraveným neveřejným `$BACKUP_DIR`:

```sh
set -eu
umask 077
: "${BACKUP_DIR:?Nastavte samostatny chraneny adresar pro tuto zalohu}"
docker compose exec -T db sh -ec 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$BACKUP_DIR/db.dump"
docker compose run --rm --no-deps -T --entrypoint tar initialize-secrets \
  -C / -cf - db_secrets app_secrets > "$BACKUP_DIR/secrets.tar"
```

Samostatně zajistěte případný starší `.env`, nastavení proxy a předchozí Compose soubory. Archivy, hesla ani klíče neukládejte do Gitu nebo Actions artifacts. Ověřte seznam archivu (`pg_restore --list`) a hlavně **skutečnou obnovu** do prázdné izolované PostgreSQL 17 bez produkčních připojení. Obnovte SQL s `pg_restore --exit-on-error --no-owner` do této DB, zkontrolujte projekty, knihovny, oprávnění, migrace a otevření známého SCH/BRD. Ověřte obnovitelnost obou tajemství bez výpisu hodnot. Pokud zkouška selže, nepokračujte.

Na ověřeném tagu sestavte `docker compose build app` nebo použijte schválený verzovaný obraz připnutý na digest v lokálním Compose override. Uchovejte starý obraz pod samostatným tagem. Spusťte `docker compose up -d --no-build` ve **stejném Compose projektu**. Server před nasloucháním aplikuje každou dosud nepoužitou migraci samostatně transakčně; při selhání se nespustí, dříve dokončené migrace ale již mohou být zapsané. Aplikované SQL neupravujte, přidávejte nové číslované soubory.

Ověřte `docker compose ps`, `curl --fail http://127.0.0.1:3004/api/health`, cílovou webovou adresu, login a otevření kontrolního projektu. Na vyhrazeném smoke projektu ověřte zápis, znovunačtení, oprávnění a export. Až poté povolte běžné zápisy a zaznamenejte výsledek, čas, digest a použitou zálohu.

### Rollback

Zastavte příjem zápisů a uschovejte stav po incidentu. Pokud je stará aplikace **prokazatelně kompatibilní s aktuálním schématem**, spusťte předchozí ověřený image s původní konfigurací a opakujte health a smoke test. Jinak obnovte předaktualizační dump a obě tajemství do **nových oddělených volumes** v izolované instalaci se starou verzí aplikace. Neobnovujte přes jedinou živou kopii. Ověřte projekty a přihlášení, dohodněte s vlastníkem zachování nebo řízené přehrání změn od zálohy a teprve po schválení přepněte provoz na obnovenou instanci. Původní volumes nemažte; prosté spuštění starého obrazu nevrátí SQL migrace.

Při přechodu ze starší Compose verze s Caddy použijte `docker compose up -d --build --remove-orphans`. Databázové volumes zůstanou zachované.

## Trvalá data a konfigurace

- PostgreSQL data: Docker volume `postgres_data`.
- Databázové a aplikační tajemství: Docker volumes `db_secrets` a `app_secrets`; vytvoří se automaticky při prvním spuštění.
- Adresa a GitHub OAuth jsou u nových instalací v tabulce `instance_settings`.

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
 /tmp/pcbcraft-setup-code && echo OK || echo CHYBA`. Kód nesdílejte.
- **502 z proxy.** Zkontrolujte nejprve místní health endpoint a poté cíl proxy. Stav Exited (0) služby initialize-secrets je očekávaný.
- **Otevře se přihlášení.** V připojené databázi již existuje správce. Ověřte název projektu a použité svazky.
- **GitHub odmítá callback.** Porovnejte protokol, veřejnou doménu, port a cestu s údaji OAuth App. Prohlížeč musí používat stejnou adresu jako při instalaci.
- **Chybí manifest.** Ověřte dostupnost tagu v [GHCR](https://github.com/BerretW/PCBCraft/pkgs/container/pcbcraft). Před prvním stabilním vydáním použijte `dev`.

## Alternativa ze zdrojů

V checkoutu spusťte `sudo docker compose up -d --build --wait` a přečtěte kód příkazem `sudo docker compose exec -T app cat /tmp/pcbcraft-setup-code`. Ostatní kroky jsou stejné. Pro provoz bez Dockeru potřebujete samostatnou databázi a trvalý klíč před startem serveru, viz [vývojové prostředí](docs/DEVELOPMENT.md). Bez kontejneru není automaticky aktivní instalační kód. První spuštění proto omezte na správce.

## Aktualizace

Pro instalaci z GHCR použijte `sudo ./update.sh dev` nebo explicitní vydanou verzi. Bez argumentu se použije `latest`, pokud není v prostředí nastaveno jinak. `sudo ./update.sh rollback` obnoví předchozí lokální image aplikace. Nevrací databázové změny. V následujících příkladech nahraďte pro GHCR příkaz `docker compose` za `docker compose -f compose.production.yaml`.

Aktualizace je ruční změna schválená provozovatelem. Nejdřív ověřte tag, výsledky kontrol, kontrolní součty, release notes a kompatibilitu migrací. Zaznamenejte stávající tag, ID/digest obrazu, Compose project name, konfiguraci a názvy skutečných volumes. **Před aktualizací** dohodněte servisní okno, zastavte nové zápisy (`docker compose stop app`, nikoli databázi) a pořiďte konzistentní zálohu mimo adresář buildu, s omezenými právy a šifrovaným úložištěm. Příklad pro POSIX shell, s předem připraveným neveřejným `$BACKUP_DIR`:

```sh
set -eu
umask 077
: "${BACKUP_DIR:?Nastavte samostatny chraneny adresar pro tuto zalohu}"
docker compose exec -T db sh -ec 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$BACKUP_DIR/db.dump"
docker compose run --rm --no-deps -T --entrypoint tar initialize-secrets \
  -C / -cf - db_secrets app_secrets > "$BACKUP_DIR/secrets.tar"
```

Samostatně zajistěte případný starší `.env`, nastavení proxy a předchozí Compose soubory. Archivy, hesla ani klíče neukládejte do Gitu nebo Actions artifacts. Ověřte seznam archivu (`pg_restore --list`) a hlavně **skutečnou obnovu** do prázdné izolované PostgreSQL 17 bez produkčních připojení. Obnovte SQL s `pg_restore --exit-on-error --no-owner` do této DB, zkontrolujte projekty, knihovny, oprávnění, migrace a otevření známého SCH/BRD. Ověřte obnovitelnost obou tajemství bez výpisu hodnot. Pokud zkouška selže, nepokračujte.

Na ověřeném tagu sestavte `docker compose build app` nebo použijte schválený verzovaný obraz připnutý na digest v lokálním Compose override. Uchovejte starý obraz pod samostatným tagem. Spusťte `docker compose up -d --no-build` ve **stejném Compose projektu**. Server před nasloucháním aplikuje každou dosud nepoužitou migraci samostatně transakčně; při selhání se nespustí, dříve dokončené migrace ale již mohou být zapsané. Aplikované SQL neupravujte, přidávejte nové číslované soubory.

Ověřte `docker compose ps`, `curl --fail http://127.0.0.1:3004/api/health`, cílovou webovou adresu, login a otevření kontrolního projektu. Na vyhrazeném smoke projektu ověřte zápis, znovunačtení, oprávnění a export. Až poté povolte běžné zápisy a zaznamenejte výsledek, čas, digest a použitou zálohu.

### Rollback

Zastavte příjem zápisů a uschovejte stav po incidentu. Pokud je stará aplikace **prokazatelně kompatibilní s aktuálním schématem**, spusťte předchozí ověřený image s původní konfigurací a opakujte health a smoke test. Jinak obnovte předaktualizační dump a obě tajemství do **nových oddělených volumes** v izolované instalaci se starou verzí aplikace. Neobnovujte přes jedinou živou kopii. Ověřte projekty a přihlášení, dohodněte s vlastníkem zachování nebo řízené přehrání změn od zálohy a teprve po schválení přepněte provoz na obnovenou instanci. Původní volumes nemažte; prosté spuštění starého obrazu nevrátí SQL migrace.

Při přechodu ze starší Compose verze s Caddy použijte `docker compose up -d --build --remove-orphans`. Databázové volumes zůstanou zachované.

## Trvalá data a konfigurace

- PostgreSQL data: Docker volume `postgres_data`.
- Databázové a aplikační tajemství: Docker volumes `db_secrets` a `app_secrets`; vytvoří se automaticky při prvním spuštění.
- Adresa a GitHub OAuth jsou u nových instalací v tabulce `instance_settings`.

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
