// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: NPC с диалогом
export const NPC_SNAP_TALKER = std.CreatureTemplates.create(MODULE, "snap-talker");

NPC_SNAP_TALKER.Name.ruRU.set("Снимок");
NPC_SNAP_TALKER.Name.enGB.set("Snapshot");

NPC_SNAP_TALKER.Level.set(30, 30);
NPC_SNAP_TALKER.FactionTemplate.set(35);
NPC_SNAP_TALKER.Type.HUMANOID.set();
NPC_SNAP_TALKER.Rank.NORMAL.set();
// Множители к базовым характеристикам существа его уровня.
NPC_SNAP_TALKER.Stats.set(1, 1, 1, 1, 1);
NPC_SNAP_TALKER.AttackTime.set(2000);
NPC_SNAP_TALKER.MovementType.IDLE.set();
NPC_SNAP_TALKER.NPCFlags.set(["GOSSIP"]);
// Неатакуемый мирный NPC.
NPC_SNAP_TALKER.UnitFlags.add(["IMMUNE_TO_PC", "IMMUNE_TO_NPC"]);

// Диалог: собственное меню с постоянным номером в модуле
NPC_SNAP_TALKER.Gossip.modNewStatic(MODULE, "snap-talker-gossip", (gossip) => {
    gossip.Text.add({ ruRU: "Приветствую, путник.", enGB: "Greetings, traveller." });
});
