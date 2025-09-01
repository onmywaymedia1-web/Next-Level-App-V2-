const { useState, useMemo, useEffect, useRef } = React;

/* ========== Constants ========= */
const LS_KEY = "nextlevel.ultra.v3";
const VERSION = 3;

/* ======== Utilities & Dates ======== */
const pad2 = (n) => String(n).padStart(2, "0");
const toISODate = (d) => {
  const y = d.getFullYear();
  const m = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  return `${y}-${m}-${day}`;
};
const parseISO = (iso) => {
  const [y, m, d] = iso.split("-").map((x) => parseInt(x, 10));
  const dt = new Date(y, m - 1, d);
  dt.setHours(0, 0, 0, 0);
  return dt;
};
const startOfMondayWeek = (date = new Date()) => {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay(); // 0=Sun..6=Sat
  // We want Monday as start: compute distance from Monday (1)
  const diff = (day + 6) % 7; // 0 if Monday, 6 if Sunday
  d.setDate(d.getDate() - diff);
  return d;
};
const endOfMondayWeek = (date = new Date()) => {
  const start = startOfMondayWeek(date);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  end.setHours(0, 0, 0, 0);
  return end;
};
const buildWeekId = (date = new Date()) => {
  const s = toISODate(startOfMondayWeek(date));
  const e = toISODate(endOfMondayWeek(date));
  return `${s}_${e}`;
};
const formatWeekRange = (startISO, endISO) => {
  const s = parseISO(startISO);
  const e = parseISO(endISO);
  const sFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(s);
  const eFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(e);
  return `${sFmt} – ${eFmt}`;
};
const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const deepCopy = (obj) => JSON.parse(JSON.stringify(obj));
const clamp01 = (x) => Math.max(0, Math.min(1, x));

/* ======== Defaults & Polarity Helpers ======== */
const inferPolarity = (name) => {
  const n = (name || "").toLowerCase();
  if (/(weed|alcohol|drug|porn|casual sex)/i.test(n)) return "neg";
  return "pos";
};

const defaultMissions = () => ([
  { id: uid(), name: "No Weed/Alcohol/Drugs", weight: 7, active: true, hiddenOnShare: false, polarity: "neg" },
  { id: uid(), name: "No Porn/Casual Sex",    weight: 7, active: true, hiddenOnShare: false, polarity: "neg" },
  { id: uid(), name: "Workout",               weight: 5, active: true, hiddenOnShare: false, polarity: "pos" },
  { id: uid(), name: "Clean Diet",            weight: 5, active: true, hiddenOnShare: false, polarity: "pos" },
  { id: uid(), name: "Sleep / Wake on Time",  weight: 4, active: true, hiddenOnShare: false, polarity: "pos" },
  { id: uid(), name: "Meditation",            weight: 3, active: true, hiddenOnShare: false, polarity: "pos" },
  { id: uid(), name: "Journaling",            weight: 2, active: true, hiddenOnShare: false, polarity: "pos" },
  { id: uid(), name: "Clean Environment",     weight: 3, active: true, hiddenOnShare: false, polarity: "pos" },
]);

const ensurePolarityOnList = (arr) =>
  arr.map((m) => ({ ...m, polarity: m.polarity || inferPolarity(m.name) }));

/* ======== Week Builders & Integrity ======== */
const newWeekFromTemplate = (template, anchorDate = new Date()) => {
  const t = ensurePolarityOnList(template);
  const start = startOfMondayWeek(anchorDate);
  const end = endOfMondayWeek(anchorDate);
  const startISO = toISODate(start);
  const endISO = toISODate(end);
  const dayEntries = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const dateISO = toISODate(d);
    const pointsByMission = {};
    t.forEach((m) => {
      pointsByMission[m.id] = Array.from({ length: m.weight }, () => 0);
    });
    return { dateISO, pointsByMission };
  });

  const possiblePerDay = t.filter(m => m.active).reduce((sum, m) => sum + m.weight, 0);

  return {
    weekId: `${startISO}_${endISO}`,
    startISO,
    endISO,
    templateSnapshot: t,
    dayEntries,
    totals: {
      earned: 0,
      possible: 7 * possiblePerDay,
      pct: 0,
    },
  };
};

