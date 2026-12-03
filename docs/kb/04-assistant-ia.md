---
title: "Cinder, l'assistant IA"
description: "Utiliser l'IA de LorIAx : chat conversationnel, résumé automatique de documents, réponses fondées sur vos documents (RAG), fournisseurs IA disponibles."
---

## Cinder, l'assistant IA de LorIAx

Cinder est l'assistant IA de LorIAx : il s'appuie sur vos propres contenus. Il se présente sous plusieurs formes.

### Le chat IA

- Posez vos questions en langage naturel à Cinder, en panneau ou en vue plein écran (`/ai`).
- La réponse s'affiche progressivement (streaming).
- Cinder répond court par défaut (1 à 3 lignes), guide les manipulations une étape à la fois et ne développe que sur demande.
- L'assistant peut s'appuyer sur vos documents pour répondre de façon contextualisée.

### Ce que Cinder sait faire

- **Aide sur le produit** : Cinder répond aux questions sur l'utilisation de LorIAx à partir de la documentation produit (fonctionnalités, menus, paramètres). Quand l'information manque, il le dit.
- **Questions sur vos documents** : il recherche dans les espaces auxquels vous avez accès et rédige une réponse appuyée sur les passages trouvés.
- **Lecture et propositions sur les bases** : voir la section **Le chat et vos bases**. Disponible quand l'administrateur autorise la lecture des bases.
- **Création de fichiers** : tableur, document ou présentation proposés en carte, voir la section **Création de fichiers depuis le chat**.

**Contexte de page.** Cinder connaît la page ouverte au moment où vous écrivez, par son adresse et son titre. Il ne lit jamais le contenu de la page : pour qu'il l'exploite, collez le passage dans votre message ou posez la question sur le document.

**Modèle utilisé.** Cinder emploie l'usage **Chat RAG** et, quand les outils sur les bases sont actifs, l'usage **Actions sur les bases** (repli sur **Chat RAG** sans assignation). Les deux se choisissent dans **Administration** > **Modules et services** > **Intelligence artificielle** > **Modèles par usage** (`/admin/ai/usage`). Il n'existe plus d'usage « Assistant d'aide » à assigner.

**Réglages de l'administrateur.** Dans **Administration** > **Modules et services** > **Intelligence artificielle** > **Assistant Cinder** (`/admin/ai/cinder`) :

- carte **Activation**, interrupteur **Activer Cinder** : affiche le bouton chouette dans la barre latérale. Désactivé, le bouton disparaît pour tous, l'entrée **Cinder** du menu (`/ai`) reste accessible ;
- carte **Actions de l'assistant IA** : accès de Cinder aux bases (**Lire les bases**, puis les propositions de modification, suppression, fusion et création de lignes) et propositions de fichiers ;
- carte **Historique de Cinder**, champ **Délai de purge** (voir plus bas).

### Historique des conversations

Cinder enregistre chaque conversation : vous la retrouvez, la reprenez, la renommez ou la supprimez. Chaque conversation est privée : elle n'est visible que de son auteur, dans l'organisation où elle a eu lieu.

**Où la trouver**

- Dans le panneau Cinder (bouton chouette en bas de la barre latérale), cliquez sur le bouton **Historique** (icône horloge) de l'en-tête. La liste remplace le fil ; le même bouton, devenu **Retour à la conversation**, ramène au fil.
- Dans la vue plein écran (entrée **Cinder** du menu, `/ai`), la liste est la colonne de gauche, toujours visible. Sur mobile, le bouton **Historique** de l'en-tête l'affiche à la place du fil.
- Une conversation ouverte en plein écran a une adresse directe : `/ai?c=<identifiant>`. Le bouton **Agrandir en plein écran** du panneau y mène avec la conversation courante.

**Ce que fait la liste**

