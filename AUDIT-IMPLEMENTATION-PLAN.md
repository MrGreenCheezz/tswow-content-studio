# План исправлений по результатам аудита

**Статус:** волна A завершена; B01–B03 реализованы и проверены, C02/D06 начаты частично
**Редакция:** 6
**Дата:** 2026-08-29

Этот документ превращает подтверждённые находки аудита в последовательность проверяемых изменений. Старый
`IMPLEMENTATION-PLAN.md` остаётся историей отдельной, уже реализованной программы и здесь не дублируется.

## 1. Границы и инварианты

### Входит в план

- защита от потери или молчаливого пропуска контента;
- согласованная генерация, проверка и запись файлов;
- безопасные операции с идентификаторами, ссылками, импортом и наборами;
- понятная диагностика и восстановление после ошибок;
- надёжный первый запуск, фоновые задачи и кэши;
- масштабирование интерфейса на крупные модули и окна от 1024 px;
- расширения продукта, перечисленные в разделе 7.

### Сознательно не входит

- редактор `action`, `bind` и `conditions` в Addon Designer: дизайнер остаётся инструментом визуальной
  компоновки, а поведение — кодом;
- отдельная работа над keyboard/screen-reader accessibility;
- Behavior Simulator, временная шкала SmartAI и попытка предсказывать поведение существ;
- мобильный интерфейс; поддерживается Windows desktop, включая небольшое окно;
- новые npm-зависимости, bundler или перевод самой Studio на TypeScript.

### Инварианты

1. Старые `content/*.json` продолжают читаться без ручной миграции.
2. Незавершённый объект можно сохранить как черновик; блокируются только Generate/Validate, если есть blocker.
3. `datascripts/generated` можно пересобрать полностью, но рукописные файлы модуля не изменяются.
4. Операция либо завершается целиком, либо оставляет прежнее состояние.
5. Новые пользовательские строки проходят `node tools/i18n-extract.mjs --check`.
6. Все процессы ручной проверки запускаются в видимой консоли.
7. Новых runtime-зависимостей нет.

## 2. Общие критерии приёмки

### AC-BASE-001 — отсутствие ложного успеха

- **Сценарий:** в модуле есть повреждённая или негенерируемая запись.
- **Действие:** пользователь нажимает Generate или Validate.
- **Ожидается:** операция завершается blocker-результатом со ссылкой на запись; generated-каталог не меняется.
- **Не допускается:** зелёный toast или проверка только оставшейся части модуля.
- **Проверка:** unit + HTTP integration test, затем живой UI-сценарий.

### AC-BASE-002 — сохранность данных

- **Сценарий:** возникает конфликт ID, ошибка записи или ошибка в середине пакетной операции.
- **Действие:** copy, rename, import, apply kit или generate.
- **Ожидается:** пользователь получает diff/причину, а старые файлы остаются байт-в-байт прежними.
- **Проверка:** временный модуль, fault-injection на файловом адаптере, сравнение дерева и содержимого.

### AC-BASE-003 — свежесть результата

- **Сценарий:** после успешной проверки меняется любое поле записи.
- **Ожидается:** результат немедленно помечается устаревшим и не показывается как зелёный.
- **Проверка:** DOM/browser test и ручной сценарий.

### AC-BASE-004 — обратная совместимость

- **Сценарий:** Studio открывает fixture предыдущего формата.
- **Ожидается:** запись доступна, миграция создаёт резервную копию и не меняет смысл данных.
- **Проверка:** migration fixtures + snapshots + реальный тестовый модуль.

### AC-BASE-005 — полный гейт

- `npm test` — 0 failures;
- `node --check` для всех отслеживаемых `.mjs` — 0 failures;
- `node tools/i18n-extract.mjs --check` — 0 missing и 0 placeholder errors;
- для UI-пакетов — живой проход в браузере на 1280×800 и 1024×768.

## 3. Порядок исполнения

| Волна | Пакеты | Причина порядка |
|---|---|---|
| A — немедленная безопасность | A01–A04 | Убирает ложный успех и прямую потерю данных без изменения формата записей |
| B — целостность проекта | B01–B06 | Строится на едином формате diagnostics и безопасной записи |
| C — семантика TSWoW | C01–C05 | Меняет смысл codegen, поэтому идёт после страховки и транзакций |
| D — окружение и эксплуатация | D01–D06 | Независима от C, но использует общий Task/Problems UI |
| E — продуктовые расширения | E01–E09 | Делается после стабилизации базовых сценариев |

## 4. Волна A — немедленная безопасность

### A01. Блокирующий preflight генерации

**Статус:** реализовано и повторно проверено
**Файлы:** `server/codegen/index.mjs`, `server/main.mjs`, `web/app.mjs`,
`server/project.mjs`, `server/validate.mjs`, `tests/generation-integrity.test.mjs`,
`tests/local-ref-integrity.test.mjs`, `tests/generated-atomic.test.mjs`.

**Фактически выполнено (2026-08-29):** общий preflight отделяет blockers, warnings и выключенные записи;
Generate и Validate возвращают структурированный HTTP 422 до записи generated-файлов; broken JSON, ошибки
emitter, отсутствующие/выключенные local refs, duplicate/virtual rank ID, небезопасный порядок и циклы
блокируют публикацию. Диагностики разных записей агрегируются одним ответом. Validate читает legacy addon
без миграции, собирает кандидат в sibling-копии всего модуля, подключает его только к staging entrypoint и
не меняет рабочие `generated`/`datascripts.ts`. Публикация generated использует staging + backup + rollback.