const mapDotToEarn = (v) => (v === 1 ? 1 : v === 0.5 ? 0.5 : 0); // -1 or 0 → 0
const dayPossibleFromTemplate = (tmpl) =>
  tmpl.filter(m => m.active).reduce((sum, m) => sum + m.weight, 0);

const computeDayEarn = (day, tmpl) => {
  const activeIds = new Set(tmpl.filter(m => m.active).map(m => m.id));
  let earned = 0;
  Object.entries(day.pointsByMission).forEach(([mid, arr]) => {
    if (!activeIds.has(mid)) return;
    for (const v of arr) earned += mapDotToEarn(v);
  });
  const applied = (day.streakApplied || 0) + (day.earnedBonus || 0);
  return earned + applied;
};

const computeWeekTotals = (week) => {
  const perDayPossible = dayPossibleFromTemplate(week.templateSnapshot);
  const possible = perDayPossible * 7;
  let earned = 0;
  let best = { iso: null, score: -Infinity };
  for (const d of week.dayEntries) {
    const de = computeDayEarn(d, week.templateSnapshot);
    earned += de;
    if (de > best.score) {
      best = { iso: d.dateISO, score: de };
    }
  }
  const pct = possible ? Math.round((earned / possible) * 1000) / 10 : 0;
  return {
    earned,
    possible,
    pct,
    bestDayISO: best.iso || week.startISO,
    mulliganUsed: week.totals.mulliganUsed || false,
  };
};

// Ensure arrays exist and match weight
const ensureArraysMatchWeights = (week) => {
  const snapshot = week.templateSnapshot;
  const weights = Object.fromEntries(snapshot.map((m) => [m.id, m.weight]));
  week.dayEntries.forEach((d) => {
    // add missing missions
    snapshot.forEach((m) => {
      if (!d.pointsByMission[m.id]) {
        d.pointsByMission[m.id] = Array.from({ length: m.weight }, () => 0);
      }
    });
    // trim or pad all
    Object.entries(d.pointsByMission).forEach(([mid, arr]) => {
      const w = weights[mid];
      if (typeof w !== "number") {
        // mission removed from snapshot; keep but it's harmless or drop it:
        delete d.pointsByMission[mid];
        return;
      }
      if (arr.length > w) d.pointsByMission[mid] = arr.slice(0, w);
      if (arr.length < w) d.pointsByMission[mid] = [...arr, ...Array.from({ length: w - arr.length }, () => 0)];
    });
  });
};

// Energy: pos vs neg
const computeEnergyForDay = (day, tmpl) => {
  const pos = tmpl.filter((m) => m.active && m.polarity === "pos");
  const neg = tmpl.filter((m) => m.active && m.polarity === "neg");
  const sumEarn = (ms) =>
    ms.reduce((acc, m) => {
      const arr = day.pointsByMission[m.id] || [];
      let s = 0;
      for (const v of arr) s += mapDotToEarn(v);
      return acc + s;
    }, 0);
  const sumPossible = (ms) => ms.reduce((acc, m) => acc + m.weight, 0);

  const posEarn = sumEarn(pos);
  const posPossible = sumPossible(pos);
  const negEarn = sumEarn(neg);
  const negPossible = sumPossible(neg);

  const posRatio = posPossible ? posEarn / posPossible : 0;
  const negPenalty = negPossible ? 1 - (negEarn / negPossible) : 0; // higher penalty if you miss neg cores
  const energy = clamp01((posRatio - negPenalty + 1) / 2);
  return { energy, posRatio, negPenalty };
};

/* ======== Persistence (localStorage safe) ======== */
const safeLoad = () => {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed;
  } catch {
    return null;
  }
};
const safeSave = (data) => {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(data));
  } catch {
    /* ignore */
  }
};

/* ======== Initial Store ======== */
const makeFreshStore = () => {
  const missions = defaultMissions();
  const currentWeek = newWeekFromTemplate(missions, new Date());
  return {
    version: VERSION,
    missions,
    currentWeek,
    history: [],
    settings: {
      displayName: "Player 1",
      avatarUrl: "",
      incomeEnabled: false,
    },
  };
};

