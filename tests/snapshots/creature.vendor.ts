// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: торговец
export const NPC_SNAP_VENDOR = std.CreatureTemplates.create(MODULE, "snap-vendor");

NPC_SNAP_VENDOR.Name.ruRU.set("Снимок");
NPC_SNAP_VENDOR.Name.enGB.set("Snapshot");

NPC_SNAP_VENDOR.Level.set(30, 30);
NPC_SNAP_VENDOR.FactionTemplate.set(35);
NPC_SNAP_VENDOR.Type.HUMANOID.set();
NPC_SNAP_VENDOR.Rank.NORMAL.set();
// Множители к базовым характеристикам существа его уровня.
NPC_SNAP_VENDOR.Stats.set(1, 1, 1, 1, 1);
NPC_SNAP_VENDOR.AttackTime.set(2000);
NPC_SNAP_VENDOR.MovementType.IDLE.set();
NPC_SNAP_VENDOR.NPCFlags.set(["GOSSIP", "VENDOR"]);
// Неатакуемый мирный NPC.
NPC_SNAP_VENDOR.UnitFlags.add(["IMMUNE_TO_PC", "IMMUNE_TO_NPC"]);
