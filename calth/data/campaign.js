/**
 * Battle of Calth campaign content, summarised from the campaign document.
 * Rules text is a short paraphrase for the tracker, not a reproduction of
 * the mission packs.
 */

export const CAMPAIGN = {
  title: "Battle of Calth",
  edition: "Horus Heresy, 3rd edition",
  matchup: "Ultramarines vs Word Bearers",
  games: 8,
};

export const SIDES = {
  um: { id: "um", name: "Ultramarines", short: "UM" },
  wb: { id: "wb", name: "Word Bearers", short: "WB" },
};

export const TRACKING_RULES = [
  {
    n: 1,
    title: "Momentum",
    text: "The winner scores 2. A draw gives each side 1. Each side also scores 1 for achieving that game's narrative objective. Totals run from game to game.",
  },
  {
    n: 2,
    title: "Prime advantage",
    text: "Both sides play every mission at the points printed for it. Nothing from an earlier game adds points, and the loser takes no penalty. After a win, that side picks one unit in the next battle to have Prime advantage, so neither side can run away with the campaign on points alone. A draw gives neither side the pick. Game 8 has no next battle, so it carries no pick forward.",
  },
  {
    n: 3,
    title: "Characters",
    text: "A named character Removed as a Casualty rolls a D6, and the result is story only. 1: slain, replaced by a successor stand-in. 2–3: Wounded. 4+: recovers. A Wounded character may still be Warlord in the next game, and the wound applies no other penalty. Guilliman, Ventanus, Kor Phaeron and Erebus can only be Wounded, never slain. The Game 4 checkbox marks Kor Phaeron wounded for the rest of the campaign: he cannot be Warlord in any later game.",
  },
  {
    n: 4,
    title: "Fate of Calth",
    text: "After Game 8, compare Momentum. An Ultramarines lead of 3 or more is the historical Pyrrhic loyalist victory. A gap of 2 or less leaves Calth contested. A Word Bearers lead of 3 or more is the alternate history where Ventanus's survivors are crushed underground.",
  },
];