/* ======== UI Primitives ======== */
const Card = ({ className = "", children }) => (
  <div className={`rounded-2xl bg-card/90 ring-1 ring-neutral-800/60 shadow-lg ${className}`}>{children}</div>
);
const H = ({ children, className = "" }) => (
  <h2 className={`text-lg font-semibold tracking-tight ${className}`}>{children}</h2>
);
const Sep = () => <div className="h-px bg-neutral-800 my-4" />;
const Btn = ({ children, className = "", ...props }) => (
  <button
    {...props}
    className={`inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 font-medium ring-1 ring-neutral-700 bg-neutral-900 hover:bg-neutral-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 ${className}`}
  >
    {children}
  </button>
);
const Input = (props) => (
  <input
    {...props}
    className={`w-full rounded-xl px-3 py-2 text-white placeholder-neutral-400 bg-neutral-900 border border-neutral-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 ${props.className||""}`}
  />
);
const Textarea = (props) => (
  <textarea
    rows={props.rows || 3}
    {...props}
    className={`w-full rounded-xl px-3 py-2 text-white placeholder-neutral-400 bg-neutral-900 border border-neutral-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 ${props.className||""}`}
  />
);
const Select = (props) => (
  <select
    {...props}
    className={`w-full rounded-xl px-3 py-2 text-white bg-neutral-900 border border-neutral-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 ${props.className||""}`}
  />
);
const Progress = ({ value = 0 }) => (
  <div className="h-2 w-full rounded-full bg-neutral-800 overflow-hidden">
    <div className="h-full bg-emerald-500 transition-all" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
  </div>
);

/* ======== Dot Button ======== */
const Dot = ({ state, onClick, title }) => {
  // state: 0, 1, -1, 0.5
  const base = "w-6 h-6 md:w-7 md:h-7 rounded-full border border-neutral-600 flex items-center justify-center text-[13px] md:text-sm";
  if (state === 1) {
    return <button title={title} onClick={onClick} className={`${base} bg-emerald-500 text-emerald-50 ring-emerald-400/20`} />;
  }
  if (state === -1) {
    return (
      <button title={title} onClick={onClick} className={`${base} bg-red-500/90 text-white`}>
        ×
      </button>
    );
  }
  if (state === 0.5) {
    return <button title={title} onClick={onClick} className={`${base} half-fill`} />;
  }
  return <button title={title} onClick={onClick} className={`${base} bg-transparent`} />;
};

