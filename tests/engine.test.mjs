// Lancer : node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { Game, cleanName } from "../js/engine.js";
import { LIMITS, ACCUSATIONS } from "../js/content.js";

// Générateur pseudo-aléatoire déterministe + horloge contrôlable.
function seeded(seed = 1) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function setup(n = 6, { seed = 7, debug = false } = {}) {
  const clock = { t: 1_000_000 };
  const game = Game.create(
    { code: "TEST1", hostId: "p0", hostName: "Hôte", debug },
    { now: () => clock.t, random: seeded(seed) }
  );
  for (let i = 1; i < n; i++) assert.ok(game.join(`p${i}`, `Joueur${i}`).ok);
  return { game, clock };
}

const ids = game => game.s.players.map(p => p.id);
const pubOf = (game, id) => (id ? game._p(id).pub : null);
const roleOf = (game, id) => game.viewFor(id).role;

function toInterro(game, clock) {
  assert.ok(game.dispatch("p0", { type: "start" }).ok);
  assert.ok(game.dispatch("p0", { type: "startAlibi" }).ok); // l'hôte peut démarrer à la place de l'accusé
  clock.t += LIMITS.ALIBI_SECONDS * 1000 + 10;
  game.tick();
  assert.equal(game.s.phase, "interro");
}

// Fait voter tout le monde : chaque jurés vote `jurorVerdict`, l'avocat vote l'inverse du statut réel.
function voteAll(game, { jurorVerdict, guess = null }) {
  const r = game.s.r;
  const inverse = r.status === "COUPABLE" ? "INNOCENT" : "COUPABLE";
  for (const id of ids(game)) {
    if (id === r.accusedId) continue;
    const verdict = id === r.lawyerId ? inverse : jurorVerdict;
    const res = game.dispatch(id, { type: "vote", verdict, guess: id === r.lawyerId ? null : pubOf(game, guess) });
    assert.ok(res.ok, res.error);
  }
}

test("cleanName nettoie et tronque", () => {
  assert.equal(cleanName("  Léa \n  Dupont  "), "Léa Dupont");
  assert.equal(cleanName("x".repeat(40)).length, LIMITS.NAME_MAX);
  assert.equal(cleanName(null), "");
});

test("lobby : limites de joueurs et noms uniques", () => {
  const { game } = setup(3);
  assert.equal(game.dispatch("p0", { type: "start" }).ok, false, "moins de 4 joueurs");
  game.join("p3", "Joueur1"); // même pseudo que p1
  assert.deepEqual(game.s.players.map(p => p.name).slice(1), ["Joueur1", "Joueur2", "Joueur1 2"]);
  for (let i = 4; i < 8; i++) assert.ok(game.join(`p${i}`, `J${i}`).ok);
  assert.equal(game.s.players.length, 8);
  assert.equal(game.join("p9", "Trop").ok, false, "salle pleine");
  assert.equal(game.dispatch("p1", { type: "start" }).ok, false, "seul l'hôte lance");
});

test("rôles : un accusé, un avocat, le reste en jurés, et aucune fuite d'information", () => {
  const { game } = setup(6);
  assert.ok(game.dispatch("p0", { type: "start" }).ok);
  const roles = ids(game).map(id => roleOf(game, id));
  assert.equal(roles.filter(r => r === "ACCUSED").length, 1);
  assert.equal(roles.filter(r => r === "LAWYER").length, 1);
  assert.equal(roles.filter(r => r === "JUROR").length, 4);

  for (const id of ids(game)) {
    const view = game.viewFor(id);
    const json = JSON.stringify(view);
    if (view.role === "JUROR") {
      assert.equal(view.secretStatus, undefined, "un juré ne voit jamais le statut secret");
      assert.ok(!json.includes(game.s.r.lawyerId + '"') || id === game.s.r.lawyerId || json.indexOf(`"id":"${game.s.r.lawyerId}"`) > -1);
      assert.equal(view.lawyerId, undefined);
      assert.equal(view.result, undefined);
    } else {
      assert.ok(["COUPABLE", "INNOCENT"].includes(view.secretStatus));
    }
    assert.equal(view.deck, undefined);
  }
  // Un juré ne doit pas pouvoir deviner l'avocat via la vue (pas de champ lawyerId / lawyerName).
  const juror = ids(game).find(id => roleOf(game, id) === "JUROR");
  assert.ok(!JSON.stringify(game.viewFor(juror)).includes("lawyer"));
});

