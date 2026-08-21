// «Взять существующее как черновик» для разделов, до которых импорт не дошёл:
// профессии, достижения, мир и события, наборы классов.
//
// Правила те же, что в importer.mjs: читаем запись игры и раскладываем её по
// полям экспертного рецепта, а всё, чего в рецепте нет, честно перечисляем в
// note — чтобы человек видел, что именно потерялось при переносе, и не искал
// пропажу в игре.
//
// Источники разные: профессии, достижения и таланты живут в DBC датасета,
// игровые события и награды за достижения — в мировой базе. Офлайн-дамп TDB
// знает только шаблоны предметов, существ, объектов и заданий, поэтому для
// событий нужна запущенная консоль tswow, и об этом говорится прямым текстом.

import { openDbc, spellIconIndex } from "./dbc.mjs";
import { query } from "./sql.mjs";
import { CLASS_OPTIONS } from "../shared/recipes/classkit.mjs";
import { CRITERIA_TYPES } from "../shared/recipes/achievement.mjs";
import { PROFESSIONS, PROFESSION_TIERS } from "../shared/recipes/profession.mjs";

// ── Мелочи, общие для всех импортов ─────────────────────────────────────────

/** Номер строки DBC по значению колонки (обычно ID); -1, если не нашлось. */
function rowWhere(dbc, column, value) {
    for (let row = 0; row < dbc.rowCount; row++) if (dbc.number(row, column) === value) return row;
    return -1;
}

/** Имя файла иконки без пути — в таком виде его ждут поля рецептов (Icon.setPath). */
function iconFileName(iconId) {
    if (!iconId) return "";
    try {
        const path = spellIconIndex().get(iconId) ?? "";
        return path.slice(path.lastIndexOf("\\") + 1);
    } catch {
        // Без SpellIcon.dbc черновик всё равно полезен — просто без иконки.
        return "";
    }
}

/** Локализованная пара для полей типа loc: русское имя и английское, если оно есть в клиенте. */
function locPair(dbc, row, column) {
    return { ru: dbc.loc(row, column), en: dbc.loc(row, column, ["enGB"], { strict: true }) };
}

/** Строка мировой базы с понятной ошибкой вместо «база не отвечает». */
async function worldRows(sql, label) {
    try {
        return await query(sql, { columnNames: true });
    } catch (error) {
        throw new Error(`${label} читается только из живой мировой базы (офлайн-дамп TDB её не содержит): запустите консоль tswow. ${error.message}`);
    }
}

/** Строки запроса с именами колонок → массив объектов {колонка: значение|null}. */
function asObjects(rows) {
    if (rows.length < 2) return [];
    const header = rows[0];
    return rows.slice(1).map((row) => Object.fromEntries(header.map((column, index) => [column, row[index] === "NULL" ? null : row[index]])));
}

/** HEX(...) в запросе спасает русские названия от потери кодировки — как в sql.mjs. */
function decodeHex(hex) {
    return Buffer.from(hex ?? "", "hex").toString("utf8");
}

// ── Профессии ───────────────────────────────────────────────────────────────

/** Станки, которые перечислены в поле «focus» рецепта крафта (shared/recipes/profession.mjs). */
const KNOWN_SPELL_FOCUS = [0, 1, 3, 4, 16, 24];

/** Ступень, на которой рецепт выучится сам: по навыку, с которого он желтеет. */
function tierBySkill(skill) {
    const index = Math.min(PROFESSION_TIERS.length - 1, Math.max(0, Math.floor((Math.max(1, skill) - 1) / 75)));
    return PROFESSION_TIERS[index].value;
}

