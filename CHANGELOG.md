# Changelog

## Unreleased

- Produkční Docker image aktualizuje systémové balíčky Alpine a neobsahuje nepotřebné npm, Corepack ani Yarn; build stage zůstává beze změny.
- Ukončení odběrů projektů a Git konfigurace ruší probíhající HTTP požadavky; zrušená odpověď již neukončí novou relaci.
- Security CI vypisuje identifikátory a verze balíčků zjištěných Trivy přímo do logu, bez oslabení skenu.

- Přidána infrastruktura SDLC, automatické kontroly, referenční testy a postup vydávání a obnovy. Číslo verze na přihlašovací obrazovce pochází z `package.json`.
- Odebrána verzovaná lokální konfigurace automatického přenosu souborů. Provozovatel musí samostatně řešit rotaci dříve sledovaných údajů.

## 1.0.0 – výchozí stav

Verze převzatá z manifestu před zavedením tohoto changelogu; neoznačuje nově publikovaný tag ani dodatečně ověřené historické vydání.
