// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: враждебное существо
export const NPC_SNAP_ENEMY = std.CreatureTemplates.create(MODULE, "snap-enemy");

NPC_SNAP_ENEMY.Name.ruRU.set("Снимок");
NPC_SNAP_ENEMY.Name.enGB.set("Snapshot");

NPC_SNAP_ENEMY.Level.set(10, 10);
NPC_SNAP_ENEMY.FactionTemplate.set(14);
NPC_SNAP_ENEMY.Type.HUMANOID.set();
NPC_SNAP_ENEMY.Rank.NORMAL.set();
// Множители к базовым характеристикам существа его уровня.
NPC_SNAP_ENEMY.Stats.set(1, 1, 1, 1, 1);
NPC_SNAP_ENEMY.AttackTime.set(2000);
NPC_SNAP_ENEMY.MovementType.RANDOM_MOVEMENT.set();
