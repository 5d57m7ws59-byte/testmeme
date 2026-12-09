// Moteur de jeu. Il ne tourne QUE sur le téléphone de l'hôte (ou en mode démo).
// Les autres joueurs envoient des actions et reçoivent une "vue" personnalisée :
// un joueur ne reçoit jamais d'information secrète qui ne le concerne pas.

import { ACCUSATIONS, TWISTS, LIMITS } from "./content.js";

const VERDICTS = ["INNOCENT", "COUPABLE"];
const opposite = v => (v === "COUPABLE" ? "INNOCENT" : "COUPABLE");
const ok = (extra = {}) => ({ ok: true, ...extra });
const fail = error => ({ ok: false, error });

export function cleanName(raw) {
  return String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, LIMITS.NAME_MAX);
}

export class Game {
  constructor(state, opts = {}) {
    this.s = state;
    this.now = opts.now || Date.now;
    this.rand = opts.random || Math.random;
    this.listeners = new Set();
    this._dirty = false;
  }

  static create({ code, hostId, hostName, debug = false }, opts = {}) {
    const state = {
      v: 1,
      code,
      hostId,
      debug,
      phase: "lobby",
      round: 0,
      deck: [],
      players: [],
      r: null
    };
    const game = new Game(state, opts);
    game._addPlayer(hostId, cleanName(hostName) || "Hôte");
    return game;
  }

  // Après un rechargement de la page de l'hôte : plus personne n'est connecté tant qu'il ne s'est pas reconnecté.
  static restore(state, opts = {}) {
    const game = new Game(state, opts);
    game.s.players.forEach(p => (p.connected = false));
    return game;
  }