**Шаги**

1. Разделить результат `generateModule` на `warnings` и структурированные `errors`.
2. Добавлять blocker для каждого `broken` объекта и каждой пойманной ошибки emitter; не считать `enabled:false`
   ошибкой.
3. До `writeGenerated` проверять `errors`; при наличии вернуть HTTP 422 с `errors`, `warnings` и нулём
   записанных файлов.
4. Validate использует тот же preflight и не запускает TypeScript поверх неполного generated-каталога.
5. UI сохраняет blocker-result в состоянии проверки и открывает диагностику, а не показывает success toast.

**Критерии**

- broken JSON указан по `kind/id` и не меняет generated-файлы;
- исключение одного emitter не скрывает запись и не мешает увидеть остальные ошибки;
- обычные рекомендации остаются warnings и не блокируют сборку;
- выключенная пользователем запись учитывается отдельно и не считается ошибкой.

**Проверка:** `node --test tests/generation-integrity.test.mjs`, затем `npm test`.

### A02. Конфликт копирования

**Статус:** реализовано и проверено
**Файлы:** `server/project.mjs`, `server/main.mjs`, `web/app.mjs`, `tests/project-copy.test.mjs`.

**Фактически выполнено (2026-08-29):** свободная копия очищается от служебных rename/move-метаданных;
конфликт целевого ID возвращает 409 до любых изменений; копия внутри одного модуля получает предсказуемый
суффикс `-copy`, `-copy-2`. Первый UI-запрос всегда безопасный, повтор с literal `overwrite:true` выполняется
только после отдельного подтверждения. Замена атомарна, обязательный history snapshot создаётся до commit,
а при ошибке удаляется только snapshot текущей операции.

**Шаги**

1. Удалять из копии `updated`, `previousId` и остальные служебные признаки владения файлом.
2. Перед сохранением проверять целевой `kind/id`; по умолчанию возвращать 409 с метаданными конфликта.
3. Добавить отдельный параметр `overwrite`, принимаемый только после явного повторного подтверждения в UI.
4. При разрешённой замене сначала создать history snapshot целевой записи.

**Критерии:** копирование никогда не заменяет файл молча; отмена диалога не меняет ни один файл; явная замена
оставляет восстанавливаемую версию.

**Проверка:** unit-тест трёх сценариев: свободный ID, конфликт, подтверждённая замена.

### A03. Единая защита черновика при навигации

**Статус:** реализовано и проверено
**Файлы:** `web/app.mjs`, `tests/navigation-state.test.mjs`.

**Фактически выполнено (2026-08-29):** единый coordinator защищает «Все модули», смену модуля, Settings,
import, history restore и остальные действия, заменяющие контекст. Ветки save/drop/cancel разделены; cancel
оставляет модуль и форму, drop очищает draft только после решения, старые async-ответы не применяются к уже
другому модулю/черновику. Живой браузерный сценарий подтвердил ветку cancel.

**Шаги**

1. Сделать одну функцию перехода из модуля, всегда вызывающую `leaveDraft()`.
2. Перевести на неё «Все модули», смену модуля, восстановление истории и остальные переходы.
3. При cancel восстанавливать значение select и URL/UI state.
4. Не очищать local draft до подтверждённого `drop` или успешного save.

**Критерии:** save/drop/cancel дают три разные наблюдаемые ветви; cancel оставляет и редактор, и select в
исходном модуле.

**Проверка:** unit DOM-state test + ручной сценарий с несохранённым полем.

### A04. Инвалидация validation и защита preview от гонок

**Статус:** реализовано и проверено
**Файлы:** `web/app.mjs`, `web/pickers.mjs`, `tests/async-state.test.mjs`.

**Фактически выполнено (2026-08-29):** введены `draftRevision`/`validatedRevision`, успешный статус
инвалидируется при изменении, а preview/save/reload/generate/validate принимают ответ только для актуальных
module/kind/id/revision и sequence. Устаревший blocker не создаёт toast в другом черновике. Все асинхронные
picker searches, включая load-more/grow, защищены monotonic request token; operation lock отсекает double-click.

**Шаги**

1. Ввести `draftRevision` и `validatedRevision`.
2. Любое изменение, включая ID, designer/generic change и восстановление draft, увеличивает revision.
3. Помечать preview как loading/stale до ответа последнего request token.
4. Аналогичный monotonically increasing token применить к асинхронным picker searches.

**Критерии:** старый HTTP-ответ не заменяет новый; после правки зелёный статус отсутствует; копирование
устаревшего preview недоступно.

**Проверка:** тест с искусственно переставленным порядком Promise resolution.

## 5. Волна B — целостность проекта

### B01. Problems Center и единый формат diagnostics

**Статус:** реализовано и проверено; общий `npm test` в managed sandbox остаётся ограничен четырьмя
permission-only failures, не связанными с B01
**Зависит от:** A01, A04.
**Файлы:** новый `shared/diagnostics.mjs`, `server/codegen/index.mjs`, `server/main.mjs`,
`server/validate.mjs`, `server/lookup.mjs`, `web/app.mjs`, `web/forms.mjs`, `web/generic.mjs`,
`web/style.css`, `shared/i18n/en.json`, `tests/diagnostics.test.mjs`, `tests/problems-center.test.mjs`,
`tests/reference-diagnostic-path.test.mjs`, `tests/generation-integrity.test.mjs`.

