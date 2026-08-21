// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: доставить весть
export const QUEST_SNAP_TALK = std.Quests.create(MODULE, "snap-talk");

QUEST_SNAP_TALK.Name.ruRU.set("Снимок");
QUEST_SNAP_TALK.Name.enGB.set("Snapshot");

QUEST_SNAP_TALK.QuestLevel.set(10);
QUEST_SNAP_TALK.MinLevel.set(5);

// Награда
QUEST_SNAP_TALK.Rewards.Money.set(1000);
