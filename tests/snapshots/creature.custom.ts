// ── Снимок ────────────────────────────────────────────────────────────────────
// Экспертный режим: свойства заданы вручную
export const NPC_SNAP_CUSTOM = std.CreatureTemplates.create(MODULE, "snap-custom");

NPC_SNAP_CUSTOM.Name.ruRU.set("Снимок");
NPC_SNAP_CUSTOM.Name.enGB.set("Snapshot");

NPC_SNAP_CUSTOM.Level.set(10, 10);
NPC_SNAP_CUSTOM.FactionTemplate.set(14);
NPC_SNAP_CUSTOM.Type.HUMANOID.set();
NPC_SNAP_CUSTOM.Rank.NORMAL.set();
NPC_SNAP_CUSTOM.UnitClass.WARRIOR.set();
// Множители к базовым характеристикам существа его уровня.
NPC_SNAP_CUSTOM.Stats.set(1, 1, 1, 1, 1);
NPC_SNAP_CUSTOM.AttackTime.set(2000);
NPC_SNAP_CUSTOM.MovementType.IDLE.set();