**Фактически выполнено (2026-08-29):** canonical Diagnostic имеет ровно поля
`severity/code/message/entity/path/hint/source`; preflight, внешние references и TypeScript validation приводятся к
этому контракту с сохранением legacy-ответов. Источником reference diagnostic является запись модуля, а не целевая
запись игры. Однозначные внешние числовые ссылки и local refs получают RFC 6901 path; неоднозначный путь не
угадывается. Diagnostic без точных `kind/id` остаётся видимым, но не может открыть случайный текущий draft.
Постоянная кнопка показывает отдельные blocker/warning/info counters, правая панель при 1024 px становится нижним
drawer, diagnostics сохраняются независимо от preview, а переход раскрывает и фокусирует ближайшее существующее
поле. Ключ дедупликации учитывает `code`, поэтому разные проблемы с одинаковым текстом не занижают counters.

**Шаги:** определить поля `severity/code/message/entity/path/hint/source`; привести к ним preflight, references и
TypeScript errors; добавить постоянную кнопку с counters; на узком окне открывать drawer; клик переводит к записи
и полю.

**Критерии:** blocker, warning и info визуально различимы; diagnostics переживают закрытие preview; путь к
несуществующему полю не ломает UI.

**Проверка:** schema unit tests + browser test перехода из ошибки в поле.

### B02. Обязательные поля как build blockers

**Статус:** реализовано и проверено; общий `npm test` в managed sandbox остаётся ограничен четырьмя
permission-only failures, не связанными с B02
**Зависит от:** B01.
**Файлы:** `shared/recipes/common.mjs`, `shared/recipes/index.mjs`, `shared/recipes/world.mjs`,
`server/codegen/index.mjs`, `server/main.mjs`, `web/app.mjs`, `web/forms.mjs`, `web/style.css`,
`shared/i18n/en.json`, `tests/required-fields.test.mjs`, `tests/required-fields-http.test.mjs`,
`tests/required-fields-ui.test.mjs`.

**Фактически выполнено (2026-08-29):** recipe и common required-поля возвращают canonical
`REQUIRED_FIELD` blocker с точным RFC 6901 path; локализованное `name` проверяется по primary locale. Для списков
точек используется та же проверка координат, что и при нормализации recipe, поэтому `[{}]` больше не даёт ложный
успех, а `(0, 0)` остаётся валидной точкой. Preview, Generate и Validate останавливаются до catalog/emitter и не
публикуют partial output; Save оставляет неполный draft на диске. UI связывает blocker с полем, сохраняет ARIA и
inline-подсветку после полного render/Save, открывает Problems Center и фокусирует первое поле. После заполнения
blocker снимается, после очистки возвращается без перезагрузки страницы.

**Шаги:** вернуть из recipe validation структурированные required diagnostics; показать inline; разрешить Save;
запретить Generate/Validate до заполнения; фокусировать первое поле из Problems Center.

**Критерии:** пустой обязательный параметр сохраняется в draft, но не попадает в generated; после заполнения
blocker исчезает без перезагрузки.

### B03. Атомарная запись JSON и generated snapshot

**Статус:** реализовано и проверено
**Файлы:** `server/atomic.mjs`, `server/project.mjs`, `server/addon.mjs`, `server/config.mjs`,
`tests/atomic-write.test.mjs`, `tests/generated-atomic.test.mjs`, `tests/addon-atomic.test.mjs`,
`tests/project-copy.test.mjs`.

**Фактически выполнено (2026-08-29):** общий writer создаёт уникальный same-directory temp, делает
`fsync`, закрывает descriptor до rename и чистит только старые файлы с точным внутренним именем Studio.
Через него записываются content/history JSON, marker/config, datascripts/addon entrypoints, logic stubs и
служебные addon-файлы. Оба `datascripts/generated` и `addon/generated/ui` сначала собираются как полный sibling
snapshot с versioned manifest, после чего проходят backup/swap и атомарную committed-tombstone точку.

Recovery различает staging, backup, первую публикацию и завершённый commit. Persistent journal v2 хранит
`before` и точные `expected-after` байты рукописных entrypoints/support-файлов: автоматический откат разрешён
только при совпадении, а ручная правка после crash возвращает 409 conflict и остаётся нетронутой. Per-module и
per-addon locks с PID/token не дают второму процессу принять живой staging за orphan; lock завершившегося
процесса подбирается, свежий malformed lock не удаляется. Addon typecheck держит lock до завершения compiler
process и без `tsconfig.json` остаётся read-only.

**Шаги:** писать файл рядом с уникальным temp name; flush/close; atomic rename; generated собирать в sibling
snapshot и заменять только после полной подготовки; сохранять manifest последней успешной генерации; чистить
только temp-файлы Studio.

**Критерии:** fault до rename оставляет старую версию; после успеха нет смешения старых и новых `.ts`;
рукописные файлы не затрагиваются.

### B04. Graph-aware rename и Where Used

**Статус:** завершено (2026-08-30)
**Зависит от:** B03.
**Файлы:** `server/refs.mjs`, `server/project.mjs`, `server/main.mjs`, `server/addon.mjs`, `web/api.mjs`,
`web/app.mjs`, `web/ui.mjs`, `web/style.css`, `tests/ref-schema-index.test.mjs`,
`tests/rename-transaction-edge.test.mjs`, `tests/rename-http-contract.test.mjs`,
`tests/rename-impact-ui.test.mjs`.

**Шаги:** построить schema-driven индекс локальных ссылок; endpoint preview rename возвращает impact; одним
commit-пакетом переписать ссылки, файл, history и addon logic path; UI показывает diff и требует подтверждение.