- Les conversations sont classées de la plus récente à la plus ancienne (les 200 dernières). Cliquer sur une ligne rouvre la conversation et vous pouvez la poursuivre.
- Le champ **Rechercher par titre** filtre la liste. Le titre d'une conversation reprend le début de votre premier message (60 caractères au plus).
- **Nouvelle conversation** (bouton + de l'en-tête ou de la liste) démarre un fil vide ; l'ancien reste dans l'historique.
- **Renommer** (icône crayon au survol de la ligne) : saisissez le titre, Entrée pour valider, Échap pour annuler. Un toast **Conversation renommée** propose **Annuler**.
- **Supprimer** (icône corbeille au survol de la ligne) ouvre une modale de confirmation. La suppression est définitive, sans corbeille ni annulation, et supprime aussi les messages.
- Si l'historique ne se charge pas, le message **Historique indisponible** propose **Réessayer**.
- Une réponse interrompue (bouton **Arrêter la réponse**, coupure réseau) est enregistrée telle quelle, avec la mention **Réponse interrompue** et le bouton **Régénérer**. Régénérer renvoie la même question comme un nouveau message et compte comme une requête.
- Seuls les échanges récents sont renvoyés au modèle : au-delà de la limite de contexte, un repère indique que les plus anciens ne sont plus pris en compte par Cinder.

**Pastille des propositions et raccourci**

- Une pastille rouge sur le bouton chouette indique le nombre de propositions en attente (créations, modifications de lignes, fichiers). Elle disparaît quand il n'y en a plus.
- **Ctrl+Maj+L** (**Cmd+Maj+L** sur Mac) ouvre et ferme le panneau. Sur la vue plein écran, il place le curseur dans la saisie. Le raccourci est ignoré quand le curseur est dans un autre champ de saisie, par exemple l'éditeur de document.

**Durée de conservation**

L'administrateur de l'organisation règle le délai dans **Administration** > **Modules et services** > **Intelligence artificielle** > **Assistant Cinder** (`/admin/ai/cinder`), carte **Historique de Cinder**, champ **Délai de purge**. Le délai va de 7 à 365 jours et vaut 30 jours par défaut. Il est compté depuis le dernier message de la conversation, pas depuis sa création. Passé ce délai, la conversation est supprimée définitivement, avec tous ses messages, par une purge quotidienne. L'administrateur ne voit aucune conversation : il règle seulement la durée.

**Quitter l'organisation**

Dans **Organisation** (`/organisation`), la section **Mon appartenance** contient le bouton **Quitter l'organisation**. La modale annonce le nombre de vos conversations Cinder de cette organisation, qui sont **définitivement supprimées** avec votre départ ; vos conversations d'une autre organisation ne sont pas touchées. Le dernier propriétaire ne peut pas quitter : il désigne d'abord un autre propriétaire. Un administrateur qui retire un membre (**Administration** > **Organisations** > l'organisation > liste des membres, icône corbeille **Retirer ... de l'organisation**) voit la même annonce pour les conversations de ce membre.

## Question IA et réponses fondées sur vos documents (RAG)

LorIAx utilise vos documents pour formuler ses réponses. C'est le principe du RAG (génération augmentée par la récupération) :

- l'IA recherche d'abord les passages pertinents dans votre base de connaissances,
- puis elle rédige une réponse appuyée sur ces passages.

Ainsi, les réponses reflètent le contenu réel de votre organisation, et non des connaissances génériques.

### Résumé automatique

L'IA peut résumer un document long pour en donner l'essentiel rapidement.

### Autres usages assistés par l'IA

- Création de base de données à partir d'une description (Espace Bases).
- Aide à l'écriture de formules dans les bases.
- Résumé automatique des réunions visio transcrites, généré sous forme de document.

## Le chat et vos bases

Le chat peut lire vos bases (recherche de lignes, doublons, totaux) et proposer des modifications : créer, modifier, supprimer ou fusionner des lignes. Chaque proposition s'affiche en carte : rien n'est écrit tant que vous ne cliquez pas sur Appliquer. Une proposition appliquée s'annule pendant 24 h. Dans la vue plein écran (`/ai`), les propositions en attente apparaissent dans un bandeau au-dessus de la saisie ; le panneau n'affiche pas ce bandeau. Dans l'historique d'une ligne, les changements faits ainsi portent la source « Assistant IA ». L'administrateur choisit les actions autorisées dans Administration > IA > Réglages (suppression et fusion sont désactivées par défaut).

## Création de fichiers depuis le chat

Le chat peut proposer de créer un tableur, un document ou une présentation à partir de votre demande (par exemple « fais-moi un tableur de suivi des congés »). Il ne crée rien lui-même : la proposition s'affiche en carte dans la conversation, avec un aperçu (colonnes et lignes d'exemple, plan du document, titres des diapositives), l'espace cible et la visibilité.

