// Mode démo : des bots jouent les autres joueurs en local, avec le MÊME moteur que la vraie partie.

export const BOT_NAMES = ["Lucas", "Chloé", "Mathis", "Sarah", "Enzo"];

const between = (min, max) => min + Math.random() * (max - min);

export function attachBots(game, botIds) {
  const plans = new Map(); // botId -> { key, at }

  function wanted(botId) {
    const s = game.s;
    const r = s.r;
    if (!r) return null;
    const me = game._p(botId);
    if (!me) return null;

    if (s.phase === "role" && r.accusedId === botId) {
      return { key: `role-${s.round}`, delay: [1500, 3000], action: { type: "startAlibi" } };
    }
    if (s.phase === "alibi" && r.accusedId === botId) {
      return { key: `alibi-${s.round}`, delay: [8000, 14000], action: { type: "endAlibi" } };
    }
    if (s.phase === "interro") {
      const tw = r.twist;
      if (tw && tw.targetId === botId && tw.status === "offered") {
        return { key: `twist-${s.round}`, delay: [1000, 3500], action: { type: "twistRespond", accept: Math.random() < 0.6 } };
      }
      if (botId !== r.accusedId && !r.votes[botId]) {
        const real = r.status;
        const inverse = real === "COUPABLE" ? "INNOCENT" : "COUPABLE";
        const isLawyer = botId === r.lawyerId;
        const verdict = isLawyer ? inverse : Math.random() < 0.55 ? real : inverse;
        let guess = null;
        if (!isLawyer && Math.random() < 0.4) {
          const candidates = s.players.filter(p => p.id !== r.accusedId && p.id !== botId);
          guess = candidates[Math.floor(Math.random() * candidates.length)].pub;
        }
        return { key: `vote-${s.round}`, delay: [3000, 9000], action: { type: "vote", verdict, guess } };
      }
    }
    if (s.phase === "results" && r.twistPending && r.twist.targetId !== botId && !(botId in r.twistVotes)) {
      return { key: `validate-${s.round}`, delay: [1500, 5000], action: { type: "twistValidate", yes: Math.random() < 0.6 } };
    }
    return null;
  }

  const timer = setInterval(() => {
    const now = Date.now();
    for (const botId of botIds) {
      const w = wanted(botId);
      if (!w) {
        plans.delete(botId);
        continue;
      }
      const plan = plans.get(botId);
      if (!plan || plan.key !== w.key) {
        plans.set(botId, { key: w.key, at: now + between(...w.delay) });
      } else if (now >= plan.at) {
        plans.delete(botId);
        game.dispatch(botId, w.action);
      }
    }
  }, 500);

  return () => clearInterval(timer);
}
