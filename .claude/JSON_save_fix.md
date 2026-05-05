You're describing it correctly — the check needs to go the other way. Instead of assuming the migration runs cleanly, the app should **defensively read** whatever is in localStorage, fill in any gaps with safe defaults, and never let missing or unexpected fields reach the rendering code.

---

## The right mental model

Don't think of it as "migrate old data to new format." Think of it as **"always normalize on read."**

Every time the app loads data from localStorage, it passes through a `normalize()` function that guarantees every field the code expects actually exists — regardless of when that data was written.

```js
function normalizeState(raw) {
  // Top-level structure — if missing, use empty defaults
  const data = {
    schemaVersion: raw.schemaVersion || 0,
    groups:      Array.isArray(raw.groups)      ? raw.groups      : [],
    exercises:   Array.isArray(raw.exercises)   ? raw.exercises   : [],
    programs:    Array.isArray(raw.programs)    ? raw.programs    : [],
    sessionLogs: Array.isArray(raw.sessionLogs) ? raw.sessionLogs : [],
    settings:    typeof raw.settings === 'object' && raw.settings !== null
                   ? raw.settings : {},
  };

  // Normalize every exercise — fill any field the current code expects
  data.exercises = data.exercises.map(ex => ({
    id:          ex.id          || uid(),
    groupId:     ex.groupId     || '',
    name:        ex.name        || '',
    description: ex.description || '',
    video:       ex.video       || '',
    startTime:   ex.startTime   ?? null,
    videoOverride: ex.videoOverride ?? false,
    images:      Array.isArray(ex.images) ? ex.images : [],
    tags:        Array.isArray(ex.tags)   ? ex.tags   : [],
    duration:    ex.duration    || 0,
    durationMax: ex.durationMax || 0,   // added in v3 — safe default 0
    sets:        ex.sets        || 0,
    repsMin:     ex.repsMin     || 0,
    repsMax:     ex.repsMax     || 0,
    weightUnit:  ex.weightUnit  || null,
    order:       ex.order       ?? 0,
    createdAt:   ex.createdAt   || Date.now(),
  }));

  // Normalize every workout/group
  data.groups = data.groups.map(g => ({
    id:         g.id         || uid(),
    name:       g.name       || '',
    link:       g.link       || '',
    isTemplate: g.isTemplate ?? false,
    startDate:  g.startDate  || null,
  }));

  // Normalize settings — fill in any missing keys
  data.settings = {
    defaultWeightUnit:  data.settings.defaultWeightUnit  || 'kg',
    notificationTime:   data.settings.notificationTime   ?? null,
    // add new settings fields here as they're introduced
  };

  return data;
}
```

Then load becomes:

```js
function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem('exerciseLibrary_v1') || '{}');
    return normalizeState(raw);
  } catch (e) {
    // JSON is genuinely broken (truncated write, corruption, etc.)
    flagCorruptData();
    return normalizeState({}); // start clean but don't wipe — user can restore from backup
  }
}
```

---

## Show the user what was missing

Track what `normalizeState` had to fill in, and surface it:

```js
function normalizeState(raw) {
  const gaps = [];

  data.exercises = data.exercises.map(ex => {
    const normalized = { ...ex };
    if (ex.durationMax === undefined) {
      normalized.durationMax = 0;
      gaps.push(`Exercise "${ex.name}" was missing durationMax — set to 0`);
    }
    if (ex.videoOverride === undefined) {
      normalized.videoOverride = false;
      gaps.push(`Exercise "${ex.name}" was missing videoOverride — set to false`);
    }
    return normalized;
  });

  if (gaps.length > 0) {
    console.warn('Data gaps filled during load:', gaps);
    // Show a non-blocking notice to the user
    scheduleToast(
      `Your data was from an older version — ${gaps.length} field${gaps.length > 1 ? 's' : ''} updated to new defaults. Consider making a backup.`,
      'info'
    );
  }

  return data;
}
```

This way the user sees a friendly message like:

> *"Your data was from an older version — 3 fields updated to new defaults. Consider making a backup."*

Rather than a silent crash or data loss.

---

## The rule going forward

Every time you add a new field anywhere in the data model, you do two things in Claude Code:

1. **Add it to `normalizeState()`** with a safe default
2. **Add it to the schema version comment block** so you know what changed when

That's it. No separate migration functions needed, no version checks. The normalize function IS the migration — it runs every time on load and always produces a fully-shaped state object the rest of the code can trust.

---

## Add to backlog as Bug fix #2 (do before new features)

The Safari freeze is #1, this is #2. Both should be done before building the merge module or notification system, because those features touch the data model and you want the safety net in place first.