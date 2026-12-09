// Interface : affiche la "vue" reçue de l'hôte. Tout le texte passe par textContent (les pseudos viennent d'autres joueurs).

import { ROLE_TEXTS, LIMITS } from "./content.js";
import * as fx from "./fx.js";

const $ = id => document.getElementById(id);
const SCREENS = ["home", "lobby", "role", "alibi", "interrogation", "vote", "results", "over"];

const ctx = {
  view: null,
  offset: 0, // horloge de l'hôte - horloge locale
  handlers: null,
  draft: { round: -1, verdict: null, guess: null },
  localOpened: false,
  toastTimer: null
};

function el(tag, { cls, text } = {}, children = []) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  children.forEach(c => node.append(c));
  return node;
}

const show = (id, visible) => $(id).classList.toggle("hidden", !visible);
const hostNow = () => Date.now() + ctx.offset;
const secondsLeft = deadline => Math.max(0, Math.ceil((deadline - hostNow()) / 1000));

function showScreen(name) {
  SCREENS.forEach(s => $(`screen-${s}`).classList.toggle("active", s === name));
  fx.setAmbient(name === "home"); // particules d'ambiance uniquement sur l'accueil
}

// ------------------------------------------------------------------ API

export function init(handlers) {
  ctx.handlers = handlers;
  const act = a => ctx.handlers.act(a);

  $("create-btn").addEventListener("click", () => handlers.onCreate($("name-input").value));
  $("join-btn").addEventListener("click", () => handlers.onJoin($("name-input").value, $("code-input").value));
  $("code-input").addEventListener("keydown", e => {
    if (e.key === "Enter") $("join-btn").click();
  });
  $("name-input").addEventListener("keydown", e => {
    if (e.key === "Enter") $("create-btn").click();
  });
  $("demo-btn").addEventListener("click", () => handlers.onDemo($("name-input").value));
  $("leave-btn").addEventListener("click", () => handlers.onLeave());
  $("cancel-btn").addEventListener("click", () => handlers.onCancel());
  $("share-btn").addEventListener("click", () => handlers.onShare());
  $("copy-btn").addEventListener("click", () => handlers.onCopy());

  $("start-game-btn").addEventListener("click", () => act({ type: "start" }));
  $("start-alibi-btn").addEventListener("click", () => act({ type: "startAlibi" }));
  $("end-alibi-btn").addEventListener("click", () => act({ type: "endAlibi" }));
  $("accept-twist-btn").addEventListener("click", () => act({ type: "twistRespond", accept: true }));
  $("decline-twist-btn").addEventListener("click", () => act({ type: "twistRespond", accept: false }));
  $("go-to-vote-btn").addEventListener("click", () => {
    ctx.localOpened = true;
    act({ type: "openVote" });
    if (ctx.view) render(ctx.view);
  });

  document.querySelectorAll(".vote-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      if (btn.disabled) return;
      ctx.draft.verdict = btn.dataset.vote;
      renderVote(ctx.view);
    });
  });
  $("submit-vote-btn").addEventListener("click", () => {
    if (!ctx.draft.verdict) return;
    act({ type: "vote", verdict: ctx.draft.verdict, guess: ctx.draft.guess });
    $("submit-vote-btn").disabled = true;
  });
  $("force-resolve-btn").addEventListener("click", () => act({ type: "forceResolve" }));

  $("twist-yes-btn").addEventListener("click", () => act({ type: "twistValidate", yes: true }));
  $("twist-no-btn").addEventListener("click", () => act({ type: "twistValidate", yes: false }));
  $("force-twist-btn").addEventListener("click", () => act({ type: "forceTwist" }));
  $("next-round-btn").addEventListener("click", () => act({ type: "next" }));
  $("rematch-btn").addEventListener("click", () => act({ type: "rematch" }));

  $("reroll-btn").addEventListener("click", () => {
    const order = ["ACCUSED", "LAWYER", "JUROR"];
    const current = ctx.view && ctx.view.role;
    act({ type: "debugRole", role: order[(order.indexOf(current) + 1) % order.length] });
  });

  fx.initAmbient($("fx-ambient"));

  // Easter egg : 5 appuis rapides sur le logo.
  let taps = [];
  const tap = () => {
    const now = Date.now();
    taps = taps.filter(t => now - t < 2500);
    taps.push(now);
    if (taps.length >= 5) {
      taps = [];
      // Avec « réduire les animations », on se contente du message.
      if (!fx.objection()) toast("🔨 OBJECTION ! Silence dans la salle !");
    }
  };
  document.querySelectorAll(".brand-logo").forEach(logo => logo.addEventListener("click", tap));

  setInterval(tickTimers, 250);
}