/** Заклинания-ступени профессии: эффект SKILL (118) на эту же линию навыка. */
function professionRankSpells(skillLineId) {
    const spell = openDbc("Spell");
    const spellRow = new Map();
    for (let row = 0; row < spell.rowCount; row++) spellRow.set(spell.number(row, "ID"), row);
    const sla = openDbc("SkillLineAbility");
    const ranks = new Set();
    for (let row = 0; row < sla.rowCount; row++) {
        if (sla.number(row, "SkillLine") !== skillLineId) continue;
        const source = spellRow.get(sla.number(row, "Spell"));
        if (source === undefined) continue;
        for (let effect = 0; effect < 3; effect++) {
            if (spell.number(source, "Effect", effect) !== 118) continue;
            if (spell.number(source, "EffectMiscValue", effect) !== skillLineId) continue;
            // Номер ступени лежит в базовом значении эффекта (как везде в DBC — на единицу меньше).
            ranks.add(spell.number(source, "EffectBasePoints", effect) + 1);
        }
    }
    return ranks;
}

/** Сколько у профессии рецептов, создающих предмет: по ним видно, есть ли окно крафта. */
function craftRecipeCount(skillLineId) {
    const spell = openDbc("Spell");
    const spellRow = new Map();
    for (let row = 0; row < spell.rowCount; row++) spellRow.set(spell.number(row, "ID"), row);
    const sla = openDbc("SkillLineAbility");
    let count = 0;
    for (let row = 0; row < sla.rowCount; row++) {
        if (sla.number(row, "SkillLine") !== skillLineId) continue;
        const source = spellRow.get(sla.number(row, "Spell"));
        if (source === undefined) continue;
        for (let effect = 0; effect < 3; effect++) {
            if (spell.number(source, "Effect", effect) === 24) {
                count++;
                break;
            }
        }
    }
    return count;
}

/**
 * Рецепт существующей профессии по заклинанию создания.
 * @param {number} spellId номер заклинания (SkillLineAbility.Spell)
 * @returns {Promise<object>} черновик рецепта «craft» раздела «Профессии»
 */
