# Tié pas menteuse ? — Le Procès de l'Absurde

Jeu de société hybride (cartes physiques + application) pour 4 à 8 joueurs. Chacun joue sur son téléphone, à la même table.
Site statique, sans base de données ni compte : déployé tel quel sur Vercel.

## Jouer

1. Une personne ouvre le site, choisit un pseudo et clique sur **Créer une salle** : elle est l'**hôte**.
2. Les autres ouvrent le site (ou le lien partagé), saisissent le **code de salle** et cliquent sur **Rejoindre**.
3. À partir de 4 joueurs, l'hôte lance la partie. Le premier à 10 points gagne.
4. **Tester seul avec des bots** (page d'accueil) lance une partie de démonstration avec 5 bots, un bouton « 🎲 Rôle » pour changer de rôle et un bouton pour passer le minuteur.

### Règles implémentées

| Phase | Ce qui se passe |
|---|---|
| Rôles | Un Accusé (statut secret COUPABLE ou INNOCENT), un Avocat secret (connaît le statut), les autres sont Jurés. Chacun ne voit que son propre rôle. L'Accusé change à chaque manche (tous passent à la barre à tour de rôle). |
| Plaidoirie | 30 s, démarrée par l'Accusé. |
| Interrogatoire | Pas de minuteur. Chaque joueur passe au vote avec « PASSER AU VOTE ». Dès 4 joueurs, un juré tiré au sort reçoit à la place de la bannière un **Coup de théâtre** (8 s pour accepter ou refuser). L'Accusé ne reçoit aucune notification. |
| Vote | Verdict INNOCENT / COUPABLE + chasse à l'Avocat (optionnelle, réservée aux Jurés). Le Pot-de-vin verrouille le vote sur INNOCENT. |
| Résolution | Si le verdict de la majorité est l'**inverse** du statut réel (bluff réussi) : Accusé +2, Avocat +1. Sinon chaque Juré qui a voté juste gagne +1. En cas d'égalité des votes, la défense l'emporte. Avocat démasqué par la majorité des jurés : -1 (le score ne descend jamais sous 0). |
| Coup de théâtre | Si accepté, la table valide la mission (majorité de OUI) : +1 pour le joueur. |

## Comment ça marche sans base de données

- **Le téléphone de l'hôte est le serveur** : il fait tourner le moteur du jeu (`js/engine.js`), tire les rôles, gère les minuteurs et compte les votes.
- Les téléphones communiquent en **pair-à-pair (WebRTC)** via [PeerJS](https://peerjs.com). Le serveur public gratuit de PeerJS sert uniquement à mettre les téléphones en relation, il ne voit pas les données de jeu.
- Chaque joueur reçoit de l'hôte une **vue personnalisée** : les informations secrètes (statut, avocat, coup de théâtre) ne sont envoyées qu'à ceux qui doivent les connaître.
- Si un joueur recharge la page ou perd le réseau, il retrouve sa place (même onglet : automatique ; onglet fermé : même pseudo).
- Si l'hôte recharge la page, la partie est restaurée depuis son navigateur (bouton « Reprendre ma salle » sur l'accueil si l'onglet a été fermé).

### Limites à connaître

- **L'hôte doit garder son téléphone allumé et l'onglet ouvert** (l'app demande à l'écran de rester allumé). Si l'hôte quitte, la partie s'arrête.
- **Le pair-à-pair ne passe pas sur tous les réseaux.** Il n'y a pas de serveur relais (TURN) : les serveurs gratuits de PeerJS n'existent plus. Un joueur sur une 4G ou un Wi-Fi d'établissement qui interdit les connexions directes ne peut pas rejoindre ; au bout de ~40 s l'app lui explique pourquoi. Solution simple : se connecter au **même Wi-Fi que l'hôte**. Solution définitive : ajouter un serveur TURN dans `js/config.js` (compte chez un fournisseur de TURN, les identifiants y seraient visibles de tous les visiteurs).
- Il faut un accès internet pour joindre le serveur de mise en relation PeerJS.
- Pas de protection anti-triche contre un hôte qui ouvrirait les outils de développement de son navigateur : c'est un jeu entre amis.

## Modifier le contenu

Cartes d'accusation, coups de théâtre et constantes (nombre de joueurs, points, durées) : `js/content.js`.
Chaque accusation porte son statut secret (`COUPABLE` ou `INNOCENT`). Six accusations sont fournies : ajoutez-en pour varier les parties.

## Développement

```bash
python3 -m http.server 8000   # puis ouvrir http://localhost:8000
node --test tests/engine.test.mjs   # tests du moteur (Node 18+)
```

```
assets/logo.png   logo du jeu (recadré depuis le fichier d'origine)
index.html        pages (accueil, salle, rôle, plaidoirie, interrogatoire, vote, résultats, fin)
css/style.css     styles
js/content.js     cartes et constantes
js/engine.js      moteur de jeu (côté hôte), vues personnalisées
js/net.js         réseau pair-à-pair (hôte et joueurs)
js/config.js      serveurs STUN / TURN
js/fx.js          intro en particules (dessine le logo), particules de l'accueil, easter egg
js/ui.js          affichage
js/bots.js        bots du mode démo (utilisent le même moteur)
js/app.js         assemblage, reprise après rechargement
vendor/           PeerJS 1.5.5 (MIT), copie locale
tests/            tests du moteur
```
