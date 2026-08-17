// Поведение существ без кода: правила «когда → что сделать → на кого».
//
// Каждое правило превращается в SmartScript (штатный AI TrinityCore, задаётся
// данными, а не скриптом). Набор событий и действий здесь намеренно небольшой и
// понятный; полный SmartScript остаётся доступен в коде.

export const BEHAVIOR_EVENTS = [
    { value: "aggro", label: "При вступлении в бой", params: [] },
    {
        value: "timerCombat",
        label: "Каждые N секунд в бою",
        params: [
            { name: "first", label: "Первый раз через, с", default: 5 },
            { name: "repeat", label: "Повторять каждые, с", default: 10 },
        ],
    },
    {
        value: "timerOoc",
        label: "Каждые N секунд вне боя",
        params: [
            { name: "first", label: "Первый раз через, с", default: 10 },
            { name: "repeat", label: "Повторять каждые, с", default: 30 },
        ],
    },
    {
        value: "healthPct",
        label: "Когда здоровье падает до %",
        params: [
            { name: "hp", label: "Здоровье, %", default: 30 },
            { name: "repeat", label: "Повторять каждые, с (0 — один раз)", default: 0 },
        ],
    },
    { value: "kill", label: "После убийства игрока", params: [] },
    { value: "death", label: "При смерти", params: [] },
    { value: "evade", label: "При выходе из боя (сброс)", params: [] },
    { value: "respawn", label: "При появлении", params: [] },
    {
        value: "friendlyHealth",
        label: "Когда союзник рядом ранен",
        params: [
            { name: "hp", label: "Здоровье союзника ниже, %", default: 40 },
            { name: "radius", label: "Радиус поиска, м", default: 30 },
            { name: "repeat", label: "Повторять каждые, с", default: 8 },
        ],
    },
    { value: "spellHit", label: "При попадании заклинанием по нему", params: [{ name: "spell", label: "Каким заклинанием (0 — любым)", default: 0, kind: "spell" }] },
];

export const BEHAVIOR_ACTIONS = [
    {
        value: "cast",
        label: "Применить заклинание",
        params: [{ name: "spell", label: "Заклинание", kind: "spell", required: true }],
        needsTarget: true,
    },
    {
        value: "say",
        label: "Сказать фразу",
        params: [
            { name: "text", label: "Текст", kind: "loc" },
            { name: "yell", label: "Кричать (иначе — говорить)", kind: "bool", default: false },
        ],
        needsTarget: false,
    },
    {
        value: "summon",
        label: "Призвать существо",
        params: [
            { name: "creature", label: "Кого", kind: "creature", required: true },
            { name: "count", label: "Сколько", default: 1 },
            { name: "duration", label: "На сколько секунд (0 — пока не убьют)", default: 0 },
        ],
        needsTarget: false,
    },
    { value: "flee", label: "Убежать за подмогой", params: [], needsTarget: false },
    { value: "callHelp", label: "Позвать на помощь союзников рядом", params: [{ name: "radius", label: "Радиус, м", default: 20 }], needsTarget: false },
    { value: "emote", label: "Показать эмоцию", params: [{ name: "emote", label: "Номер эмоции (Emotes.dbc)", default: 1 }], needsTarget: false },
    { value: "aura", label: "Наложить ауру на себя", params: [{ name: "spell", label: "Заклинание ауры", kind: "spell", required: true }], needsTarget: false },
    { value: "die", label: "Умереть", params: [], needsTarget: false },
    { value: "evade", label: "Выйти из боя", params: [], needsTarget: false },
    { value: "threatAll", label: "Изменить угрозу всем", params: [{ name: "percent", label: "На %, отрицательное — снизить", default: -50 }], needsTarget: false },
    { value: "combatZone", label: "Поднять в бой всех вокруг", params: [], needsTarget: false },
    { value: "faction", label: "Сменить фракцию", params: [{ name: "faction", label: "Номер фракции", default: 35 }], needsTarget: false },
    { value: "morph", label: "Изменить внешность", params: [{ name: "creature", label: "Взять внешность существа", kind: "creature" }], needsTarget: false },
];

export const BEHAVIOR_TARGETS = [
    { value: "self", label: "На себя" },
    { value: "victim", label: "На текущую цель" },
    { value: "randomEnemy", label: "На случайного врага" },
    { value: "randomEnemyNotTop", label: "На случайного врага, кроме главной цели" },
    { value: "invoker", label: "На того, кто вызвал событие" },
    { value: "closestPlayer", label: "На ближайшего игрока (до 30 м)" },
    { value: "closestFriendly", label: "На ближайшего союзника (до 30 м)" },
];

export function eventOf(value) {
    return BEHAVIOR_EVENTS.find((entry) => entry.value === value);
}
export function actionOf(value) {
    return BEHAVIOR_ACTIONS.find((entry) => entry.value === value);
}
export function targetOf(value) {
    return BEHAVIOR_TARGETS.find((entry) => entry.value === value);
}
