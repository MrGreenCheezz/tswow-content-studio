// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: задание на убийство
// Не заполнено обязательное поле «Кого убивать» — без него запись создастся, но работать не будет.
export const QUEST_SNAP_KILL = std.Quests.create(MODULE, "snap-kill");

QUEST_SNAP_KILL.Name.ruRU.set("Снимок");
QUEST_SNAP_KILL.Name.enGB.set("Snapshot");

QUEST_SNAP_KILL.QuestLevel.set(10);
QUEST_SNAP_KILL.MinLevel.set(5);

// Награда
QUEST_SNAP_KILL.Rewards.Money.set(1000);
