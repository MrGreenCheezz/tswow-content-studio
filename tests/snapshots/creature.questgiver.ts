// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: дающий задания
export const NPC_SNAP_QUESTGIVER = std.CreatureTemplates.create(MODULE, "snap-questgiver");

NPC_SNAP_QUESTGIVER.Name.ruRU.set("Снимок");
NPC_SNAP_QUESTGIVER.Name.enGB.set("Snapshot");

NPC_SNAP_QUESTGIVER.Level.set(30, 30);
NPC_SNAP_QUESTGIVER.FactionTemplate.set(35);
NPC_SNAP_QUESTGIVER.Type.HUMANOID.set();
NPC_SNAP_QUESTGIVER.Rank.NORMAL.set();
// Множители к базовым характеристикам существа его уровня.
NPC_SNAP_QUESTGIVER.Stats.set(1, 1, 1, 1, 1);
NPC_SNAP_QUESTGIVER.AttackTime.set(2000);
NPC_SNAP_QUESTGIVER.MovementType.IDLE.set();
NPC_SNAP_QUESTGIVER.NPCFlags.set(["GOSSIP", "QUEST_GIVER"]);
// Неатакуемый мирный NPC.
NPC_SNAP_QUESTGIVER.UnitFlags.add(["IMMUNE_TO_PC", "IMMUNE_TO_NPC"]);
