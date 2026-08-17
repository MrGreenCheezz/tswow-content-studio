// Стартовые наборы: несколько связанных записей одним кликом.
//
// Набор — это обычные сущности студии с готовыми именами и настройками.
// Внутри набора записи ссылаются друг на друга через {ref: "ключ"}: сервер
// подставит реальные номера после создания (например, задание получает
// existing creature-id того NPC, который создан в этом же наборе).
//
// ВНИМАНИЕ: перекрёстные ссылки на записи одного набора невозможны до
// сборки (номера выдаёт tswow при build), поэтому набор ссылается только на
// то, что уже есть в игре (модели, предметы), а «свои» связи оформляет через
// имена констант в коде — их проставляет генератор.

export const KITS = [
    {
        id: "village",
        label: "Деревня",
        emoji: "🏘️",
        hint: "Старейшина с диалогом и заданием, торговец, тренер, сундук и патрульный стражник.",
        entities: [
            {
                kind: "creature", id: "{p}-elder", recipe: "talker", name: { ru: "Старейшина деревни" }, subname: { ru: "Хранитель очага" }, model: 2140,
                params: {
                    gossipText: { ru: "Приветствую, путник. У нас тихо, пока волки не подходят к домам." },
                    options: [
                        { text: { ru: "Расскажи о деревне" }, action: "submenu", reply: { ru: "Мы живём здесь третье поколение. Всё, что нужно, — у торговца и наставника." } },
                        { text: { ru: "Прощай" }, action: "close" },
                    ],
                    levelMin: 30, levelMax: 30, faction: 35, type: "HUMANOID", rank: "NORMAL", movement: "IDLE",
                },
            },
            {
                kind: "creature", id: "{p}-merchant", recipe: "vendor", name: { ru: "Торговец" }, subname: { ru: "Товары и припасы" }, model: 1489,
                params: { goods: [{ item: 159, maxCount: 0 }, { item: 4540, maxCount: 0 }, { item: 2589, maxCount: 0 }], repairs: true, innkeeper: false, levelMin: 30, levelMax: 30, faction: 35, movement: "IDLE" },
            },
            {
                kind: "creature", id: "{p}-mentor", recipe: "trainer", name: { ru: "Наставник" }, subname: { ru: "Учитель" }, model: 3230,
                params: { greeting: { ru: "Хочешь научиться чему-то новому?" }, teaches: [{ spell: 133, cost: 100, level: 1 }, { spell: 2050, cost: 100, level: 1 }], levelMin: 40, levelMax: 40, faction: 35, movement: "IDLE" },
            },
            {
                kind: "creature", id: "{p}-guard", recipe: "enemy", name: { ru: "Стражник деревни" }, model: 1968,
                params: {
                    levelMin: 25, levelMax: 26, faction: 35, type: "HUMANOID", rank: "ELITE", healthMod: 2, damageMod: 1.2, movement: "IDLE",
                    behaviors: [{ event: "aggro", action: "say", params: { text: { ru: "Не смей трогать деревню!" } } }],
                },
            },
            {
                kind: "creature", id: "{p}-wolf", recipe: "enemy", name: { ru: "Голодный волк" }, model: 895,
                params: {
                    levelMin: 8, levelMax: 10, faction: 14, type: "BEAST", rank: "NORMAL", movement: "RANDOM_MOVEMENT",
                    loot: [{ item: 769, chance: 60, min: 1, max: 2 }],
                    behaviors: [{ event: "healthPct", params: { hp: 20, repeat: 0 }, action: "flee", params: { hp: 20 } }],
                },
            },
            {
                kind: "quest", id: "{p}-wolves", recipe: "kill", name: { ru: "Волки у околицы" },
                description: { ru: "Голодные волки подходят всё ближе. Разберись с ними — деревня в долгу не останется." },
                objectiveText: { ru: "Убейте 8 голодных волков" }, completeText: { ru: "Теперь можно спать спокойно. Спасибо тебе." },
                params: { count: 8, questLevel: 10, minLevel: 6, money: 1500, rewardItems: [{ item: 4540, count: 5 }], choiceItems: [], repeatable: false },
                kit: { links: { "params.target": { local: "creature", id: "{p}-wolf" }, "params.starter": { local: "creature", id: "{p}-elder" } } },
            },
            {
                kind: "gameobject", id: "{p}-chest", recipe: "chest", name: { ru: "Сундук старейшины" }, display: 259,
                params: { loot: [{ item: 2589, chance: 100, min: 1, max: 3 }, { item: 4540, chance: 50, min: 1, max: 1 }], restockSeconds: 600, consumable: false, level: 10, size: 1 },
            },
        ],
    },
    {
        id: "caster",
        label: "Класс-заклинатель",
        emoji: "🔮",
        hint: "Пять заклинаний мага-стихийника с рангами и автоизучением: урон, площадь, DoT, щит, ускорение.",
        entities: [
            { kind: "spell", id: "{p}-bolt", recipe: "damage", name: { ru: "Стихийный удар" }, icon: "Spell_Fire_FlameBolt", parent: 133, params: { school: "FIRE", damage: 40, castTime: 2, cooldown: 0, mana: 30, rangeMax: 30, level: 1 }, learn: { classes: ["MAGE"], level: 1, skillLine: 8, trainer: 0 }, ranks: [{ level: 1, scale: 100 }, { level: 10, scale: 200 }, { level: 20, scale: 350 }, { level: 30, scale: 550 }] },
            { kind: "spell", id: "{p}-nova", recipe: "aoe-damage", name: { ru: "Стихийная волна" }, icon: "Spell_Frost_FrostNova", parent: 122, params: { school: "FROST", damage: 30, shape: "self", radius: 10, maxTargets: 0, castTime: 0, cooldown: 25, mana: 60, rangeMax: 0, level: 8 }, learn: { classes: ["MAGE"], level: 8, skillLine: 6, trainer: 0 } },
            { kind: "spell", id: "{p}-rot", recipe: "dot", name: { ru: "Тлеющая порча" }, icon: "Spell_Fire_Immolation", parent: 348, params: { school: "FIRE", tick: 12, period: 3, duration: 15, castTime: 0, cooldown: 0, mana: 40, rangeMax: 30, level: 4 }, learn: { classes: ["MAGE"], level: 4, skillLine: 8, trainer: 0 } },
            { kind: "spell", id: "{p}-ward", recipe: "shield", name: { ru: "Стихийный барьер" }, icon: "Spell_Fire_FireArmor", parent: 543, params: { amount: 200, duration: 30, allSchools: true, self: true, castTime: 0, cooldown: 30, mana: 50, rangeMax: 0, level: 6 }, learn: { classes: ["MAGE"], level: 6, skillLine: 8, trainer: 0 } },
            { kind: "spell", id: "{p}-haste", recipe: "haste", name: { ru: "Порыв стихий" }, icon: "Spell_Nature_Bloodlust", parent: 2825, params: { percent: 20, melee: false, casting: true, duration: 20, party: false, castTime: 0, cooldown: 180, mana: 80, rangeMax: 0, level: 12 }, learn: { classes: ["MAGE"], level: 12, skillLine: 237, trainer: 0 } },
        ],
    },
    {
        id: "profession",
        label: "Профессия с рецептами",
        emoji: "⚒️",
        hint: "Новая профессия и три рецепта разной сложности к ней.",
        entities: [
            { kind: "profession", id: "{p}-craft", recipe: "new-profession", name: { ru: "Рунное дело", en: "Runecraft" }, description: { ru: "Искусство наносить руны на предметы." }, params: { crafting: true, tiers: 6 } },
            { kind: "profession", id: "{p}-recipe-1", recipe: "craft", name: { ru: "Простая руна" }, params: { profession: 164, customProfession: 0, output: 2589, outputCount: 1, reagents: [{ item: 2770, count: 2 }], learnTier: "Apprentice", yellow: 30, gray: 60, castTime: 3, focus: 0 }, kit: { links: { "params.customProfession": { local: "profession", id: "{p}-craft" } } } },
            { kind: "profession", id: "{p}-recipe-2", recipe: "craft", name: { ru: "Руна силы" }, params: { profession: 164, customProfession: 0, output: 2589, outputCount: 1, reagents: [{ item: 2771, count: 3 }, { item: 2589, count: 1 }], learnTier: "Journeyman", yellow: 110, gray: 150, castTime: 4, focus: 0 }, kit: { links: { "params.customProfession": { local: "profession", id: "{p}-craft" } } } },
            { kind: "profession", id: "{p}-recipe-3", recipe: "craft", name: { ru: "Руна мастера" }, params: { profession: 164, customProfession: 0, output: 2589, outputCount: 1, reagents: [{ item: 3575, count: 4 }, { item: 2589, count: 2 }], learnTier: "Expert", yellow: 200, gray: 240, castTime: 5, focus: 0 }, kit: { links: { "params.customProfession": { local: "profession", id: "{p}-craft" } } } },
        ],
    },
    {
        id: "boss",
        label: "Босс с механиками",
        emoji: "💀",
        hint: "Элитный противник с фазами боя, репликами, призывом подмоги, добычей и достижением за убийство.",
        entities: [
            {
                kind: "creature", id: "{p}-boss", recipe: "enemy", name: { ru: "Владыка пепла" }, subname: { ru: "Повелитель углей" }, model: 6109,
                params: {
                    levelMin: 30, levelMax: 30, faction: 14, type: "ELEMENTAL", rank: "BOSS", healthMod: 12, damageMod: 2.5, armorMod: 1.5, scale: 1.6, attackSpeed: 2, movement: "IDLE",
                    goldMin: 5000, goldMax: 12000,
                    loot: [{ item: 2589, chance: 100, min: 5, max: 10 }],
                    behaviors: [
                        { event: "aggro", action: "say", params: { text: { ru: "Пепел поглотит вас!" } } },
                        { event: "timerCombat", params: { first: 6, repeat: 12 }, action: "cast", target: "randomEnemy", params: { first: 6, repeat: 12, spell: 133 } },
                        { event: "healthPct", params: { hp: 60, repeat: 0 }, action: "say", params: { hp: 60, text: { ru: "Восстаньте, угли!" } } },
                        { event: "healthPct", params: { hp: 60, repeat: 0 }, action: "summon", params: { hp: 60, creature: 5761, count: 2, duration: 0 } },
                        { event: "healthPct", params: { hp: 25, repeat: 0 }, action: "cast", target: "self", params: { hp: 25, spell: 2825 } },
                        { event: "kill", action: "say", params: { text: { ru: "Ещё один обратился в пепел." } } },
                        { event: "death", action: "say", params: { text: { ru: "Огонь... гаснет..." } } },
                    ],
                },
            },
            {
                kind: "achievement", id: "{p}-slayer", name: { ru: "Погаситель пепла" }, description: { ru: "Одолеть Владыку пепла." }, icon: "Spell_Fire_Fire",
                params: { points: 10, faction: "Both", category: 92, hidden: false, criteria: [{ type: "kill", params: { creature: 0, count: 1 } }], requireAll: true, rewardTitle: 0, rewardItem: 0, rewardMailSender: 0 },
                kit: { links: { "params.criteria.0.params.creature": { local: "creature", id: "{p}-boss" } } },
            },
        ],
    },
];

export function kitById(id) {
    return KITS.find((kit) => kit.id === id);
}
