// validators.js
// Validaciones centralizadas de asignaciones, horarios por intervalos y calificaciones.

const lower = (s) => String(s || "").trim().toLowerCase();

export function toMinutes(hhmm) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(hhmm || "").trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function intervalsOverlap(startA, endA, startB, endB) {
  const a0 = toMinutes(startA);
  const a1 = toMinutes(endA);
  const b0 = toMinutes(startB);
  const b1 = toMinutes(endB);
  if (a0 === null || a1 === null || b0 === null || b1 === null) return false;
  return a0 < b1 && b0 < a1;
}

export function validateTimeRange(start, end, { minDuration = 15, maxDuration = 240 } = {}) {
  const s = toMinutes(start);
  const e = toMinutes(end);
  if (s === null) return { ok: false, error: "La hora de inicio debe tener formato HH:MM (ej. 08:00)." };
  if (e === null) return { ok: false, error: "La hora de finalización debe tener formato HH:MM (ej. 09:30)." };
  const duration = e - s;
  if (duration <= 0) return { ok: false, error: "La hora de finalización debe ser posterior a la hora de inicio." };
  if (duration < minDuration) return { ok: false, error: `La duración mínima de una clase es de ${minDuration} minutos.` };
  if (duration > maxDuration) return { ok: false, error: `La duración máxima de una clase es de ${maxDuration} minutos.` };
  return { ok: true, startMin: s, endMin: e, duration };
}

export function validateAssignment({ sectionId, courseId, teacherEmail, sections = [], courses = [], staff = [], assignments = [], allowReplace = true }) {
  const sec = sections.find((s) => s.id === sectionId);
  if (!sec) return { ok: false, error: `La sección "${sectionId}" no existe.` };

  const course = courses.find((c) => c.id === courseId);
  if (!course) return { ok: false, error: `La asignatura "${courseId}" no existe.` };

  const email = lower(teacherEmail);
  if (!email) return { ok: false, error: "Debes seleccionar un profesor." };

  const teacher = staff.find((t) => lower(t.email) === email);
  if (!teacher) return { ok: false, error: `El profesor "${email}" no existe en la plantilla.` };
  if (teacher.role !== "profesor") return { ok: false, error: `${teacher.name} no tiene el rol de profesor.` };
  if (teacher.active === false) return { ok: false, error: `El profesor ${teacher.name} se encuentra inactivo.` };

  const existing = assignments.find((a) => a.sectionId === sectionId && a.courseId === courseId);
  if (existing && !allowReplace) {
    if (lower(existing.teacherEmail) === email) {
      return { ok: false, error: `${teacher.name} ya está asignado a ${course.name} en la sección ${sectionId}.` };
    }
    return { ok: false, error: `La asignatura ${course.name} en ${sectionId} ya tiene un profesor asignado (${existing.teacherName || existing.teacherEmail}).` };
  }

  return { ok: true, section: sec, course, teacher };
}