- **Créer** : crée le fichier dans l'espace indiqué. Le bouton Ouvrir apparaît ensuite sur la carte.
- **Modifier avant création** : change le titre, l'espace cible, les colonnes, le plan ou les titres des diapositives avant de créer.
- **Ignorer** : écarte la proposition. **Rétablir** la remet en attente.
- **Annuler la création** : supprime le fichier créé, tant qu'il n'a pas été modifié depuis. Il n'y a pas de corbeille : la suppression est définitive. Si le fichier a déjà été modifié, l'annulation est refusée.

Règles à connaître :

- Vous devez être éditeur de l'espace cible ; ce droit est revérifié au moment de cliquer sur Créer.
- Le fichier créé est toujours privé (visible de vous seul) ; partagez-le ensuite comme n'importe quel fichier.
- Une présentation compte au plus 12 diapositives.
- Vingt propositions en attente au plus par personne : validez ou ignorez-en avant d'en demander d'autres.
- Le nombre de créations est limité (30 par heure et par personne).

Réglages de l'administrateur, dans **Administration > Modules et services > Intelligence artificielle > Assistant Cinder** (`/admin/ai/cinder`), carte **Actions de l'assistant IA** : les interrupteurs « Proposer des tableurs », « Proposer des documents » et « Proposer des présentations » (tableur et document activés par défaut, présentation désactivée par défaut ; la présentation exige en plus le module Présentations). Dans **Intelligence artificielle > Modèles par usage** (`/admin/ai/usage`), l'usage « Création » permet de choisir le modèle employé ; sans choix, c'est le modèle du Chat qui sert.

## Les fournisseurs IA

LorIAx fonctionne avec plusieurs fournisseurs de modèles, configurables par l'administrateur de l'instance :

- Claude (Anthropic)
- OpenAI
- Mistral
- Ollama (modèles auto-hébergés en local)

Le choix du fournisseur permet d'arbitrer entre qualité, coût et confidentialité. Avec Ollama, les traitements peuvent rester entièrement sur votre infrastructure.

## Configuration

- Les fonctions IA nécessitent qu'au moins un fournisseur soit configuré sur l'instance (par l'administrateur, dans **Administration** > **Modules et services** > **Intelligence artificielle** > **Fournisseurs**, `/admin/ai/providers`).
- Si aucune clé n'est configurée, les fonctions IA restent indisponibles.
- L'édition open source n'applique aucun plafond d'usage de l'IA. La consommation dépend du fournisseur choisi.

## Questions fréquentes

**Pourquoi Cinder n'a-t-il pas le modèle que j'ai assigné à « Assistant d'aide » ?**
Cet usage n'existe plus : Cinder utilise **Chat RAG** (ou **Actions sur les bases** quand les outils sur les bases sont actifs), à régler dans `/admin/ai/usage` (**Modèles par usage**).

**Pourquoi le chat ne me propose-t-il pas de créer une présentation ?**
L'administrateur doit activer « Proposer des présentations » (désactivé par défaut) et le module Présentations doit être actif.

**Où retrouver une ancienne conversation avec Cinder ?**
Panneau Cinder, bouton **Historique** de l'en-tête, ou colonne de gauche de la vue plein écran (`/ai`).

**Une conversation supprimée peut-elle être récupérée ?**
Non, la suppression est définitive.

**L'IA lit-elle mes documents ?**
Elle recherche les passages pertinents pour répondre à votre question (RAG). Les réponses sont fondées sur votre contenu.

**Pourquoi les fonctions IA n'apparaissent-elles pas chez moi ?**
Aucun fournisseur IA n'est probablement configuré. Demandez à votre administrateur d'en activer un dans **Administration** > **Modules et services** > **Intelligence artificielle** > **Fournisseurs**.

**Quels modèles puis-je utiliser ?**
Claude, OpenAI, Mistral ou Ollama, selon ce que l'administrateur a configuré.

**Mes données partent-elles vers un service externe ?**
Cela dépend du fournisseur choisi. Avec Ollama auto-hébergé, les traitements restent sur votre infrastructure.

**L'IA peut-elle résumer un document ?**
Oui, utilisez le résumé automatique.

## Demander l'état d'un mail envoyé

Le chat sait lire les mails que vous avez envoyés depuis LorIAx (onglet **Mails** des fiches du CRM) : statut (envoyé, programmé, en cours, échec, annulé), motif d'un échec et trace dans la base Interactions. Exemple : « le mail pour Yanis Sennani est-il bien parti ? ». Il ne voit que vos propres mails, jamais ceux d'un collègue.