export function showHome({ name = "", code = "" } = {}) {
  ctx.view = null;
  ctx.localOpened = false;
  ctx.draft = { round: -1, verdict: null, guess: null };
  if (name) $("name-input").value = name;
  if (code) $("code-input").value = code;
  show("round-indicator", false);
  show("reroll-btn", false);
  show("leave-btn", false);
  setBusy(false);
  setConnection("online");
  showScreen("home");
}

export function setBusy(busy, message = "", { cancelable = false } = {}) {
  ["create-btn", "join-btn", "demo-btn", "resume-btn"].forEach(id => ($(id).disabled = busy));
  $("home-status").textContent = message;
  show("home-status", busy && !!message);
  show("cancel-btn", busy && cancelable);
  if (busy) setHomeError("");
}

export function setHomeError(message) {
  $("home-error").textContent = message;
  show("home-error", !!message);
}

export function setConnection(status) {
  const banner = $("conn-banner");
  const messages = {
    offline: "📡 Connexion perdue — reconnexion en cours…",
    connecting: "📡 Connexion à la salle…",
    reconnecting: "📡 Connexion au serveur de salles perdue — nouvelle tentative…",
    error: "⚠️ Problème de connexion avec le serveur de salles."
  };
  banner.textContent = messages[status] || "";
  show("conn-banner", !!messages[status]);
}

export function toast(message) {
  const node = $("toast");
  node.textContent = message;
  show("toast", true);
  clearTimeout(ctx.toastTimer);
  ctx.toastTimer = setTimeout(() => show("toast", false), 3500);
}

export function render(view) {
  const previous = ctx.view;
  ctx.view = view;
  ctx.offset = view.now - Date.now();

  if (view.round !== ctx.draft.round) {
    ctx.draft = { round: view.round, verdict: null, guess: null };
    ctx.localOpened = false;
  }
  if (previous && previous.phase !== view.phase && view.phase !== "interro") ctx.localOpened = false;

  show("leave-btn", true);
  show("round-indicator", view.round > 0 && view.phase !== "lobby");
  $("round-indicator").textContent = `Manche ${view.round}`;
  show("reroll-btn", view.debug && ["role", "alibi", "interro"].includes(view.phase));

  switch (view.phase) {
    case "lobby":
      renderLobby(view);
      showScreen("lobby");
      break;
    case "role":
      renderRole(view);
      showScreen("role");
      break;
    case "alibi":
      renderAlibi(view);
      showScreen("alibi");
      break;
    case "interro": {
      const inVote = view.opened || view.voted || ctx.localOpened;
      if (inVote) {
        renderVote(view);
        showScreen("vote");
      } else {
        renderInterro(view);
        showScreen("interrogation");
      }
      break;
    }
    case "results":
      renderResults(view);
      showScreen("results");
      break;
    case "over":
      renderOver(view);
      showScreen("over");
      break;
  }
  tickTimers();
}

// ----------------------------------------------------------------- écrans