export async function importProfessionRecipe(spellId) {
    const id = Number(spellId) || 0;
    const spell = openDbc("Spell");
    const spellRow = rowWhere(spell, "ID", id);
    if (spellRow < 0) throw new Error(`Заклинание №${id} не найдено в датасете.`);

    // Одно заклинание может числиться в нескольких линиях навыка (класс + профессия):
    // берём профессию (категория 11 — основная, 9 — второстепенная), а не первое попавшееся.
    const skillLine = openDbc("SkillLine");
    const categoryOf = (line) => {
        const row = rowWhere(skillLine, "ID", line);
        return row < 0 ? 0 : skillLine.number(row, "CategoryID");
    };
    const sla = openDbc("SkillLineAbility");
    const links = [];
    for (let row = 0; row < sla.rowCount; row++) if (sla.number(row, "Spell") === id) links.push(row);
    if (links.length === 0) throw new Error(`Заклинание №${id} не привязано ни к одной линии навыка — рецептом профессии оно не является.`);
    const link = links.find((row) => [9, 11].includes(categoryOf(sla.number(row, "SkillLine")))) ?? links[0];
    const skillId = sla.number(link, "SkillLine");
    const skillRow = rowWhere(skillLine, "ID", skillId);
    const skillName = skillRow < 0 ? `навык ${skillId}` : skillLine.loc(skillRow, "DisplayName");

    // Что создаётся: эффект CREATE_ITEM. Без него в рецепт студии переносить нечего.
    let createEffect = -1;
    for (let effect = 0; effect < 3; effect++) if (spell.number(spellRow, "Effect", effect) === 24) createEffect = effect;
    if (createEffect < 0) {
        throw new Error(`Заклинание «${spell.loc(spellRow, "Name")}» (#${id}) ничего не создаёт (нет эффекта CREATE_ITEM) — рецептом крафта в студии оно быть не может.`);
    }

    const reagents = [];
    for (let index = 0; index < 8; index++) {
        const item = spell.number(spellRow, "Reagent", index);
        const count = spell.number(spellRow, "ReagentCount", index);
        if (item > 0) reagents.push({ item, count: Math.max(1, count) });
    }

    const castTimes = openDbc("SpellCastTimes");
    const castIndex = spell.number(spellRow, "CastingTimeIndex");
    const castRow = castIndex ? rowWhere(castTimes, "ID", castIndex) : -1;
    const castMs = castRow < 0 ? 0 : castTimes.number(castRow, "Base");

    const yellowRaw = sla.number(link, "TrivialSkillLineRankLow");
    const grayRaw = sla.number(link, "TrivialSkillLineRankHigh");
    const focus = spell.number(spellRow, "RequiresSpellFocus");
    const dieSides = spell.number(spellRow, "EffectDieSides", createEffect);
    // Сколько штук создаётся: сервер берёт EffectBasePoints и, только если задан
    // разброс (EffectDieSides), добавляет к нему от 1 до этого числа. Значит без
    // разброса количество равно самому базовому значению, а не «плюс один» — так
    // же это читает и сам tswow (ProfessionRecipe.OutputCount сдвигает значение
    // на единицу лишь при ненулевом EffectDieSides). У записей Blizzard разницы
    // нет (там при нулевом разбросе и база ноль, а ноль сервер выдаёт как одну
    // штуку), зато рецепты, собранные самой студией, читаются обратно верно.
    const basePoints = spell.number(spellRow, "EffectBasePoints", createEffect);
    const outputCount = Math.max(1, dieSides > 0 ? basePoints + 1 : basePoints);
    const known = PROFESSIONS.some((option) => option.value === skillId);

    const notes = [];
    if (links.length > 1) notes.push(`Заклинание числится в ${links.length} линиях навыка — взята «${skillName}» (#${skillId}).`);
    if (!known) notes.push(`Профессия #${skillId} не из стандартного списка — она подставлена в поле «своя профессия».`);
    if (![9, 11].includes(categoryOf(skillId))) {
        notes.push(`Внимание: «${skillName}» (#${skillId}) — не профессия, а обычная линия навыка (категория ${categoryOf(skillId)}); окна крафта у неё нет, и рецепт в игре может не появиться.`);
    }
    if (!yellowRaw || !grayRaw) notes.push("В игре у рецепта не задан порог пожелтения или посерения — оставлены значения рецепта по умолчанию.");
    if (dieSides > 1) notes.push(`В игре за раз создаётся от ${outputCount} до ${outputCount + dieSides - 1} штук; в рецепте студии количество одно — взят минимум.`);
    if (focus > 0) {
        const focusDbc = openDbc("SpellFocusObject");
        const focusRow = rowWhere(focusDbc, "ID", focus);
        const focusName = focusRow < 0 ? "" : focusDbc.loc(focusRow, "Name");
        // В поле рецепта станки выбираются из короткого списка; всё остальное
        // сохранится в черновике, но в выпадающем списке его не будет видно.
        const known = KNOWN_SPELL_FOCUS.includes(focus);
        notes.push(
            `Рабочее место — SpellFocus ${focus}${focusName ? ` («${focusName}»)` : ""}${known ? "." : ": в списке рецепта такого станка нет, значение сохранено, но в поле не выберется — проверьте его перед сохранением."}`,
        );
    }
    // AcquireMethod (std/Spell/SpellSkillLines.js): 0 — рецепт даёт учитель,
    // 1 — приходит сам вместе с навыком, 2 — выдаётся при создании персонажа.
    // Ступень, на которой он приходит, в игре не записана ни в одном из случаев.
    const acquire = sla.number(link, "AcquireMethod");
    notes.push(
        acquire === 0
            ? "Рецепт в игре даёт учитель (AcquireMethod 0), ступени автообучения у него нет — она выбрана по навыку, с которого рецепт желтеет."
            : `Рецепт в игре приходит сам, без учителя (AcquireMethod ${acquire}), но ступень при этом не записана — она выбрана по навыку, с которого рецепт желтеет.`,
    );
    if (sla.number(link, "MinSkillLineRank") > 1) notes.push(`Минимальный навык для изучения в игре — ${sla.number(link, "MinSkillLineRank")}; в рецепте студии такого поля нет.`);

    const name = spell.loc(spellRow, "Name");
    return {
        kind: "profession",
        recipe: "craft",
        name: { ru: name, en: spell.loc(spellRow, "Name", ["enGB"], { strict: true }) },
        description: locPair(spell, spellRow, "Description"),
        params: {
            profession: known ? skillId : 164,
            customProfession: known ? 0 : skillId,
            output: spell.number(spellRow, "EffectItemType", createEffect),
            outputCount,
            reagents,
            learnTier: tierBySkill(yellowRaw || 1),
            yellow: yellowRaw || 50,
            gray: grayRaw || 90,
            castTime: castMs / 1000,
            focus,
        },
        note: `Черновик по рецепту «${name}» (#${id}) из профессии «${skillName}» (#${skillId}). ${notes.join(" ")}`,
    };
}