test("l'accusé tourne : personne n'est accusé deux fois avant que tous l'aient été", () => {
  const { game, clock } = setup(4);
  const seen = new Set();
  for (let round = 0; round < 4; round++) {
    if (round === 0) {
      game.dispatch("p0", { type: "start" });
    } else {
      assert.ok(game.dispatch("p0", { type: "next" }).ok);
    }
    seen.add(game.s.r.accusedId);
    game.dispatch("p0", { type: "startAlibi" });
    clock.t += 31_000;
    game.tick();
    voteAll(game, { jurorVerdict: "INNOCENT" });
    // valider le coup de théâtre s'il y en a un (inactif à 4 joueurs)
    assert.equal(game.s.r.final, true);
  }
  assert.equal(seen.size, 4);
});

test("plaidoirie : le minuteur passe tout seul à l'interrogatoire", () => {
  const { game, clock } = setup(5);
  game.dispatch("p0", { type: "start" });
  assert.equal(game.dispatch("p1", { type: "startAlibi" }).ok, game.s.r.accusedId === "p1");
  game.dispatch("p0", { type: "startAlibi" });
  assert.equal(game.s.phase, "alibi");
  clock.t += 29_000;
  game.tick();
  assert.equal(game.s.phase, "alibi");
  clock.t += 2_000;
  game.tick();
  assert.equal(game.s.phase, "interro");
});

test("coup de théâtre dès 4 joueurs : un seul juré visé, jamais l'accusé ni l'avocat", () => {
  for (const n of [4, 5, 8]) {
    const { game, clock } = setup(n);
    toInterro(game, clock);
    const tw = game.s.r.twist;
    assert.ok(tw, `coup de théâtre attendu à ${n} joueurs`);
    assert.notEqual(tw.targetId, game.s.r.accusedId);
    assert.notEqual(tw.targetId, game.s.r.lawyerId);
    const withTwist = ids(game).filter(id => game.viewFor(id).twist);
    assert.deepEqual(withTwist, [tw.targetId], "seule la cible voit le coup de théâtre");
  }
});

test("coup de théâtre : accepter, refuser, expirer", () => {
  for (const scenario of ["accept", "decline", "expire", "lateAccept", "openVote"]) {
    const { game, clock } = setup(6);
    toInterro(game, clock);
    const target = game.s.r.twist.targetId;
    const other = ids(game).find(id => id !== target && id !== game.s.r.accusedId);
    assert.equal(game.dispatch(other, { type: "twistRespond", accept: true }).ok, false, "un autre joueur ne peut pas répondre");

    if (scenario === "accept") {
      assert.ok(game.dispatch(target, { type: "twistRespond", accept: true }).ok);
      assert.equal(game.s.r.twist.status, "accepted");
    } else if (scenario === "decline") {
      assert.ok(game.dispatch(target, { type: "twistRespond", accept: false }).ok);
      assert.equal(game.s.r.twist.status, "declined");
    } else if (scenario === "expire") {
      clock.t += LIMITS.TWIST_SECONDS * 1000 + 100;
      game.tick();
      assert.equal(game.s.r.twist.status, "expired");
      assert.equal(game.dispatch(target, { type: "twistRespond", accept: true }).ok, false);
    } else if (scenario === "lateAccept") {
      clock.t += LIMITS.TWIST_SECONDS * 1000 + 1_500; // sans tick : l'hôte refuse quand même (tolérance de 1 s)
      assert.equal(game.dispatch(target, { type: "twistRespond", accept: true }).ok, false);
    } else {
      game.dispatch(target, { type: "openVote" });
      assert.equal(game.s.r.twist.status, "declined");
    }
  }
});

test("pot-de-vin accepté : le vote du joueur est verrouillé sur INNOCENT", () => {
  // On cherche une graine qui tire le pot-de-vin.
  let found = null;
  for (let seed = 1; seed < 200 && !found; seed++) {
    const { game, clock } = setup(6, { seed });
    toInterro(game, clock);
    if (game.s.r.twist.twistId === "bribe") found = { game, clock };
  }
  assert.ok(found, "graine avec pot-de-vin introuvable");
  const { game } = found;
  const target = game.s.r.twist.targetId;
  game.dispatch(target, { type: "twistRespond", accept: true });
  assert.equal(game.viewFor(target).twist.bribeLocked, true);
  game.dispatch(target, { type: "vote", verdict: "COUPABLE" });
  assert.equal(game.s.r.votes[target].verdict, "INNOCENT");
});

