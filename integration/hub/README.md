# Salle des agents — intégration Hub

La salle tourne en plein écran comme une page autonome du Hub. Ce lot ne choisit ni sa route ni sa place dans le menu. Hermes Kanban reste la source de vérité ; le navigateur ne voit que la projection en lecture seule.

## Construire et monter

Dans le dépôt Pixel Agents : `npm ci`, puis `npm --prefix webview-ui run build -- --mode hub-room`. Le résultat est `dist/hub-room/`, distinct du pilote existant. Distribuer le build sur le serveur du Hub, dans un répertoire privé hors de son dossier public. Copier `room-router.ts` dans le code serveur du Hub (Express 5), puis monter **avant le fallback SPA et après les middlewares du Hub** :

```ts
import { createAgentRoomRouter } from './agent-room/room-router.js';

app.use(
  agentRoomPath,
  createAgentRoomRouter({
    buildDir: agentRoomBuildDir, // chemin absolu dans le release
    requireAgency: (req) => {
      domain.agency(auth.require(req));
    },
  }),
);
```

`agentRoomPath` est un préfixe littéral décidé par le Pingz du Hub. Lier la navigation agence vers `${agentRoomPath}/` (navigation de document, pas une iframe). Le slash final est canonique ; les assets et le flux se résolvent sous ce même préfixe. Le Hub choisit aussi le lien de retour adapté à sa nouvelle navigation. Conserver son traitement des erreurs d’authentification : refus HTTP `401` ou `403`, jamais une redirection HTML sur `/feed`. La page, les assets et le flux passent tous par le contrôle de rôle.

Le backend du Hub doit pouvoir lire `http://127.0.0.1:18765/api/hermes` **depuis son runtime**. `pilotPort` permet de changer le port, pas l'hôte. Si le Hub ne partage pas le loopback du pilote, établir un relais privé ou colocaliser l’observateur avant de brancher ; ne pas exposer le port publiquement. Aucune DB ou donnée réelle à copier dans le build. Ne pas élargir les boards au-delà de ceux déjà autorisés sans accord.

## Activer le mode équipe

Au lancement du pilote, ajouter `--team-config /chemin/prive/team.json` en plus des `--workspace`. Fichier privé hors dépôt et build : `{"boards":{"projet":{"owner":"seo","cards":{}}}}` pour `--workspace 'projet=Projet=/chemin/kanban.db'`. Les clés doivent correspondre exactement. Recharger le pilote après correction de la configuration ; le flux relit ensuite les cartes toutes les dix secondes. Les titres des cartes projetées sont visibles par l’agence. L’owner sert uniquement de responsable de suivi pour les cartes non attribuées.

Pour une attente historique vérifiée, `cards` associe l’ID à `{"title":"Titre exact","status":"blocked","kind":"followup","reason":"Suivi lisible"}`. `evan` est réservé à une décision confirmée, y compris au statut `ready`. Ces exceptions exigent le titre et le statut exacts : les retirer après traitement et les revoir avant de réutiliser une carte. Préférer le préfixe ci-dessous pour les nouvelles demandes. Ne pas configurer un projet personnel. Tester toute modification sur un port local distinct avant bascule.

## Discipline de suivi de l’équipe

- Une mission de fond = une carte principale dans un tableau professionnel raccordé. Désigner un responsable : `sourcing` (Pingouin), `seo` (Ruel) ou `default` (Salomon). Ne pas y mettre de sujets personnels, de secrets ou de liens privés dans le titre ou la demande.
- Avant de quitter une session, rapprocher la carte de la livraison réelle. Seul un signal d’exécution récent prouve une activité. Une tâche planifiée n’est pas une tâche en cours.
- Pour une décision, garder **une carte** chez le responsable, pas une par sous-tâche. Utiliser `hermes kanban --board BOARD block --kind needs_input ID 'Evan : décision concrète à prendre'`. Pour un obstacle technique, utiliser le type technique correspondant, sans préfixe Evan. Relire le statut et le flux après chaque changement.
- Réponse d’Evan : le responsable consigne la décision puis débloque la carte si la reprise est autorisée (cela peut lancer un worker). Après vérification du résultat, clôturer avec preuve. La Salle ne lit pas les conversations et ne déclenche aucune action. Ne jamais archiver une décision en attente à cause de son âge.
- À chaque nouveau projet, vérifier l’autorisation agence, le raccordement explicite et sa présence dans le flux. Si une source est indisponible, réparer le raccordement avant de conclure que tout est traité.

## Vérification après raccord

- Agence : ouvrir depuis la navigation, cliquer un bot, lire ses tâches et revenir au Hub. Rejouer desktop et mobile ; vérifier que le panneau reste en dehors de la scène.
- Client/anonyme : entrée absente ; page, `/feed` et un asset refusés en accès direct. En cas d'expiration, le polling efface les tâches à la première réponse `401/403`.
- Feed : `private, no-store`, aucun accès navigateur au loopback et aucune WebSocket. Panne du pilote : `503`, l’interface indique que les données ne sont plus fraîches.
- Rollback : retirer le lien et le montage. Aucun changement de données, ni du pilote existant.