export const GAMES = [
  {
    id: 1,
    roman: "I",
    name: "Betrayal at the Muster",
    title: "Mark Zero, Betrayal at the Muster",
    phase: "Phase 1 · Betrayal and orbital strike",
    moment:
      "The Campanile rams the shipyard. Scrapcode blinds the defence grid, and Ultramarines companies are cut down as they close on their supposed allies.",
    mission: "Shattered Earth (Conquest)",
    missionDetail:
      "Seize Ground across four Sectors, 4 VP each, or 5 VP while Tectonic Instability affects that Sector. Escalation scoring by default; Hammerblow is optional. Secondaries: Slay the Warlord 3, Giant Killer 2, Breakthrough 3, First Strike 4.",
    points: "3,000",
    pointsNote: "2,000 is enough for a shorter game.",
    attacker: "wb",
    defender: "um",
    attackerNote: "Word Bearers attack. Ultramarines defend.",
    table: "Desert and arches",
    tableNote: "Open ground around the muster, with clean Sector lines.",
    zoneMortalis: false,
    specialRules: [
      "Tectonic Instability: at the start of each battle turn, one player rolls a D6. On 1–4 the matching Sector becomes difficult terrain.",
    ],
    twists: [
      "Caught Unready: the Word Bearers take the first turn and the Ultramarines cannot Seize the Initiative. About a third of the Ultramarines' points start in Reserves.",
      "Open Fire?: on their first turn the Ultramarines may shoot only at enemies within 18 inches.",
      "Falling Wreckage: whenever Tectonic Instability picks a Sector, also place a 4-inch impassable rubble piece in its centre.",
    ],
    objective:
      "Ultramarines: hold at least one Sector at the end. Word Bearers: hold three Sectors.",
    objectiveUm: "Hold at least one Sector at the end.",
    objectiveWb: "Hold three Sectors at the end.",
    prize:
      "No points are added for either side. If there is a winner, that side names one unit for Prime advantage in the next battle. A draw carries no pick. The loser takes no penalty.",
    uniqueUnits: [
      "Remus Ventanus has a 3rd-edition datasheet and survived the opening strike in the novel. Guilliman is aboard the Macragge's Honour: keep him off this table.",
      "No datasheet was found for Morpal Cxir or Sorot Tchure. Use a Praetor or Diabolist and note the stand-in on the roster.",
    ],
  },
  {
    id: 2,
    roman: "II",
    name: "Ithraca, the Titans Turn",
    title: "Ithraca, the Titans Turn",
    phase: "Phase 2 · The ground war",
    moment:
      "At the Titan muster-city of Ithraca, one Legion turns on its allies under orbital fire. The fight centres on the crashed transport Arutan and the Legio Praesagius engines inside.",
    mission: "Unknown Munitions (Resupply)",
    missionDetail:
      "Claim Supplies. Four objective markers, placed alternately, two of them near the centre. The first time a player scores a marker, roll a D3: D3−1 (minimum 1) in their own deployment zone, or D3+1 (maximum 3) in the enemy's. Secondaries: Slay the Warlord 3, Giant Killer 2, Breakthrough 3, First Strike 4.",
    points: "3,000 to 4,000",
    pointsNote: "3,000 is the default. Up to 4,000 if both players want Titan-scale models; the board stays the same.",
    attacker: "wb",
    defender: "um",
    attackerNote: "Word Bearers and their turncoat allies attack. Ultramarines, loyalist Mechanicum and Knights defend.",
    table: "Ruined city, viaducts",
    tableNote: "City streets, with the viaducts as lanes for vehicles and walkers.",
    zoneMortalis: false,
    specialRules: [
      "The mission's crashed supply craft is the Arutan. Either result is a fair reading: the lore does not record who won at Ithraca.",
    ],
    twists: [
      "The Arutan: a large wreck in the centre, with one objective beside it. If the Ultramarines control that marker at the start of their Turn 3, they may bring one Dreadnought, Knight or Lord of War in from Reserves from the wreck.",
      "Turncoat Giants: before deployment the Word Bearers note one Lord of War or Knight in secret, then reveal it in their Turn 1 movement.",
    ],
    objective: "Control the marker beside the Arutan at the end of the game.",
    objectiveUm: "Control the marker beside the Arutan at the end.",
    objectiveWb: "Control the marker beside the Arutan at the end.",
    prize:
      "No points are added for either side. If there is a winner, that side names one unit for Prime advantage in the next battle. A draw carries no pick. The loser takes no penalty.",
    uniqueUnits: [
      "No named character is required. Giant Killer suits a Monster Hunter company, if both sides have 3rd-edition profiles for any Lords of War.",
      "A Knight household, House Vornherr, is recorded at Calth. Knights are a reasonable allied choice.",
    ],
  },
  {
    id: 3,
    roman: "III",
    name: "Leptius Numinus",
    title: "Leptius Numinus, Ventanus Holds the Palace",
    phase: "Phase 2 · The ground war",
    moment:
      "Ventanus links with Skitarii and Captain Sydance and digs in at a governor's palace on the Plains of Dera. A working data-engine brings the auspexes back. Morpal Cxir is sent to wipe them out, and later the daemon Samus walks in wearing Cxir's body.",
    mission: "Crucial Supplies (Resupply)",
    missionDetail:
      "Claim Supplies. Two markers worth 2 VP within 12 inches of the centre, and two worth 1 placed elsewhere, none within 9 inches of another. All four secondaries are worth 3. Optional swap: High Ground, with the palace as the 5 VP centre Sector.",
    points: "3,000",
    pointsNote: "2,000 for a faster game.",
    attacker: "wb",
    defender: "um",
    attackerNote: "Word Bearers attack. Ultramarines defend.",
    table: "Desolation of Emerita",
    tableNote: "Mansions, terraces and corner ruins as the palace compound. A desert mat underneath suggests the Plains of Dera.",
    zoneMortalis: false,
    specialRules: [
      "If you swap to High Ground, the palace is the centre Sector worth 5 VP.",
    ],
    twists: [
      "The Data-Engine: one of the 2 VP markers is the engine. If the Ultramarines control it at the end of their Turn 2, they gain one extra Reaction point for the rest of the game.",
      "Sydance's Ambush: one Ultramarines unit in Reserves arrives on the Word Bearers' back edge from Turn 3. Reserves tests are automatic from Turn 4.",
      "Samus: from Turn 4 the Word Bearers may bring on one True Believers Praetor stand-in from Reserves.",
    ],
    objective: "Control the data-engine marker at the end of the game.",
    objectiveUm: "Control the data-engine marker at the end.",
    objectiveWb: "Control the data-engine marker at the end.",
    prize:
      "No points are added for either side. If there is a winner, that side names one unit for Prime advantage in the next battle. A draw carries no pick. The loser takes no penalty.",
    uniqueUnits: [
      "Remus Ventanus has a datasheet. Sydance and Meer Edv Tawren do not: use stand-ins if you field them.",
      "Use a Praetor or Diabolist as Morpal Cxir. For Samus, a Word Bearers Praetor with True Believers (the unit gains the Malefic sub-type) is a rules-legal stand-in.",
    ],
  },
  {
    id: 4,
    roman: "IV",
    name: "The Orbital Platform",
    title: "The Orbital Platform, Guilliman Meets Kor Phaeron",
    phase: "Phase 3 · Kor Phaeron, Erebus and the Veridian sun",
    moment:
      "Kor Phaeron holds the platform that controls Calth's weapons grid and has turned it on the Veridian sun. Guilliman teleports aboard. The primarch tears out Kor Phaeron's primary heart, and Thiel breaks the traitors' hold on the grid.",
    mission: "Terminal Control (Zone Mortalis)",
    missionDetail:
      "Five objective markers start with no value and cannot be controlled until Interfaced. At the end of the active player's Movement phase, a unit within 3 inches and not locked in combat takes an Intelligence check. Pass, and the marker's value is the margin, to a maximum of 3. A later check can replace that value; a failure clears it. Control a marker by base contact. Secondaries: Slay the Warlord 2, First Strike 2, Last Man Standing 1. Five turns. Default map: Configuration Secundus, deployment zones 12 inches deep.",
    points: "1,500",
    pointsNote:
      "The Zone Mortalis limit for both sides. Earlier games do not add points.",
    attacker: "um",
    defender: "wb",
    attackerNote: "Ultramarines attack by boarding. Word Bearers defend.",
    table: "Zone Mortalis, 4×3 ft",
    tableNote:
      "Twelve 12-inch sections, with walls and doorways. Card, foamcore or the inner faces of ruins can stand in for the tile set.",
    zoneMortalis: true,
    specialRules: [
      "Impenetrable Area: no Deep Strike from Reserves. Units may still arrive by the Reserves rule.",
      "Flyers cannot be used. Barrage weapons need line of sight. Doorways are impassable to vehicles.",
      "A unit controls a terminal by base contact, and only after it has been Interfaced.",
    ],
    twists: [
      "Boarding teleport is a story beat. Deep Strike is barred, so the Ultramarines deploy in their zone unless you agree a teleport rule first.",
      "Thiel's Data Systems: if an Ultramarines unit that includes Thiel's stand-in Interfaces with a terminal in the Word Bearers' half, the Ultramarines score 2 bonus VP.",
      "The Knife: if Kor Phaeron and Guilliman fight a challenge, narrate the stun and the ritual knife. Keep it as story unless you both agree a rule.",
    ],
    objective: "The Ultramarines Interfaced with at least three of the five terminals.",
    objectiveUm: "Interfaced with at least three terminals.",
    objectiveWb: "Denied the Ultramarines three terminals, if you count that as their objective. Otherwise leave this unticked.",
    prize:
      "No points are added for either side. If there is a winner, that side names one unit for Prime advantage in the next battle. A draw carries no pick. The loser takes no penalty. The Kor Phaeron wound, if you agree it, leaves him Wounded for the rest of the campaign and he cannot be Warlord in any later game. It is not a points change.",
    uniqueUnits: [
      "Roboute Guilliman (about 465 points) and Kor Phaeron (about 125) both have datasheets. At 1,500 points Guilliman is a large share of the list, which matches the boarding party.",
      "Aeonid Thiel has no datasheet. Use a Sergeant or Centurion, ideally with a strong Intelligence for the terminal checks.",
      "Guilliman is Bulky. He can move through this map's confined sections; a doorway slows a Bulky model when its Bulky value is higher than the doorway. Check current points before you build.",
    ],
  },
  {
    id: 5,
    roman: "V",
    name: "Zetsun Verid Yard",
    title: "The Re-taking of the Zetsun Verid Yard",
    phase: "Phase 3 · Kor Phaeron, Erebus and the Veridian sun",
    moment:
      "With the grid back in loyalist hands, Ventanus counter-attacks Word Bearers under Hol Beloth and Foedral Fell. Relief arrives: the remnants of the 111th and 112th, Aethon's 19th, Titans under Tetrarch Nicodemus, and Tetrarch Lamiad with the Dreadnought Telemechrus. Tawren then turns the orbital weapons on the traitors.",
    mission: "Legendary, played as High Ground",
    missionDetail:
      "The Tempest mission is The Re-taking of the Zetsun Verid Yard. Its name is known; its rules were not verified, so they are not used here. Until the book is checked, play Imperium at War High Ground: five Sectors, the Yard as the 5 VP centre, Hammerblow so the game turns on the last turn. If Tempest disagrees, use the book and drop these stand-in twists.",
    points: "3,500 to 4,000",
    pointsNote: "Do not go past 4,000 without a larger board.",
    attacker: "um",
    defender: "wb",
    attackerNote: "Ultramarines attack. Word Bearers defend.",
    table: "Ruined city, viaducts",
    tableNote: "Industrial yard. The viaducts read as gantries and rail lines.",
    zoneMortalis: false,
    specialRules: [
      "Hammerblow: primary scoring is resolved once, at the end, rather than by Escalation.",
      "This skeleton is homebrew. It does not replace the Tempest mission.",
    ],
    twists: [
      "Tawren's Code: if the Ultramarines control the central Sector at the start of their Turn 3, they pick one enemy unit and roll a D6. On a 4+ it is destroyed and they score its kill points.",
      "Relief Forces: the Ultramarines hold 500 points in Reserves for the unexpected columns. Declare which units before deployment.",
    ],
    objective: "The Ultramarines hold the Yard Sector at the end.",
    objectiveUm: "Hold the Yard (centre) Sector at the end.",
    objectiveWb: "Hold the Yard (centre) Sector at the end, if you are scoring the same objective for both sides.",
    prize:
      "No points are added for either side. If there is a winner, that side names one unit for Prime advantage in the next battle. A draw carries no pick. The loser takes no penalty. The Grid changes Game 6's ritual: an Ultramarines win means the Word Bearers start with one fewer Ritual Focus, and a Word Bearers win means they have one extra. A draw leaves the foci as printed. That change is not a points bonus.",
    uniqueUnits: [
      "Remus Ventanus and Honoured Telemechrus (about 170 points) have datasheets. Aethon, Lamiad, Nicodemus and Anchise do not: use stand-ins.",
      "Zardu Layak (about 180) has a datasheet and is listed among the Word Bearers commanders at Calth. Hol Beloth and Foedral Fell do not: use stand-ins.",
      "An armoured company with Fury of the Ancients or Armoured Spearhead fits the yard. A drop-assault detachment fits the relief column. Check the current detachment rules before you rely on them.",
    ],
  },
  {
    id: 6,
    roman: "VI",
    name: "Satric Plateau",
    title: "Erebus and the Satric Plateau",
    phase: "Phase 3 · Kor Phaeron, Erebus and the Veridian sun",
    moment:
      "Erebus teleports onto the Satric Plateau to finish his ritual, calls daemons and the Ruinstorm, and poisons the Veridian sun. In the novel no Ultramarines force reaches him, so this game is a what-if.",
    mission: "Legendary, played as Hidden Caches",
    missionDetail:
      "The Tempest name in view is The Death of Truth, and it is not verified as this fight. Until the book is checked, play Hidden Caches with Hammerblow. The four 2 VP markers are Ritual Foci. Each time a Focus is scored, roll the scatter dice as the mission prints: a hit stays put, an arrow moves it 3 inches. Secondaries: Slay the Warlord 2, Giant Killer 4, Breakthrough 2, First Strike 4.",
    points: "3,000",
    pointsNote: "2,000 for a shorter ritual fight.",
    attacker: "um",
    defender: "wb",
    attackerNote: "An Ultramarines strike team attacks. Word Bearers defend the ritual.",
    table: "Desert and arches",
    tableNote: "Open plateau. The arches are the ritual site.",
    zoneMortalis: false,
    specialRules: [
      "Whatever the result, the Veridian sun is poisoned. Agree that this game is a counterfactual.",
      "Foci drift when scored, as the Warp churns. Use the mission's scatter roll rather than a new one.",
    ],
    twists: [
      "The Rite: the Word Bearers score 1 bonus VP at the end of each of their turns in which they control at least two foci. The Ultramarines deny this by controlling two foci themselves.",
      "Erebus Departs: if Erebus is not Removed as a Casualty by the end of Turn 5, remove him and score nothing for it. In the story, he leaves.",
    ],
    objective: "Erebus is Removed as a Casualty.",
    objectiveUm: "Erebus is Removed as a Casualty.",
    objectiveWb: "Erebus completes the rite and leaves, if you are treating that as their objective. Otherwise leave this unticked.",
    prize:
      "No points are added for either side. The sun is poisoned either way. If there is a winner, that side names one unit for Prime advantage in the next battle. A draw carries no pick. The loser takes no penalty.",
    uniqueUnits: [
      "Erebus has a datasheet (about 165 points). Lorgar has one too, but he is not on the plateau in the sources: keep him off the table.",
      "For the Ultramarines, a Locutarus Storm Squad or a Fulmentarus Terminator Squad with a Praetor stand-in fits a strike force.",
    ],
  },
  {
    id: 7,
    roman: "VII",
    name: "The Rail Tunnels",
    title: "The Rail Tunnels, Exodus and the Secret Mission",
    phase: "Phase 4 · The exodus to the caverns",
    moment:
      "At Mark 23:43 the survivors flee underground, away from the poisoned sun. Captain Erikon Gaius's 21st Company holds a rail tunnel into Numinus. Nathaniel Garro arrives to recruit Tylos Rubio. Rubio spends his psychic gift to save the company, then leaves with Garro.",
    mission: "Secure the Highway (Conquest)",
    missionDetail:
      "Seize Ground along five Sectors in a line. Sectors 1 and 5 are worth 3 VP, Sectors 2 and 4 are worth 4, and the centre Sector 3 is worth 6. Secondaries: Slay the Warlord 3, Giant Killer 3, Breakthrough 4, First Strike 2. Supply Road: no terrain in Sector 3, and a vehicle that makes its whole move there adds 2 inches to that move.",
    points: "3,000",
    pointsNote: "2,000 for a shorter game.",
    attacker: "wb",
    defender: "um",
    attackerNote: "Word Bearers attack. Ultramarines defend.",
    table: "Ruined city, viaducts",
    tableNote: "The rail line is the highway.",
    zoneMortalis: false,
    specialRules: [
      "Supply Road: Sector 3 is clear terrain. A vehicle that moves entirely inside it adds 2 inches to its Move.",
    ],
    twists: [
      "Rail Line: the viaducts through Sector 3 are the road. Terrain stays, but they count as the highway for the vehicle bonus. Agree this before you start.",
      "Rubio's Choice: once per game the Ultramarines may declare a psychic burst. Units within 12 inches of Rubio or his stand-in gain a free reaction, then Rubio leaves at the end of the next Ultramarines turn. Garro leaves with him.",
      "The Sun: an Ultramarines unit that finishes in Sector 1 or 5 has escaped underground. Note it in the story if you want. It does not change that unit's size, and it does not change the points.",
    ],
    objective: "The Ultramarines control Sector 3 at the end.",
    objectiveUm: "Control Sector 3, the centre of the highway, at the end.",
    objectiveWb: "Control Sector 3 at the end, if you are scoring the same objective for both sides.",
    prize:
      "No points are added for either side. If there is a winner, that side names one unit for Prime advantage in Game 8. A draw carries no pick. The loser takes no penalty. Units that escape are story only.",
    uniqueUnits: [
      "Tylos Rubio and Nathaniel Garro appear in the Legiones Astartes datasheet list. Check allegiance and availability before you field them.",
      "Erikon Gaius has no datasheet. Use a Centurion stand-in. The sources disagree about how long the 21st had been dug in; treat the timing as flexible.",
    ],
  },
  {
    id: 8,
    roman: "VIII",
    name: "The Auroran Arcology",
    title: "The Auroran Arcology, Underworld War",
    phase: "Phase 5 · The Underworld War",
    moment:
      "Months into the underground war, Nurgle-corrupted Word Bearers overrun the 547th at the Auroran arcology and turn Consul-Chaplain Ankarion. Captain Valius Thesian's Destroyers go in to rescue them and find the dead fighting beside the traitors. Thesian dies killing Ankarion. The arcology is later destroyed with atomics.",
    mission: "Sector Sweep (Zone Mortalis)",
    missionDetail:
      "Four objective markers worth 2 VP each, placed as on the mission map. Primary: capture objectives, by base contact. Secondaries: Slay the Warlord 2, First Strike 2, Last Man Standing 1. Failing Power Conduits: in each game turn's first Start phase, roll a die for every Section. On a 1 that Section has Abyssal Darkness until the end phase of the next player turn (no line of sight beyond 6 inches). Impenetrable Area, Reserves and Seize the Initiative. Default map: Configuration Primus, deployment zones 24 inches deep. Five turns.",
    points: "1,500",
    pointsNote:
      "The Zone Mortalis limit for both sides. Earlier games do not add points.",
    attacker: "um",
    defender: "wb",
    attackerNote: "Ultramarines attack to rescue. Word Bearers defend.",
    table: "Zone Mortalis, 4×3 ft",
    tableNote: "The same twelve-section grid, dressed as an arcology interior. Walls, doors, barricades and small area terrain.",
    zoneMortalis: true,
    specialRules: [
      "Failing Power Conduits may plunge a Section into Abyssal Darkness: no line of sight beyond 6 inches until the darkness lifts.",
      "Impenetrable Area: no Deep Strike from Reserves.",
      "Flyers cannot be used. Barrage weapons need line of sight. Vehicles cannot pass through doorways. An infantry-heavy force suits both sides.",
    ],
    twists: [
      "The Dead Walk: when a Word Bearers Tactical Squad is destroyed, roll a D6. On a 5+ it returns next turn from Reserves at half strength, as the 547th's corpses.",
      "Thesian's Sacrifice: if the Ultramarines commander is Removed as a Casualty in a challenge with a Word Bearers Chaplain or Diabolist, both are removed and the Ultramarines score 3 bonus VP.",
      "Report Home: if any Ultramarines unit is alive at the end of Turn 5, narrate the garbled transmission that leads to the arcology's destruction.",
    ],
    objective: "Ankarion's stand-in is Removed as a Casualty.",
    objectiveUm: "Ankarion's stand-in is Removed as a Casualty.",
    objectiveWb: "Ankarion's stand-in survives, if you are treating that as their objective. Otherwise leave this unticked.",
    prize:
      "No points are added for either side. This is the last battle, so no Prime advantage is carried forward. Add up Momentum and read the Fate of Calth.",
    uniqueUnits: [
      "An Ultramarines Nemesis Destroyer Squad (about 165 points for ten) stands in for Thesian's 4th Destroyer Company. Valius Thesian and Cassian have no datasheets.",
      "Ankarion has no datasheet. A Word Bearers Diabolist, or a Chaplain with True Believers (Malefic), can stand in. Interdiction Cadres suit ambush squads.",
      "Zone Mortalis limits still apply: no flyers, no barrage without line of sight, and vehicles cannot use doorways.",
    ],
  },
];

export function gameById(id) {
  return GAMES.find((game) => game.id === id) ?? null;
}