  serialize() {
    return JSON.parse(JSON.stringify(this.s));
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // ---------- utilitaires internes ----------

  _emit() {
    this.listeners.forEach(fn => fn());
  }

  _run(fn) {
    this._dirty = false;
    const res = fn();
    if (this._dirty) {
      this._dirty = false;
      this._emit();
    }
    return res;
  }

  _touch() {
    this._dirty = true;
  }

  _p(id) {
    return this.s.players.find(p => p.id === id);
  }

  _pub(id) {
    const p = this._p(id);
    return p ? p.pub : null;
  }

  _pick(arr) {
    return arr[Math.floor(this.rand() * arr.length)];
  }

  _shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // `id` est secret (il sert à se reconnecter et ne quitte jamais l'hôte et son propriétaire).
  // `pub` est l'identifiant public, le seul qui apparaît dans les vues envoyées aux autres joueurs.
  _addPlayer(id, name) {
    let pub;
    do {
      pub = Array.from({ length: 8 }, () => Math.floor(this.rand() * 36).toString(36)).join("");
    } while (this.s.players.some(p => p.pub === pub));
    this.s.players.push({ id, pub, name, score: 0, delta: 0, connected: true, accusedCount: 0 });
  }

  _byPub(pub) {
    return this.s.players.find(p => p.pub === pub);
  }

  _uniqueName(name) {
    const taken = new Set(this.s.players.map(p => p.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let i = 2; i < 100; i++) {
      const suffix = ` ${i}`;
      const candidate = name.slice(0, LIMITS.NAME_MAX - suffix.length) + suffix;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return name;
  }

  _rebind(oldId, newId) {
    const r = this.s.r;
    this._p(oldId).id = newId;
    if (!r) return;
    if (r.accusedId === oldId) r.accusedId = newId;
    if (r.lawyerId === oldId) r.lawyerId = newId;
    for (const key of ["opened", "votes", "twistVotes"]) {
      if (oldId in r[key]) {
        r[key][newId] = r[key][oldId];
        delete r[key][oldId];
      }
    }
    if (r.twist && r.twist.targetId === oldId) r.twist.targetId = newId;
  }

  // ---------- connexions ----------

  join(pid, rawName) {
    return this._run(() => {
      const s = this.s;
      const name = cleanName(rawName) || "Joueur";
      const existing = this._p(pid);
      if (existing) {
        existing.connected = true;
        this._touch();
        return ok({ reconnected: true });
      }
      // Onglet fermé puis rouvert : on récupère la place d'un joueur hors ligne qui porte le même pseudo.
      const sameName = s.players.find(p => !p.connected && p.name.toLowerCase() === name.toLowerCase());
      if (sameName) {
        this._rebind(sameName.id, pid);
        sameName.connected = true;
        this._touch();
        return ok({ reconnected: true });
      }
      if (s.phase !== "lobby") return fail("La partie a déjà commencé.");
      if (s.players.length >= LIMITS.MAX_PLAYERS) return fail(`Salle pleine (${LIMITS.MAX_PLAYERS} joueurs maximum).`);
      this._addPlayer(pid, this._uniqueName(name));
      this._touch();
      return ok();
    });
  }

  setConnected(pid, connected) {
    return this._run(() => {
      const p = this._p(pid);
      if (!p || p.connected === connected) return ok();
      p.connected = connected;
      this._touch();
      if (!connected) {
        this._maybeResolveVotes();
        this._maybeResolveTwist();
      }
      return ok();
    });
  }

  // ---------- actions des joueurs ----------

  dispatch(pid, action) {
    return this._run(() => {
      const p = this._p(pid);
      if (!p || !action || typeof action.type !== "string") return fail("Action invalide.");
      const isHost = pid === this.s.hostId;
      switch (action.type) {
        case "start":
          return isHost ? this._startGame() : fail("Seul l'hôte peut lancer la partie.");
        case "kick":
          return isHost ? this._kick(action.target) : fail("Réservé à l'hôte.");
        case "leave":
          return this._leave(pid);
        case "startAlibi":
          return this._startAlibi(pid, isHost);
        case "endAlibi":
          return this._endAlibi(pid, isHost);
        case "twistRespond":
          return this._twistRespond(pid, !!action.accept);
        case "openVote":
          return this._openVote(pid);
        case "vote":
          return this._submitVote(pid, action.verdict, action.guess);
        case "forceResolve":
          return isHost ? this._forceResolve() : fail("Réservé à l'hôte.");
        case "twistValidate":
          return this._twistValidate(pid, !!action.yes);
        case "forceTwist":
          return isHost ? this._forceTwist() : fail("Réservé à l'hôte.");
        case "next":
          return isHost ? this._next() : fail("Seul l'hôte peut passer à la suite.");
        case "rematch":
          return isHost ? this._rematch() : fail("Seul l'hôte peut relancer une partie.");
        case "debugRole":
          return this.s.debug ? this._debugRole(pid, action.role) : fail("Indisponible.");
        default:
          return fail("Action inconnue.");
      }
    });
  }

  // Appelé régulièrement par l'hôte : fait avancer les minuteurs.
  tick() {
    return this._run(() => {
      const s = this.s;
      const r = s.r;
      const t = this.now();
      if (s.phase === "alibi" && t >= r.alibiEndsAt) this._endAlibi(null, true);
      if (s.phase === "interro" && r.twist && r.twist.status === "offered" && t >= r.twist.expiresAt) {
        r.twist.status = "expired";
        this._touch();
      }
      return ok();
    });
  }

  // ---------- transitions ----------

  _startGame() {
    const s = this.s;
    if (s.phase !== "lobby") return fail("La partie est déjà lancée.");
    if (s.players.length < LIMITS.MIN_PLAYERS) return fail(`Il faut au moins ${LIMITS.MIN_PLAYERS} joueurs.`);
    s.round = 0;
    s.players.forEach(p => {
      p.score = 0;
      p.delta = 0;
      p.accusedCount = 0;
    });
    return this._startRound();
  }

  _kick(targetPub) {
    const s = this.s;
    if (s.phase !== "lobby") return fail("Impossible en cours de partie.");
    const target = this._byPub(targetPub);
    if (!target) return fail("Joueur introuvable.");
    if (target.id === s.hostId) return fail("L'hôte ne peut pas être retiré.");
    s.players = s.players.filter(p => p !== target);
    this._touch();
    return ok({ kicked: target.id });
  }

  _leave(pid) {
    const s = this.s;
    if (pid === s.hostId) return fail("L'hôte ne peut pas quitter la salle.");
    if (s.phase === "lobby") {
      s.players = s.players.filter(p => p.id !== pid);
      this._touch();
      return ok();
    }
    return this.setConnected(pid, false);
  }

  _startRound({ force = null, keepRound = false } = {}) {
    const s = this.s;
    const pool = s.players.filter(p => p.connected);
    if (pool.length < 3) return fail("Pas assez de joueurs connectés (3 minimum).");

    if (!keepRound) s.round += 1;
    if (!s.deck.length) s.deck = this._shuffle(ACCUSATIONS.map((_, i) => i));
    const accusation = ACCUSATIONS[s.deck.pop()];

    let accused;
    let lawyer;
    if (force) {
      const me = pool.find(p => p.id === force.pid) || pool[0];
      if (force.role === "ACCUSED") {
        accused = me;
        lawyer = this._pick(pool.filter(p => p !== accused));
      } else if (force.role === "LAWYER") {
        lawyer = me;
        accused = this._pick(pool.filter(p => p !== me));
      } else {
        const others = pool.filter(p => p !== me);
        accused = this._pick(others);
        lawyer = this._pick(others.filter(p => p !== accused));
      }
    } else {
      // Tout le monde passe à la barre à tour de rôle : on prend parmi ceux qui ont été le moins accusés.
      const fewest = Math.min(...pool.map(p => p.accusedCount));
      accused = this._pick(pool.filter(p => p.accusedCount === fewest));
      lawyer = this._pick(pool.filter(p => p !== accused));
    }

    s.players.forEach(p => (p.delta = 0));
    s.phase = "role";
    s.r = {
      text: accusation.text,
      status: accusation.status,
      accusedId: accused.id,
      lawyerId: lawyer.id,
      alibiEndsAt: null,
      twist: null,
      opened: {},
      votes: {},
      result: null,
      twistVotes: {},
      final: false,
      winners: []
    };
    this._touch();
    return ok();
  }

  _debugRole(pid, role) {
    const s = this.s;
    if (!["ACCUSED", "LAWYER", "JUROR"].includes(role)) return fail("Rôle inconnu.");
    if (!["role", "alibi", "interro"].includes(s.phase)) return fail("Indisponible à ce moment.");
    return this._startRound({ force: { pid, role }, keepRound: true });
  }

  _startAlibi(pid, isHost) {
    const s = this.s;
    if (s.phase !== "role") return fail("La plaidoirie a déjà commencé.");
    if (pid !== s.r.accusedId && !isHost) return fail("Seul l'Accusé démarre la plaidoirie.");
    s.r.alibiEndsAt = this.now() + LIMITS.ALIBI_SECONDS * 1000;
    this._p(s.r.accusedId).accusedCount += 1;
    s.phase = "alibi";
    this._touch();
    return ok();
  }

  _endAlibi(pid, allowed) {
    const s = this.s;
    const r = s.r;
    if (s.phase !== "alibi") return fail("Pas de plaidoirie en cours.");
    if (!allowed && pid !== r.accusedId && !s.debug) return fail("Action non autorisée.");
    s.phase = "interro";

    if (s.players.length >= LIMITS.TWIST_MIN_PLAYERS) {
      const jurors = s.players.filter(p => p.connected && p.id !== r.accusedId && p.id !== r.lawyerId);
      if (jurors.length) {
        r.twist = {
          targetId: this._pick(jurors).id,
          twistId: this._pick(TWISTS).id,
          status: "offered", // offered -> accepted | declined | expired
          expiresAt: this.now() + LIMITS.TWIST_SECONDS * 1000
        };
      }
    }
    this._touch();
    return ok();
  }

  _twistRespond(pid, accept) {
    const s = this.s;
    const tw = s.r && s.r.twist;
    if (s.phase !== "interro" || !tw || tw.targetId !== pid) return fail("Aucun coup de théâtre pour vous.");
    if (tw.status !== "offered") return fail("Trop tard.");
    if (this.now() > tw.expiresAt + 1000) {
      tw.status = "expired";
      this._touch();
      return fail("Trop tard.");
    }
    tw.status = accept ? "accepted" : "declined";
    this._touch();
    return ok();
  }

  _openVote(pid) {
    const s = this.s;
    if (s.phase !== "interro") return fail("Le vote n'est pas ouvert.");
    const r = s.r;
    if (!r.opened[pid]) {
      r.opened[pid] = true;
      this._touch();
    }
    if (r.twist && r.twist.targetId === pid && r.twist.status === "offered") {
      r.twist.status = "declined";
      this._touch();
    }
    return ok();
  }

  _submitVote(pid, verdict, guess) {
    const s = this.s;
    const r = s.r;
    if (s.phase !== "interro") return fail("Le vote n'est pas ouvert.");
    if (pid === r.accusedId) return fail("L'Accusé ne vote pas.");
    if (r.votes[pid]) return fail("Vote déjà enregistré.");
    if (!VERDICTS.includes(verdict)) return fail("Verdict invalide.");

    const tw = r.twist;
    if (tw && tw.targetId === pid && tw.status === "offered") tw.status = "declined";
    const bribed = tw && tw.targetId === pid && tw.status === "accepted" && tw.twistId === "bribe";

    // `guess` est l'identifiant public d'un joueur ; on stocke l'identifiant interne.
    let validGuess = null;
    const guessed = typeof guess === "string" ? this._byPub(guess) : null;
    if (pid !== r.lawyerId && guessed && guessed.id !== r.accusedId && guessed.id !== pid) {
      validGuess = guessed.id;
    }
    r.opened[pid] = true;
    r.votes[pid] = { verdict: bribed ? "INNOCENT" : verdict, guess: validGuess };
    this._touch();
    this._maybeResolveVotes();
    return ok();
  }

  _eligibleVoters() {
    const r = this.s.r;
    return this.s.players.filter(p => p.connected && p.id !== r.accusedId);
  }

  _maybeResolveVotes() {
    const s = this.s;
    if (s.phase !== "interro") return;
    const eligible = this._eligibleVoters();
    const submitted = Object.keys(s.r.votes).length;
    if (submitted > 0 && eligible.every(p => s.r.votes[p.id])) this._resolve();
  }

  _forceResolve() {
    const s = this.s;
    if (s.phase !== "interro") return fail("Pas de vote en cours.");
    if (Object.keys(s.r.votes).length === 0) return fail("Aucun vote enregistré pour le moment.");
    this._resolve();
    return ok();
  }

  _applyDelta(player, delta) {
    const before = player.score;
    player.score = Math.max(0, player.score + delta);
    player.delta += player.score - before;
  }

  _resolve() {
    const s = this.s;
    const r = s.r;
    const real = r.status;
    const inverse = opposite(real);

    let innocentVotes = 0;
    let guiltyVotes = 0;
    let lawyerVotes = 0;
    let guessers = 0;
    const entries = Object.entries(r.votes);
    for (const [pid, vote] of entries) {
      if (vote.verdict === "INNOCENT") innocentVotes++;
      else guiltyVotes++;
      if (pid !== r.lawyerId) {
        guessers++;
        if (vote.guess === r.lawyerId) lawyerVotes++;
      }
    }

    // En cas d'égalité, la défense l'emporte.
    const majority = innocentVotes === guiltyVotes ? inverse : innocentVotes > guiltyVotes ? "INNOCENT" : "COUPABLE";
    const bluff = majority === inverse;
    const lawyerUnmasked = guessers > 0 && lawyerVotes > guessers / 2;

    const accused = this._p(r.accusedId);
    const lawyer = this._p(r.lawyerId);
    if (bluff) {
      this._applyDelta(accused, 2);
      this._applyDelta(lawyer, 1);
    } else {
      for (const [pid, vote] of entries) {
        if (pid !== r.accusedId && pid !== r.lawyerId && vote.verdict === real) {
          this._applyDelta(this._p(pid), 1);
        }
      }
    }
    if (lawyerUnmasked) this._applyDelta(lawyer, -1);

    r.result = { real, majority, innocentVotes, guiltyVotes, bluff, lawyerUnmasked, lawyerVotes, guessers };
    s.phase = "results";
    this._touch();

    if (r.twist && r.twist.status === "accepted") {
      r.twistPending = true;
      this._maybeResolveTwist();
    } else {
      this._finalize();
    }
  }

  _twistEligible() {
    const r = this.s.r;
    return this.s.players.filter(p => p.connected && p.id !== r.twist.targetId);
  }

  _twistValidate(pid, yes) {
    const s = this.s;
    const r = s.r;
    if (s.phase !== "results" || !r.twistPending) return fail("Aucune validation en cours.");
    if (pid === r.twist.targetId) return fail("Vous ne pouvez pas valider votre propre mission.");
    if (pid in r.twistVotes) return fail("Vote déjà enregistré.");
    r.twistVotes[pid] = yes;
    this._touch();
    this._maybeResolveTwist();
    return ok();
  }

  _maybeResolveTwist() {
    const s = this.s;
    const r = s.r;
    if (s.phase !== "results" || !r || !r.twistPending) return;
    const eligible = this._twistEligible();
    if (eligible.every(p => p.id in r.twistVotes)) this._resolveTwist();
  }

  _forceTwist() {
    const s = this.s;
    if (s.phase !== "results" || !s.r.twistPending) return fail("Aucune validation en cours.");
    this._resolveTwist();
    return ok();
  }

  _resolveTwist() {
    const r = this.s.r;
    const votes = Object.values(r.twistVotes);
    const yes = votes.filter(Boolean).length;
    const no = votes.length - yes;
    const success = yes > no;
    if (success) this._applyDelta(this._p(r.twist.targetId), 1);
    r.twistPending = false;
    r.twistOk = success;
    this._touch();
    this._finalize();
  }

  _finalize() {
    const s = this.s;
    s.r.final = true;
    const max = Math.max(...s.players.map(p => p.score));
    s.r.winners = max >= LIMITS.WIN_SCORE ? s.players.filter(p => p.score === max).map(p => p.id) : [];
    this._touch();
  }

  _next() {
    const s = this.s;
    if (s.phase !== "results" || !s.r.final) return fail("La manche n'est pas terminée.");
    if (s.r.winners.length) {
      s.phase = "over";
      this._touch();
      return ok();
    }
    return this._startRound();
  }

  _rematch() {
    const s = this.s;
    if (s.phase !== "over") return fail("La partie n'est pas terminée.");
    s.phase = "lobby";
    s.round = 0;
    s.r = null;
    s.players.forEach(p => {
      p.score = 0;
      p.delta = 0;
      p.accusedCount = 0;
    });
    this._touch();
    return ok();
  }

  // ---------- vue personnalisée ----------

  viewFor(pid) {
    const s = this.s;
    const r = s.r;
    const view = {
      v: 1,
      code: s.code,
      now: this.now(),
      phase: s.phase,
      round: s.round,
      me: this._pub(pid),
      isHost: pid === s.hostId,
      debug: !!s.debug,
      limits: LIMITS,
      players: s.players.map(p => ({
        id: p.pub,
        name: p.name,
        score: p.score,
        delta: p.delta,
        connected: p.connected,
        isHost: p.id === s.hostId
      }))
    };
    if (!r || s.phase === "lobby") return view;

    const nameOf = id => (this._p(id) ? this._p(id).name : "?");
    const pubOf = id => this._pub(id);
    const role = pid === r.accusedId ? "ACCUSED" : pid === r.lawyerId ? "LAWYER" : "JUROR";
    view.role = role;
    view.accusation = r.text;
    view.accusedId = pubOf(r.accusedId);
    view.accusedName = nameOf(r.accusedId);
    if (role !== "JUROR") view.secretStatus = r.status; // jamais envoyé aux jurés

    if (s.phase === "role") {
      view.canStart = pid === r.accusedId || pid === s.hostId;
    }

    if (s.phase === "alibi") {
      view.alibiEndsAt = r.alibiEndsAt;
      view.canEnd = pid === r.accusedId || pid === s.hostId || !!s.debug;
    }

    if (s.phase === "interro") {
      const eligible = this._eligibleVoters();
      view.opened = !!r.opened[pid];
      view.voted = !!r.votes[pid];
      view.votesIn = eligible.filter(p => r.votes[p.id]).length;
      view.votesNeeded = eligible.length;
      view.canGuess = role === "JUROR";
      view.candidates = s.players.filter(p => p.id !== r.accusedId && p.id !== pid).map(p => ({ id: p.pub, name: p.name }));
      const tw = r.twist;
      if (tw && tw.targetId === pid) {
        const def = TWISTS.find(t => t.id === tw.twistId);
        view.twist = {
          status: tw.status,
          title: def.title,
          desc: def.desc,
          expiresAt: tw.expiresAt,
          bribeLocked: tw.status === "accepted" && tw.twistId === "bribe"
        };
      }
    }

    if (s.phase === "results" || s.phase === "over") {
      const res = r.result;
      view.result = {
        ...res,
        accusedName: nameOf(r.accusedId),
        lawyerId: pubOf(r.lawyerId),
        lawyerName: nameOf(r.lawyerId),
        final: r.final,
        winners: r.winners.map(id => ({ id: pubOf(id), name: nameOf(id) })),
        twist: null
      };
      if (r.twist && r.twist.status === "accepted") {
        const def = TWISTS.find(t => t.id === r.twist.twistId);
        const votes = Object.values(r.twistVotes);
        const needed = r.twistPending ? this._twistEligible().length : votes.length;
        view.result.twist = {
          playerId: pubOf(r.twist.targetId),
          playerName: nameOf(r.twist.targetId),
          title: def.title,
          question: def.question,
          pending: !!r.twistPending,
          ok: !!r.twistOk,
          yes: votes.filter(Boolean).length,
          no: votes.filter(v => !v).length,
          needed,
          canVote: !!r.twistPending && pid !== r.twist.targetId && !(pid in r.twistVotes),
          voted: pid in r.twistVotes
        };
      }
    }
    return view;
  }
}