test("manche gagnée par la défense : accusé +2, avocat +1", () => {
  const { game, clock } = setup(5);
  toInterro(game, clock);
  const r = game.s.r;
  const inverse = r.status === "COUPABLE" ? "INNOCENT" : "COUPABLE";
  voteAll(game, { jurorVerdict: inverse });
  assert.equal(game.s.phase, "results");
  assert.equal(r.result.bluff, true);
  assert.equal(game.s.players.find(p => p.id === r.accusedId).score, 2);
  assert.equal(game.s.players.find(p => p.id === r.lawyerId).score, 1);
  assert.equal(game.s.players.filter(p => p.score > 0).length, 2, "les jurés ne marquent pas");
});

test("manche gagnée par le jury : +1 pour chaque juré qui a voté juste, 0 pour la défense", () => {
  const { game, clock } = setup(6);
  toInterro(game, clock);
  const r = game.s.r;
  // Le coup de théâtre n'est pas le sujet ici : on le refuse.
  game.dispatch(r.twist.targetId, { type: "twistRespond", accept: false });
  voteAll(game, { jurorVerdict: r.status });
  assert.equal(r.result.bluff, false);
  for (const p of game.s.players) {
    const expected = p.id === r.accusedId || p.id === r.lawyerId ? 0 : 1;
    assert.equal(p.score, expected, p.id);
  }
});

test("égalité : la défense l'emporte (4 votants, 2 contre 2)", () => {
  const { game, clock } = setup(5);
  toInterro(game, clock);
  const r = game.s.r;
  const voters = ids(game).filter(id => id !== r.accusedId);
  const inverse = r.status === "COUPABLE" ? "INNOCENT" : "COUPABLE";
  voters.forEach((id, i) => game.dispatch(id, { type: "vote", verdict: i % 2 ? r.status : inverse }));
  assert.equal(r.result.innocentVotes, r.result.guiltyVotes);
  assert.equal(r.result.bluff, true);
});

test("avocat démasqué par la majorité des jurés : -1 point", () => {
  const { game, clock } = setup(5);
  toInterro(game, clock);
  const r = game.s.r;
  const inverse = r.status === "COUPABLE" ? "INNOCENT" : "COUPABLE";
  voteAll(game, { jurorVerdict: inverse, guess: r.lawyerId });
  assert.equal(r.result.lawyerUnmasked, true);
  const lawyer = game.s.players.find(p => p.id === r.lawyerId);
  assert.equal(lawyer.score, 0, "+1 puis -1");
  assert.equal(lawyer.delta, 0);
});

test("le score ne descend jamais sous zéro", () => {
  const { game, clock } = setup(5);
  toInterro(game, clock);
  const r = game.s.r;
  voteAll(game, { jurorVerdict: r.status, guess: r.lawyerId });
  const lawyer = game.s.players.find(p => p.id === r.lawyerId);
  assert.equal(lawyer.score, 0);
  assert.equal(lawyer.delta, 0, "le delta affiché reflète ce qui a vraiment été retiré");
});

test("on ne peut voter qu'une fois, l'accusé ne vote pas, vote invalide refusé", () => {
  const { game, clock } = setup(5);
  toInterro(game, clock);
  const r = game.s.r;
  const juror = ids(game).find(id => id !== r.accusedId && id !== r.lawyerId);
  assert.equal(game.dispatch(r.accusedId, { type: "vote", verdict: "INNOCENT" }).ok, false);
  assert.equal(game.dispatch(juror, { type: "vote", verdict: "PEUT-ETRE" }).ok, false);
  assert.ok(game.dispatch(juror, { type: "vote", verdict: "INNOCENT", guess: pubOf(game, r.accusedId) }).ok);
  assert.equal(r.votes[juror].guess, null, "on ne peut pas désigner l'accusé comme avocat");
  assert.equal(game.dispatch(juror, { type: "vote", verdict: "COUPABLE" }).ok, false);
});

