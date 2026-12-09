// Serveurs ICE utilisés par WebRTC pour traverser les box / réseaux mobiles.
//
// ⚠️ Sans serveur TURN (relais), deux téléphones ne peuvent se connecter que si leurs réseaux autorisent
// la connexion directe (même Wi-Fi, ou la plupart des box). Certaines 4G et les Wi-Fi d'établissements
// l'interdisent : les joueurs concernés ne peuvent pas rejoindre la salle.
// Les serveurs TURN gratuits sans compte de PeerJS (turn.peerjs.com) ont disparu ; pour les remplacer,
// ajoutez ici un serveur TURN dont vous avez les identifiants, par exemple :
//   { urls: ["turn:mon-serveur.example:3478", "turns:mon-serveur.example:443?transport=tcp"],
//     username: "…", credential: "…" }
// (attention : ces identifiants sont visibles par tous les visiteurs du site).
export const ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" }
];