/* ======== Main App ======== */
function App() {
  const [store, setStore] = useState(() => {
    const loaded = safeLoad();
    if (loaded && loaded.version >= 1) {
      // Fix polarity if missing
      loaded.missions = ensurePolarityOnList(loaded.missions || []);
      if (!loaded.currentWeek || !loaded.currentWeek.templateSnapshot) {
        loaded.currentWeek = newWeekFromTemplate(loaded.missions, new Date());
      } else {
        loaded.currentWeek.templateSnapshot = ensurePolarityOnList(loaded.currentWeek.templateSnapshot);
        ensureArraysMatchWeights(loaded.currentWeek);
        loaded.currentWeek.totals = computeWeekTotals(loaded.currentWeek);
      }
      loaded.version = VERSION;
      return loaded;
    }
    return makeFreshStore();
  });
  const [tab, setTab] = useState("dash"); // dash | report | template
  const [toast, setToast] = useState("");

  // Keep current week aligned to this Monday..Sunday; if weekId mismatches, roll a new one but keep template
  useEffect(() => {
    const nowId = buildWeekId(new Date());
    if (store.currentWeek.weekId !== nowId) {
      const fresh = newWeekFromTemplate(store.missions, new Date());
      setStore((s) => {
        const next = deepCopy(s);
        next.currentWeek = fresh;
        next.currentWeek.totals = computeWeekTotals(next.currentWeek);
        return next;
      });
    }
    // eslint-disable-next-line
  }, []);

  // Save to localStorage
  useEffect(() => {
    const copy = deepCopy(store);
    safeSave(copy);
  }, [store]);

  // Derived
  const perDayPossible = useMemo(
    () => dayPossibleFromTemplate(store.currentWeek.templateSnapshot),
    [store.currentWeek.templateSnapshot]
  );
  const totals = useMemo(
    () => computeWeekTotals(store.currentWeek),
    [store.currentWeek]
  );

  // Find today's index (default to 0 if out of range)
  const todayIdx = (() => {
    const todayISO = toISODate(new Date());
    const idx = store.currentWeek.dayEntries.findIndex((d) => d.dateISO === todayISO);
    return idx >= 0 ? idx : 0;
  })();

  /* ===== Actions ===== */
  const cycleOrder = [0, 1, -1, 0.5];
  const nextDotValue = (v) => {
    const i = cycleOrder.indexOf(v);
    return cycleOrder[(i + 1) % cycleOrder.length];
    // Spec order: empty → green(1) → redX(-1) → half(0.5) → empty
  };

  const cycleDot = (missionId, dotIdx) => {
    setStore((s) => {
      const next = deepCopy(s);
      const week = next.currentWeek;
      ensureArraysMatchWeights(week);
      const entry = week.dayEntries[todayIdx];
      const arr = entry.pointsByMission[missionId] || [];
      const cur = arr[dotIdx] ?? 0;
      arr[dotIdx] = nextDotValue(cur);
      entry.pointsByMission[missionId] = arr;
      week.totals = computeWeekTotals(week);
      return next;
    });
  };

  const setTodayNote = (txt) => {
    setStore((s) => {
      const next = deepCopy(s);
      next.currentWeek.dayEntries[todayIdx].note = txt;
      return next;
    });
  };

  const addMission = () => {
    const id = uid();
    const m = {
      id,
      name: "New Mission",
      weight: 3,
      active: true,
      hiddenOnShare: false,
      polarity: "pos",
    };
    setStore((s) => {
      const next = deepCopy(s);
      next.missions.push(m);
      // Add to snapshot
      next.currentWeek.templateSnapshot.push({ ...m });
      // Add arrays to each day
      next.currentWeek.dayEntries.forEach((d) => {
        d.pointsByMission[id] = Array.from({ length: m.weight }, () => 0);
      });
      next.currentWeek.totals = computeWeekTotals(next.currentWeek);
      return next;
    });
    setToast("Mission added");
    dismissToast();
  };

  const updateMission = (id, patch) => {
    setStore((s) => {
      const next = deepCopy(s);
      // Master
      const idx = next.missions.findIndex((x) => x.id === id);
      if (idx >= 0) next.missions[idx] = { ...next.missions[idx], ...patch };
      // Snapshot
      const j = next.currentWeek.templateSnapshot.findIndex((x) => x.id === id);
      if (j >= 0) next.currentWeek.templateSnapshot[j] = { ...next.currentWeek.templateSnapshot[j], ...patch };
      // Ensure arrays length if weight changed
      ensureArraysMatchWeights(next.currentWeek);
      next.currentWeek.totals = computeWeekTotals(next.currentWeek);
      return next;
    });
  };

  const deleteMission = (id) => {
    setStore((s) => {
      const next = deepCopy(s);
      next.missions = next.missions.filter((m) => m.id !== id);
      next.currentWeek.templateSnapshot = next.currentWeek.templateSnapshot.filter((m) => m.id !== id);
      next.currentWeek.dayEntries.forEach((d) => {
        delete d.pointsByMission[id];
      });
      next.currentWeek.totals = computeWeekTotals(next.currentWeek);
      return next;
    });
    setToast("Mission deleted");
    dismissToast();
  };

  const finalizeWeek = () => {
    setStore((s) => {
      const next = deepCopy(s);
      const week = next.currentWeek;
      // Clear previous bonuses before re-applying
      week.dayEntries.forEach((d) => {
        d.streakApplied = 0;
        d.earnedBonus = 0;
        d.mulligan = false;
      });
      week.totals.mulliganUsed = false;

      // Apply streak bonuses
      const perDayPossible = dayPossibleFromTemplate(week.templateSnapshot);
      let streakLen = 0;
      for (let i = 0; i < week.dayEntries.length; i++) {
        const day = week.dayEntries[i];
        const baseEarn = (() => {
          const activeIds = new Set(week.templateSnapshot.filter(m => m.active).map(m => m.id));
          let e = 0;
          Object.entries(day.pointsByMission).forEach(([mid, arr]) => {
            if (!activeIds.has(mid)) return;
            for (const v of arr) e += mapDotToEarn(v);
          });
          return e;
        })();
        const pct = perDayPossible ? baseEarn / perDayPossible : 0;
        if (pct >= 0.8) {
          streakLen += 1;
          if (streakLen >= 3) {
            const mult = Math.min(1.1 + 0.05 * (streakLen - 3), 1.3);
            const bonus = Math.floor(baseEarn * (mult - 1));
            day.streakApplied = bonus;
          }
        } else {
          streakLen = 0;
        }
      }

      // Mulligan (after streak)
      let minIdx = 0;
      let minVal = Infinity;
      for (let i = 0; i < week.dayEntries.length; i++) {
        const v = computeDayEarn(week.dayEntries[i], week.templateSnapshot);
        if (v < minVal) {
          minVal = v;
          minIdx = i;
        }
      }
      const sixty = Math.ceil(perDayPossible * 0.6);
      if (minVal < sixty && perDayPossible > 0) {
        const need = sixty - minVal;
        if (need > 0) {
          week.dayEntries[minIdx].earnedBonus = need;
          week.dayEntries[minIdx].mulligan = true;
          week.totals.mulliganUsed = true;
        }
      }

      // Totals
      week.totals = computeWeekTotals(week);

      // Archive
      next.history = [deepCopy(week), ...(next.history || [])].slice(0, 100);

      // Start fresh week (next Monday after archived Sunday)
      const nextMonday = (() => {
        const end = parseISO(week.endISO);
        const d = new Date(end);
        d.setDate(end.getDate() + 1); // Monday after Sunday
        return d;
      })();
      const fresh = newWeekFromTemplate(next.missions, nextMonday);
      next.currentWeek = fresh;
      next.currentWeek.totals = computeWeekTotals(next.currentWeek);

      setToast("Week finalized. New week started.");
      dismissToast();

      // Go to report tab
      setTab("report");

      return next;
    });
  };

  const dismissToast = () => {
    window.clearTimeout(dismissToast._t);
    dismissToast._t = window.setTimeout(() => setToast(""), 2000);
  };

  // Energy (today + weekly avg)
  const energyToday = useMemo(() => computeEnergyForDay(store.currentWeek.dayEntries[todayIdx], store.currentWeek.templateSnapshot), [store, todayIdx]);
  const weeklyEnergyAvg = useMemo(() => {
    const vals = store.currentWeek.dayEntries.map((d) => computeEnergyForDay(d, store.currentWeek.templateSnapshot).energy);
    const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    return avg;
  }, [store]);

  /* ======== Screens ======== */

  const Dashboard = () => {
    const activeMissions = store.currentWeek.templateSnapshot.filter((m) => m.active);
    const today = store.currentWeek.dayEntries[todayIdx];

    return (
      <div className="grid lg:grid-cols-[2fr_1fr] gap-6">
        <div className="space-y-6">
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <H className="text-2xl">Next Level Ultra</H>
                <div className="text-sub">{formatWeekRange(store.currentWeek.startISO, store.currentWeek.endISO)}</div>
              </div>
              <div className="flex items-center gap-3">
                {store.settings.avatarUrl ? (
                  <img src={store.settings.avatarUrl} className="w-9 h-9 rounded-full object-cover" alt="avatar" />
                ) : (
                  <div className="w-9 h-9 rounded-full bg-neutral-800 flex items-center justify-center text-sm">{(store.settings.displayName||"P1").slice(0,2).toUpperCase()}</div>
                )}
                <div className="text-sm text-sub">{store.settings.displayName}</div>
              </div>
            </div>
            <Sep />
            <div className="flex items-end justify-between gap-4">
              <div className="flex-1">
                <div className="flex items-center justify-between text-sm mb-2">
                  <div>Week Score</div>
                  <div className="text-sub">{totals.earned} / {totals.possible} ({totals.pct.toFixed(1)}%)</div>
                </div>
                <Progress value={totals.possible ? (totals.earned / totals.possible) * 100 : 0} />
              </div>
              <Btn className="whitespace-nowrap" onClick={finalizeWeek}>Finalize Week Now</Btn>
            </div>
          </Card>

          <Card className="p-5">
            <H className="mb-4">Today</H>
            <div className="space-y-4">
              {activeMissions.map((m) => {
                const arr = today.pointsByMission[m.id] || [];
                const earned = arr.reduce((a, v) => a + mapDotToEarn(v), 0);
                return (
                  <div key={m.id} className="rounded-xl p-3 bg-neutral-900/60 ring-1 ring-neutral-800">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm px-2 py-0.5 rounded-full ring-1 ring-neutral-700 bg-neutral-800 text-sub">{m.polarity === "pos" ? "Positive" : "Negative"}</span>
                        <div className="font-medium">{m.name}</div>
                      </div>
                      <div className="text-sm text-sub">{earned}/{m.weight}</div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {Array.from({ length: m.weight }).map((_, idx) => {
                        const val = arr[idx] ?? 0;
                        return (
                          <Dot
                            key={idx}
                            state={val}
                            title="Tap to cycle"
                            onClick={() => cycleDot(m.id, idx)}
                          />
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-5">
              <label className="text-sm text-sub block mb-1">Add Note</label>
              <Textarea value={store.currentWeek.dayEntries[todayIdx].note || ""} onChange={(e) => setTodayNote(e.target.value)} placeholder="How did today go?" />
            </div>

            <div className="mt-5 flex items-center justify-between text-sm">
              <div className="text-sub">Today: <strong className="text-ink">{computeDayEarn(today, store.currentWeek.templateSnapshot)}</strong> / {perDayPossible}</div>
              <div className="text-sub">Best day: {store.currentWeek.totals.bestDayISO || store.currentWeek.startISO}</div>
            </div>
          </Card>
        </div>

        {/* Energy */}
        <Card className="p-5 h-fit sticky top-4">
          <H className="mb-4">Energy</H>
          <div className="flex items-center gap-4">
            <div className="w-8 h-40 rounded-lg bg-neutral-800 overflow-hidden ring-1 ring-neutral-700">
              <div className="w-full bg-emerald-500 transition-all" style={{ height: `${Math.round(energyToday.energy * 100)}%` }} />
            </div>
            <div className="text-sm space-y-1">
              <div>Energy Today: <span className="font-medium">{Math.round(energyToday.energy * 100)}%</span></div>
              <div className="text-sub">Pos cores: {Math.round(energyToday.posRatio * 100)}%</div>
              <div className="text-sub">Neg drain: {Math.round(energyToday.negPenalty * 100)}%</div>
              <Sep />
              <div>Weekly Avg: <span className="font-medium">{Math.round(weeklyEnergyAvg * 100)}%</span></div>
            </div>
          </div>
        </Card>
      </div>
    );
  };

  const Report = () => {
    const week = store.history[0] || store.currentWeek; // show last finalized if available
    const tmpl = week.templateSnapshot;
    const perDayPossible = dayPossibleFromTemplate(tmpl);
    const missionBar = (m) => {
      // Sum across 7 days
      let sum = 0;
      week.dayEntries.forEach((d) => {
        const arr = d.pointsByMission[m.id] || [];
        sum += arr.reduce((a, v) => a + mapDotToEarn(v), 0);
      });
      const possible = m.weight * 7;
      const pct = possible ? (sum / possible) * 100 : 0;
      return { sum, possible, pct };
    };
    const badge = (() => {
      const p = week.totals.pct || 0;
      if (p >= 90) return "Platinum";
      if (p >= 80) return "Gold";
      if (p >= 70) return "Silver";
      if (p >= 60) return "Bronze";
      return "Rookie";
    })();

    const [wins, setWins] = useState("");
    const [ls, setLs] = useState("");
    const [lessons, setLessons] = useState("");

    const copyCaption = async () => {
      const title = `WEEK REPORT: ${formatWeekRange(week.startISO, week.endISO)} · ${badge} (${week.totals.pct.toFixed(1)}%)`;
      const energyAvg = (() => {
        const vals = week.dayEntries.map((d) => computeEnergyForDay(d, tmpl).energy);
        const avg = vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) : 0;
        return avg;
      })();
      const lines = [];
      lines.push(title);
      lines.push(`Energy (avg): ${energyAvg}%`);
      lines.push(`Score: ${week.totals.earned} / ${week.totals.possible}`);
      if (week.totals.mulliganUsed) lines.push("Mulligan used: ✅");
      lines.push("");
      if (wins.trim()) { lines.push("Wins:"); lines.push(wins.trim()); lines.push(""); }
      if (ls.trim()) { lines.push("L's:"); lines.push(ls.trim()); lines.push(""); }
      if (lessons.trim()) { lines.push("Lessons:"); lines.push(lessons.trim()); lines.push(""); }
      lines.push("#NextLevel #Missions #WeeklyReport");
      try {
        await navigator.clipboard.writeText(lines.join("\n"));
        setToast("Caption copied");
        dismissToast();
      } catch {
        setToast("Copy failed");
        dismissToast();
      }
    };

    return (
      <div className="grid lg:grid-cols-2 gap-6">
        <Card className="p-5">
          <H className="mb-1">Report Card</H>
          <div className="text-sub text-sm mb-4">{formatWeekRange(week.startISO, week.endISO)}</div>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl bg-neutral-900 p-3 ring-1 ring-neutral-800">
              <div className="text-sub">Points</div>
              <div className="text-xl font-semibold">{week.totals.earned} / {week.totals.possible}</div>
            </div>
            <div className="rounded-xl bg-neutral-900 p-3 ring-1 ring-neutral-800">
              <div className="text-sub">Completion</div>
              <div className="text-xl font-semibold">{week.totals.pct.toFixed(1)}%</div>
            </div>
            <div className="rounded-xl bg-neutral-900 p-3 ring-1 ring-neutral-800">
              <div className="text-sub">Best Day</div>
              <div className="text-xl font-semibold">{week.totals.bestDayISO || week.startISO}</div>
            </div>
            <div className="rounded-xl bg-neutral-900 p-3 ring-1 ring-neutral-800">
              <div className="text-sub">Badge</div>
              <div className="text-xl font-semibold">{badge}</div>
            </div>
          </div>

          <Sep />
          <H className="mb-3">Mission Summary</H>
          <div className="space-y-3">
            {tmpl.filter(m => !m.hiddenOnShare).map((m) => {
              const stat = missionBar(m);
              return (
                <div key={m.id}>
                  <div className="flex items-center justify-between text-sm mb-1">
                    <div className="truncate">{m.name}</div>
                    <div className="text-sub">{stat.sum}/{stat.possible}</div>
                  </div>
                  <Progress value={stat.pct} />
                </div>
              );
            })}
          </div>
        </Card>

        <div className="space-y-6">
          <Card className="p-5">
            <H className="mb-3">Reflection</H>
            <div className="space-y-3">
              <Textarea value={wins} onChange={(e)=>setWins(e.target.value)} placeholder="Wins..." />
              <Textarea value={ls} onChange={(e)=>setLs(e.target.value)} placeholder="L's..." />
              <Textarea value={lessons} onChange={(e)=>setLessons(e.target.value)} placeholder="Lessons..." />
            </div>
            <div className="mt-4 flex gap-3">
              <Btn onClick={copyCaption}>Copy Caption</Btn>
              <Btn className="bg-neutral-800" onClick={()=>setTab("dash")}>Back to Dashboard</Btn>
            </div>
          </Card>

          <Card className="p-5">
            <H className="mb-3">History (latest 5)</H>
            <div className="space-y-2 text-sm">
              {(store.history||[]).slice(0,5).map((w, i) => (
                <div key={w.weekId} className="flex items-center justify-between rounded-xl bg-neutral-900 px-3 py-2 ring-1 ring-neutral-800">
                  <div>{formatWeekRange(w.startISO, w.endISO)}</div>
                  <div className="text-sub">{w.totals.earned}/{w.totals.possible} ({w.totals.pct.toFixed(1)}%)</div>
                </div>
              ))}
              {(!store.history || store.history.length === 0) && (
                <div className="text-sub">No finalized weeks yet.</div>
              )}
            </div>
          </Card>
        </div>
      </div>
    );
  };

  const TemplateSettings = () => {
    const [name, setName] = useState(store.settings.displayName || "");
    const [avatarUrl, setAvatarUrl] = useState(store.settings.avatarUrl || "");
    const saveSettings = () => {
      setStore((s) => {
        const next = deepCopy(s);
        next.settings.displayName = name;
        next.settings.avatarUrl = avatarUrl;
        return next;
      });
      setToast("Settings saved");
      dismissToast();
    };

    const missions = store.currentWeek.templateSnapshot;

    return (
      <div className="space-y-6">
        <Card className="p-5">
          <div className="flex items-center justify-between">
            <H>Template & Settings</H>
            <Btn onClick={finalizeWeek}>Finalize Week Now</Btn>
          </div>
          <Sep />
          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <label className="text-sm text-sub">Display Name</label>
              <Input value={name} onChange={(e)=>setName(e.target.value)} placeholder="Your name" />
            </div>
            <div>
              <label className="text-sm text-sub">Avatar URL</label>
              <Input value={avatarUrl} onChange={(e)=>setAvatarUrl(e.target.value)} placeholder="https://..." />
            </div>
          </div>
          <div className="mt-3">
            <Btn onClick={saveSettings}>Save Settings</Btn>
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between mb-3">
            <H>Missions</H>
            <Btn onClick={addMission}>Add Mission</Btn>
          </div>
          <div className="grid gap-3">
            {missions.map((m) => (
              <div key={m.id} className="rounded-xl bg-neutral-900 p-3 ring-1 ring-neutral-800">
                <div className="grid md:grid-cols-5 gap-2 md:gap-3 items-center">
                  <Input
                    className="md:col-span-2"
                    value={m.name}
                    onChange={(e) => updateMission(m.id, { name: e.target.value })}
                    placeholder="Mission name"
                  />
                  <Select value={m.weight} onChange={(e)=>updateMission(m.id, { weight: parseInt(e.target.value,10) })}>
                    {Array.from({ length: 7 }, (_,i)=>i+1).map(n=><option key={n} value={n}>{n} / day</option>)}
                  </Select>
                  <Select value={m.polarity} onChange={(e)=>updateMission(m.id,{ polarity: e.target.value })}>
                    <option value="pos">Positive</option>
                    <option value="neg">Negative</option>
                  </Select>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-2 text-sm">
                      <input type="checkbox" className="accent-emerald-500" checked={!!m.active} onChange={(e)=>updateMission(m.id,{ active: e.target.checked })} />
                      Active
                    </label>
                    <label className="inline-flex items-center gap-2 text-sm">
                      <input type="checkbox" className="accent-emerald-500" checked={!!m.hiddenOnShare} onChange={(e)=>updateMission(m.id,{ hiddenOnShare: e.target.checked })} />
                      Hide
                    </label>
                    <Btn className="bg-red-600/20 hover:bg-red-600/30 ring-red-700 text-red-300 ml-auto" onClick={()=>deleteMission(m.id)}>Delete</Btn>
                  </div>
                </div>
                <div className="mt-2 text-xs text-sub">
                  Weight changes will pad/trim current week dots automatically.
                </div>
              </div>
            ))}
            {missions.length === 0 && <div className="text-sub text-sm">No missions. Add one to get started.</div>}
          </div>
        </Card>
      </div>
    );
  };

  /* ======== Layout ======== */
  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      {/* Top Nav */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xl font-semibold">NL Ultra</span>
          <span className="text-xs text-sub px-2 py-0.5 rounded-full ring-1 ring-neutral-700">PWA</span>
        </div>
        <div className="flex items-center gap-2">
          <Btn className={tab==="dash"?"ring-emerald-700 bg-neutral-800":""} onClick={()=>setTab("dash")}>Dashboard</Btn>
          <Btn className={tab==="report"?"ring-emerald-700 bg-neutral-800":""} onClick={()=>setTab("report")}>Report</Btn>
          <Btn className={tab==="template"?"ring-emerald-700 bg-neutral-800":""} onClick={()=>setTab("template")}>Template & Settings</Btn>
        </div>
      </div>

      {tab === "dash" && <Dashboard />}
      {tab === "report" && <Report />}
      {tab === "template" && <TemplateSettings />}

      {/* Footer actions */}
      <div className="mt-10 text-center text-xs text-sub">
        <div>Week {store.currentWeek.weekId}</div>
        <div className="mt-1">Data stored locally · No backend</div>
      </div>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50">
          <div className="px-4 py-2 rounded-xl bg-neutral-900 ring-1 ring-neutral-700 shadow">
            {toast}
          </div>
        </div>
      )}
    </div>
  );
}

/* ======== Mount ======== */
ReactDOM.createRoot(document.getElementById("root")).render(<App />);
