// Названия характеристик на языках клиента — для текста, который уходит в игру.
//
// Описание камня («+10 к силе») и название случайного свойства («+10 к ловкости»)
// собирает генератор: человек их не пишет, он выбирает характеристику из списка.
// Раньше такой текст был русским всегда — словарь в кодогенераторе знал ровно
// один язык, и немецкий игрок читал в подсказке камня русские слова.
//
// Через t() это не решается: t() переводит на язык студии, а здесь нужен язык
// записи в игре — сразу все, какие знаем. Поэтому таблица, а не словарь перевода.
//
// Правило заполнения: язык добавляется, только если известен принятый в игре
// термин. Выдуманный перевод хуже пустой колонки — пустую клиент заменит
// английской, а выдуманную покажет как есть.

/**
 * Прибавка к характеристике в форме, в которой она читается в подсказке:
 * по-русски это дательный падеж («+10 к силе»), в остальных языках — название
 * характеристики как в самой игре («+10 Stärke»).
 *
 * de/fr/es заполнены только у основных характеристик: их названия в игре
 * однозначны. У рейтингов формулировки в клиенте 3.3.5a расходятся, и гадать
 * мы не будем — там остаются русский с английским.
 */
export const STAT_LABELS = {
    STRENGTH: { ru: "к силе", en: "Strength", de: "Stärke", fr: "Force", es: "Fuerza" },
    AGILITY: { ru: "к ловкости", en: "Agility", de: "Beweglichkeit", fr: "Agilité", es: "Agilidad" },
    STAMINA: { ru: "к выносливости", en: "Stamina", de: "Ausdauer", fr: "Endurance", es: "Aguante" },
    INTELLECT: { ru: "к интеллекту", en: "Intellect", de: "Intelligenz", fr: "Intelligence", es: "Intelecto" },
    SPIRIT: { ru: "к духу", en: "Spirit", de: "Willenskraft", fr: "Esprit", es: "Espíritu" },
    HEALTH: { ru: "к здоровью", en: "Health", de: "Gesundheit", fr: "Santé", es: "Salud" },
    MANA: { ru: "к мане", en: "Mana", de: "Mana", fr: "Mana", es: "Maná" },
    MELEE_HIT: { ru: "к меткости", en: "Hit Rating" },
    SPELL_HIT: { ru: "к меткости заклинаний", en: "Spell Hit Rating" },
    DODGE_RATING: { ru: "к уклонению", en: "Dodge Rating" },
    PARRY_RATING: { ru: "к парированию", en: "Parry Rating" },
    BLOCK_RATING: { ru: "к блокированию", en: "Block Rating" },
    DEFENSE_RATING: { ru: "к защите", en: "Defense Rating" },
    DEFENSE_SKILL_RATING: { ru: "к рейтингу защиты", en: "Defense Rating" },
    SPELL_POWER: { ru: "к силе заклинаний", en: "Spell Power" },
    SPELL_HEALING_DONE: { ru: "к силе лечения", en: "Healing Power" },
    ATTACK_POWER: { ru: "к силе атаки", en: "Attack Power" },
    RANGED_ATTACK_POWER: { ru: "к силе дальнего боя", en: "Ranged Attack Power" },
    CRIT_RATING: { ru: "к рейтингу критического удара", en: "Critical Strike Rating" },
    HIT_RATING: { ru: "к рейтингу меткости", en: "Hit Rating" },
    HASTE_RATING: { ru: "к рейтингу скорости", en: "Haste Rating" },
    EXPERTISE_RATING: { ru: "к рейтингу опыта боя", en: "Expertise Rating" },
    RESILIENCE_RATING: { ru: "к устойчивости", en: "Resilience Rating" },
    ARMOR_PENETRATION_RATING: { ru: "к пробиванию брони", en: "Armor Penetration Rating" },
    MANA_REGENERATION: { ru: "к восстановлению маны", en: "Mana Regeneration" },
};

/**
 * Текст прибавки по всем языкам, для которых известен термин: { ru: "+10 к силе", … }.
 *
 * Неизвестная характеристика (рецепт добавили, а строку сюда — нет) отдаёт
 * только английскую колонку с самим именем поля: «+10 CRIT_RATING» — не перевод,
 * но хотя бы не выдача английского имени за русский текст.
 */
export function statText(stat, amount) {
    const labels = STAT_LABELS[stat] ?? { en: String(stat ?? "") };
    const out = {};
    for (const [code, label] of Object.entries(labels)) out[code] = `+${amount} ${label}`;
    return out;
}