**Критерии:** после rename нет ссылки на старый ID; cancel ничего не пишет; ошибка середины откатывает весь пакет.

**Фактически выполнено (2026-08-30):** schema-driven индекс охватывает common/recipe/generic/addon refs,
disabled/self refs и virtual spell ranks. Where Used и immutable preview возвращают canonical impact; commit с тем
же full-draft snapshot и opaque token переносит запись, зависимые ссылки, вложенную history и addon logic одной
persistent journal-транзакцией. Token учитывает полный inventory, destination/history и logic state; stale,
collision, malformed data, shared locks, fault rollback и startup recovery закреплены интеграционными тестами.
Обычный PUT больше не может обойти preview. UI показывает точные ссылки и последствия, а его modal помещается в
узкий viewport, имеет dialog semantics и удерживает клавиатурный фокус.

### B05. Транзакционные import, kit и dependency-aware copy

**Статус:** завершено (2026-08-30)
**Зависит от:** B03, B04.
**Файлы:** `server/batch.mjs`, `server/project.mjs`, `server/refs.mjs`, `server/main.mjs`,
`server/addon.mjs`, `server/catalog/entities.mjs`, `web/api.mjs`, `web/app.mjs`, `web/style.css`,
`shared/i18n/en.json`, `tests/batch-plan.test.mjs`, `tests/batch-recovery.test.mjs`,
`tests/batch-mutation-safety.test.mjs`, `tests/dependency-copy.test.mjs`,
`tests/import-transaction.test.mjs`, `tests/kit-transaction.test.mjs`,
`tests/batch-http-contract.test.mjs`, `tests/batch-ui.test.mjs`.

**Шаги:** preflight всего payload; список invalid/skipped/conflicts; заранее зарезервировать конечные ID;
переписать внутренние ссылки по плану коллизий; дать copy modes `только объект/объект с локальными зависимостями`;
применять подготовленный snapshot одним commit.

**Критерии:** повторный kit не ссылается на первый; invalid import не меняет модуль; итоговый счётчик совпадает
с diff.

**Фактически выполнено (2026-08-30):** import, kit и copy сначала строят полный детерминированный план,
резервируют actual/virtual ID, индексируют schema-driven local refs и только затем публикуют все JSON/history/addon
logic изменения одной persistent prepared/committed journal-транзакцией. Copy поддерживает `entity` и исходящую
локальную dependency closure, включая cycle/diamond/self/disabled/generic/addon refs; source addon logic не
копируется. Exact root overwrite сохраняет byte-exact history и транзакционно перенацеливает однозначно
принадлежащий destination logic; orphan/неоднозначный logic, dependency collision и несовместимый virtual ID
останавливают preflight без записи.

Canonical report различает invalid/skipped/conflicts/warnings/mappings и связывает UI counters/reload только с
`totals.written`. Общий content lock блокирует PUT/rename/adopt/eject/generate/addon build/validate при pending
batch evidence; batch/recovery — единственные opt-in владельцы recovery. Missing module не создаёт lock/content,
eject сохраняет собственный lock до конца удаления, а addon build соблюдает порядок content → addon. Recovery
сравнивает before/expected-after, не удаляет ручную divergence и отвергает любые неизвестные файлы в journal,
включая имена, лишь похожие на atomic temp.

### B06. Надёжный autosave и восстановление rename

**Статус:** частично выполнено (2026-08-30) — storage-layer готов, интеграция в `web/app.mjs` остаётся следующей
**Файлы:** `web/autosave.mjs`, `web/app.mjs`, `tests/autosave.test.mjs`.

**Шаги:** хранить envelope `{module,savedId,draft,revision,time}`; показывать состояния saving/saved/unprotected;
для больших draft перейти на IndexedDB с fallback export; восстанавливать исходный ID отдельно от нового.

**Критерии:** draft >1 MB либо сохраняется, либо показывает постоянное предупреждение; восстановление `foo→bar`
переносит `foo`, а не создаёт вторую запись.

**Фактически выполнено в текущем срезе:** `createAutosaveStore()` хранит canonical envelope и отдельно сохраняет
`savedId`, считает UTF-8 bytes, выбирает localStorage/IndexedDB с fallback, читает newest valid копию, возвращает
structured protected/unprotected status с export payload и сериализует save/clear по модулю против stale/race.
Legacy sync API и старые записи остаются совместимыми; storage regression прошёл `24/24`. Редактор пока продолжает
вызывать legacy sync API: состояния saving/saved/unprotected, постоянный warning/export, async restore/clear,
lifecycle flush и восстановление `foo→bar` через сохранённый `savedId` ещё не интегрированы, поэтому B06 не закрыт.

## 6. Волны C и D — семантика и эксплуатация

### C01. Точные patch semantics режима modify

**Файлы:** recipe forms/model, `server/codegen/index.mjs`, все затронутые emitters, migration tests.

**Шаги:** хранить `patch.set` и `patch.clear` либо эквивалентный dirty-path формат; мигрировать старые записи как
текущее baseline-поведение; генерировать только явно выбранные операции; дать UI reset до `не менять`.

**Критерии:** значение, равное recipe default, можно явно установить; поле можно явно очистить; изменение defaults
не меняет старую patch-запись.

### C02. Двухфазные local refs, циклы и virtual IDs

**Статус:** частично реализовано — symbol preflight готов, двухфазный emitter ещё нет
**Зависит от:** B01, B04.
**Файлы:** `server/codegen/index.mjs`, `server/codegen/emit.mjs`, emitters, `tests/typecheck.test.mjs`.

