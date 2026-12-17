/* Systems a player may Fortify from the Forces page.
   Same rule as campaign_rules.md Logistics and server.js:
   one of that player's own active forces is in the system, the system is
   controlled by that player's allegiance (opposing forces may also be there),
   and durability is under 10. Controller and durability match the server. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.FortifySystems = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function controllerOf(sys) {
    if (!sys || typeof sys !== "object") return "Contested";
    const loyal = Number(sys.sys_loyal || 0);
    const traitor = Number(sys.sys_traitor || 0);
    const delta = loyal - traitor;
    if (delta > 0) return "Loyalist";
    if (delta < 0) return "Traitor";
    if (loyal === 0 && traitor === 0) return sys.sys_controller === "Neutral" ? "Neutral" : "Contested";
    return "Contested";
  }

  function durabilityOf(sys) {
    if (!sys || sys.sys_durability == null || sys.sys_durability === "") return 5;
    return Number(sys.sys_durability) || 0;
  }

  function fortifySystems(systems, forces, player) {
    const playerId = player && player.player_id;
    const allegiance = player && player.allegiance;
    if (playerId == null || playerId === "") return [];
    if (allegiance !== "Loyalist" && allegiance !== "Traitor") return [];
    const ownerId = Number(playerId);
    if (!Number.isFinite(ownerId)) return [];
    const seen = new Set();
    const choices = [];
    (Array.isArray(systems) ? systems : []).forEach((sys) => {
      if (!sys || typeof sys !== "object") return;
      const sysId = Number(sys.sys_id);
      if (!Number.isInteger(sysId) || sysId < 1 || seen.has(sysId)) return;
      if (controllerOf(sys) !== allegiance) return;
      if (durabilityOf(sys) >= 10) return;
      const present = (Array.isArray(forces) ? forces : []).some((force) => {
        if (!force || force.status !== "active") return false;
        if (Number(force.player_id) !== ownerId) return false;
        return Number(force.sys_id) === sysId;
      });
      if (!present) return;
      seen.add(sysId);
      choices.push(sys);
    });
    return choices;
  }

  function emptyState(optionLabel, reason) {
    return { systems: [], disabled: true, optionLabel: optionLabel, reason: reason };
  }

  function fortifyPickerState(systems, forces, actor, role) {
    const admin = role === "campaign_admin";
    if (admin && !actor) {
      return emptyState("Select a player", "Select the player you are acting as.");
    }
    if (!actor || actor.player_id == null || actor.player_id === "") {
      return emptyState("No system to fortify", "Log in as a player to Fortify.");
    }
    if (actor.allegiance !== "Loyalist" && actor.allegiance !== "Traitor") {
      return emptyState(
        "No system to fortify",
        "Loyalist or Traitor side is required before you can Fortify."
      );
    }
    const choices = fortifySystems(systems, forces, actor);
    if (!choices.length) {
      return emptyState(
        "No system to fortify",
        admin
          ? "That player needs an active force in a system their allegiance controls, with durability under 10."
          : "You need an active force in an allegiance-controlled system with durability under 10."
      );
    }
    return { systems: choices, disabled: false, optionLabel: "", reason: "" };
  }

  return { controllerOf, durabilityOf, fortifySystems, fortifyPickerState };
});