test("un joueur déconnecté n'est pas attendu ; l'hôte peut forcer le dépouillement", () => {
  const { game, clock } = setup(5);
  toInterro(game, clock);
  const r = game.s.r;
  const voters = ids(game).filter(id => id !== r.accusedId);
  const [away, ...present] = voters;
  game.setConnected(away, false);
  present.slice(0, -1).forEach(id => game.dispatch(id, { type: "vote", verdict: "INNOCENT" }));
  assert.equal(game.s.phase, "interro");
  assert.equal(game.dispatch("p1", { type: "forceResolve" }).ok, false, "réservé à l'hôte");
  assert.ok(game.dispatch("p0", { type: "forceResolve" }).ok);
  assert.equal(game.s.phase, "results");

  const { game: g2, clock: c2 } = setup(5);
  toInterro(g2, c2);
  assert.equal(g2.dispatch("p0", { type: "forceResolve" }).ok, false, "aucun vote");
  // Le dernier votant manquant se déconnecte -> le vote se clôt tout seul.
  const r2 = g2.s.r;
  const v2 = ids(g2).filter(id => id !== r2.accusedId);
  v2.slice(0, -1).forEach(id => g2.dispatch(id, { type: "vote", verdict: "INNOCENT" }));
  g2.setConnected(v2[v2.length - 1], false);
  assert.equal(g2.s.phase, "results");
});

test("validation du coup de théâtre : la majorité de la table décide, +1 point si OUI", () => {
  for (const verdict of ["yes", "no"]) {
    const { game, clock } = setup(6);
    toInterro(game, clock);
    const r = game.s.r;
    const target = r.twist.targetId;
    game.dispatch(target, { type: "twistRespond", accept: true });
    voteAll(game, { jurorVerdict: r.status }); // jury gagnant => la cible marque déjà +1 en tant que juré
    assert.equal(game.s.phase, "results");
    assert.equal(r.final, false, "le classement attend la validation");
    assert.equal(game.dispatch("p0", { type: "next" }).ok, false);

    const before = game.s.players.find(p => p.id === target).score;
    assert.equal(game.dispatch(target, { type: "twistValidate", yes: true }).ok, false, "pas de vote pour sa propre mission");
    for (const id of ids(game)) {
      if (id === target) continue;
      game.dispatch(id, { type: "twistValidate", yes: verdict === "yes" });
    }
    assert.equal(r.final, true);
    const after = game.s.players.find(p => p.id === target).score;
    assert.equal(after - before, verdict === "yes" ? 1 : 0);
  }
});

test("fin de partie à 10 points puis rejouer", () => {
  const { game, clock } = setup(4, { seed: 3 });
  game.dispatch("p0", { type: "start" });
  let rounds = 0;
  while (game.s.phase !== "over" && rounds < 60) {
    rounds++;
    game.dispatch("p0", { type: "startAlibi" });
    clock.t += 31_000;
    game.tick();
    const r = game.s.r;
    const inverse = r.status === "COUPABLE" ? "INNOCENT" : "COUPABLE";
    voteAll(game, { jurorVerdict: inverse });
    assert.ok(game.dispatch("p0", { type: "next" }).ok);
  }
  assert.equal(game.s.phase, "over");
  const view = game.viewFor("p1");
  assert.ok(view.result.winners.length >= 1);
  assert.ok(game.s.players.some(p => p.score >= LIMITS.WIN_SCORE));
  assert.equal(game.dispatch("p1", { type: "rematch" }).ok, false);
  assert.ok(game.dispatch("p0", { type: "rematch" }).ok);
  assert.equal(game.s.phase, "lobby");
  assert.ok(game.s.players.every(p => p.score === 0));
});

test("reconnexion : même identifiant, ou même pseudo après fermeture de l'onglet", () => {
  const { game, clock } = setup(5);
  toInterro(game, clock);
  const r = game.s.r;
  const juror = ids(game).find(id => id !== r.accusedId && id !== r.lawyerId);
  game.dispatch(juror, { type: "vote", verdict: "INNOCENT" });
  const name = game.s.players.find(p => p.id === juror).name;

  game.setConnected(juror, false);
  assert.ok(game.join(juror, name).ok);
  assert.equal(game.s.players.find(p => p.id === juror).connected, true);

  // Nouvel onglet : nouvel identifiant mais même pseudo, la place (et le vote) sont récupérés.
  game.setConnected(juror, false);
  const res = game.join("nouveau-id", name);
  assert.ok(res.ok && res.reconnected);
  assert.ok(game.s.r.votes["nouveau-id"], "le vote suit le joueur");
  assert.equal(game.viewFor("nouveau-id").voted, true);

  // Un inconnu ne peut pas rejoindre en cours de partie.
  assert.equal(game.join("inconnu", "Intrus").ok, false);
});