**Шаги:** сначала собрать symbol table всех ID, включая spell ranks/extras; проверить коллизии; вынести ID/symbol
declarations в безопасную фазу; затем печатать операции; цикл, который нельзя представить, становится blocker, а
не советом «проверьте вручную».

**Критерии:** spell может ссылаться на custom creature; `foo` ranks конфликтуют с `foo-rank-1` до записи файлов;
все fixtures компилируются реальным tswow compiler.

**Фактически выполнено (2026-08-29):** symbol preflight знает enabled base IDs и virtual spell ranks, блокирует
missing/disabled refs, duplicate base/virtual IDs, same-file cycles и forward-file refs. Все текущие fixtures
компилируются. Разделение declarations/operations на две фазы и разрешение представимых cross-file циклов
остаются следующей частью C02.

### C03. Generic struct/list editor и local refs

**Зависит от:** C02.
**Файлы:** `server/catalog/entities.mjs`, `server/codegen/generic.mjs`, `web/generic.mjs`.

**Шаги:** описать вложенные argument schemas из catalog; рекурсивный list/struct UI; общий local-or-number picker;
неподдерживаемая сигнатура остаётся read-only blocker и никогда не пропускается молча.

**Критерии:** achievement conditions, talents и path points имеют round-trip JSON→UI→JSON→code; local ref не
превращается в `0`.

### C04. Полные описания заклинаний

**Файлы:** `shared/recipes/spell-describe.mjs`, `tests/spell-describe.test.mjs`.

**Шаги:** составить таблицу параметров каждого recipe; добавить duration=0, dispel type, charge damage,
party/crit/flying/slow/helpless/thorns school; синхронизировать formatter с тем же IR, что идёт emitter.

**Критерии:** snapshots покрывают каждую ветвь; текст не обещает эффект, отсутствующий в codegen.

### C05. Версия схемы и защита от внешних изменений

**Зависит от:** B03.
**Файлы:** `server/project.mjs`, новый `server/migrations.mjs`, API/UI conflict handling.

**Шаги:** `schemaVersion` у marker и entity; последовательные idempotent migrations; backup перед миграцией;
etag/hash при load/save; HTTP 409 с diff при внешнем изменении.

**Критерии:** fixture каждой старой версии читается; повторная миграция ничего не меняет; две вкладки не могут
молча перезаписать друг друга.

### D01. Launcher и Setup Doctor

**Файлы:** `start.bat`, `unpack.bat`, `server/config.mjs`, новый doctor endpoint/UI.

**Шаги:** читать `installPath` до запуска UI; искать bundled Node; проверять Node ≥18, Dataset, client/tools,
порт и write access; при занятом порте отличать уже запущенную Studio от чужого процесса; показывать команды
исправления.

**Критерии:** Studio запускается при произвольном пути TSWoW без system Node; каждая ошибка имеет конкретный
следующий шаг.

### D02. Защита localhost API

**Файлы:** `server/main.mjs`, `web/api.mjs`, `web/index.html`, `tests/server.test.mjs`.

**Шаги:** сгенерировать session token на запуск; передать его UI без записи на диск; custom header на mutations;
проверять Host/Origin и JSON Content-Type; GET static/asset routes оставить совместимыми.

**Критерии:** mutation без token получает 403 и не меняет данные; UI с token работает; cross-origin simple POST
отвергается.

### D03. Task Center и происхождение кэшей

**Зависит от:** B01.
**Файлы:** `server/jobs.mjs`, `server/firstrun.mjs`, cache modules, `web/app.mjs`.

**Шаги:** глобальный список queued/running/failed/done; cancel/retry/log; независимые resumable first-run steps;
manifest `{clientPath, archive signature, tool version, createdAt}`; repair/clear для одного набора.

**Критерии:** закрытие Settings не скрывает прогресс; ошибка icons не мешает FrameXML; смена клиента помечает
старый cache stale.

### D04. Неблокирующий WMO и изолированные texture uploads

**Файлы:** `server/m2.mjs`, `server/wmo.mjs`, `server/models.mjs`, `server/assets.mjs`.

**Шаги:** заменить `spawnSync` на job/Promise; cancellation и timeout; `mkdtemp` на upload; гарантированная очистка
только своей директории; ограничение параллельности конвертера.

**Критерии:** `/api/state` отвечает во время WMO job; два параллельных PNG upload завершаются независимо.

### D05. Единые локали во всех редакторах

**Файлы:** `web/generic.mjs`, `web/designer.mjs`, `web/blizzard-editor.mjs`, locale helpers.

**Шаги:** заменить hard-coded `ru/en` на `formLocales()` и `primaryLocale()`; сохранить неизвестные locale keys;
добавить round-trip tests для трёх неосновных локалей.

**Критерии:** выбранные в Settings локали появляются во всех формах; скрытая локаль не теряется при сохранении.

### D06. Единые loading/error states интерфейса

**Статус:** частично реализовано — critical operation/reload race slice готов
**Зависит от:** A04.
**Файлы:** `web/app.mjs`, picker/designer loaders.

**Шаги:** state machine для boot/select/reload/save; Retry и rollback; сброс/хранение kind+search по модулю;
empty states для kits/catalog; отключение повторного action до регистрации busy state.

**Критерии:** ошибка reload не оставляет вечную загрузку; новый модуль не выглядит пустым из-за старого фильтра;
двойной click не создаёт параллельных save.

