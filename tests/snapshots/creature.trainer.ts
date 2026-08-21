// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: тренер
export const NPC_SNAP_TRAINER = std.CreatureTemplates.create(MODULE, "snap-trainer");

NPC_SNAP_TRAINER.Name.ruRU.set("Снимок");
NPC_SNAP_TRAINER.Name.enGB.set("Snapshot");

NPC_SNAP_TRAINER.Level.set(40, 40);
NPC_SNAP_TRAINER.FactionTemplate.set(35);
NPC_SNAP_TRAINER.Type.HUMANOID.set();
NPC_SNAP_TRAINER.Rank.NORMAL.set();
// Множители к базовым характеристикам существа его уровня.
NPC_SNAP_TRAINER.Stats.set(1, 1, 1, 1, 1);
NPC_SNAP_TRAINER.AttackTime.set(2000);
NPC_SNAP_TRAINER.MovementType.IDLE.set();
NPC_SNAP_TRAINER.NPCFlags.set(["GOSSIP", "TRAINER"]);
// Неатакуемый мирный NPC.
NPC_SNAP_TRAINER.UnitFlags.add(["IMMUNE_TO_PC", "IMMUNE_TO_NPC"]);

// Обучение: собственный список тренера
NPC_SNAP_TRAINER.Trainer.modRefCopy((trainer) => {
    trainer.Greeting.set({ ruRU: "Чему тебя научить?", enGB: "What can I teach you?" });
});
