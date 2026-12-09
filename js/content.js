// Contenu et constantes du jeu. Pour ajouter des cartes, il suffit de modifier ce fichier.

export const LIMITS = {
  MIN_PLAYERS: 4,
  MAX_PLAYERS: 8,
  TWIST_MIN_PLAYERS: 4, // les Coups de théâtre sont actifs à partir de 4 joueurs (donc dans toutes les parties)
  WIN_SCORE: 10,
  ALIBI_SECONDS: 30,
  TWIST_SECONDS: 8,
  NAME_MAX: 16
};

// status = statut secret de l'Accusé pour cette accusation.
export const ACCUSATIONS = [
  { text: "Vous avez appelé votre patron « Papa » en pleine réunion devant 40 personnes et maintenu le contact visuel pendant 10 secondes.", status: "COUPABLE" },
  { text: "Les forces de l'ordre vous ont retrouvé dans la piscine à balles du McDo à 23h30, vêtu uniquement d'un gilet jaune.", status: "INNOCENT" },
  { text: "Vous avez été banni à vie du IKEA après avoir passé 4 heures sous la couette d'un lit d'exposition en refusant de sortir.", status: "COUPABLE" },
  { text: "Vous avez tenté de payer vos courses à la caisse automatique avec une carte Pokémon Dracaufeu en insistant sur le sans-contact.", status: "INNOCENT" },
  { text: "Vous avez dit « Merci, vous aussi » au serveur qui vous souhaitait un bon appétit, avant de quitter le restaurant en courant.", status: "COUPABLE" },
  { text: "Vous avez envoyé un virement de 250 € avec le libellé « Pour les munitions et les chèvres » à votre grand-mère.", status: "INNOCENT" }
];

// question = ce que la table doit valider à la fin de la manche.
export const TWISTS = [
  {
    id: "witness",
    title: "Le Témoin Gênant",
    desc: "Interviens pendant l'interrogatoire et invente un détail compromettant en affirmant que tu étais sur place avec l'accusé.",
    question: "A-t-il intégré un faux témoignage crédible pendant l'interrogatoire ?"
  },
  {
    id: "evidence",
    title: "Pièce à Conviction Surprise",
    desc: "Pose une carte Mème de ta main devant l'accusé : il doit obligatoirement l'intégrer dans sa réponse.",
    question: "L'accusé a-t-il bien intégré la carte Mème dans sa réponse ?"
  },
  {
    id: "objection",
    title: "L'Objection !",
    desc: "Coupe la parole à celui qui pose la question en criant « OBJECTION ! » et impose ta propre question à l'accusé.",
    question: "L'objection a-t-elle bien été lancée et sa question posée à l'accusé ?"
  },
  {
    id: "bribe",
    title: "Le Pot-de-Vin",
    desc: "Ton vote de verdict est automatiquement verrouillé sur INNOCENT, mais tu gagnes +1 point bonus si tu ne te trahis pas.",
    question: "Est-il resté discret sur son vote verrouillé (sans se trahir) ?"
  }
];

export const ROLE_TEXTS = {
  ACCUSED: {
    badge: "VOUS ÊTES À LA BARRE",
    title: "L'ACCUSÉ",
    desc: "Plaidez toujours INNOCENT avec 1 carte Situation + 1 carte Mème. Faites voter l'INVERSE de votre statut secret !"
  },
  LAWYER: {
    badge: "ALLIÉ SECRET",
    title: "L'AVOCAT",
    desc: "Aidez l'Accusé à faire voter l'INVERSE de son statut sans vous faire démasquer par les Jurés."
  },
  JUROR: {
    badge: "MEMBRE DU TRIBUNAL",
    title: "JURÉ",
    desc: "Écoutez l'alibi, posez une question piège et démasquez la vérité ainsi que l'Avocat secret."
  }
};