/**
 * Профессия целиком (линия навыка) как заготовка новой профессии.
 * @param {number} skillLineId номер SkillLine
 * @returns {Promise<object>} черновик рецепта «new-profession»
 */
export async function importProfession(skillLineId) {
    const id = Number(skillLineId) || 0;
    const skillLine = openDbc("SkillLine");
    const row = rowWhere(skillLine, "ID", id);
    if (row < 0) throw new Error(`Линия навыка №${id} не найдена в датасете.`);

    const category = skillLine.number(row, "CategoryID");
    const ranks = professionRankSpells(id);
    const tiers = Math.min(6, Math.max(1, ranks.size));
    const recipes = craftRecipeCount(id);
    const iconId = skillLine.number(row, "SpellIconID");

    const notes = [];
    notes.push(category === 11 ? "Категория 11 — основная профессия." : category === 9 ? "Категория 9 — второстепенная профессия." : `Категория ${category} — это не профессия, а обычная линия навыка; ступени и окно крафта у неё могут выглядеть иначе.`);
    if (ranks.size === 0) notes.push("Заклинаний-ступеней у линии навыка нет — число ступеней оставлено по умолчанию (6).");
    notes.push(
        recipes > 0
            ? `Окно крафта включено: у профессии ${recipes} рецептов, создающих предметы.`
            : "Окно крафта выключено: рецептов, создающих предметы, у профессии нет (как у рыбалки или травничества).",
    );
    if (iconId) notes.push(`Иконка профессии в игре — ${iconFileName(iconId) || `#${iconId}`}; у рецепта новой профессии поля иконки нет.`);
    notes.push("Сами рецепты профессии не переносятся: каждый из них берётся за основу отдельно, рецептом «Рецепт для существующей профессии».");

    const name = skillLine.loc(row, "DisplayName");
    return {
        kind: "profession",
        recipe: "new-profession",
        name: { ru: name, en: skillLine.loc(row, "DisplayName", ["enGB"], { strict: true }) },
        description: locPair(skillLine, row, "Description"),
        params: {
            crafting: recipes > 0,
            tiers: ranks.size === 0 ? 6 : tiers,
        },
        note: `Черновик по профессии «${name}» (#${id}). ${notes.join(" ")}`,
    };
}

// ── Достижения ──────────────────────────────────────────────────────────────

/**
 * Как условие достижения лежит в Achievement_Criteria: номер типа из
 * std/Achievement/AchievementCriteria.js, а «что» и «сколько» — в Asset_Id и
 * Quantity. Раскладка у каждого типа своя: у «достичь уровня», например, номер
 * уровня лежит не в Asset_Id, а в Quantity.
 */
const CRITERIA_BY_DBC_TYPE = {
    0: { value: "kill", asset: "creature", quantity: "count" },
    5: { value: "level", quantity: "level" },
    7: { value: "skill", asset: "skill", quantity: "level" },
    8: { value: "achievement", asset: "achievement" },
    9: { value: "questCount", quantity: "count" },
    20: { value: "killedBy", asset: "creature" },
    27: { value: "quest", asset: "quest" },
    29: { value: "cast", asset: "spell", quantity: "count" },
    34: { value: "learn", asset: "spell" },
    36: { value: "own", asset: "item", quantity: "count" },
    41: { value: "use", asset: "item", quantity: "count" },
    42: { value: "loot", asset: "item", quantity: "count" },
    43: { value: "explore", asset: "overlay" },
    46: { value: "reputation", asset: "faction", quantity: "amount" },
    47: { value: "exalted", quantity: "count" },
    54: { value: "emote", asset: "emote", quantity: "count" },
    57: { value: "equip", asset: "item", quantity: "count" },
};

/** Флаги достижения (Achievement.dbc), которые нужны рецепту. */
const ACHIEVEMENT_HIDDEN = 2;
const ACHIEVEMENT_CRITERIA_COUNT = 32;

/**
 * Достижение с условиями и наградой.
 * @param {number} achievementId номер достижения (Achievement.dbc)
 * @returns {Promise<object>} черновик рецепта «achievement»
 */
export async function importAchievement(achievementId) {
    const id = Number(achievementId) || 0;
    const achievement = openDbc("Achievement");
    const row = rowWhere(achievement, "ID", id);
    if (row < 0) throw new Error(`Достижение №${id} не найдено в датасете.`);

    // Faction: -1 — обе стороны. Колонка читается как беззнаковая, поэтому «обе» приходят как 4294967295.
    const factionRaw = achievement.number(row, "Faction");
    const faction = factionRaw === 0 ? "Horde" : factionRaw === 1 ? "Alliance" : "Both";
    const flags = achievement.number(row, "Flags");

    const notes = [];
    const criteriaDbc = openDbc("Achievement_Criteria");
    const rows = [];
    for (let index = 0; index < criteriaDbc.rowCount; index++) {
        if (criteriaDbc.number(index, "Achievement_Id") === id) rows.push(index);
    }
    rows.sort((left, right) => criteriaDbc.number(left, "Ui_Order") - criteriaDbc.number(right, "Ui_Order") || left - right);

    const criteria = [];
    const skipped = [];
    for (const index of rows) {
        const type = criteriaDbc.number(index, "Type");
        const spec = CRITERIA_BY_DBC_TYPE[type];
        if (!spec || !CRITERIA_TYPES.some((entry) => entry.value === spec.value)) {
            skipped.push(type);
            continue;
        }
        const params = {};
        if (spec.asset) params[spec.asset] = criteriaDbc.number(index, "Asset_Id");
        if (spec.quantity) params[spec.quantity] = criteriaDbc.number(index, "Quantity");
        const description = criteriaDbc.loc(index, "Description");
        criteria.push(description ? { type: spec.value, params, description: { ru: description, en: "" } } : { type: spec.value, params });
    }
    if (skipped.length) {
        notes.push(`Условий, которых студия не умеет, пропущено ${skipped.length} (типы Achievement_Criteria: ${[...new Set(skipped)].join(", ")}) — их придётся собрать вручную.`);
    }
    if (criteria.length > 20) notes.push(`Условий в игре ${criteria.length}, рецепт берёт первые 20.`);
    if (criteria.some((entry) => entry.description)) notes.push("Подписи условий перенесены как есть: если поменяете тип условия, подпись останется старой.");

    // Награда лежит в мировой базе, а не в DBC: без запущенной консоли tswow её просто не будет.
    const reward = { title: 0, item: 0, sender: 0, subject: "", body: "" };
    try {
        const found = asObjects(await query(`SELECT ID, TitleA, TitleH, ItemID, Sender, MailTemplateID, HEX(Subject) AS SubjectHex, HEX(Body) AS BodyHex FROM achievement_reward WHERE ID = ${id}`, { columnNames: true }))[0];
        if (found) {
            const titleA = Number(found.TitleA) || 0;
            const titleH = Number(found.TitleH) || 0;
            reward.title = titleA || titleH;
            reward.item = Number(found.ItemID) || 0;
            reward.sender = Number(found.Sender) || 0;
            reward.subject = decodeHex(found.SubjectHex);
            reward.body = decodeHex(found.BodyHex);
            if (titleA && titleH && titleA !== titleH) {
                notes.push(`За достижение дают разные звания Альянсу (#${titleA}) и Орде (#${titleH}), а в рецепте звание одно — оставлено ${titleA}.`);
            }
            if (Number(found.MailTemplateID) > 0) notes.push(`Письмо в игре берётся из шаблона MailTemplate #${found.MailTemplateID} — в рецепте есть только собственные тема и текст.`);
        }
    } catch (error) {
        notes.push(`Награду прочитать не удалось (она лежит в мировой базе, а не в DBC): ${error.message}`);
    }

    const category = achievement.number(row, "Category");
    if (achievement.number(row, "Map") >= 0) notes.push(`Достижение привязано к карте ${achievement.number(row, "Map")}; в рецепте такого поля нет.`);
    if (achievement.number(row, "Previous") > 0) notes.push(`Это часть цепочки: предыдущее достижение — #${achievement.number(row, "Previous")}; связь в рецепте не хранится.`);
    if (achievement.loc(row, "Reward")) notes.push(`Подпись награды в окне достижений («${achievement.loc(row, "Reward")}») в рецепт не переносится.`);

    const title = achievement.loc(row, "Title");
    return {
        kind: "achievement",
        recipe: "achievement",
        name: { ru: title, en: achievement.loc(row, "Title", ["enGB"], { strict: true }) },
        description: locPair(achievement, row, "Description"),
        icon: iconFileName(achievement.number(row, "IconID")),
        params: {
            points: achievement.number(row, "Points"),
            faction,
            category,
            hidden: (flags & ACHIEVEMENT_HIDDEN) !== 0,
            criteria: criteria.slice(0, 20),
            requireAll: (flags & ACHIEVEMENT_CRITERIA_COUNT) === 0,
            rewardTitle: reward.title,
            rewardItem: reward.item,
            rewardMailSender: reward.sender,
            rewardMailSubject: { ru: reward.subject, en: "" },
            rewardMailBody: { ru: reward.body, en: "" },
        },
        note: `Черновик по достижению «${title}» (#${id}), категория ${category}.${notes.length ? ` ${notes.join(" ")}` : ""}`,
    };
}

// ── Мир и события ───────────────────────────────────────────────────────────

/** Период события в минутах → расписание рецепта. Остальное рецепт выразить не умеет. */
const SCHEDULE_BY_PERIOD = { 525600: "yearly", 10080: "weekly", 1440: "daily", 60: "hourly" };
const WEEKDAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];

