// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: задание на сбор предметов
// Не заполнено обязательное поле «Какой предмет» — без него запись создастся, но работать не будет.
export const QUEST_SNAP_COLLECT = std.Quests.create(MODULE, "snap-collect");

QUEST_SNAP_COLLECT.Name.ruRU.set("Снимок");
QUEST_SNAP_COLLECT.Name.enGB.set("Snapshot");

QUEST_SNAP_COLLECT.QuestLevel.set(10);
QUEST_SNAP_COLLECT.MinLevel.set(5);

// Награда
QUEST_SNAP_COLLECT.Rewards.Money.set(1000);