**Фактически выполнено (2026-08-29):** единый operation lock отключает повторные действия и форму на время
save/build/navigation; reload имеет sequence/context guard и снимает busy в `finally`. Topbar не переполняет
окно на 1024/1280 px; Addon Designer при 1024 px сохраняет palette+canvas рядом и переносит properties ниже.
Полноценная общая state machine, Retry и единые empty/error-компоненты остаются в D06.

## 7. Волна E — продуктовые расширения

### E01. Safe Build Pipeline

**Зависит от:** A01, B01–B03, C02.
Объединить preflight → atomic generate → typecheck → опционально `build data/addon/livescripts`. Каждый процесс
запускать в видимой консоли, отображать exit code, duration и ссылку на log. До явного включения build шага
pipeline остаётся безопасной проверкой без записи DBC/SQL.

### E02. Dependency Graph / Where Used

**Зависит от:** B04.
Показывать точный граф существующих ссылок, цепочки квестов и orphan records. Это инспектор связей и средство
рефакторинга, не симулятор поведения.

### E03. Global Content Explorer и компактный recipe picker

**Файлы:** summary endpoint, `web/app.mjs`, sidebar/style.
Добавить серверную пагинацию summary, поиск по kind/name/id/ref, фильтры/tags/folders и bulk enable/export; после
выбора рецепта сворачивать 34 карточки в одну строку с «Сменить рецепт».

### E04. Module Checkpoints и Import Review

**Зависит от:** B03, B05, C05.
Создавать именованные snapshots всего `content` + generation manifest; перед импортом показывать add/change/skip;
rollback всегда создаёт новый checkpoint и не стирает последующую историю.

### E05. Playtest Assistant

**Зависит от:** E01.
Читать `ids.txt` и метаданные сущностей; генерировать готовые GM-команды и checklist для spawn/add/learn/quest;
только копировать команды, не управлять клиентом или сервером без отдельного действия пользователя.

### E06. Пользовательские рецепты и киты

**Зависит от:** B05, C05.
Сохранять выбранную запись или dependency closure как versioned template; preview параметров и конфликтов;
import/export одного JSON-пакета без исполняемого кода.

### E07. Build Profiles и выключение записей

Добавить явный `enabled` toggle, bulk operation и профили `dev/release/custom`; результат preflight сообщает,
сколько объектов намеренно исключено. Профиль не удаляет и не переписывает записи.

### E08. Livescript Starter Workflows

Предлагать только ограниченные мастера для типовых login/event/timer/packet/instance hooks с генерируемыми
extension points. Не строить универсальный визуальный язык и не перезаписывать дописанный вручную код.

### E09. Support Bundle и Cache Dashboard

Экспортировать обезличенные версии/config paths/status manifests/recent job errors без содержимого пользовательских
записей и без секретов. Перед созданием показывать точный состав архива.

## 8. Гейт каждой волны

1. Выполнены собственные tests пакетов и полный `npm test`.
2. Проверены syntax и i18n.
3. `git diff --check` не сообщает whitespace errors.
4. Для изменений persistent data проведён тест отката на временном модуле.
5. Для UI проведён browser проход; сервер запускается в видимой консоли и останавливается после проверки.
6. Статусы пакетов и фактические результаты обновлены в этом документе; невыполненные критерии не помечаются
   завершёнными.

## 9. Журнал исполнения

### 2026-08-29 — первый срез волны A

- A01 завершён; A02, A03 и A04 доведены до безопасного минимального среза, а оставшиеся части явно сохранены
  в их статусах выше.
- Точечный прогон: `13/13` tests passed (`generation-integrity`, `project-copy`, `navigation-state`,
  `async-state`).
- Полный прогон: `340/340` tests passed, `55/55` suites passed, включая компиляцию generated-кода реальным
  компилятором tswow.
- Syntax gate: `node --check` прошёл для `123` отслеживаемых и новых `.mjs` файлов.
- i18n gate: `3905/3905` ключей переведены, `0` missing, `0` ошибок подстановок, `0` кириллицы в EN.
- `git diff --check`: exit code 0; есть только информационные предупреждения Git о будущей нормализации
  LF → CRLF.
- Browser QA: localhost UI загрузился, консоль браузера без warning/error; живой сценарий «правка → Все
  модули → Cancel» оставил исходный модуль и черновик на месте. Временный сервер после проверки остановлен.
- Проверка отдельного viewport 1024×768 и визуальная baseline-регрессия остаются частью гейта завершения всей
  волны, а не основанием считать частичные A02–A04 завершёнными.

### 2026-08-29 — повторный критический срез и закрытие волны A

- Повторный аудит переоткрыл A01: были найдены missing/disabled local refs, duplicate/virtual IDs,
  неатомарная публикация generated, скрытая legacy-миграция в Validate и staging с неверной геометрией путей.
  Эти пункты исправлены и покрыты отдельными regression/fault tests.
- A02 завершён: literal boolean overwrite, явное второе подтверждение, обязательная history-версия и откат
  текущего snapshot при ошибке.
- A03/A04 завершены: общий navigation guard, context/revision/sequence checks, picker request tokens и
  operation lock.
- Точечный прогон всех новых пакетов: `50/50` tests passed; после последних уточнений Validate отдельно
  прошёл `11/11`.
- Финальный полный прогон после всех правок: `377/377` tests passed, `60/60` suites passed, включая реальную
  компиляцию generated-кода компилятором tswow.