/**
 * Игровое событие из таблицы game_event мировой базы.
 * @param {number} eventId номер события (game_event.eventEntry)
 * @returns {Promise<object>} черновик рецепта «game-event» раздела «Мир»
 */
export async function importGameEvent(eventId) {
    const id = Number(eventId) || 0;
    const rows = asObjects(
        await worldRows(
            `SELECT eventEntry, start_time, end_time, occurence, length, holiday, world_event, HEX(description) AS descriptionHex FROM game_event WHERE eventEntry = ${id}`,
            "Игровое событие",
        ),
    );
    const event = rows[0];
    if (!event) throw new Error(`Игровое событие №${id} не найдено в таблице game_event.`);

    const period = Number(event.occurence) || 0;
    const lengthMinutes = Number(event.length) || 0;
    const schedule = SCHEDULE_BY_PERIOD[period] ?? "once";
    const notes = [];

    // Дату разбираем сами: Date распарсил бы строку базы в местной зоне и мог бы
    // сдвинуть день, а нам нужны ровно те числа, что записаны в таблице.
    const parsed = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(event.start_time ?? ""));
    const start = parsed ? { year: Number(parsed[1]), month: Number(parsed[2]), day: Number(parsed[3]), hour: Number(parsed[4]), minute: Number(parsed[5]) } : null;
    if (!start) notes.push("В базе у события не заполнено время начала — дата и час оставлены как в заготовке рецепта.");

    if (!SCHEDULE_BY_PERIOD[period]) {
        notes.push(`Период события в игре — ${period} мин, и на расписания студии (год, неделя, сутки, час) он не ложится: выбрано «один раз», период потеряется.`);
    }
    if (schedule === "weekly" && start) {
        notes.push(`День недели взят из даты начала (${event.start_time}).`);
    }
    const durationHours = Math.max(1, Math.round(lengthMinutes / 60));
    if (lengthMinutes % 60 !== 0) notes.push(`Длительность в игре — ${lengthMinutes} мин; в рецепте она в часах, поэтому округлена до ${durationHours} ч.`);
    if (Number(event.holiday) > 0) notes.push(`Событие связано с праздником Holidays #${event.holiday} (календарь клиента); в рецепте такого поля нет.`);
    if (event.end_time) notes.push(`Дата, после которой событие больше не повторяется (${event.end_time}), в рецепт не переносится.`);
    notes.push("Что именно появляется во время события (существа, объекты, задания), в черновик не попадает: привязка задаётся у самих записей.");

    // У game_event нет ни имени, ни переводов — только служебное описание,
    // поэтому кладём его в оба языка: генератор печатает русское поле в description.
    const description = decodeHex(event.descriptionHex) || `Событие ${id}`;
    return {
        kind: "world",
        recipe: "game-event",
        name: { ru: description, en: description },
        params: {
            schedule,
            month: start ? start.month : 12,
            day: start ? start.day : 20,
            weekday: start ? WEEKDAYS[new Date(Date.UTC(start.year, start.month - 1, start.day)).getUTCDay()] : "SATURDAY",
            hour: start ? start.hour : 0,
            minute: start ? start.minute : 0,
            year: start ? start.year : 2026,
            durationHours,
            worldEvent: Number(event.world_event) === 1,
        },
        note: `Черновик по игровому событию «${description}» (#${id}). ${notes.join(" ")}`,
    };
}