function renderLobby(view) {
  $("room-code").textContent = view.code;
  show("share-row", !view.debug); // pas de partage en mode démo
  $("player-count").textContent = view.players.length;
  const list = $("lobby-player-list");
  list.replaceChildren(
    ...view.players.map(p => {
      const badges = el("span", {}, []);
      if (p.isHost) badges.append(el("span", { cls: "pill host", text: "Hôte" }), " ");
      badges.append(el("span", { cls: p.connected ? "pill ready" : "pill offline", text: p.connected ? "✓ Prêt" : "Hors ligne" }));
      if (view.isHost && !p.isHost) {
        const kick = el("button", { cls: "btn-small", text: "Retirer" });
        kick.type = "button";
        kick.setAttribute("aria-label", `Retirer ${p.name}`);
        kick.addEventListener("click", () => ctx.handlers.act({ type: "kick", target: p.id }));
        badges.append(kick);
      }
      const who = el("span", { cls: "who" }, [el("span", { text: p.id === view.me ? `${p.name} (vous)` : p.name })]);
      return el("li", {}, [who, badges]);
    })
  );

  const missing = LIMITS.MIN_PLAYERS - view.players.length;
  const start = $("start-game-btn");
  show("start-game-btn", view.isHost);
  start.disabled = missing > 0;
  if (view.isHost) {
    $("lobby-hint").textContent =
      missing > 0
        ? `Il manque ${missing} joueur${missing > 1 ? "s" : ""} (minimum ${LIMITS.MIN_PLAYERS}). Partagez le code de la salle.`
        : `Gardez cet écran allumé : votre téléphone fait tourner la partie. Si un joueur n'arrive pas à rejoindre, qu'il se connecte au même Wi-Fi que vous.`;
  } else {
    const host = view.players.find(p => p.isHost);
    $("lobby-hint").textContent = `En attente du lancement par ${host ? host.name : "l'hôte"}…`;
  }
}

function renderRole(view) {
  const text = ROLE_TEXTS[view.role];
  $("my-role-badge").textContent = text.badge;
  $("my-role-title").textContent = text.title;
  $("my-role-desc").textContent = text.desc;
  $("accusation-text").textContent = `« ${view.accusation} »`;

  const secret = $("secret-status-box");
  secret.classList.remove("guilty", "innocent");
  show("secret-status-box", !!view.secretStatus);
  if (view.secretStatus) {
    secret.classList.add(view.secretStatus === "COUPABLE" ? "guilty" : "innocent");
    $("secret-status-text").textContent = view.secretStatus;
  }

  const banner = $("accused-name-banner");
  show("accused-name-banner", view.role !== "ACCUSED");
  banner.textContent = `Accusé de la manche : ${view.accusedName}`;

  const btn = $("start-alibi-btn");
  show("start-alibi-btn", view.canStart);
  btn.textContent = view.role === "ACCUSED" ? `DÉMARRER LA PLAIDOIRIE (${LIMITS.ALIBI_SECONDS}s)` : "DÉMARRER LA PLAIDOIRIE (hôte)";
  show("role-wait-msg", !view.canStart);
  $("role-wait-msg").textContent = `En attente de ${view.accusedName} pour démarrer la plaidoirie…`;
}

function renderAlibi(view) {
  $("alibi-speaker-title").textContent = view.role === "ACCUSED" ? "À vous de plaider !" : `${view.accusedName} plaide sa cause`;
  $("alibi-accusation-reminder").textContent = view.accusation;
  const btn = $("end-alibi-btn");
  show("end-alibi-btn", view.canEnd);
  btn.textContent = view.role === "ACCUSED" ? "J'ai terminé ma plaidoirie" : "Passer à 0:00";
}

function renderInterro(view) {
  $("interrogation-accusation-reminder").textContent = view.accusation;
  const accused = view.role === "ACCUSED";
  $("interro-title").textContent = accused ? "Répondez au tribunal" : "Question piège au tribunal";
  $("interro-text").textContent = accused
    ? "Le jury vous interroge : gardez votre sang-froid et passez au vote quand l'échange est terminé."
    : "Pas de chronomètre : posez votre question à l'accusé, puis passez au vote dès que l'échange est terminé.";

  // Camouflage : l'Accusé ne reçoit aucune notification, les autres voient la même bannière,
  // sauf le juré tiré au sort qui voit le Coup de théâtre à la place.
  const tw = view.twist;
  const twistLive = !!tw && ((tw.status === "offered" && secondsLeft(tw.expiresAt) > 0) || tw.status === "accepted");
  show("notif-twist", twistLive);
  show("notif-standard", !accused && !twistLive);
  if (tw) {
    $("twist-title").textContent = tw.title;
    $("twist-desc").textContent = tw.desc;
    show("twist-actions", tw.status === "offered");
    show("twist-status-msg", tw.status === "accepted");
    $("twist-status-msg").textContent = "✅ Mission acceptée ! Accomplissez-la maintenant à l'oral.";
    show("twist-countdown", tw.status === "offered");
  }
}

