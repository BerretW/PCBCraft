# Technický dluh s kritérii odstranění

- **P1, Backend / UX:** ochrana před ztraceným zápisem. Nejdříve reprodukce se dvěma editory, pak explicitní konflikt v API a rozhraní pro bezpečné uchování obou verzí. Starší klient nesmí dostat falešné potvrzení uložení.
- **P1, EAGLE Compatibility:** rozšiřovat fixture matice podle skutečných ztrát dat. Ke každé vadě minimalizovaný vstup a test elektrického/fyzického invariantu.
- **P2, Backend:** integrační profil se skutečným PostgreSQL a více spojeními pro závody migrací. Podmínkou dokončení je ověřená restaurace obsahu a oprávnění bez přístupu k produkci.
- **P2, Performance:** rozdělit vstupní JS a případně koordinátor editoru až na základě profilu. Zachovat výsledek DRC i reakci UI, neoptimalizovat pouze čas syntetické smyčky.
- **P2, Git:** pokrýt odpovědi GitLab a Gitea, limitaci souborů a částečné selhání blobů deterministickými scénáři; nezaměňovat prázdný úspěch s výpadkem.