export function validateScheduleEntry(entry, { sections = [], courses = [], staff = [], assignments = [], existingEntries = [], ignoreEntryId = null, checkAvailability = true } = {}) {
  const sectionId = String(entry.sectionId || "").trim();
  const courseId = String(entry.courseId || "").trim();
  const teacherEmail = lower(entry.teacherEmail);
  const dayIdx = Number(entry.dayIdx);

  if (!Number.isInteger(dayIdx) || dayIdx < 0 || dayIdx > 6) {
    return { ok: false, error: "El día de la semana seleccionado no es válido." };
  }

  const sec = sections.find((s) => s.id === sectionId);
  if (!sec) return { ok: false, error: `La sección "${sectionId}" no existe.` };

  const course = courses.find((c) => c.id === courseId);
  if (!course) return { ok: false, error: `La asignatura "${courseId}" no existe.` };

  const timeCheck = validateTimeRange(entry.start, entry.end);
  if (!timeCheck.ok) return timeCheck;

  if (!teacherEmail) return { ok: false, error: "Debes indicar un profesor responsable." };
  const teacher = staff.find((t) => lower(t.email) === teacherEmail);
  if (!teacher) return { ok: false, error: `El profesor "${teacherEmail}" no existe.` };
  if (teacher.role !== "profesor") return { ok: false, error: `${teacher.name} no tiene rol de profesor.` };
  if (teacher.active === false) return { ok: false, error: `El profesor ${teacher.name} está inactivo.` };

  const asg = assignments.find((a) => a.sectionId === sectionId && a.courseId === courseId);
  if (!asg) {
    return { ok: false, error: `No existe asignación académica de ${course.name} para la sección ${sectionId}. Asígnala primero.` };
  }
  if (lower(asg.teacherEmail) !== teacherEmail) {
    return { ok: false, error: `${teacher.name} no está asignado para enseñar ${course.name} en ${sectionId} (docente asignado: ${asg.teacherName || asg.teacherEmail}).` };
  }

  if (checkAvailability && Array.isArray(teacher.availability) && teacher.availability.length > 0) {
    if (!teacher.availability.map(Number).includes(dayIdx)) {
      return { ok: false, error: `${teacher.name} no tiene disponibilidad configurada para ese día.` };
    }
  }

  for (const other of existingEntries) {
    if (ignoreEntryId && other.id === ignoreEntryId) continue;
    if (Number(other.dayIdx) !== dayIdx) continue;

    if (
      other.sectionId === sectionId &&
      other.courseId === courseId &&
      other.start === entry.start &&
      other.end === entry.end
    ) {
      return { ok: false, error: `Horario duplicado: ${course.name} ya está programado en ${sectionId} de ${entry.start} a ${entry.end}.` };
    }

    if (other.sectionId === sectionId && intervalsOverlap(entry.start, entry.end, other.start, other.end)) {
      return {
        ok: false,
        error: `Cruce en sección ${sectionId}: ya tiene ${other.courseName || other.courseId} de ${other.start} a ${other.end}.`,
      };
    }

    if (lower(other.teacherEmail) === teacherEmail && intervalsOverlap(entry.start, entry.end, other.start, other.end)) {
      return {
        ok: false,
        error: `Cruce de horario para ${teacher.name}: ya dicta en sección ${other.sectionId} (${other.courseName || other.courseId}) de ${other.start} a ${other.end}.`,
      };
    }
  }

  return { ok: true, section: sec, course, teacher, assignment: asg };
}

export function validateGradeWrite({ actorRole, actorEmail, sectionId, courseId, studentEmail, score, period, assignments = [], staff = [], students = [] }) {
  const nScore = Number(score);
  if (score === "" || score === null || score === undefined || Number.isNaN(nScore) || nScore < 0 || nScore > 20) {
    return { ok: false, error: "La calificación debe estar en la escala de 0 a 20." };
  }
  if (!["B1", "B2", "B3", "B4"].includes(period)) {
    return { ok: false, error: "El periodo académico no es válido." };
  }

  const email = lower(actorEmail);
  if (actorRole === "profesor") {
    const teacher = staff.find((t) => lower(t.email) === email);
    if (staff.length && (!teacher || teacher.active === false || teacher.role !== "profesor")) {
      return { ok: false, error: "Tu cuenta docente no está activa." };
    }
    const asg = assignments.find((a) => a.sectionId === sectionId && a.courseId === courseId && lower(a.teacherEmail) === email);
    if (!asg) {
      return { ok: false, error: "No estás autorizado para calificar esta asignatura en esta sección." };
    }
  } else if (actorRole !== "director") {
    return { ok: false, error: "No tienes permisos para registrar o modificar calificaciones." };
  }

  if (studentEmail && students.length) {
    const st = students.find((s) => lower(s.email) === lower(studentEmail) && s.sectionId === sectionId);
    if (!st) return { ok: false, error: `El alumno no pertenece a la sección ${sectionId}.` };
    if (st.active === false) return { ok: false, error: `El alumno ${st.name} está dado de baja.` };
  }

  return { ok: true, score: nScore };
}