function renderVote(view) {
  const accused = view.role === "ACCUSED";
  const counts = `${view.votesIn}/${view.votesNeeded} votes reçus`;
  show("accused-waiting-box", accused);
  show("vote-done-box", !accused && view.voted);
  show("voter-panel", !accused && !view.voted);
  $("accused-votes-count").textContent = counts;
  $("done-votes-count").textContent = counts;
  show("force-resolve-btn", view.isHost && (accused || view.voted) && view.votesIn > 0);
  if (accused || view.voted) return;

  const bribed = !!(view.twist && view.twist.bribeLocked);
  if (bribed) ctx.draft.verdict = "INNOCENT";
  document.querySelectorAll(".vote-btn").forEach(btn => {
    btn.classList.toggle("selected", ctx.draft.verdict === btn.dataset.vote);
    btn.disabled = bribed;
    btn.setAttribute("aria-pressed", String(ctx.draft.verdict === btn.dataset.vote));
  });
  show("bribe-lock-msg", bribed);
  $("bribe-lock-msg").textContent = "🔒 Pot-de-vin actif : votre vote est verrouillé sur INNOCENT.";
  $("submit-vote-btn").disabled = !ctx.draft.verdict;

  show("lawyer-hunt-card", view.canGuess);
  const box = $("lawyer-candidates");
  const sig = view.candidates.map(c => c.id).join("|");
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    const choices = [{ id: null, name: "Passer" }, ...view.candidates];
    box.replaceChildren(
      ...choices.map(c => {
        const b = el("button", { cls: c.id ? "candidate-btn" : "candidate-btn pass", text: c.name });
        b.type = "button";
        b.dataset.id = c.id || "";
        b.addEventListener("click", () => {
          ctx.draft.guess = c.id;
          markGuess();
        });
        return b;
      })
    );
  }
  markGuess();
}

function markGuess() {
  document.querySelectorAll("#lawyer-candidates .candidate-btn").forEach(b => {
    const selected = (b.dataset.id || null) === ctx.draft.guess;
    b.classList.toggle("selected", selected);
    b.setAttribute("aria-pressed", String(selected));
  });
}

function renderResults(view) {
  const res = view.result;
  const banner = $("outcome-banner");
  banner.classList.remove("bluff-win", "juror-win");
  banner.classList.add(res.bluff ? "bluff-win" : "juror-win");
  $("outcome-tag").textContent = res.bluff ? "VICTOIRE DE LA DÉFENSE" : "VICTOIRE DU JURY";
  $("outcome-title").textContent = res.bluff
    ? "BLUFF RÉUSSI ! L'Accusé et son Avocat trompent le tribunal"
    : "DÉMASQUÉ ! Le jury a découvert la vérité";

  const deltaOf = id => (view.players.find(p => p.id === id) || { delta: 0 }).delta;
  const signed = n => (n > 0 ? `+${n}` : `${n}`);
  $("outcome-subtitle").textContent = res.bluff
    ? `${res.accusedName} ${signed(deltaOf(view.accusedId))} pts · ${res.lawyerName} ${signed(deltaOf(res.lawyerId))} pt${res.lawyerUnmasked ? " (démasqué)" : ""}`
    : `Chaque juré qui a voté ${res.real} gagne +1 pt. L'Accusé et l'Avocat n'en marquent aucun.`;

  $("reveal-real-status").textContent = `Statut réel : ${res.real}`;
  $("reveal-majority-vote").textContent = `Verdict : ${res.majority} (${res.innocentVotes} innocent · ${res.guiltyVotes} coupable)`;
  $("lawyer-reveal-text").textContent = res.lawyerUnmasked
    ? `L'Avocat était ${res.lawyerName} — démasqué par le jury ! (-1 pt)`
    : `L'Avocat était ${res.lawyerName} — non démasqué ! Il est resté incognito.`;

  const tw = res.twist;
  show("twist-validation-card", !!tw);
  if (tw) {
    $("twist-reveal-text").textContent = `${tw.playerName} avait la mission « ${tw.title} ». ${tw.question}`;
    show("twist-vote-buttons", tw.canVote);
    $("twist-validation-card").classList.toggle("attention", tw.canVote); // remonte en tête de page tant qu'il faut voter
    const status = $("twist-validation-status");
    show("twist-validation-status", !tw.canVote);
    if (!tw.pending) status.textContent = tw.ok ? "→ Validé (+1 pt) !" : "→ Non validé (0 pt).";
    else if (tw.playerId === view.me) status.textContent = "La table valide votre mission…";
    else status.textContent = `Vote enregistré (${tw.yes + tw.no}/${tw.needed}). En attente de la table…`;
    show("force-twist-btn", view.isHost && tw.pending);
  }

  renderScoreboard($("scoreboard-list"), view);

  const next = $("next-round-btn");
  const hasWinner = res.winners.length > 0;
  show("next-round-btn", view.isHost);
  next.disabled = !res.final;
  next.textContent = hasWinner ? "🏆 VOIR LE VAINQUEUR" : "MANCHE SUIVANTE";
  show("next-wait-msg", !view.isHost || !res.final);
  $("next-wait-msg").textContent = !res.final
    ? "Validation du coup de théâtre en cours…"
    : "En attente de l'hôte pour la suite…";
}