// ── Наборы классов: дерево талантов ─────────────────────────────────────────

/**
 * Ветка талантов класса со всеми её талантами.
 * @param {number} talentTabId номер вкладки (TalentTab.dbc)
 * @returns {Promise<object>} черновик рецепта «talent-tree» раздела «Классы»
 */
export async function importTalentTree(talentTabId) {
    const id = Number(talentTabId) || 0;
    const tabDbc = openDbc("TalentTab");
    const tabRow = rowWhere(tabDbc, "ID", id);
    if (tabRow < 0) throw new Error(`Ветка талантов №${id} не найдена в датасете.`);

    const classMask = tabDbc.number(tabRow, "ClassMask");
    const classes = CLASS_OPTIONS.filter((option) => classMask & (1 << (option.value - 1)));
    const notes = [];
    if (classes.length === 0) {
        // Ветки питомцев (PetTalentMask) не привязаны к классу игрока — рецепт их не описывает.
        throw new Error(`Ветка талантов №${id} («${tabDbc.loc(tabRow, "Name")}») не принадлежит ни одному классу игрока (маска классов ${classMask}) — скорее всего, это ветка питомца, а рецепт студии их не строит.`);
    }
    if (classes.length > 1) notes.push(`Ветка общая для классов: ${classes.map((option) => option.label).join(", ")} — выбран ${classes[0].label}.`);

    // Раскладка талантов ветки: ряд, колонка, ранги и требование-предшественник.
    const talentDbc = openDbc("Talent");
    const spellDbc = openDbc("Spell");
    const spellRow = new Map();
    for (let row = 0; row < spellDbc.rowCount; row++) spellRow.set(spellDbc.number(row, "ID"), row);
    const position = new Map(); // номер таланта → его клетка, чтобы разложить требования
    const rows = [];
    for (let row = 0; row < talentDbc.rowCount; row++) {
        if (talentDbc.number(row, "TabID") !== id) continue;
        position.set(talentDbc.number(row, "ID"), { row: talentDbc.number(row, "TierID"), column: talentDbc.number(row, "ColumnIndex") });
        rows.push(row);
    }
    rows.sort((left, right) => talentDbc.number(left, "TierID") - talentDbc.number(right, "TierID") || talentDbc.number(left, "ColumnIndex") - talentDbc.number(right, "ColumnIndex"));

    let multiRank = 0;
    let lostPrereq = 0;
    const talents = [];
    for (const row of rows) {
        const spells = [];
        for (let rank = 0; rank < 9; rank++) {
            const spell = talentDbc.number(row, "SpellRank", rank);
            if (spell > 0) spells.push(spell);
        }
        if (spells.length === 0) continue;
        if (spells.length > 1) multiRank++;
        const prereq = talentDbc.number(row, "PrereqTalent", 0);
        const prereqAt = prereq ? position.get(prereq) : undefined;
        if (prereq && !prereqAt) lostPrereq++;
        talents.push({
            spell: spells[0],
            ranks: Math.min(5, spells.length),
            row: talentDbc.number(row, "TierID"),
            column: talentDbc.number(row, "ColumnIndex"),
            requiresRow: prereqAt ? prereqAt.row : -1,
            requiresColumn: prereqAt ? prereqAt.column : -1,
            // В DBC ранг требования хранится на единицу меньше (TalentRequirements.Rank).
            requiresRank: prereqAt ? talentDbc.number(row, "PrereqRank", 0) + 1 : 1,
        });
    }

    if (talents.length === 0) notes.push("В ветке нет талантов.");
    if (talents.length > 40) notes.push(`Талантов в ветке ${talents.length}, рецепт берёт первые 40 (больше клиент всё равно не показывает).`);
    if (multiRank > 0) {
        notes.push(`У ${multiRank} талантов каждый ранг в игре — своё заклинание; рецепт умеет только копировать первый ранг, так что усиление по рангам нужно дописать в разделе заклинаний.`);
    }
    // В Talent.dbc Blizzard встречаются ссылки на давно удалённые таланты
    // (у «Льда» и «Воздаяния» — по одной), поэтому «не нашли» здесь честнее,
    // чем догадка о том, где предшественник лежит.
    if (lostPrereq > 0) notes.push(`Требований-предшественников потеряно ${lostPrereq}: их талант-предшественник в этой ветке не найден.`);
    notes.push("Выбран режим «занять существующую ветку»: штатные таланты будут удалены, а на их места встанут эти — так ветка повторит игровую. Режим «добавить» здесь не подходит: все клетки уже заняты оригиналами.");
    const background = tabDbc.string(tabRow, "BackgroundFile");
    if (background) notes.push(`Фон вкладки в игре — ${background}; в рецепте поля фона нет.`);

    const name = tabDbc.loc(tabRow, "Name");
    return {
        kind: "classkit",
        recipe: "talent-tree",
        name: { ru: name, en: tabDbc.loc(tabRow, "Name", ["enGB"], { strict: true }) },
        params: {
            cls: classes[0].value,
            placement: "replace",
            tabIndex: Math.min(2, Math.max(0, tabDbc.number(tabRow, "OrderIndex"))),
            icon: iconFileName(tabDbc.number(tabRow, "SpellIconID")),
            talents: talents.slice(0, 40),
        },
        note: `Черновик по ветке талантов «${name}» (#${id}), класс ${classes[0].label}, талантов ${talents.length}. ${notes.join(" ")}`,
    };
}

