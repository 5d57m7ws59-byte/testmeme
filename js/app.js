// Point d'entrée : relie l'interface, le moteur (hôte) et le réseau.

import * as ui from "./ui.js";
import { Game, cleanName } from "./engine.js";
import { HostNet, ClientNet, randomCode, normalizeCode } from "./net.js";
import { attachBots, BOT_NAMES } from "./bots.js";
import { playIntro } from "./fx.js";

const HOST_STATE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

// ------------------------------------------------------------ stockage

function safe(storage, fn, fallback = null) {
  try {
    return fn(storage);
  } catch (_) {
    return fallback; // navigation privée, stockage désactivé…
  }
}
const local = {
  get: k => safe(localStorage, s => s.getItem(k)),
  set: (k, v) => safe(localStorage, s => s.setItem(k, v)),
  del: k => safe(localStorage, s => s.removeItem(k))
};
const tab = {
  get: k => safe(sessionStorage, s => s.getItem(k)),
  set: (k, v) => safe(sessionStorage, s => s.setItem(k, v)),
  del: k => safe(sessionStorage, s => s.removeItem(k))
};

// Un identifiant par onglet : il permet de retrouver sa place après un rechargement.
function getPid() {
  let pid = tab.get("md.pid");
  if (!pid) {
    pid = crypto.randomUUID();
    tab.set("md.pid", pid);
  }
  return pid;
}

function loadHostState(code) {
  try {
    const saved = JSON.parse(local.get(`md.host.${code}`));
    if (saved && saved.state && Date.now() - saved.savedAt < HOST_STATE_MAX_AGE_MS) return saved.state;
  } catch (_) {
    /* état corrompu : on l'ignore */
  }
  return null;
}

function saveHostState(game) {
  local.set(`md.host.${game.s.code}`, JSON.stringify({ savedAt: Date.now(), state: game.serialize() }));
  local.set("md.lastHost", JSON.stringify({ code: game.s.code, savedAt: Date.now() }));
}

function forgetHost(code) {
  local.del(`md.host.${code}`);
  local.del("md.lastHost");
}

// ----------------------------------------------------------- exécution

let runtime = null; // { mode, act(action), stop(), code? }
let wakeLock = null;

async function keepAwake() {
  try {
    if ("wakeLock" in navigator && document.visibilityState === "visible" && !wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => (wakeLock = null));
    }
  } catch (_) {
    /* non supporté ou refusé : sans importance */
  }
}
document.addEventListener("visibilitychange", () => {
  if (runtime) keepAwake();
});

function stopRuntime(delayMs = 0) {
  const old = runtime;
  runtime = null;
  if (old) {
    // Petit délai pour laisser partir les derniers messages (ex. « je quitte la salle »).
    if (delayMs) setTimeout(() => old.stop(), delayMs);
    else old.stop();
  }
  if (wakeLock) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }
}

function backToHome(errorMessage = "", delayMs = 0) {
  stopRuntime(delayMs);
  tab.del("md.session");
  ui.showHome({ name: local.get("md.name") || "", code: prefilledCode() });
  refreshResume();
  if (errorMessage) ui.setHomeError(errorMessage);
}

function prefilledCode() {
  return normalizeCode(new URLSearchParams(location.search).get("salle"));
}

function readName(rawName) {
  const name = cleanName(rawName);
  if (!name) {
    ui.setHomeError("Choisissez un pseudo pour jouer.");
    return null;
  }
  local.set("md.name", name);
  return name;
}

function wireHostGame(game, pid, hostNet) {
  const act = action => {
    const res = game.dispatch(pid, action);
    if (!res.ok) ui.toast(res.error);
    if (res.kicked && hostNet) hostNet.dropPlayer(res.kicked);
    return res;
  };
  game.onChange(() => {
    ui.render(game.viewFor(pid));
    if (hostNet) {
      hostNet.broadcast();
      saveHostState(game);
    }
  });
  const timer = setInterval(() => game.tick(), 250);
  return { act, timer };
}

// ---- Hôte

async function startHost(rawName, resumeCode = null) {
  const name = readName(rawName);
  if (!name) return;
  stopRuntime();
  ui.setBusy(true, "Création de la salle…");

  const saved = resumeCode ? loadHostState(resumeCode) : null;
  let pid = getPid();
  let game;
  let hostNet;

  try {
    if (saved) {
      pid = saved.hostId;
      tab.set("md.pid", pid);
      game = Game.restore(saved);
      game.setConnected(pid, true);
      hostNet = new HostNet({ game, code: saved.code, onStatus: ui.setConnection });
      await hostNet.open({ maxRetries: 6 });
    } else {
      // Collision de code très improbable : on retente avec un autre code.
      for (let attempt = 0; ; attempt++) {
        const code = randomCode();
        game = Game.create({ code, hostId: pid, hostName: name });
        hostNet = new HostNet({ game, code, onStatus: ui.setConnection });
        try {
          await hostNet.open();
          break;
        } catch (err) {
          hostNet.close();
          if (err.type !== "unavailable-id" || attempt >= 3) throw err;
        }
      }
    }
  } catch (err) {
    if (hostNet) hostNet.close();
    ui.setBusy(false);
    ui.setHomeError(
      err && err.type === "unavailable-id"
        ? "Cette salle est encore ouverte ailleurs. Réessayez dans quelques secondes."
        : "Impossible de joindre le serveur de salles. Vérifiez votre connexion internet puis réessayez."
    );
    return;
  }

  const { act, timer } = wireHostGame(game, pid, hostNet);
  runtime = {
    mode: "host",
    code: game.s.code,
    act,
    stop: () => {
      clearInterval(timer);
      hostNet.close();
    },
    shutdown: () => {
      hostNet.broadcastFatal("L'hôte a fermé la salle.");
      forgetHost(game.s.code);
    }
  };
  tab.set("md.session", JSON.stringify({ mode: "host", code: game.s.code }));
  saveHostState(game);
  keepAwake();
  ui.setBusy(false);
  ui.render(game.viewFor(pid));
}