- Syntax gate: `node --check` прошёл для `128` `.mjs` файлов в `server/web/shared/tests/tools`.
- i18n gate: `3917/3917` ключей переведены, `0` missing, `0` ошибок подстановок, `0` кириллицы в EN.
- `git diff --check`: exit code 0; только информационные предупреждения LF → CRLF.
- Browser QA: при 1024×768 Addon Designer дал две верхние колонки (palette `239 px`, canvas `443 px`) и
  properties на всю ширину `692 px` ниже; при 1280×800 — три колонки `200/438/290 px`. В обоих случаях
  `scrollWidth === clientWidth`, console warnings/errors `0`, resource failures `0`. Тестовая вкладка закрыта,
  viewport reset. На 8787 уже работал внешний экземпляр Studio, поэтому он использован для read-only QA и не
  был принудительно остановлен. Сравнение с визуальным baseline остаётся `INCONCLUSIVE`: baseline в проекте
  не зафиксирован, проверена именно структура и отсутствие overflow.
- B03, C02 и D06 помечены только частично выполненными: crash-recovery/единый atomic primitive, двухфазный
  emitter и общая UI state machine ещё не закрыты.

### 2026-08-29 — B01 Problems Center

- Независимый финальный review подтвердил canonical contract, JSON Pointer escaping, source entity local refs и
  сохранение diagnostics. Найденные перед закрытием дефекты устранены: внешние references получили безопасное
  восстановление пути, module-level diagnostics больше не используют текущий draft как fallback, а дедупликация
  различает разные codes.
- Точечный regression-прогон B01: `22/22` tests passed, `8/8` suites passed (`diagnostics`, Problems Center,
  local-ref integrity и external reference paths).
- Общий sandbox-прогон: `371/375` tests passed (`67` suites total). Все четыре падения вызваны ограничениями
  managed sandbox: subprocess из Windows short temp path (`character`), две Validate staging-проверки с тем же
  `EPERM lstat C:\Users\ADMINI~1` и реальный typecheck, которому запрещена запись в
  `F:\CleanTswow\tswow-install`. Продуктового assertion failure B01 в этом прогоне нет; exit code общего гейта
  остаётся `1` и не представлен как зелёный.
- Syntax gate: `node --check` прошёл для всех `133` отслеживаемых и новых `.mjs`; i18n gate — `3935/3935`,
  `0` missing, `0` ошибок подстановок, `0` кириллицы в EN; `git diff --check` — exit code `0`.
- Browser QA на изолированном модуле: при 1280×800 Problems Center открылся правой панелью, показал два preflight
  blocker и перевёл фокус в `/params/spell`; закрытие/повторное открытие сохранило три накопленные строки и counters.
  При 1024×768 панель стала bottom drawer шириной `1024 px`, после клика закрылась и передала фокус тому же полю.
  Browser console warnings/errors — `0`. Визуальная baseline-регрессия остаётся `INCONCLUSIVE`, потому что baseline
  в проекте не зафиксирован; структура, размеры и отсутствие поломки навигации проверены живым сценарием.
- Тестовый сервер работал в видимой консоли на `8797`, затем остановлен; временный `.qa-b01` удалён. Уже занятый
  внешний порт `8787` и запущенный на нём экземпляр не изменялись.

### 2026-08-29 — B02 required build blockers

- Независимый acceptance-review подтвердил общий canonical preflight и выявил три разрыва до закрытия: common
  `name` не проверялся по primary locale, `[{}]` ошибочно считался заполненным списком точек, а после Save inline
  marker исчезал до следующего preview. Все три дефекта устранены и закреплены регрессиями.
- Точечный regression-прогон B01+B02: `39/39` tests passed, `13/13` suites passed. Отдельно все `82` codegen
  snapshot-проверки прошли; функциональная часть generation-integrity прошла, две staging-проверки упёрлись только
  в sandbox `EPERM`.
- Общий sandbox-прогон: `381/385` tests passed (`70` suites total). Четыре известных permission-only падения:
  subprocess `character` и две Validate staging-проверки не могут пройти Windows short temp path
  `C:\Users\ADMINI~1`; реальному typecheck запрещена запись в
  `F:\CleanTswow\tswow-install\modules\studio-typecheck-probe`. Exit code общего гейта остаётся `1` и не
  представлен как зелёный.
- Syntax gate: `node --check` прошёл для всех `135` `.mjs`; i18n gate — `3937/3937`, `0` missing,
  `0` ошибок подстановок, `0` кириллицы в EN; `git diff --check` — exit code `0`.
- Browser QA на изолированном `spell/summon`: при 1280×800 inline blocker и Problems показывали
  `/params/creature`; Generate/Validate переводили фокус в поле, а Save сохранял неполный draft и не снимал marker.
  Ввод `299` убрал `REQUIRED_FIELD`, очистка до `0` вернула его без reload. При 1024×768 Problems стал bottom
  drawer без горизонтального overflow; клик по строке закрыл drawer и сфокусировал поле. Browser console errors —
  `0`; визуальная baseline-регрессия остаётся `INCONCLUSIVE`, потому что baseline в проекте не зафиксирован.
- Тестовый сервер работал в видимой консоли на `8798`, затем остановлен; временный `.qa-b02` удалён.

### 2026-08-29 — B03 atomic files и generated snapshots

- Введён общий atomic file writer: unique same-directory temp, `fsync`, close-before-rename, точечная очистка
  только старых Studio temp. На него переведены project/config JSON, history/marker, entrypoints и addon support.
