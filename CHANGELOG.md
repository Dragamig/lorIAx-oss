# Changelog

Toutes les modifications notables sont consignées dans ce fichier.

Le format est inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), et le projet suit [Semantic Versioning](https://semver.org/lang/fr/).

## [2.3.0] - 2026-12-08

lorIAx-oss 2.3.0, basée sur LorIAx 1.244.0.

### Ajouté

- **API v1 des bases de données** : liste, création, lecture, renommage et archivage des bases, colonnes, lignes (filtre, tri, curseur, lots de 100) et vues table et kanban, avec permissions de clé dédiées. Un document créé par l'API peut porter un bloc de base du même espace.
- **Conservation des journaux** : durées réglables par `AUDIT_LOG_RETENTION_DAYS` (365 par défaut, plancher imposé en base), `AI_USAGE_BODY_RETENTION_DAYS` (30) et `AI_USAGE_LOG_RETENTION_DAYS` (365). Expédition optionnelle des journaux vers un collecteur (`LOG_SHIP_URL`, désactivée par défaut).
- `scripts/collab/compact-yjs-state.ts` : compaction ciblée d'un état de collaboration gonflé (simulation par défaut).

### Sécurité

- Remédiation ASVS 5.0 niveau 2, lot 3 : mots de passe de 12 caractères minimum, lien de réinitialisation valable 15 minutes, clés d'API révoquées avec les sessions et les changements de rôle, plafond d'utilisateurs appliqué sous verrou, fournisseur d'IA local réservé au super_admin, SVG et fichiers texte contrôlés, jetons WebSocket typés, journaux sans adresse courriel.
- Remédiation ASVS 5.0 niveau 2, lots 1 et 2 : entrées et en-têtes web (CSP, `frame-ancestors`, origine des WebSocket), cloisonnement par organisation des modèles et de la recherche, plafond de classification sur les surfaces IA, hachage des mots de passe renforcé, sessions (suspension, révocation, expiration d'inactivité), enrôlement MFA conditionné à un code par e-mail.
- Chiffrement au repos au format `v1:` (IV, étiquette, contexte), rotation par `ENCRYPTION_KEYS_PREVIOUS`, jetons de réinitialisation hachés, secrets de webhook et de LiveKit chiffrés, journaux JSON normalisés avec rédaction des secrets.
- `GARAGE_RPC_SECRET` obligatoire dans tous les compose, sans valeur par défaut.
- Dépendances : `dompurify` 3.5.0, `cross-spawn` 7.1.2, `glob` 14.0.7 pour `@serwist/*`.
- Conversion en Markdown : niveau des titres borné entre 1 et 6, pour empêcher une consommation mémoire excessive provoquée par un document piégé.
- `unzipper` 0.12.5 imposé sous `exceljs` (écriture de fichier hors du dossier cible lors de l'extraction d'une archive, GHSA-2756-j7rr-9464).

### Mise à jour depuis 2.2.0

- **À savoir** : mots de passe de 12 caractères pour les nouveaux mots de passe, `/api/health` réduit à `status` et `version` (détail sous `HEALTH_DETAIL_TOKEN`, facultatif), migration SQL 0089 à appliquer avec les précédentes (clés d'API invalidées marquées révoquées).
- **Reconnexion unique des utilisateurs** (cookie de session renommé, préfixe `__Secure-` en production).
- **Migrations** : sauvegarder la base (`pg_dump -Fc`) avant la mise à jour, puis appliquer les migrations SQL 0083 à 0088 fournies dans `drizzle/` (organisation des modèles, suspension de compte, jetons hachés, index). La 0086 se joue en connexion directe à PostgreSQL, la 0088 (`CREATE INDEX CONCURRENTLY`) hors transaction ; `init-db` joue la 0087 et les rétro-remplissages.
- **Collaboration** : les navigateurs qui gardent l'ancien état en IndexedDB doivent vider le cache du site avant de rouvrir un document.
- Les webhooks entrants d'automatisme exigent `X-Webhook-Secret` ou `X-Webhook-Signature`. Les automatismes qui écrivent à des destinataires externes exigent l'option `allowExternalRecipient`.
- Derrière un proxy, vérifier `TRUSTED_PROXY_COUNT`, `NEXTAUTH_URL` et l'URL LiveKit en `wss://`.

### Corrigé

- Collaboration : journal de migrations de position qui grossissait sans limite (état Yjs impossible à synchroniser), jeton WebSocket sans identifiant de session, motifs de refus d'authentification transmis au client.
- Cloche des notifications (icônes manquantes pour les notifications d'automatisme et de salle de réunion), fuseau `Europe/Paris` déclaré dans next-intl.
- Build Docker : compilation de `canvas` sous Alpine rétablie.

## [2.2.0] - 2026-12-02

lorIAx-oss 2.2.0, basée sur LorIAx 1.239.4.

### Ajouté

- **Workflows de sécurité GitHub** : CodeQL, OpenSSF Scorecard, génération de SBOM et détection de secrets (trufflehog).
- **Authentification multifacteur** : TOTP et clés d'accès, obligatoire pour les administrateurs. Sessions révocables côté serveur, journal d'audit des connexions et des actions d'administration.
- **Médiathèque** : extraction de zip (sous-dossiers recréés, plafonds de taille), « Vider les terminés » dans la file d'envoi.
- **API v1** : création de dossiers et de documents en blocs riches par `POST /api/v1/documents`.
- **Cinder** : décision de s'appuyer sur la documentation fondée sur le score du reranker, réponse dans la langue du dernier message.

### Sécurité

- Remédiation ASVS 5.0 niveau 2 : autorisation des documents et des modèles, IDOR des commentaires, contrôle d'origine sur les écritures, validation des corps JSON, injection de prompt neutralisée dans le RAG, plafond de classification par nature du fournisseur IA.

### Mise à jour depuis 2.1.0

- **`GARAGE_RPC_SECRET` obligatoire** : le compose n'a plus de secret par défaut. Générer une valeur avec `openssl rand -hex 32` (ou `scripts/generate-env.sh`) avant de relancer.
- **Fournisseurs IA locaux** : la colonne `ai_providers.locality` vaut `cloud` par défaut. Déclarer les fournisseurs locaux (Ollama) dans `/admin/ai/providers` ou par `AI_PROVIDER_LOCALITY=local`, puis relancer la réindexation. Sans cela, les documents `confidential` et `secret` sont refusés au résumé et retirés du RAG, et leurs vecteurs sont purgés à la prochaine indexation.
- **CalDAV** : les comptes administrateurs et ceux dotés d'un facteur MFA vérifié se connectent par clé d'API (`lrx_`, scope calendrier) et non plus par mot de passe.
- **Migrations** 0079 à 0082 (sessions, MFA, localité des fournisseurs) : appliquées par `app-migrate` avant le runtime. Une reconnexion unique des utilisateurs est à prévoir.

### Corrigé

- Création de documents par automatisme sur homonyme (« titre 2 », « titre 3 »…), page d'enrôlement MFA, info-bulles rognées, aperçu SVG de la médiathèque, menus en mode sombre.

## [2.1.0] - 2026-11-27

lorIAx-oss 2.1.0, basée sur LorIAx 1.227.x.

### Ajouté

- **Assistant unifié Cinder** : un seul assistant pour le chat, l'aide d'usage et les actions, avec le même moteur partout dans l'application.
- **Création par le chat** : l'assistant crée des documents, des bases et des fichiers à partir d'une demande en langage naturel.
- **Médiathèque** : retoucheur d'image intégré (recadrage, rotation, réglages), enregistrement en nouvelle version ou en copie.
- **CRM** : fil d'activité par contact et par dossier regroupant les interactions.
- **Mailing** : nouvel essai des envois en échec.
- **Tableaux de bord** : composition de tableaux de bord à partir des bases.

### Mise à jour depuis 2.0.0

- **Vérification d'email à l'inscription** : un nouveau compte local doit désormais confirmer son adresse par un lien envoyé par email avant de pouvoir se connecter. Il n'existe ni variable d'environnement ni option pour la désactiver. Si aucun envoi d'email n'est configuré, les nouveaux inscrits restent bloqués : configurez SMTP ou Resend dans l'administration (réglages email, envoi activé) avant d'ouvrir les inscriptions. Les comptes déjà existants restent considérés comme vérifiés.

### Corrigé

- Corrections diverses de stabilité et d'accessibilité.

## [2.0.0] - 2026-11-21

lorIAx-oss 2.0.0, basée sur LorIAx 1.210.x. Tous les modules sont actifs, sans quota ni clé de licence. Seul le studio vidéo n'est pas inclus.

### Licence

- Le projet passe de la licence MIT à la licence [FSL-1.1-MIT](LICENSE) (Functional Source License 1.1, licence future MIT) : le code peut être utilisé, modifié et redistribué pour tout usage, sauf pour proposer un produit ou un service concurrent.
- Chaque version passe sous licence MIT deux ans après sa publication.
- Les versions 1.21.0 et 1.21.1 ont été publiées sous licence MIT et le restent. Le tag `v1.21.1` donne la dernière version sous licence MIT.
- Les contributions sont soumises au DCO et à une licence accordée au titulaire des droits : voir [CONTRIBUTING.md](CONTRIBUTING.md).

### Ajouté

- **Bases** (`/bases`) : groupes de tables, vues grille, kanban, galerie, calendrier, formulaire et tableau de bord, formulaire public par lien, export CSV et XLSX, synchronisation Airtable et Notion.
- **Automatisations** des bases : déclencheurs sur création, modification, suppression de ligne ou planification ; actions webhook, notification, création ou modification de ligne.
- **CRM** : contacts, dossiers et interactions portés par des bases ordinaires.
- **Médiathèque** : images, PDF et fichiers classés en dossiers et tags.
- **Studio design** : visuels sur canvas, formats réseaux sociaux, exports PNG, SVG et PDF. Bloc Design dans les documents, avec plans de travail ordinateur, tablette et mobile.
- **Banque d'images** : recherche et insertion d'images depuis des banques externes.
- **Salles de réunion** : fiches salles, horaires d'ouverture, droits par utilisateur, équipe et rôle, réservation sans chevauchement, tableau d'occupation, export CSV. Rôle Gestionnaire de salles.
- **Discussion d'équipe** en canaux.
- **Tâches** et vue Gantt du calendrier.
- **Présentations** et **notes vocales**.
- **Assistant d'aide** : réponses aux questions d'usage à partir des fiches d'aide de `docs/kb/`, livrées avec l'application.
- Création de base et aide aux formules assistées par IA, modèle d'IA configurable par fonction (chat, aide, résumés, embeddings), réindexation à la demande.
- Blocs de document : bloc synchronisé et base liée.
- Création et gestion des espaces depuis l'interface.
- Interface traduite en sept langues (français, anglais, allemand, espagnol, breton, japonais, chinois) : conventions et glossaire dans `docs/i18n-conventions.md` et `docs/i18n-glossary.md`.
- `install.sh` et `scripts/generate-env.sh` : installation d'une instance en une commande, avec un `.env` aux secrets aléatoires.

### Changements incompatibles

- **Installation depuis les sources.** `install.sh` ou `docker compose up -d --build` construisent l'application sur le serveur à partir du dépôt. Aucune image préconstruite n'est publiée ni requise.
- **Un seul fichier compose.** Les variantes des versions 1.21.x (production, client, registre) sont supprimées : tout passe par `docker-compose.yml`, complété par `docker-compose.livekit.yml` pour la visioconférence.
- **8 Go de RAM pour construire.** La construction de l'application (`next build`) demande 8 Go de RAM. Une fois construits, les services sont plafonnés à environ 4 Go au total.
- **Migration par le service `app-migrate`.** La base n'est plus migrée à la main. Le service `app-migrate` exécute `scripts/init-db.ts` avant chaque démarrage de l'application, puis s'arrête ; en cas d'échec, l'application ne démarre pas.
- **`CRON_SECRET` obligatoire.** `docker-compose.yml` refuse de démarrer sans le secret des tâches planifiées.
- **Organisation unique par défaut.** L'instance fonctionne avec une seule organisation, créée à l'initialisation de la base. Tous les utilisateurs, espaces et réglages lui sont rattachés, sans sous-domaine.
- **L'application n'écoute que sur la machine.** Aucun port n'est ouvert vers l'extérieur : un reverse proxy HTTPS se place devant l'application.
- **Inscription fermée par défaut.** L'inscription libre est refusée côté serveur tant qu'un administrateur ne l'ouvre pas dans les réglages système. Sur une instance venue de 1.21.x, où chaque enregistrement de l'onglet Système stockait l'inscription comme ouverte, la mise à jour vers 2.0.0 la referme une seule fois (journal de `app-migrate`) ; un administrateur qui la souhaite ouverte la rouvre ensuite dans les réglages système, et ce choix n'est plus modifié. Elle reste refusée tant qu'aucun super administrateur n'existe. Le lien de création de compte de la page de connexion n'apparaît que si elle est ouverte. L'assistant, les invitations et la création d'utilisateurs par un administrateur ne sont pas concernés.

### Migration depuis une version 1.21.x

Les volumes Docker portent les mêmes noms et le `.env` existant se conserve (ne pas le régénérer).

```bash
# 1. Sauvegarder la base
docker compose exec -T postgres pg_dump -U loriax -Fc loriax > sauvegarde-avant-mise-a-jour.dump

# 2. Récupérer la version 2.0.0
git pull

# 3. Ajouter le secret des tâches planifiées
echo "CRON_SECRET=$(openssl rand -hex 32)" >> .env

# 4. Reconstruire et redémarrer
docker compose up -d --build
```

Le service `app-migrate` détecte la base 1.21.x comme non vide : il applique les différences de schéma, crée les colonnes vectorielles, les déclencheurs et l'organisation par défaut, puis inscrit la migration initiale comme déjà appliquée, sans la rejouer. Sauvegarder le volume de la base avant la mise à jour : revenir ensuite à l'image 1.21.0 ou 1.21.1 masque les pièces jointes, qui restent dans `legacy_archive`. Les pièces jointes déposées sous 1.21.x sont copiées dans la médiathèque (mêmes fichiers, mêmes liens vers les documents), et les anciennes tables sont conservées dans le schéma `legacy_archive`. Son journal se lit avec `docker compose logs app-migrate`.

Si la mise à jour partait d'un fichier compose de production, client ou registre, relancer les services avec `docker-compose.yml` seul. La procédure complète est dans [README.md](README.md#mise-à-jour).

La version 2.0.0 inclut les correctifs de la version 1.21.1 (sécurité et corrections), détaillés ci-dessous.

### Non inclus

- Studio vidéo.

## [1.21.1]

Dernière version sous licence MIT, repérée par le tag `v1.21.1`.

### Sécurité

- Assistant de configuration protégé par une clé d'installation, routes `/api/setup` authentifiées.
- Protection SSRF centralisée (`safeFetch`), étendue à la synchronisation Notion et au proxy de données.
- Permissions manquantes exigées sur l'IA, le calendrier, les bases et les espaces ; listes filtrées par classification ; lecture d'espace par appartenance implicite fermée.
- Contrôle d'accès aux pièces jointes, neutralisation des SVG, y compris ceux déjà stockés.
- XSS stocké par la synchronisation externe corrigé.
- Révocation de session effective, sessions d'un compte supprimé rejetées.
- Exfiltration par déclassification de document bloquée.

### Corrigé

- Chemins d'installation et démarrage documenté réparés.
- Pièces jointes synchronisées conservées, médias non dégradés à la synchronisation.

## [1.21.0] - 2026-05-22

### Ajouté

- Première publication open source à partir du code de production LorIAx.
- Licence MIT.

### Retiré

- Module de discussion d'équipe.
- Module tâches et vue Gantt.
- Studio vidéo et audio, banques d'images.
- Studio design.
- Réservation de salles de réunion et rôle `facility_manager`.
- Interface de gestion d'espaces (le modèle est conservé, l'interface de création retirée).

### Modifié

- Migrations Drizzle consolidées en une migration de bootstrap `0000_initial.sql`.
- Éditeur TipTap : extension `TaskItem` standard (sans assignation utilisateur).
