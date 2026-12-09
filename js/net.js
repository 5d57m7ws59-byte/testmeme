// Réseau pair-à-pair (PeerJS / WebRTC). Aucun serveur à nous : le téléphone de l'hôte fait office de serveur,
// PeerJS ne sert qu'à mettre les téléphones en relation (signalisation).

import { ICE_SERVERS } from "./config.js";

const PEER_PREFIX = "memedefense-";
const PEER_OPTIONS = { debug: 0, config: { iceServers: ICE_SERVERS } };
const ATTEMPT_TIMEOUT_MS = 12000; // une tentative de connexion qui n'aboutit pas en 12 s est abandonnée
const HELLO_TIMEOUT_MS = 8000; // lien ouvert mais l'hôte ne répond pas
const ICE_TIMEOUT_MS = 22000; // une fois l'hôte joint, on laisse jusqu'à 22 s à la négociation réseau
const MAX_FIRST_ATTEMPTS = 3;
const DEBUG = new URLSearchParams(location.search).has("debug");
const NOT_FOUND_RETRY_MS = 4000; // salle pas (encore) enregistrée : on rappelle toutes les 4 s…
const NOT_FOUND_MAX_MS = 45000; // …pendant 45 s, le temps que l'hôte crée sa salle
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sans I, O, 0, 1 (confusions à l'oral)
const PING_EVERY_MS = 4000;
const DEAD_AFTER_MS = 13000;

export const peerIdFor = code => PEER_PREFIX + code.toLowerCase();

export function randomCode(length = 5) {
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

export function normalizeCode(raw) {
  return String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}

const isValidPid = pid => typeof pid === "string" && /^[A-Za-z0-9-]{8,64}$/.test(pid);

// ------------------------------------------------------------------ HÔTE

export class HostNet {
  // opts: game, code, onStatus(status), onKick?
  constructor({ game, code, onStatus }) {
    this.game = game;
    this.code = code;
    this.onStatus = onStatus || (() => {});
    this.conns = new Map(); // pid -> DataConnection
    this.lastSeen = new Map(); // pid -> timestamp
    this.peer = null;
    this.closed = false;
    this.retries = 0;
  }

  // Résout quand la salle est enregistrée sur le serveur de signalisation.
  open({ maxRetries = 0 } = {}) {
    return new Promise((resolve, reject) => {
      const tryOpen = () => {
        if (this.closed) return reject(new Error("closed"));
        const peer = new window.Peer(peerIdFor(this.code), PEER_OPTIONS);
        this.peer = peer;
        let settled = false;

        peer.on("open", () => {
          settled = true;
          this.retries = 0;
          this.onStatus("online");
          this._watch();
          resolve();
        });
        peer.on("connection", conn => this._onConnection(conn));
        peer.on("disconnected", () => {
          if (this.closed) return;
          this.onStatus("reconnecting");
          setTimeout(() => {
            if (!this.closed && peer.disconnected && !peer.destroyed) peer.reconnect();
          }, 1500);
        });
        peer.on("error", err => {
          if (err.type === "unavailable-id" && !settled && this.retries < maxRetries) {
            // Ancienne session de la même salle encore enregistrée côté serveur : on réessaie.
            this.retries++;
            peer.destroy();
            setTimeout(tryOpen, 3000);
            return;
          }
          if (!settled) {
            settled = true;
            reject(err);
          } else if (!["peer-unavailable", "webrtc"].includes(err.type)) {
            this.onStatus("error");
          }
        });
      };
      tryOpen();
    });
  }

  _onConnection(conn) {
    let pid = null;
    conn.on("data", msg => {
      if (!msg || typeof msg.t !== "string") return;
      if (msg.t === "hello") {
        if (!isValidPid(msg.pid)) return;
        const res = this.game.join(msg.pid, msg.name);
        if (!res.ok) {
          this._send(conn, { t: "err", msg: res.error, fatal: true });
          setTimeout(() => conn.close(), 300);
          return;
        }
        pid = msg.pid;
        const previous = this.conns.get(pid);
        this.conns.set(pid, conn);
        if (previous && previous !== conn) previous.close();
        this.lastSeen.set(pid, Date.now());
        this.game.setConnected(pid, true);
        this.sendView(pid);
        return;
      }
      if (!pid) return; // pas de "hello" valide : on ignore
      this.lastSeen.set(pid, Date.now());
      if (msg.t === "ping") {
        this._send(conn, { t: "pong" });
        if (!this.game._p(pid) || !this.game._p(pid).connected) this.game.setConnected(pid, true);
      } else if (msg.t === "act") {
        const res = this.game.dispatch(pid, msg.a);
        if (!res.ok) this._send(conn, { t: "err", msg: res.error });
        if (res.kicked) this.dropPlayer(res.kicked);
        if (msg.a && msg.a.type === "leave") this.dropPlayer(pid, { silent: true });
      }
    });
    const lost = () => {
      if (pid && this.conns.get(pid) === conn) {
        this.conns.delete(pid);
        this.game.setConnected(pid, false);
      }
    };
    conn.on("close", lost);
    conn.on("error", lost);
  }

  _send(conn, msg) {
    try {
      if (conn.open) conn.send(msg);
    } catch (_) {
      /* connexion en cours de fermeture */
    }
  }

  sendView(pid) {
    const conn = this.conns.get(pid);
    if (conn) this._send(conn, { t: "view", view: this.game.viewFor(pid) });
  }

  broadcast() {
    for (const pid of this.conns.keys()) this.sendView(pid);
  }

  broadcastFatal(message) {
    for (const conn of this.conns.values()) this._send(conn, { t: "err", msg: message, fatal: true });
  }

  dropPlayer(pid, { silent = false } = {}) {
    const conn = this.conns.get(pid);
    if (!conn) return;
    if (!silent) this._send(conn, { t: "err", msg: "Vous avez été retiré de la salle.", fatal: true });
    this.conns.delete(pid);
    setTimeout(() => conn.close(), 300);
  }

  // Détecte les joueurs injoignables (téléphone verrouillé, réseau coupé) sans attendre le "close" de WebRTC.
  _watch() {
    if (this._watchTimer) return;
    this._watchTimer = setInterval(() => {
      const now = Date.now();
      for (const [pid, seen] of this.lastSeen) {
        const p = this.game._p(pid);
        if (p && p.connected && now - seen > DEAD_AFTER_MS) this.game.setConnected(pid, false);
      }
    }, 2000);
  }

  close() {
    this.closed = true;
    clearInterval(this._watchTimer);
    for (const conn of this.conns.values()) conn.close();
    this.conns.clear();
    if (this.peer) this.peer.destroy();
  }
}

// ---------------------------------------------------------------- CLIENT

export class ClientNet {
  // handlers: onView(view), onStatus('connecting'|'online'|'offline'), onFatal(message)
  constructor({ code, pid, name, onView, onStatus, onFatal, onError, onProgress }) {
    this.code = code;
    this.pid = pid;
    this.name = name;
    this.onView = onView;
    this.onStatus = onStatus;
    this.onFatal = onFatal;
    this.onError = onError || (() => {});
    this.onProgress = onProgress || (() => {});
    this.stage = "signaling"; // où la tentative en cours est bloquée : signaling | host
    this.ice = "";
    this.peer = null;
    this.conn = null;
    this.closed = false;
    this.everConnected = false;
    this.lastHeard = 0;
    this.attempts = 0;
  }

  start() {
    this.startedAt = Date.now();
    this._connect();
    this._pingTimer = setInterval(() => this._ping(), PING_EVERY_MS);
    this._visibility = () => {
      if (document.visibilityState === "visible") this.reconnectNow();
    };
    document.addEventListener("visibilitychange", this._visibility);
    window.addEventListener("online", this._visibility);
  }

  // Message de progression ; avec ?debug=1 on ajoute l'état ICE et le type des candidats locaux (diagnostic réseau).
  say(message) {
    if (!DEBUG) return this.onProgress(message);
    const types = [...new Set(this.localTypes || [])].join(",") || "-";
    this.onProgress(`${message} [ice=${this.ice || "-"} local=${types}]`);
  }

  // Connexion complète : nouveau lien avec le serveur de mise en relation, puis appel de l'hôte.
  _connect() {
    if (this.closed) return;
    this.onStatus("connecting");
    this._teardown();
    this.stage = "signaling";
    this.ice = "";
    if (this.attempts) this.say(`Nouvelle tentative (${this.attempts + 1}/${MAX_FIRST_ATTEMPTS})…`);
    else if (!this.waitingRoom) this.say("Connexion au serveur de salles…");

    clearTimeout(this._attemptTimer);
    this._attemptTimer = setTimeout(() => this._lost(), ATTEMPT_TIMEOUT_MS);

    const peer = new window.Peer(PEER_OPTIONS);
    this.peer = peer;

    peer.on("open", () => this._dial(peer));
    peer.on("disconnected", () => {
      if (!peer.destroyed && !this.closed && this.peer === peer) peer.reconnect();
    });
    peer.on("error", err => {
      if (this.closed || this.peer !== peer) return;
      if (err.type === "peer-unavailable" && !this.everConnected) {
        // La salle n'existe pas (encore) : on actualise automatiquement, sur le même lien serveur, avant d'abandonner.
        if (Date.now() - this.startedAt > NOT_FOUND_MAX_MS) {
          this.close();
          this.onFatal(`Salle ${this.code} introuvable. Vérifiez le code, ou demandez à l'hôte de créer ou rouvrir sa salle.`);
          return;
        }
        this.waitingRoom = true;
        this.say(`La salle ${this.code} n'existe pas encore… nouvelle tentative automatique.`);
        this._pollRoom();
        return;
      }
      this._lost();
    });
  }

  // Appel de l'hôte sur un lien serveur déjà ouvert.
  _dial(peer) {
    if (this.closed || this.peer !== peer) return;
    this._dropConn();
    this.stage = "host";
    this.ice = "";
    this.localTypes = [];
    if (!this.waitingRoom) this.say("Contact de l'hôte…");
    clearTimeout(this._attemptTimer);
    // Pendant l'attente d'une salle absente, c'est _pollRoom qui borne la durée (45 s).
    if (!this.waitingRoom) this._attemptTimer = setTimeout(() => this._lost(), ATTEMPT_TIMEOUT_MS);

    const conn = peer.connect(peerIdFor(this.code), { serialization: "json", reliable: true });
    this.conn = conn;
    const pc = conn.peerConnection;
    if (pc) {
      pc.addEventListener("icecandidate", e => {
        if (e.candidate && this.conn === conn) this.localTypes.push(e.candidate.type);
      });
      pc.addEventListener("iceconnectionstatechange", () => {
        if (this.conn !== conn) return;
        this.ice = pc.iceConnectionState;
        if (this.ice === "checking") this._iceChecking();
        if (this.ice === "failed") this._lost();
      });
    }
    conn.on("open", () => {
      this.waitingRoom = false;
      clearTimeout(this._attemptTimer);
      clearTimeout(this._dialTimer);
      this._dialTimer = null;
      clearInterval(this._iceTicker);
      this.lastHeard = Date.now();
      conn.send({ t: "hello", pid: this.pid, name: this.name });
      clearTimeout(this._helloTimer);
      this._helloTimer = setTimeout(() => this._lost(), HELLO_TIMEOUT_MS);
    });
    // On ignore les événements d'une ancienne connexion que nous venons de fermer nous-mêmes.
    conn.on("data", msg => this.conn === conn && this._onData(msg));
    conn.on("close", () => this.conn === conn && this._lost());
    conn.on("error", () => this.conn === conn && this._lost());
  }

  // L'hôte a répondu : les deux téléphones cherchent un chemin réseau. Sur certains réseaux c'est lent
  // mais ça finit par aboutir : on laisse plus de temps et on affiche le temps écoulé.
  _iceChecking() {
    this.waitingRoom = false;
    this._iceStart = Date.now();
    clearTimeout(this._attemptTimer);
    this._attemptTimer = setTimeout(() => this._lost(), ICE_TIMEOUT_MS);
    clearInterval(this._iceTicker);
    const tick = () => {
      const seconds = Math.round((Date.now() - this._iceStart) / 1000);
      this.say(
        seconds >= 8
          ? `Négociation en cours… ${seconds} s. Réseau lent : êtes-vous bien sur le même Wi-Fi que l'hôte ?`
          : `Négociation de la connexion avec l'hôte… ${seconds} s`
      );
    };
    tick();
    this._iceTicker = setInterval(tick, 1000);
  }

  // Salle absente : le serveur ne renvoie « introuvable » que de temps en temps, donc on ne s'appuie pas dessus.
  // On rappelle l'hôte à intervalle fixe, jusqu'à ce que la salle apparaisse ou que 45 s se soient écoulées.
  _pollRoom() {
    clearTimeout(this._attemptTimer);
    if (this._dialTimer) return; // boucle déjà en cours
    const peer = this.peer;
    const step = () => {
      this._dialTimer = null;
      if (this.closed || this.peer !== peer || !this.waitingRoom) return;
      if (Date.now() - this.startedAt > NOT_FOUND_MAX_MS) {
        this.close();
        this.onFatal(`Salle ${this.code} introuvable. Vérifiez le code, ou demandez à l'hôte de créer ou rouvrir sa salle.`);
        return;
      }
      this._dial(peer);
      this._dialTimer = setTimeout(step, NOT_FOUND_RETRY_MS);
    };
    this._dialTimer = setTimeout(step, NOT_FOUND_RETRY_MS);
  }

  _dropConn() {
    clearInterval(this._iceTicker);
    if (this.conn) {
      const conn = this.conn;
      this.conn = null; // avant close() : l'événement « close » sera ignoré
      try {
        conn.close();
      } catch (_) {
        /* déjà fermée */
      }
    }
  }

  _diagnosis() {
    if (this.stage === "signaling") {
      return "Impossible de joindre le serveur de mise en relation. Votre réseau le bloque peut-être : essayez en 4G ou sur un autre Wi-Fi.";
    }
    return "Votre réseau n'autorise pas la connexion directe avec l'hôte (fréquent en 4G ou sur le Wi-Fi d'un établissement). Connectez-vous au même Wi-Fi que l'hôte, ou vérifiez que sa salle est toujours ouverte.";
  }

  _onData(msg) {
    if (!msg || typeof msg.t !== "string") return;
    this.lastHeard = Date.now();
    if (msg.t === "view") {
      clearTimeout(this._helloTimer);
      clearTimeout(this._attemptTimer);
      this.attempts = 0;
      this.everConnected = true;
      this.onStatus("online");
      this.onView(msg.view);
    } else if (msg.t === "err") {
      if (msg.fatal) {
        this.onFatal(msg.msg);
        this.close();
      } else {
        this.onError(msg.msg);
      }
    }
  }

  _ping() {
    if (this.closed) return;
    if (this.conn && this.conn.open) {
      if (Date.now() - this.lastHeard > DEAD_AFTER_MS) {
        this._lost();
        return;
      }
      try {
        this.conn.send({ t: "ping" });
      } catch (_) {
        this._lost();
      }
    }
  }

  _lost() {
    if (this.closed || this._retryTimer) return;
    this.attempts++;
    if (!this.everConnected && this.attempts >= MAX_FIRST_ATTEMPTS) {
      const message = this._diagnosis();
      this.close();
      this.onFatal(message);
      return;
    }
    clearTimeout(this._attemptTimer);
    clearTimeout(this._helloTimer);
    clearTimeout(this._dialTimer);
    this._dialTimer = null;
    clearInterval(this._iceTicker);
    this.onStatus("offline");
    const delay = Math.min(1500 * this.attempts, 6000);
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null;
      this._connect();
    }, delay);
  }

  reconnectNow() {
    if (this.closed) return;
    const healthy = this.conn && this.conn.open && Date.now() - this.lastHeard < DEAD_AFTER_MS;
    if (healthy) {
      this._ping();
      return;
    }
    clearTimeout(this._retryTimer);
    this._retryTimer = null;
    this._connect();
  }

  send(action) {
    if (this.conn && this.conn.open) {
      this.conn.send({ t: "act", a: action });
      return true;
    }
    return false;
  }

  _teardown() {
    clearTimeout(this._dialTimer);
    this._dialTimer = null;
    this._dropConn();
    if (this.peer) {
      this.peer.destroy();
      this.peer = null;
    }
  }

  close() {
    this.closed = true;
    clearInterval(this._pingTimer);
    clearTimeout(this._retryTimer);
    clearTimeout(this._attemptTimer);
    clearTimeout(this._helloTimer);
    clearTimeout(this._dialTimer);
    this._dialTimer = null;
    clearInterval(this._iceTicker);
    document.removeEventListener("visibilitychange", this._visibility);
    window.removeEventListener("online", this._visibility);
    this._teardown();
  }
}
