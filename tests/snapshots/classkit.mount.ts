// ── Снимок ────────────────────────────────────────────────────────────────────
// Ездовое животное
// Не заполнено обязательное поле «Модель — взять у существа» — без него запись создастся, но работать не будет.
export const MOUNT_SNAP_MOUNT = std.Mounts.create(MODULE, "snap-mount", 100, 0, true, false);
MOUNT_SNAP_MOUNT.Name.set({ ruRU: "Снимок", enGB: "Snapshot" });
MOUNT_SNAP_MOUNT.Icon.setCopy(MODULE, "snap-mount-icon", "Ability_Mount_RidingHorse");