// ── Диспетчер ───────────────────────────────────────────────────────────────

/**
 * Импорт записи игры в черновик для разделов, которых нет в importer.mjs.
 * @param {"profession"|"achievement"|"world"|"classkit"} kind раздел студии
 * @param {number} id номер записи в игре
 * @param {string} [recipe] какой рецепт раздела нужен (у профессий и мира их несколько)
 * @returns {Promise<object>} черновик записи
 */
export async function importExtraEntity(kind, id, recipe) {
    const number = Number(id) || 0;
    switch (kind) {
        case "profession":
            return recipe === "new-profession" ? await importProfession(number) : await importProfessionRecipe(number);
        case "achievement":
            return await importAchievement(number);
        case "world":
            if (recipe && recipe !== "game-event") {
                throw new Error(`В разделе «Мир» за основу берётся игровое событие; рецепт «${recipe}» из игры не читается.`);
            }
            return await importGameEvent(number);
        case "classkit":
            if (recipe && recipe !== "talent-tree") {
                throw new Error(`В разделе «Классы» за основу берётся ветка талантов; рецепт «${recipe}» из игры не читается.`);
            }
            return await importTalentTree(number);
        default:
            throw new Error(`Взять за основу здесь можно рецепт профессии, профессию, достижение, игровое событие или ветку талантов (${kind} — пока нет).`);
    }
}
