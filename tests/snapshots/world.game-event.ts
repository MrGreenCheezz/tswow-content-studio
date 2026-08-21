// ── Снимок ────────────────────────────────────────────────────────────────────
// Игровое событие по расписанию
export const WORLD_SNAP_GAME_EVENT = std.GameEvents.create(MODULE, "snap-game-event");
WORLD_SNAP_GAME_EVENT.row.description.set("Снимок"); // у события нет имени — только описание в базе
WORLD_SNAP_GAME_EVENT.Type.NORMAL.set();
// Ежегодно: месяц, день, час, минута начала
WORLD_SNAP_GAME_EVENT.Occurrence.setYearly(12, 20, 0, 0);
WORLD_SNAP_GAME_EVENT.Duration.set(336, "HOURS");
// Привязка: у существ и объектов есть поле «появляется только во время события», у заданий — «доступно только во время события» (выдача включается вместе с событием у NPC-стартера).