function renderOver(view) {
  const winners = view.result.winners;
  $("winner-title").textContent = winners.length > 1
    ? `🏆 Égalité : ${winners.map(w => w.name).join(" & ")}`
    : `🏆 ${winners[0].name} remporte la partie !`;
  $("winner-subtitle").textContent = `Objectif de ${LIMITS.WIN_SCORE} points atteint.`;
  renderScoreboard($("final-scoreboard"), view, { showDelta: false });
  show("rematch-btn", view.isHost);
  show("over-wait-msg", !view.isHost);
  $("over-wait-msg").textContent = "En attente de l'hôte pour rejouer…";
}

function renderScoreboard(ul, view, { showDelta = true } = {}) {
  const sorted = [...view.players].sort((a, b) => b.score - a.score);
  const top = sorted[0] ? sorted[0].score : 0;
  ul.replaceChildren(
    ...sorted.map(p => {
      const right = el("span", { cls: "score" });
      if (showDelta && p.delta) right.append(el("span", { cls: p.delta > 0 ? "delta-pos" : "delta-neg", text: p.delta > 0 ? `+${p.delta}` : `${p.delta}` }), " ");
      right.append(el("strong", { text: `${p.score} / ${LIMITS.WIN_SCORE} pts` }));
      const bar = el("div", { cls: "bar" }, [el("span")]);
      bar.firstChild.style.setProperty("--pct", String(Math.min(100, (p.score / LIMITS.WIN_SCORE) * 100)));
      const li = el("li", { cls: [p.id === view.me ? "me" : "", p.score > 0 && p.score === top ? "leader" : ""].join(" ").trim() }, [
        el("span", { cls: "name", text: p.id === view.me ? `${p.name} (vous)` : p.name }),
        right,
        bar
      ]);
      return li;
    })
  );
}

// ---------------------------------------------------------------- minuteurs

function tickTimers() {
  const view = ctx.view;
  if (!view) return;
  if (view.phase === "alibi") {
    const left = secondsLeft(view.alibiEndsAt);
    $("alibi-timer").textContent = String(left);
    document.querySelector(".timer-ring").classList.toggle("urgent", left <= 5);
  }
  if (view.phase === "interro" && view.twist && view.twist.status === "offered") {
    const left = secondsLeft(view.twist.expiresAt);
    $("twist-countdown").textContent = `${left}s`;
    // À 0 le coup de théâtre disparaît, sans attendre la confirmation de l'hôte.
    if (left <= 0 && !ctx.view.opened && !ctx.localOpened) renderInterro(view);
  }
}
