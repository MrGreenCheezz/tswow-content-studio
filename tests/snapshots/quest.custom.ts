// ── Снимок ────────────────────────────────────────────────────────────────────
// Экспертный режим: цели заданы вручную
export const QUEST_SNAP_CUSTOM = std.Quests.create(MODULE, "snap-custom");

QUEST_SNAP_CUSTOM.Name.ruRU.set("Снимок");
QUEST_SNAP_CUSTOM.Name.enGB.set("Snapshot");

QUEST_SNAP_CUSTOM.QuestLevel.set(10);
QUEST_SNAP_CUSTOM.MinLevel.set(5);

// Награда
QUEST_SNAP_CUSTOM.Rewards.Money.set(1000);