// ---- Joueur

function startClient(rawName, rawCode) {
  const name = readName(rawName);
  if (!name) return;
  const code = normalizeCode(rawCode);
  if (code.length < 4) {
    ui.setHomeError("Entrez le code de la salle donné par l'hôte.");
    return;
  }
  stopRuntime();
  ui.setBusy(true, "Connexion à la salle…", { cancelable: true });
  const pid = getPid();
  let gotView = false;

  const net = new ClientNet({
    code,
    pid,
    name,
    onView: view => {
      if (!gotView) {
        gotView = true;
        ui.setBusy(false);
        tab.set("md.session", JSON.stringify({ mode: "client", code }));
        keepAwake();
      }
      ui.render(view);
    },
    onStatus: status => {
      if (gotView) ui.setConnection(status === "online" ? "online" : "offline");
    },
    onProgress: message => {
      if (!gotView) ui.setBusy(true, message, { cancelable: true });
    },
    onFatal: message => backToHome(message),
    onError: message => ui.toast(message)
  });
  runtime = {
    mode: "client",
    code,
    act: action => net.send(action) || ui.toast("Connexion perdue, réessayez dans un instant."),
    stop: () => net.close(),
    shutdown: () => net.send({ type: "leave" })
  };
  net.start();
}

// ---- Démo avec bots

function startDemo(rawName) {
  const name = cleanName(rawName) || "Vous";
  local.set("md.name", name);
  stopRuntime();
  const pid = getPid();
  const game = Game.create({ code: "DÉMO", hostId: pid, hostName: name, debug: true });
  const botIds = BOT_NAMES.map((botName, i) => {
    game.join(`bot-${i}`, botName);
    return `bot-${i}`;
  });
  const stopBots = attachBots(game, botIds);
  const { act, timer } = wireHostGame(game, pid, null);
  runtime = {
    mode: "demo",
    act,
    stop: () => {
      clearInterval(timer);
      stopBots();
    },
    shutdown: () => {}
  };
  keepAwake();
  ui.render(game.viewFor(pid));
}

// ------------------------------------------------------------- partage

function shareUrl() {
  return `${location.origin}${location.pathname}?salle=${runtime.code}`;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    return false;
  }
}

// ----------------------------------------------------------- reprise hôte

function refreshResume() {
  let last = null;
  try {
    last = JSON.parse(local.get("md.lastHost"));
  } catch (_) {
    /* ignoré */
  }
  const resumable = last && Date.now() - last.savedAt < HOST_STATE_MAX_AGE_MS && loadHostState(last.code);
  const btn = document.getElementById("resume-btn");
  btn.classList.toggle("hidden", !resumable);
  btn.dataset.code = resumable ? last.code : "";
  btn.textContent = resumable ? `↩️ Reprendre ma salle ${last.code}` : "";
}

// ----------------------------------------------------------------- init

ui.init({
  act: action => (runtime ? runtime.act(action) : undefined),
  onCreate: name => startHost(name),
  onJoin: (name, code) => startClient(name, code),
  onDemo: name => startDemo(name),
  onCancel: () => backToHome(),
  onLeave: () => {
    if (!runtime) return;
    const closing = runtime.mode === "host";
    if (closing && !window.confirm("Vous êtes l'hôte : quitter ferme la salle pour tout le monde. Continuer ?")) return;
    runtime.shutdown();
    backToHome("", 400);
  },
  onShare: async () => {
    if (!runtime || !runtime.code) return;
    const url = shareUrl();
    const data = { title: "Tié pas menteuse ?", text: `Rejoins ma salle Tié pas menteuse ? Code : ${runtime.code}`, url };
    if (navigator.share) {
      try {
        await navigator.share(data);
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }
    ui.toast((await copyText(url)) ? "Lien copié !" : `Code de la salle : ${runtime.code}`);
  },
  onCopy: async () => {
    if (!runtime || !runtime.code) return;
    ui.toast((await copyText(shareUrl())) ? "Lien copié !" : `Code de la salle : ${runtime.code}`);
  }
});

document.getElementById("resume-btn").addEventListener("click", e => {
  const code = e.currentTarget.dataset.code;
  if (code) startHost(document.getElementById("name-input").value || local.get("md.name") || "Hôte", code);
});

function runIntro() {
  const root = document.documentElement;
  if (!root.classList.contains("intro-wait")) return; // décidé par le script en tête de page
  root.classList.add("intro-playing");
  root.classList.remove("intro-wait");
  playIntro().then(() => {
    root.classList.remove("intro-playing");
    tab.set("md.intro", "1");
  });
}

(function boot() {
  ui.showHome({ name: local.get("md.name") || "", code: prefilledCode() });
  refreshResume();
  runIntro();

  // Rechargement de la page en pleine partie : on reprend là où on en était.
  let session = null;
  try {
    session = JSON.parse(tab.get("md.session"));
  } catch (_) {
    /* pas de session */
  }
  if (session && session.mode === "host" && loadHostState(session.code)) {
    startHost(local.get("md.name") || "Hôte", session.code);
  } else if (session && session.mode === "client") {
    startClient(local.get("md.name") || "", session.code);
  }
})();