test("l'état se sérialise et se restaure (rechargement de la page de l'hôte)", () => {
  const { game, clock } = setup(6);
  toInterro(game, clock);
  const saved = JSON.parse(JSON.stringify(game.serialize()));
  const restored = Game.restore(saved, { now: () => clock.t, random: seeded(9) });
  assert.equal(restored.s.phase, "interro");
  assert.ok(restored.s.players.every(p => !p.connected));
  restored.join("p0", "Hôte");
  assert.equal(restored.viewFor("p0").role, game.viewFor("p0").role);
});

test("les accusations sont toutes tirées avant de se répéter", () => {
  const { game, clock } = setup(4);
  game.dispatch("p0", { type: "start" });
  const texts = [game.s.r.text];
  for (let i = 1; i < ACCUSATIONS.length; i++) {
    game.dispatch("p0", { type: "startAlibi" });
    clock.t += 31_000;
    game.tick();
    voteAll(game, { jurorVerdict: "INNOCENT" });
    game.s.r.final = true;
    game.s.r.winners = [];
    game.dispatch("p0", { type: "next" });
    texts.push(game.s.r.text);
  }
  assert.equal(new Set(texts).size, ACCUSATIONS.length);
});

test("mode démo : changer de rôle (debug) et refus hors démo", () => {
  const demo = setup(6, { debug: true });
  demo.game.dispatch("p0", { type: "start" });
  for (const role of ["ACCUSED", "LAWYER", "JUROR", "ACCUSED"]) {
    assert.ok(demo.game.dispatch("p0", { type: "debugRole", role }).ok);
    assert.equal(roleOf(demo.game, "p0"), role);
  }
  const real = setup(6);
  real.game.dispatch("p0", { type: "start" });
  assert.equal(real.game.dispatch("p0", { type: "debugRole", role: "ACCUSED" }).ok, false);
});

test("expulsion dans le lobby uniquement", () => {
  const { game } = setup(5);
  assert.ok(game.dispatch("p0", { type: "kick", target: pubOf(game, "p4") }).ok);
  assert.equal(game.s.players.length, 4);
  assert.equal(game.dispatch("p1", { type: "kick", target: pubOf(game, "p2") }).ok, false);
  game.dispatch("p0", { type: "start" });
  assert.equal(game.dispatch("p0", { type: "kick", target: pubOf(game, "p2") }).ok, false);
});

test("sécurité : aucune vue ne contient l'identifiant secret d'un joueur", () => {
  const clock = { t: 1_000_000 };
  const game = Game.create({ code: "SEC1", hostId: "secret-host-0001", hostName: "Hôte" }, { now: () => clock.t, random: seeded(5) });
  const secrets = ["secret-host-0001"];
  for (let i = 1; i < 6; i++) {
    secrets.push(`secret-player-${i}0000`);
    game.join(secrets[i], `J${i}`);
  }
  const check = () => {
    for (const id of secrets) {
      const json = JSON.stringify(game.viewFor(id));
      for (const other of secrets) assert.ok(!json.includes(other), `la vue de ${id} contient ${other}`);
    }
  };
  check();
  game.dispatch(secrets[0], { type: "start" });
  check();
  game.dispatch(secrets[0], { type: "startAlibi" });
  clock.t += 31_000;
  game.tick();
  check();
  const r = game.s.r;
  for (const id of secrets) if (id !== r.accusedId) game.dispatch(id, { type: "vote", verdict: "INNOCENT", guess: game._p(r.lawyerId).pub });
  check();
});

test("sécurité : on ne peut pas se faire passer pour un autre avec son identifiant public", () => {
  const { game } = setup(4);
  const pub = game._p("p1").pub;
  assert.equal(game.dispatch("p2", { type: "kick", target: pub }).ok, false, "pas l'hôte");
  assert.equal(game.join(pub, "Pirate").ok, true, "l'identifiant public n'est qu'un pseudo de plus");
  assert.equal(game.s.players.length, 5, "il devient un nouveau joueur, pas le joueur p1");
  assert.equal(game._p("p1").name, "Joueur1");
});
