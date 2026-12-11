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

## Vérification après raccord

- Agence : ouvrir depuis la navigation, cliquer un bot, lire ses tâches et revenir au Hub. Rejouer desktop et mobile ; vérifier que le panneau reste en dehors de la scène.
- Client/anonyme : entrée absente ; page, `/feed` et un asset refusés en accès direct. En cas d'expiration, le polling efface les tâches à la première réponse `401/403`.
- Feed : `private, no-store`, aucun accès navigateur au loopback et aucune WebSocket. Panne du pilote : `503`, l’interface indique que les données ne sont plus fraîches.
- Rollback : retirer le lien et le montage. Aucun changement de données, ni du pilote existant.
