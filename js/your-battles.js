/* Whose battles lead the Battles page.
   A battle counts when one of the signed-in account's forces is the attacker
   or the defender force. Current-turn battles and unreported battles sort first.
   Players always get the section. A campaign admin gets it only when that
   account commands a force, and still keeps the full list below. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.YourBattles = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function battleForceId(value) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
  }

  function forceIdsForPlayer(forces, playerId) {
    const ids = new Set();
    if (playerId == null || playerId === "") return ids;
    const owner = Number(playerId);
    if (!Number.isInteger(owner)) return ids;
    (forces || []).forEach((force) => {
      if (!force || Number(force.player_id) !== owner) return;
      const id = battleForceId(force.force_id);
      if (id != null) ids.add(id);
    });
    return ids;
  }

  function isOwnBattle(game, forceIds) {
    if (!game || !forceIds || typeof forceIds.has !== "function") return false;
    const attacker = battleForceId(game.attacker_force_id);
    const defender = battleForceId(game.defender_force_id);
    return (attacker != null && forceIds.has(attacker)) || (defender != null && forceIds.has(defender));
  }

  function opponentForce(game, forceIds) {
    const attacker = battleForceId(game && game.attacker_force_id);
    const defender = battleForceId(game && game.defender_force_id);
    const attackerMine = attacker != null && forceIds && forceIds.has(attacker);
    const defenderMine = defender != null && forceIds && forceIds.has(defender);
    if (attackerMine && defenderMine) return { kind: "both" };
    if (attackerMine) return { kind: "force", forceId: defender };
    if (defenderMine) return { kind: "force", forceId: attacker };
    return { kind: "none" };
  }

  // Nothing filed yet, or a No report that is still waiting on the admin.
  function isUnreported(game) {
    if (!game || typeof game !== "object") return false;
    const result = game.result == null || game.result === "" ? "in_progress" : game.result;
    if (result === "in_progress") return true;
    if (game.result_state === "open") return true;
    if (result === "no_report" && game.result_state !== "applied" && game.result_state !== "void") return true;
    return false;
  }

  function isCurrentTurn(game, currentTurn) {
    if (currentTurn == null || currentTurn === "") return false;
    const turn = Number(currentTurn);
    if (!Number.isFinite(turn)) return false;
    return Number(game && game.turn) === turn;
  }

  // 0 current and unreported, 1 other current-turn, 2 older unreported, 3 the rest.
  function yourBattleRank(game, currentTurn) {
    const current = isCurrentTurn(game, currentTurn);
    const unreported = isUnreported(game);
    if (current && unreported) return 0;
    if (current) return 1;
    if (unreported) return 2;
    return 3;
  }

  function sortYourBattles(list, currentTurn) {
    return (list || []).slice().sort((a, b) => {
      const rank = yourBattleRank(a, currentTurn) - yourBattleRank(b, currentTurn);
      if (rank) return rank;
      return Number(b.game_id) - Number(a.game_id);
    });
  }

  // Unreported battles are still filed. Anything with a result is reviewed.
  function rowAction(game) {
    return isUnreported(game) ? "Report" : "Review";
  }

  function showSection(role, playerId, forces) {
    if (role === "player") return true;
    if (role === "campaign_admin") return forceIdsForPlayer(forces, playerId).size > 0;
    return false;
  }

  return {
    battleForceId,
    forceIdsForPlayer,
    isOwnBattle,
    opponentForce,
    isUnreported,
    rowAction,
    isCurrentTurn,
    yourBattleRank,
    sortYourBattles,
    showSection
  };
});
