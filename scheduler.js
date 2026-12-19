// scheduler.js
// Generador de horarios por sección basado en ASIGNACIONES (docente × curso × sección).
//
// Restricciones DURAS (nunca se violan):
//  1. Un docente no dicta en dos secciones a la misma hora.
//  2. Una sección no tiene dos cursos a la misma hora.
//  3. Cada curso recibe exactamente sus horas semanales (o se reporta lo que faltó).
//  4. El docente solo trabaja los días que tiene disponibles.
//  5. El docente no supera sus horas máximas semanales.
//  6. Un curso no tiene más de 2 horas el mismo día en una sección.
//  7. El recreo no tiene clases.
// Restricciones BLANDAS (se optimizan): repartir el curso en la semana, bloques dobles
// contiguos, evitar ventanas en la jornada, equilibrar la carga diaria del docente y
// diversificar entre secciones.

const DEFAULT_MAX_HOURS = 24;
const MAX_PER_DAY = 2;

export function buildTimeSlots(cfg) {
  const days = cfg.days || ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes"];
  const [h0, m0] = (cfg.startTime || "07:45").split(":").map(Number);
  const dur = Number(cfg.hourDurationMin || 45);
  const blocks = Number(cfg.blocksPerDay || 8);
  const breakAfter = Number(cfg.breakAfterBlock || 4);
  const breakDur = Number(cfg.breakDurationMin || 25);
  const fmt = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

  const slots = [];
  let cur = h0 * 60 + m0;
  for (let b = 1; b <= blocks; b++) {
    const start = fmt(cur);
    cur += dur;
    const end = fmt(cur);
    slots.push({ block: b, isBreak: false, start, end, label: `${start} - ${end}` });
    if (b === breakAfter && b < blocks) {
      const bStart = fmt(cur);
      cur += breakDur;
      const bEnd = fmt(cur);
      slots.push({ block: `${b}-recreo`, isBreak: true, start: bStart, end: bEnd, label: `${bStart} - ${bEnd} (Recreo)` });
    }
  }
  return { days, slots };
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param sections    [{id, room}]
 * @param courses     [{id, name, hoursPerWeek}]
 * @param assignments [{sectionId, courseId, teacherEmail, teacherName, hours?}]
 * @param teachers    [{email, name, availability:[dayIdx], maxHours, active}]
 */
export function generateSmartSchedule({ sections, courses, assignments = [], teachers = [], cfg, attempts = 40, seed = 20270301 }) {
  const { days, slots } = buildTimeSlots(cfg);
  const blocks = slots.filter((s) => !s.isBreak);
  const D = days.length;
  const B = blocks.length;
  const lower = (s) => String(s || "").trim().toLowerCase();

  const tMap = {};
  teachers.forEach((t) => { tMap[lower(t.email)] = t; });
  const asgMap = {};
  assignments.forEach((a) => { asgMap[`${a.sectionId}_${a.courseId}`] = a; });

  const teacherInfo = (email) => {
    const t = tMap[email];
    const avail = Array.isArray(t?.availability) && t.availability.length ? t.availability.map(Number) : days.map((_, i) => i);
    const max = Number(t?.maxHours) > 0 ? Number(t.maxHours) : DEFAULT_MAX_HOURS;
    return { avail, max, known: Boolean(t), active: t ? t.active !== false : false, name: t?.name || "" };
  };

  // Un "trabajo" = un curso de una sección con sus horas semanales
  const jobs = [];
  sections.forEach((sec, si) => {
    courses.forEach((c) => {
      const a = asgMap[`${sec.id}_${c.id}`];
      const hours = Number(a?.hours ?? c.hoursPerWeek) || 0;
      if (hours <= 0) return;
      const email = lower(a?.teacherEmail);
      jobs.push({ key: `${sec.id}|${c.id}`, sec, si, course: c, hours, email, teacherName: a?.teacherName || tMap[email]?.name || "" });
    });
  });

  const assignedTotal = {};
  jobs.forEach((j) => { if (j.email) assignedTotal[j.email] = (assignedTotal[j.email] || 0) + j.hours; });
  const info = {};
  Object.keys(assignedTotal).forEach((e) => { info[e] = teacherInfo(e); });

  function attempt(rand) {
    const empty = () => Array.from({ length: D }, () => Array(B).fill(null));
    const secGrid = {};
    sections.forEach((s) => { secGrid[s.id] = empty(); });
    const teaGrid = {};
    const teaHours = {};
    const teaDay = {};
    Object.keys(info).forEach((e) => { teaGrid[e] = empty(); teaHours[e] = 0; teaDay[e] = Array(D).fill(0); });
    const cnt = {};
    jobs.forEach((j) => { cnt[j.key] = Array(D).fill(0); });

    const tSlot = (e, d, b) => !e || (info[e].known && info[e].active && info[e].avail.includes(d) && !teaGrid[e][d][b]);
    const canNew = (j, d, b) =>
      !secGrid[j.sec.id][d][b] && cnt[j.key][d] < MAX_PER_DAY && tSlot(j.email, d, b) &&
      (!j.email || teaHours[j.email] < info[j.email].max);
    const canMove = (j, d, b) => !secGrid[j.sec.id][d][b] && cnt[j.key][d] < MAX_PER_DAY && tSlot(j.email, d, b);

    const place = (j, d, b) => {
      const en = { job: j, d, b };
      secGrid[j.sec.id][d][b] = en;
      cnt[j.key][d]++;
      if (j.email) { teaGrid[j.email][d][b] = en; teaHours[j.email]++; teaDay[j.email][d]++; }
      return en;
    };
    const unplace = (en) => {
      const j = en.job;
      secGrid[j.sec.id][en.d][en.b] = null;
      cnt[j.key][en.d]--;
      if (j.email) { teaGrid[j.email][en.d][en.b] = null; teaHours[j.email]--; teaDay[j.email][en.d]--; }
    };

    const score = (j, d, b) => {
      let s = rand() * 0.6;
      const c = cnt[j.key][d];
      s += c * 3; // repartir el curso en la semana
      const g = secGrid[j.sec.id][d];
      if (c > 0) {
        const adj = (b > 0 && g[b - 1]?.job === j) || (b < B - 1 && g[b + 1]?.job === j);
        s += adj ? -2 : 2; // si repite el día, que sea bloque doble contiguo
      }
      let f = 0;
      while (f < B && g[f]) f++;
      s += Math.max(0, b - f) * 0.8; // evitar ventanas
      if (j.email) s += teaDay[j.email][d] * 0.4; // equilibrar la carga diaria del docente
      s += ((d - (j.si % D) + D) % D) * 0.05; // diversificar entre secciones
      if (j.hours >= 5) s += b * 0.15; // cursos pesados, más temprano
      return s;
    };

    // Mueve la clase `en` a otro bloque libre (sin ocupar `ban`). Devuelve true si pudo.
    const relocate = (en, ban) => {
      const j = en.job, od = en.d, ob = en.b;
      unplace(en);
      let best = null, bs = Infinity;
      for (let d = 0; d < D; d++) for (let b = 0; b < B; b++) {
        if ((d === ban[0] && b === ban[1]) || (d === od && b === ob)) continue;
        if (canMove(j, d, b)) { const s = score(j, d, b); if (s < bs) { bs = s; best = [d, b]; } }
      }
      if (!best) { place(j, od, ob); return false; }
      place(j, best[0], best[1]);
      return true;
    };

    // Reparación de profundidad 1: libera un bloque moviendo la clase que lo bloquea.
    const repair = (j) => {
      const cands = [];
      for (let d = 0; d < D; d++) {
        if (cnt[j.key][d] >= MAX_PER_DAY) continue;
        if (j.email && !info[j.email].avail.includes(d)) continue;
        for (let b = 0; b < B; b++) {
          const secBusy = secGrid[j.sec.id][d][b];
          const teaBusy = j.email ? teaGrid[j.email][d][b] : null;
          if (secBusy && teaBusy) continue; // doble bloqueo: no se resuelve moviendo una sola clase
          if (!secBusy && !teaBusy) continue;
          cands.push([d, b, secBusy || teaBusy]);
        }
      }
      for (let i = cands.length - 1; i > 0; i--) { const k = Math.floor(rand() * (i + 1)); [cands[i], cands[k]] = [cands[k], cands[i]]; }
      for (const [d, b, blocker] of cands) {
        if (j.email && teaHours[j.email] >= info[j.email].max) return false;
        if (blocker.job === j) continue;
        if (relocate(blocker, [d, b])) {
          if (canNew(j, d, b)) { place(j, d, b); return true; }
        }
      }
      return false;
    };

    // Orden: primero los trabajos cuyos docentes están más cargados (más restringidos)
    const order = jobs
      .map((j) => {
        const cap = j.email ? Math.max(1, Math.min(info[j.email].max, info[j.email].avail.length * B)) : 1;
        return { j, k: (j.email ? assignedTotal[j.email] / cap : 0) + rand() * 0.3 };
      })
      .sort((a, b) => b.k - a.k)
      .map((x) => x.j);

    const missing = new Map();
    for (const j of order) {
      for (let u = 0; u < j.hours; u++) {
        let best = null, bs = Infinity;
        for (let d = 0; d < D; d++) for (let b = 0; b < B; b++) {
          if (canNew(j, d, b)) { const s = score(j, d, b); if (s < bs) { bs = s; best = [d, b]; } }
        }
        if (best) { place(j, best[0], best[1]); continue; }
        if (repair(j)) continue;
        missing.set(j.key, (missing.get(j.key) || 0) + 1);
      }
    }
    let unplaced = 0;
    missing.forEach((v) => { unplaced += v; });
    return { secGrid, teaHours, missing, unplaced };
  }

  let best = null;
  let used = 0;
  for (let i = 0; i < attempts; i++) {
    used++;
    const res = attempt(rng(seed + i * 7919));
    if (!best || res.unplaced < best.unplaced) best = res;
    if (best.unplaced === 0) break;
  }

  const entries = [];
  sections.forEach((sec) => {
    for (let d = 0; d < D; d++) for (let b = 0; b < B; b++) {
      const en = best.secGrid[sec.id][d][b];
      if (!en) continue;
      const j = en.job;
      const sl = blocks[b];
      entries.push({
        id: `${sec.id}-${d}-${sl.block}`,
        sectionId: sec.id, dayIdx: d, day: days[d], block: sl.block, start: sl.start, end: sl.end,
        courseId: j.course.id, courseName: j.course.name,
        teacherEmail: j.email, teacherName: j.teacherName, room: sec.room || "",
      });
    }
  });

  const conflicts = [];
  jobs.forEach((j) => {
    const miss = best.missing.get(j.key);
    if (!miss) return;
    let reason = "No hay bloques libres sin cruces. Reduce la carga del docente o asigna otro docente.";
    if (j.email) {
      const inf = info[j.email];
      if (!inf.known || !inf.active) {
        reason = `${j.teacherName || j.email} no existe o está inactivo. Reasigna la materia.`;
      } else if (assignedTotal[j.email] > inf.max) {
        reason = `${j.teacherName || j.email} tiene ${assignedTotal[j.email]} h asignadas y su máximo es ${inf.max} h.`;
      } else if (inf.avail.length * B < assignedTotal[j.email]) {
        reason = `${j.teacherName || j.email} solo está disponible ${inf.avail.length} día(s) y no alcanza para sus ${assignedTotal[j.email]} h.`;
      }
    }
    conflicts.push({ sectionId: j.sec.id, courseId: j.course.id, courseName: j.course.name, teacherEmail: j.email, missingHours: miss, reason });
  });

  const warnings = [];
  jobs.forEach((j) => {
    if (!j.email) warnings.push({ type: "sin_docente", sectionId: j.sec.id, courseName: j.course.name, hours: j.hours });
  });
  Object.keys(info).forEach((e) => {
    if (!info[e].known || !info[e].active) warnings.push({ type: "docente_inactivo", teacherEmail: e, hours: assignedTotal[e] });
    else if (assignedTotal[e] > info[e].max) warnings.push({ type: "sobrecarga", teacherEmail: e, hours: assignedTotal[e], max: info[e].max });
  });

  const requiredHours = jobs.reduce((a, j) => a + j.hours, 0);
  const teacherLoad = Object.keys(info).map((e) => ({
    email: e, name: info[e].name || tMap[e]?.name || e, assigned: assignedTotal[e], placed: best.teaHours[e] || 0, max: info[e].max,
  })).sort((a, b) => b.placed - a.placed);

  return {
    entries,
    conflicts,
    warnings,
    stats: {
      totalSections: sections.length,
      requiredHours,
      placedHours: entries.length,
      totalAssignedBlocks: entries.length,
      totalConflicts: conflicts.length,
      attempts: used,
      teacherLoad,
    },
    generatedAt: Date.now(),
  };
}
