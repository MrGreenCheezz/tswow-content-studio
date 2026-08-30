// Обращения к локальному серверу студии.

async function request(method, path, body) {
    const response = await fetch(path, {
        method,
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let payload;
    try {
        payload = text ? JSON.parse(text) : {};
    } catch {
        throw new Error(`Сервер вернул неожиданный ответ: ${text.slice(0, 200)}`);
    }
    if (!response.ok) {
        // Часть ошибок несут данные, без которых сообщение бесполезно: 409 на
        // удалении отдаёт список зависимых записей. Пробрасываем их вместе с текстом.
        const error = new Error(payload.error ?? `Ошибка запроса (${response.status})`);
        error.status = response.status;
        error.payload = payload;
        throw error;
    }
    return payload;
}

export const api = {
    state: () => request("GET", "/api/state"),
    saveConfig: (patch) => request("POST", "/api/config", patch),
    catalog: () => request("GET", "/api/catalog"),
    registries: () => request("GET", "/api/registries"),
    // recipe — вариант рецепта раздела (у профессии их два: рецепт крафта и профессия целиком)
    importEntity: (kind, id, recipe = "") =>
        request("GET", `/api/import/${encodeURIComponent(kind)}/${Number(id)}${recipe ? `?recipe=${encodeURIComponent(recipe)}` : ""}`),
    importList: (kind) => request("GET", `/api/import-list/${encodeURIComponent(kind)}`),
    kits: () => request("GET", "/api/kits"),
    exportModule: (module) => request("GET", `/api/modules/${encodeURIComponent(module)}/export`),
    importModule: (module, payload, overwrite) => request("POST", `/api/modules/${encodeURIComponent(module)}/import`, { payload, overwrite }),
    copyEntity: (module, kind, id, target, newId, { overwrite = false, mode = "entity" } = {}) =>
        request("POST", `/api/modules/${encodeURIComponent(module)}/entities/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/copy`, {
            target,
            newId,
            mode,
            ...(overwrite === true ? { overwrite: true } : {}),
        }),
    history: (module, kind, id) => request("GET", `/api/modules/${encodeURIComponent(module)}/entities/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/history`),
    historyVersion: (module, kind, id, stamp) => request("GET", `/api/modules/${encodeURIComponent(module)}/entities/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/history/${encodeURIComponent(stamp)}`),
    nextSteps: (module) => request("GET", `/api/modules/${encodeURIComponent(module)}/next-steps`),
    applyKit: (module, kit, prefix) => request("POST", `/api/modules/${encodeURIComponent(module)}/kits/${kit}`, { prefix }),
    // offset — подгрузка следующей порции: в ответе есть total, чтобы показать «показано N из M»
    searchSpells: (query, limit = 40, offset = 0) => request("GET", `/api/search/spells?q=${encodeURIComponent(query)}&limit=${limit}&offset=${offset}`),
    uiStatus: () => request("GET", "/api/ui/status"),
    frameXmlStatus: () => request("GET", "/api/framexml/status"),
    frameXmlExtract: (clientPath = "") => request("POST", "/api/framexml/extract", { clientPath }),
    frameXmlTemplates: (query = "", type = "", limit = 100) => request("GET", `/api/framexml/templates?q=${encodeURIComponent(query)}&type=${encodeURIComponent(type)}&limit=${limit}`),
    frameXmlTemplate: (name) => request("GET", `/api/framexml/template/${encodeURIComponent(name)}`),
    frameXmlEvents: () => request("GET", "/api/framexml/events"),
    frameXmlFrames: () => request("GET", "/api/framexml/frames"),
    frameXmlTree: (name) => request("GET", `/api/framexml/tree/${encodeURIComponent(name)}`),
    frameXmlTrees: (names) => request("GET", `/api/framexml/trees?names=${encodeURIComponent((Array.isArray(names) ? names : [names]).join(","))}`),
    frameXmlStrings: (keys) => request("GET", `/api/framexml/strings?keys=${encodeURIComponent((Array.isArray(keys) ? keys : [keys]).join(","))}`),
    uiExtract: (clientPath = "") => request("POST", "/api/ui/extract", { clientPath }),
    uiTextures: (query = "", folder = "", limit = 200) => request("GET", `/api/ui/textures?q=${encodeURIComponent(query)}&folder=${encodeURIComponent(folder)}&limit=${limit}`),
    buildAddon: (module) => request("POST", `/api/modules/${encodeURIComponent(module)}/addon/build`),
    // Свои картинки модуля: PNG уходит на сервер строкой data:, обратно — игровой путь
    moduleTextures: (module) => request("GET", `/api/modules/${encodeURIComponent(module)}/textures`),
    addModuleTexture: (module, name, dataUrl) => request("POST", `/api/modules/${encodeURIComponent(module)}/textures`, { name, dataUrl }),
    removeModuleTexture: (module, name) => request("DELETE", `/api/modules/${encodeURIComponent(module)}/textures/${encodeURIComponent(name)}`),
    validateAddon: (module) => request("POST", `/api/modules/${encodeURIComponent(module)}/addon/validate`),
    spellInfo: (id) => request("GET", `/api/spell-info/${Number(id) || 0}`),
    searchIcons: (query, limit = 150, offset = 0) => request("GET", `/api/search/icons?q=${encodeURIComponent(query)}&limit=${limit}&offset=${offset}`),
    talentTabs: (cls) => request("GET", `/api/talent-tabs/${Number(cls) || 0}`),
    modelInfo: (kind, displayId) => request("GET", `/api/model/${encodeURIComponent(kind)}/${Number(displayId) || 0}`),
    // Первый запуск: что распаковано, что осталось, и запуск распаковки заново.
    firstRun: () => request("GET", "/api/firstrun"),
    startFirstRun: (force = false) => request("POST", "/api/firstrun", { force }),
    // fromEntry: номер записи мира вместо внешнего вида — модель возьмётся от неё.
    modelMesh: (kind, id, { fromEntry = false } = {}) =>
        request("GET", `/api/model-mesh/${encodeURIComponent(kind)}/${Number(id) || 0}${fromEntry ? "?from=entry" : ""}`),
    searchItems: (query, limit = 40) => request("GET", `/api/search/items?q=${encodeURIComponent(query)}&limit=${limit}`),
    searchCreatures: (query, limit = 40) => request("GET", `/api/search/creatures?q=${encodeURIComponent(query)}&limit=${limit}`),
    searchQuests: (query, limit = 40) => request("GET", `/api/search/quests?q=${encodeURIComponent(query)}&limit=${limit}`),
    searchAreas: (query, limit = 40, offset = 0) => request("GET", `/api/search/areas?q=${encodeURIComponent(query)}&limit=${limit}&offset=${offset}`),
    searchGameObjects: (query, limit = 40) => request("GET", `/api/search/gameobjects?q=${encodeURIComponent(query)}&limit=${limit}`),
    modules: () => request("GET", "/api/modules"),
    createModule: (name, description) => request("POST", "/api/modules", { name, description }),
    adoptModule: (name) => request("POST", `/api/modules/${encodeURIComponent(name)}/adopt`),
    entities: (module) => request("GET", `/api/modules/${encodeURIComponent(module)}/entities`),
    saveEntity: (module, entity) => request("PUT", `/api/modules/${encodeURIComponent(module)}/entities`, { entity }),
    dependents: (module, kind, id) =>
        request("GET", `/api/modules/${encodeURIComponent(module)}/entities/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/dependents`),
    whereUsed: (module, kind, id) =>
        request("GET", `/api/modules/${encodeURIComponent(module)}/entities/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/where-used`),
    previewEntityRename: (module, kind, id, { newId, entity }) =>
        request("POST", `/api/modules/${encodeURIComponent(module)}/entities/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/rename/preview`, { newId, entity }),
    renameEntity: (module, kind, id, { newId, token, entity }) =>
        request("POST", `/api/modules/${encodeURIComponent(module)}/entities/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/rename`, { newId, token, entity }),
    // force — удалять вместе с обнулением ссылок в зависимых записях
    deleteEntity: (module, kind, id, { force = false } = {}) =>
        request("DELETE", `/api/modules/${encodeURIComponent(module)}/entities/${encodeURIComponent(kind)}/${encodeURIComponent(id)}${force ? "?force=1" : ""}`),
    preview: (module, entity) => request("POST", `/api/modules/${encodeURIComponent(module)}/preview`, { entity }),
    generate: (module) => request("POST", `/api/modules/${encodeURIComponent(module)}/generate`),
    validate: (module) => request("POST", `/api/modules/${encodeURIComponent(module)}/validate`),
    // Что студия делает прямо сейчас: распаковка карт, разбор моделей, индекс дампа.
    jobs: () => request("GET", "/api/jobs"),
    cancelJob: (key) => request("POST", "/api/jobs/cancel", { key }),
    // Кривые баланса: эталон характеристик из DBC и норма существа по уровню.
    curveItem: (level, quality, slot = "") =>
        request("GET", `/api/curves/item?level=${Number(level) || 0}&quality=${encodeURIComponent(quality ?? "")}&slot=${encodeURIComponent(slot)}`),
    curveCreature: (level) => request("GET", `/api/curves/creature?level=${Number(level) || 0}`),
    // Визуал заклинания выбирается «как у такого-то» — образцом служит существующее заклинание.
    searchSpellVisuals: (query, limit = 40, offset = 0) =>
        request("GET", `/api/search/spell-visuals?q=${encodeURIComponent(query)}&limit=${limit}&offset=${offset}`),
    searchSounds: (query, limit = 40, offset = 0) =>
        request("GET", `/api/search/sounds?q=${encodeURIComponent(query)}&limit=${limit}&offset=${offset}`),
    // Примерочная: список рас и модель персонажа выбранной внешности.
    characterRaces: () => request("GET", "/api/character/races"),
    characterMesh: ({ race, sex, skin = 0, hair = 0, hairColor = 0 }) =>
        request("GET", `/api/character/mesh?race=${Number(race) || 0}&sex=${Number(sex) || 0}&skin=${Number(skin) || 0}&hair=${Number(hair) || 0}&hairColor=${Number(hairColor) || 0}`),
    armorComponents: (displayId) => request("GET", `/api/character/armor/${Number(displayId) || 0}`),
    generated: (module, file) => request("GET", `/api/modules/${encodeURIComponent(module)}/generated?file=${encodeURIComponent(file)}`),
};