- `datascripts/generated` и `addon/generated/ui` публикуются полными sibling snapshots с versioned manifest,
  backup/no-previous состояниями и отдельной атомарной committed tombstone. Recovery покрывает kill до swap,
  после swap, во время cleanup, первую публикацию и повреждённый committed target.
- Persistent journals v2 сравнивают `before`/`expected-after`: ручное изменение entrypoint или logic/support после
  crash приводит к 409 conflict до любого отката. Живые параллельные Studio защищены PID/token lock; dead lock
  reclaim-ится, свежий malformed и чужой token не удаляются. Addon typecheck удерживает lock до выхода compiler и
  без `tsconfig.json` не меняет дерево.
- Прямой B03 fault/concurrency regression-прогон: `45/45` tests passed (`atomic-write`, `generated-atomic`,
  `addon-atomic`, `project-copy`).
- Финальный общий sandbox-прогон после последней manifest-регрессии: `416/420` tests passed (`72` suites total).
  Остались те же четыре permission-only падения: subprocess `character` и две Validate staging-проверки не могут
  пройти `C:\Users\ADMINI~1`; typecheck не может создать probe в `F:\CleanTswow\tswow-install`. Общий exit code
  остаётся `1` и не представлен как зелёный; B03 assertion failures в прогоне нет.
- Syntax gate: `node --check` прошёл для всех `137` `.mjs`; i18n gate — `3944/3944`, `0` missing,
  `0` ошибок подстановок, `0` кириллицы в EN; `git diff --check` — exit code `0`.
- Browser QA не запускался: B03 меняет только файловые/серверные транзакции и не меняет UI layout или сценарии.

### 2026-08-30 — B04 graph-aware rename и Where Used

- Независимый acceptance-review подтвердил canonical reference contract, immutable preview/full-draft commit,
  addon/history migration, shared locks и recovery; блокеров не осталось. Точечный финальный срез B04 и связанных
  UI/navigation regressions прошёл `112/112` tests (`21/21` suites).
- Общий sandbox-прогон: `464/468` tests passed (`77` suites total). Четыре прежних permission-only падения не
  относятся к B04: subprocess `character` и две Validate staging-проверки не могут пройти Windows short temp path
  `C:\Users\ADMINI~1`; реальному typecheck запрещена запись в
  `F:\CleanTswow\tswow-install\modules\studio-typecheck-probe`. Общий exit code остаётся `1` и не представлен как
  зелёный; assertion failures B04 нет.
- Syntax gate: `node --check` прошёл для всех `141` `.mjs`; i18n gate — `4014/4014`, `0` missing,
  `0` ошибок подстановок, `0` кириллицы в EN; `git diff --check` — exit code `0`.
- Browser QA на изолированном модуле подтвердил read-only Where Used, zero-write cancel по точному hash дерева и
  commit `forest-wolf → dire-wolf` с обновлением quest ref и обеих history. Диалоги Where Used и rename preview
  полностью доступны при `375×812` и `768×900`, фокус остаётся внутри modal, Escape закрывает его. При `1440×900`
  и `1024×768` `scrollWidth === innerWidth`; browser warning/error — `0`. Визуальная baseline-регрессия остаётся
  `INCONCLUSIVE`, потому что baseline в проекте не зафиксирован.
- Тестовый сервер работал в видимой консоли на `8799`/`8800`, затем остановлен; синтетический
  `.tmp-browser-b04` удалён.

### 2026-08-30 — B05 transactional batch и первый storage-срез B06

- B05 закрыт после независимого adversarial review. Последними устранены обход pending journal обычными мутациями,
  публикация generate/addon snapshot из partial content, небезопасный eject собственного lock, создание артефактов
  для отсутствующего модуля, нетранзакционный addon-logic retarget, неоднозначный logic ownership и удаление
  неизвестного evidence из batch journal.
- Финальный объединённый B05/rename/addon/i18n regression-прогон прошёл `183/183` tests (`25/25` suites);
  дополнительный независимый B05 gate — `93/93`. Storage-срез B06 отдельно прошёл `24/24`.
- Общий sandbox-прогон: `541/545` tests passed. Четыре прежних permission-only падения не относятся к B05/B06:
  subprocess `character` и две Validate staging-проверки не могут пройти Windows short temp path
  `C:\Users\ADMINI~1`; реальному typecheck запрещена запись в
  `F:\CleanTswow\tswow-install\modules\studio-typecheck-probe`. Общий test gate остаётся не полностью зелёным и
  здесь не представлен как `545/545`.
- Syntax gate: `node --check` прошёл для всех `150` `.mjs`; i18n gate — `4075/4075`, `0` missing,
  `0` ошибок подстановок и `0` кириллицы в EN; `git diff --check` — без whitespace errors (только LF → CRLF notices).
- Browser QA B05 на изолированных модулях подтвердил dependency copy, exact overwrite confirmation и truthful
  report counters. Modal/report помещаются при `1280×800`, `1024×768` и `375×760`, mode cards на узком экране
  переходят в одну колонку, dialog/ARIA/focus/Escape работают, browser warning/error — `0`. Общий mobile layout
  приложения уже шире viewport (`812 px` при `375 px`), но B05 modal overflow не добавляет; это отдельный residual
  layout debt. Видимый сервер на `8810` остановлен, `.tmp-browser-b05` удалён.
- B06 не закрыт: реализован и проверен только async storage foundation. UI/coordinator integration, persistent
  unprotected warning/export, lifecycle flush и восстановление rename по envelope `savedId` остаются следующим
  доступным пунктом плана.
