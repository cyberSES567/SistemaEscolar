import { CONFIG } from "./config.js";
import { data, isCloud, isDevMode } from "./data.js";
import { buildTimeSlots, generateSmartSchedule } from "./scheduler.js";
import {
  toMinutes, validateAssignment, validateScheduleEntry, validateGradeWrite,
  WEIGHT_KEYS, mapCategoryToWeightKey, validateWeights, computeWeightedAverage,
  getAchievementLevel, validateEvaluation,
} from "./validators.js";

/* ====================== utilidades ====================== */
const $app = document.getElementById("app");
const $modal = document.getElementById("modal");
const $toasts = document.getElementById("toasts");

const EYE_OPEN_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-6.5 0-10-7-10-7a18.5 18.5 0 0 1 5.06-5.94"/><path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;
const pwInput = (attrs) => `<div class="pw-wrap"><input type="password" ${attrs}><button type="button" class="pw-toggle" data-act="togglePw" aria-label="Mostrar u ocultar contraseña" title="Mostrar u ocultar contraseña">${EYE_OPEN_SVG}</button></div>`;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const lower = (s) => String(s || "").trim().toLowerCase();
const slug = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const avg = (arr) => {
  const a = arr.map(Number).filter((n) => !Number.isNaN(n));
  return a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null;
};
const byName = (a, b) => String(a.name || "").localeCompare(String(b.name || ""), "es");
const DAYS = CONFIG.scheduleDefaults.days;

function gradeBand(score) {
  const n = Number(score);
  if (score === null || score === undefined || score === "" || Number.isNaN(n)) return { label: "Sin nota", cls: "" };
  const bands = [...CONFIG.gradingScale.bands].sort((a, b) => b.min - a.min);
  return bands.find((b) => n >= b.min) || { label: "Rendimiento desaprobatorio", cls: "bad" };
}

function peruNow() {
  return new Date(new Date().toLocaleString("en-US", { timeZone: CONFIG.timezone }));
}
function peruToday() {
  const p = peruNow();
  return `${p.getFullYear()}-${String(p.getMonth() + 1).padStart(2, "0")}-${String(p.getDate()).padStart(2, "0")}`;
}

function safeUrl(u) {
  const s = String(u || "");
  if (/^https:\/\/res\.cloudinary\.com\/awzutojp\//.test(s)) return s;
  if (/^https:\/\/firebasestorage\.googleapis\.com\//.test(s)) return s;
  if (isDevMode() && s.startsWith("data:")) return s;
  return "";
}

function renderAttachments(list, legacyUrl = "") {
  const items = Array.isArray(list) ? list : [];
  const all = items.length ? items : (legacyUrl ? [{ name: "Archivo adjunto", url: legacyUrl }] : []);
  if (!all.length) return "";
  return `<div class="row" style="gap:6px;margin-top:6px">${all.map((f) => {
    const u = safeUrl(f.url);
    if (!u) return "";
    const isImg = /^image\//.test(f.mime || "") || /\.(jpe?g|png|webp)$/i.test(f.name || "");
    return `<a class="btn sm ghost" style="flex:0 0 auto" href="${esc(u)}" target="_blank" rel="noopener noreferrer" download="${esc(f.name || "archivo")}">${isImg ? "🖼️" : "📄"} ${esc(f.name || "Descargar")}</a>`;
  }).join("")}</div>`;
}

const AUTH_ERRORS = {
  "auth/invalid-credential": "Correo o contraseña incorrectos.",
  "auth/wrong-password": "Correo o contraseña incorrectos.",
  "auth/user-not-found": "No existe una cuenta con ese correo.",
  "auth/invalid-email": "El correo no es válido.",
  "auth/email-already-in-use": "Ese correo ya está registrado en Firebase.",
  "auth/weak-password": "La contraseña es muy débil (mínimo 6 caracteres).",
  "auth/too-many-requests": "Demasiados intentos. Espera unos minutos.",
  "auth/requires-recent-login": "Por seguridad, vuelve a iniciar sesión e inténtalo de nuevo.",
  "auth/network-request-failed": "Sin conexión. Revisa tu internet.",
  "auth/operation-not-allowed": "El método de correo y contraseña no está habilitado en Firebase.",
};
function fmtErr(e) {
  const code = e?.code || "";
  if (AUTH_ERRORS[code]) return AUTH_ERRORS[code];
  if (code === "permission-denied" || /permission|insufficient/i.test(e?.message || "")) return "No tienes permiso para realizar esta acción.";
  return e?.message || "Ocurrió un error inesperado.";
}

function toast(msg, type = "", title = "") {
  const el = document.createElement("div");
  el.className = "toast " + type;
  if (title) { const b = document.createElement("b"); b.textContent = title; el.appendChild(b); }
  el.appendChild(document.createTextNode(msg));
  $toasts.appendChild(el);
  setTimeout(() => el.remove(), 5000);
}

const opts = (items, sel) => items.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(sel) ? "selected" : ""}>${esc(l)}</option>`).join("");
const tbl = (heads, rows) => `<div class="card tbl-wrap"><table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows || `<tr><td colspan="${heads.length}" class="muted">Sin registros.</td></tr>`}</tbody></table></div>`;
const progress = (value, max) => {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return `<div class="prog ${value > max ? "over" : ""}"><span style="width:${pct}%"></span></div>`;
};

/* ====================== estado ====================== */
const EMPTY = () => ({
  sections: [], staff: [], students: [], parents: [], courses: [], assignments: [], evaluations: [], gradingConfigs: [],
  modules: [], tasks: [], submissions: [], grades: [], attendance: [], conduct: [], announcements: [], schedules: [],
  tramites: [], auditLogs: [],
});

const S = {
  user: null,
  role: null,
  loading: true,
  tab: null,
  ...EMPTY(),
  schoolSettings: {
    tramitesEnabled: false,
    strictMode: false,
    academicYear: CONFIG.academicYear,
    activePeriod: "B1",
    gradingModel: "weighted",
    emptyCategoryPolicy: "exclude",
    defaultWeights: { examenes: 40, practicas: 30, tareas: 20, participacion: 10 },
  },
  periodFilter: null,
  selectedCourse: "",
  selectedSection: "",
  selectedChildEmail: "",
  annFilter: "all",
  profAsg: "",
  profPeriod: "",
  profEvalType: "all",
  alumnoActFilter: "all",
  asgView: "section",
  asgSection: "",
  asgTeacher: "",
  studFilter: "",
  schedSection: "",
  schedTeacher: "",
  schedView: "section",
  draft: null,
  busy: false,
  errCols: [],
  diag: null,
};

function resetState() {
  Object.assign(S, EMPTY(), {
    role: null, tab: null, periodFilter: null, selectedCourse: "", selectedSection: "", selectedChildEmail: "", annFilter: "all",
    profAsg: "", profPeriod: "", profEvalType: "all", alumnoActFilter: "all",
    asgView: "section", asgSection: "", asgTeacher: "", studFilter: "", schedSection: "", schedTeacher: "", draft: null, busy: false, errCols: [], diag: null,
    schoolSettings: {
      tramitesEnabled: false, strictMode: false, academicYear: CONFIG.academicYear, activePeriod: "B1",
      gradingModel: "weighted", emptyCategoryPolicy: "exclude",
      defaultWeights: { examenes: 40, practicas: 30, tareas: 20, participacion: 10 },
    },
  });
}

/* ====================== ciberseguridad (rate-limit, inactividad, sanitización) ====================== */
let lastAuthError = "";
const MAX_AUTH_FAILS = 5;
const AUTH_LOCK_MS = 60 * 1000;
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

function checkAuthLock() {
  const until = Number(sessionStorage.getItem("auth_lock_until") || 0);
  if (until > Date.now()) return Math.ceil((until - Date.now()) / 1000);
  if (until) sessionStorage.removeItem("auth_lock_until");
  return 0;
}
function recordAuthFail() {
  const count = Number(sessionStorage.getItem("auth_fail_count") || 0) + 1;
  sessionStorage.setItem("auth_fail_count", String(count));
  if (count >= MAX_AUTH_FAILS) {
    sessionStorage.setItem("auth_lock_until", String(Date.now() + AUTH_LOCK_MS));
    sessionStorage.setItem("auth_fail_count", "0");
  }
}
function clearAuthFail() {
  sessionStorage.removeItem("auth_fail_count");
  sessionStorage.removeItem("auth_lock_until");
}

let idleTimer = null;
let lastActivityPing = 0;
function resetIdleTimer() {
  if (!S.user) return;
  const now = Date.now();
  if (now - lastActivityPing < 5000) return;
  lastActivityPing = now;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (S.user) {
      data.logout();
      toast("Sesión cerrada automáticamente por inactividad (30 min).", "bad");
    }
  }, IDLE_TIMEOUT_MS);
}
["click", "keydown", "mousemove", "scroll", "touchstart"].forEach((ev) => {
  window.addEventListener(ev, resetIdleTimer, { passive: true });
});

const myEmail = () => lower(S.user?.email);
const isOwnerUser = () => myEmail() === lower(CONFIG.ownerEmail);
const activePeriod = () => S.schoolSettings.activePeriod || "B1";
const strictOn = () => S.schoolSettings.strictMode === true;
const schedCfg = () => ({ ...CONFIG.scheduleDefaults, ...(CONFIG.shifts[CONFIG.scheduleDefaults.shift] || {}) });

/* ====================== render (conserva lo que el usuario está escribiendo) ====================== */
let rafId = null;
function formKey(el) {
  const f = el.closest("form[data-form]");
  return f ? `${f.dataset.form}|${f.dataset.id || ""}|${el.name}|${el.type === "radio" ? el.value : ""}` : null;
}
function captureForms() {
  const st = {};
  $app.querySelectorAll("form[data-form] input, form[data-form] select, form[data-form] textarea").forEach((el) => {
    if (!el.name || el.type === "file" || el.type === "hidden") return;
    const k = formKey(el);
    if (!k) return;
    st[k] = el.type === "checkbox" || el.type === "radio" ? { checked: el.checked } : { value: el.value };
  });
  const a = document.activeElement;
  const focus = a && $app.contains(a) && a.name ? { key: formKey(a), start: a.selectionStart, end: a.selectionEnd } : null;
  return { st, focus };
}
function restoreForms(snap) {
  $app.querySelectorAll("form[data-form] input, form[data-form] select, form[data-form] textarea").forEach((el) => {
    if (!el.name || el.type === "file" || el.type === "hidden") return;
    const v = snap.st[formKey(el)];
    if (!v) return;
    if ("checked" in v) el.checked = v.checked;
    else if (el.tagName === "SELECT") { if ([...el.options].some((o) => o.value === v.value)) el.value = v.value; }
    else el.value = v.value;
  });
  if (snap.focus) {
    const el = [...$app.querySelectorAll("form[data-form] [name]")].find((x) => formKey(x) === snap.focus.key);
    if (el) {
      el.focus();
      try { if (snap.focus.start != null) el.setSelectionRange(snap.focus.start, snap.focus.end); } catch { /* tipos sin selección */ }
    }
  }
}
function render() {
  const snap = captureForms();
  $app.innerHTML = view();
  restoreForms(snap);
}
function scheduleRender() {
  if (rafId) return;
  rafId = requestAnimationFrame(() => { rafId = null; render(); });
}
function resetForm(form) {
  const sel = `form[data-form="${form.dataset.form}"]${form.dataset.id ? `[data-id="${CSS.escape(form.dataset.id)}"]` : ""}`;
  form.reset();
  const live = document.querySelector(sel);
  if (live && live !== form) live.reset();
}

/* ====================== navegación ====================== */
const NAV = {
  alumno: [["inicio", "Inicio"], ["aula", "Aula Virtual"], ["actividades", "Mis actividades"], ["horario", "Horario"], ["notas", "Mis calificaciones"], ["comunicados", "Notificaciones"], ["tramites", "Trámites"]],
  apoderado: [["inicio", "Resumen"], ["notas", "Notas"], ["asistencia", "Asistencia"], ["tareas", "Tareas"], ["horario", "Horario y Tutor"], ["comunicados", "Notificaciones"]],
  profesor: [["inicio", "Inicio"], ["alumnos", "Mis Alumnos"], ["evaluaciones", "Evaluaciones"], ["cursos", "Módulos"], ["tareas", "Tareas"], ["notas", "Notas"], ["asistencia", "Asistencia"], ["horario", "Horario"], ["reportes", "Reportes"]],
  director: [["inicio", "Dashboard"], ["colegio", "Colegio"], ["docentes", "Docentes"], ["asignaciones", "Asignaciones"], ["alumnos", "Alumnos"], ["apoderados", "Apoderados"], ["horarios", "Horarios"], ["comunicados", "Notificaciones"], ["academico", "Evaluaciones"], ["ajustes", "Ajustes"], ["auditoria", "Auditoría"]],
  secretaria: [["inicio", "Inicio"], ["alumnos", "Matrículas"], ["apoderados", "Apoderados"], ["conducta", "Conducta"], ["tramites", "Trámites"], ["comunicados", "Notificaciones"]],
};

const ROLE_LABEL = { alumno: "Alumno", apoderado: "Apoderado", profesor: "Profesor", director: "Director", secretaria: "Secretaría" };

/* ====================== observadores de datos ====================== */
let unsubs = [];
let scopeUnsubs = [];
let scopeKey = "";
let roleUnsub = null;

const onWatchErr = (col) => (err) => {
  if (!S.errCols.includes(col)) S.errCols.push(col);
  if (S.errCols.length === 1) toast(`No se pudo cargar ${col}: ${fmtErr(err)}`, "bad");
  if (!S.diag) {
    S.diag = { pending: true };
    data.claims().then((c) => { S.diag = c || {}; scheduleRender(); }).catch(() => { S.diag = {}; scheduleRender(); });
  }
  scheduleRender();
};

function errBanner() {
  if (!S.errCols.length) return "";
  const d = S.diag && !S.diag.pending ? S.diag : null;
  return `<div class="alert"><b>No se pudieron leer datos de Firebase</b> (${S.errCols.map(esc).join(", ")}).
    <p class="muted" style="margin:6px 0">${d ? `Sesión que ve Firebase: <b>${esc(d.email || "—")}</b> · acceso: <b>${esc(d.provider || "—")}</b>.` : "Revisando la sesión…"}</p>
    <p class="muted">Causas más comunes: (1) las reglas actualizadas de <b>Firestore</b> (<code>firerules.json</code>) aún no están publicadas en la consola de Firebase (la primera línea de servicio debe decir <code>service cloud.firestore</code>); (2) la cuenta no tiene un rol activo en la base de datos.</p>
    <button class="btn sm" data-act="retryLoad" style="margin-top:8px">Reintentar</button></div>`;
}

function stopScope() {
  scopeUnsubs.forEach((u) => { try { u(); } catch { /* ya cerrado */ } });
  scopeUnsubs = [];
  scopeKey = "";
}
function stopWatchers() {
  unsubs.forEach((u) => { try { u(); } catch { /* ya cerrado */ } });
  unsubs = [];
  stopScope();
}
function stopRoleWatch() { if (roleUnsub) { roleUnsub(); roleUnsub = null; } }

// Datos acotados a la sección del alumno o a la sección que el profesor está trabajando.
function rescope() {
  let key = "";
  if (S.role === "alumno") { const st = currentStudent(); key = st ? `a:${st.sectionId}` : "a:"; }
  else if (S.role === "apoderado") { const st = currentChild(); key = st ? `ap:${st.email}:${st.sectionId}` : "ap:"; }
  else if (S.role === "profesor") key = `p:${S.selectedSection || ""}`;
  else return;
  if (key === scopeKey) return;
  stopScope();
  scopeKey = key;
  const add = (col, k, where) => scopeUnsubs.push(data.watch(col, (rows) => { S[k] = rows; scheduleRender(); }, where, onWatchErr(col)));

  if (S.role === "alumno") {
    const st = currentStudent();
    if (!st) return;
    add("modules", "modules", ["sectionId", st.sectionId]);
    add("tasks", "tasks", ["sectionId", st.sectionId]);
    add("evaluations", "evaluations", ["sectionId", st.sectionId]);
    scopeUnsubs.push(data.watchDoc("schedules", st.sectionId, (doc) => { S.schedules = doc ? [doc] : []; scheduleRender(); }, onWatchErr("schedules")));
  } else if (S.role === "apoderado") {
    const st = currentChild();
    if (!st) return;
    const em = lower(st.email);
    add("grades", "grades", ["studentEmail", em]);
    add("attendance", "attendance", ["studentEmail", em]);
    add("submissions", "submissions", ["studentEmail", em]);
    add("conduct", "conduct", ["studentEmail", em]);
    add("tasks", "tasks", ["sectionId", st.sectionId]);
    add("evaluations", "evaluations", ["sectionId", st.sectionId]);
    scopeUnsubs.push(data.watchDoc("schedules", st.sectionId, (doc) => { S.schedules = doc ? [doc] : []; scheduleRender(); }, onWatchErr("schedules")));
  } else {
    S.students = []; S.grades = []; S.attendance = []; S.submissions = [];
    const sec = S.selectedSection;
    if (!sec) return;
    add("students", "students", ["sectionId", sec]);
    add("grades", "grades", ["sectionId", sec]);
    add("attendance", "attendance", ["sectionId", sec]);
    add("submissions", "submissions", ["sectionId", sec]);
  }
}

function startWatchers(role, u) {
  stopWatchers();
  const w = (col, key, where = null, o = null) => {
    unsubs.push(data.watch(col, (rows) => {
      S[key] = rows;
      if (key === "students" && S.role === "alumno") rescope();
      if (key === "assignments" && S.role === "profesor") ensureProfSelection();
      scheduleRender();
    }, where, onWatchErr(col), o));
  };

  unsubs.push(data.watchDoc("settings", "school", (doc) => {
    if (doc) S.schoolSettings = { ...S.schoolSettings, ...doc };
    scheduleRender();
  }, onWatchErr("settings")));

  w("sections", "sections");
  w("courses", "courses");
  w("assignments", "assignments");
  w("gradingConfigs", "gradingConfigs");
  w("announcements", "announcements", null, { orderBy: ["date", "desc"], limit: 30 });

  const email = lower(u.email);
  if (role === "alumno") {
    w("students", "students", ["email", email]);
    w("submissions", "submissions", ["studentEmail", email]);
    w("grades", "grades", ["studentEmail", email]);
    w("attendance", "attendance", ["studentEmail", email]);
    w("conduct", "conduct", ["studentEmail", email]);
    w("tramites", "tramites", ["studentEmail", email]);
  } else if (role === "apoderado") {
    unsubs.push(data.watchDoc("parents", email || "_", async (parDoc) => {
      S.parents = parDoc ? [parDoc] : [];
      const emails = Array.isArray(parDoc?.studentEmails) ? parDoc.studentEmails.map(lower).filter(Boolean) : [];
      const loaded = [];
      for (const se of emails) {
        try {
          let st = await data.get("students", se).catch(() => null);
          if (!st) {
            const matches = await data.list("students", ["email", se]);
            st = matches[0] || null;
          }
          if (st) loaded.push(st);
        } catch (err) {
          onWatchErr("students")(err);
        }
      }
      S.students = loaded;
      if (!loaded.some((x) => lower(x.email) === lower(S.selectedChildEmail))) {
        S.selectedChildEmail = lower(loaded[0]?.email || "");
      }
      rescope();
      scheduleRender();
    }, onWatchErr("parents")));
  } else if (role === "profesor") {
    w("modules", "modules");
    w("tasks", "tasks");
    w("evaluations", "evaluations");
    unsubs.push(data.watch("schedules", (rows) => { S.schedules = rows; scheduleRender(); }, null, onWatchErr("schedules")));
  } else if (role === "secretaria") {
    w("students", "students");
    w("parents", "parents");
    w("conduct", "conduct");
    w("tramites", "tramites");
  } else if (role === "director") {
    w("staff", "staff");
    w("students", "students");
    w("parents", "parents");
    w("evaluations", "evaluations");
    w("tasks", "tasks");
    w("submissions", "submissions");
    w("grades", "grades");
    w("tramites", "tramites");
    unsubs.push(data.watch("schedules", (rows) => { S.schedules = rows; scheduleRender(); }, null, onWatchErr("schedules")));
    w("auditLogs", "auditLogs", null, { orderBy: ["at", "desc"], limit: 200 });
  }
}

/* ====================== sesión y roles ====================== */
function enterRole(role, u) {
  if (S.role === role) return;
  S.role = role;
  S.tab = (NAV[role] || NAV.alumno)[0][0];
  startWatchers(role, u);
}

async function rejectUnauthorizedUser(msg) {
  recordAuthFail();
  lastAuthError = msg;
  toast("Cuenta no existe", "bad");
  await data.logout();
}

async function handleUser(u) {
  stopRoleWatch();
  stopWatchers();
  resetState();
  S.user = u;
  if (!u) { S.loading = false; scheduleRender(); return; }
  S.loading = true;
  scheduleRender();
  resetIdleTimer();

  if (isDevMode() && u.demoRole) {
    lastAuthError = "";
    clearAuthFail();
    enterRole(u.demoRole, u);
    S.loading = false;
    scheduleRender();
    return;
  }

  const email = lower(u.email);
  if (email === lower(CONFIG.ownerEmail)) {
    lastAuthError = "";
    clearAuthFail();
    enterRole("director", u);
    S.loading = false;
    scheduleRender();
    return;
  }

  try {
    const [staffDoc, stuDoc, parDoc] = await Promise.all([
      data.get("staff", email).catch(() => null),
      data.get("students", email).catch(() => null),
      data.get("parents", email).catch(() => null),
    ]);

    if (staffDoc && staffDoc.active !== false && NAV[staffDoc.role]) {
      lastAuthError = "";
      clearAuthFail();
      enterRole(staffDoc.role, u);
      S.loading = false;
      scheduleRender();
      return;
    }

    let validStudent = stuDoc && stuDoc.active !== false ? stuDoc : null;
    if (!validStudent) {
      const stuList = await data.list("students", ["email", email]).catch(() => []);
      validStudent = stuList.find((x) => x.active !== false) || null;
    }
    if (validStudent) {
      lastAuthError = "";
      clearAuthFail();
      enterRole("alumno", u);
      S.loading = false;
      scheduleRender();
      return;
    }

    if (parDoc && parDoc.active !== false) {
      lastAuthError = "";
      clearAuthFail();
      enterRole("apoderado", u);
      S.loading = false;
      scheduleRender();
      return;
    }

    await rejectUnauthorizedUser(`Cuenta no existe (${email}). Solicita a Dirección que registre tu correo en la base de datos del colegio.`);
  } catch (err) {
    await rejectUnauthorizedUser("No se pudo verificar tu cuenta en la base de datos del colegio.");
  }
}
data.onAuth(handleUser);

async function logAudit(action, target) {
  try {
    await data.set("auditLogs", data.newId(), {
      actorEmail: myEmail() || "sistema",
      actorRole: S.role,
      action,
      target: String(target ?? ""),
      at: data.stamp(),
      dateStr: new Date().toLocaleString("es-PE", { timeZone: CONFIG.timezone }),
    });
  } catch (e) {
    console.warn("Audit log error:", e);
  }
}

/* ====================== helpers de dominio ====================== */
const sectionSort = (a, b) => String(a.id).localeCompare(String(b.id), "es", { numeric: true });
const getSections = () => [...S.sections].sort(sectionSort);
const getCourses = () => {
  const order = CONFIG.mineduAreas.map((a) => `cur-${a.id}`);
  const idx = (c) => (order.indexOf(c.id) >= 0 ? order.indexOf(c.id) : 99);
  return [...S.courses].sort((a, b) => idx(a) - idx(b) || byName(a, b));
};
const profesores = () => S.staff.filter((s) => s.role === "profesor" && s.active !== false).sort(byName);
const courseById = (id) => S.courses.find((c) => c.id === id);
const asgId = (sectionId, courseId) => `${sectionId}_${courseId}`;
const asgFor = (sectionId, courseId) => S.assignments.find((a) => a.id === asgId(sectionId, courseId));
const asgHours = (a) => Number(a.hours ?? courseById(a.courseId)?.hoursPerWeek ?? 0);
const teacherLoad = (email) => S.assignments.filter((a) => lower(a.teacherEmail) === lower(email)).reduce((s, a) => s + asgHours(a), 0);
const teacherMax = (t) => (Number(t?.maxHours) > 0 ? Number(t.maxHours) : 24);
const requiredAssignments = () => getSections().length * getCourses().filter((c) => Number(c.hoursPerWeek) > 0).length;

function currentStudent() {
  return S.students.find((s) => lower(s.email) === myEmail()) || null;
}
function currentChild() {
  if (!S.students.length) return null;
  return S.students.find((s) => lower(s.email) === lower(S.selectedChildEmail)) || S.students[0];
}
function sectionSchedule(id) { return S.schedules.find((s) => s.id === id) || null; }
const myAsg = () => S.assignments.filter((a) => lower(a.teacherEmail) === myEmail()).sort((a, b) => sectionSort({ id: a.sectionId }, { id: b.sectionId }) || String(a.courseName).localeCompare(String(b.courseName), "es"));
const mySections = () => [...new Set(myAsg().map((a) => a.sectionId))];
const tutorSections = () => getSections().filter((s) => lower(s.tutorEmail) === myEmail()).map((s) => s.id);
function attSections() {
  const t = tutorSections();
  const all = strictOn() ? t : [...new Set([...mySections(), ...t])];
  return all.sort((a, b) => sectionSort({ id: a }, { id: b }));
}

function ensureProfSelection() {
  if (S.role !== "profesor") return;
  if (S.tab === "asistencia") {
    const secs = attSections();
    if (!secs.includes(S.selectedSection)) S.selectedSection = secs[0] || "";
  } else {
    const mine = myAsg();
    if (!mine.some((a) => a.id === S.profAsg)) S.profAsg = mine[0]?.id || "";
    const a = mine.find((x) => x.id === S.profAsg);
    S.selectedSection = a ? a.sectionId : (tutorSections()[0] || "");
  }
  rescope();
}

function asgSignature() {
  const str = [...S.assignments.map((a) => `${a.id}:${lower(a.teacherEmail)}`), ...S.courses.map((c) => `${c.id}:${c.hoursPerWeek}`)].sort().join("|");
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return String(h >>> 0);
}

function currentClassForSection(sectionId) {
  const sched = sectionSchedule(sectionId);
  if (!sched || !sched.entries?.length) return { status: "none", msg: "Horario aún no publicado por Dirección." };
  const p = peruNow();
  const dayIdx = p.getDay() - 1;
  if (dayIdx < 0 || dayIdx > 4) return { status: "none", msg: "Hoy no hay clases programadas (fin de semana)." };
  const hhmm = `${String(p.getHours()).padStart(2, "0")}:${String(p.getMinutes()).padStart(2, "0")}`;
  const today = sched.entries.filter((e) => e.dayIdx === dayIdx).sort((a, b) => a.start.localeCompare(b.start));
  const now = today.find((e) => hhmm >= e.start && hhmm < e.end);
  if (now) return { status: "now", entry: now };
  const next = today.find((e) => e.start > hhmm);
  if (next) return { status: "next", entry: next };
  return { status: "none", msg: "Jornada escolar finalizada por hoy." };
}

function allPublishedEntries() {
  return S.schedules.filter((s) => s.id !== "_meta" && s.id !== "published").flatMap((s) => s.entries || []);
}

function scheduleGrid(entries, mode, { editable = false } = {}) {
  const { days, slots } = buildTimeSlots(schedCfg());
  const stdKeys = new Set(slots.filter((s) => !s.isBreak).map((s) => `${s.start}-${s.end}`));
  const hasCustom = entries.some((e) => !stdKeys.has(`${e.start}-${e.end}`));

  if (!hasCustom) {
    return `<div class="card tbl-wrap"><table>
      <thead><tr><th>Hora</th>${days.map((d) => `<th>${d}</th>`).join("")}</tr></thead>
      <tbody>${slots.map((sl) => {
        if (sl.isBreak) return `<tr><td class="sched-break">${sl.label}</td><td colspan="${days.length}" class="sched-break">RECREO</td></tr>`;
        return `<tr><td><b>${sl.start}–${sl.end}</b></td>${days.map((_, d) => {
          const cellEntries = entries.filter((x) => Number(x.dayIdx) === d && (Number(x.block) === sl.block || (x.start === sl.start && x.end === sl.end)));
          if (!cellEntries.length) return "<td>—</td>";
          return `<td>${cellEntries.map((e) => renderSchedCell(e, mode, editable)).join("")}</td>`;
        }).join("")}</tr>`;
      }).join("")}</tbody></table></div>`;
  }

  // Vista con intervalos personalizados ordenados cronológicamente
  const timeRows = [];
  const seen = new Set();
  [...entries]
    .sort((a, b) => (toMinutes(a.start) ?? 0) - (toMinutes(b.start) ?? 0) || (toMinutes(a.end) ?? 0) - (toMinutes(b.end) ?? 0))
    .forEach((e) => {
      const k = `${e.start}-${e.end}`;
      if (!seen.has(k)) { seen.add(k); timeRows.push({ start: e.start, end: e.end }); }
    });

  return `<div class="card tbl-wrap"><table>
    <thead><tr><th>Horario</th>${days.map((d) => `<th>${d}</th>`).join("")}</tr></thead>
    <tbody>${timeRows.map((tr) => `<tr><td><b>${esc(tr.start)}–${esc(tr.end)}</b></td>${days.map((_, d) => {
      const cellEntries = entries.filter((x) => Number(x.dayIdx) === d && x.start === tr.start && x.end === tr.end);
      if (!cellEntries.length) return "<td>—</td>";
      return `<td>${cellEntries.map((e) => renderSchedCell(e, mode, editable)).join("")}</td>`;
    }).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function renderSchedCell(e, mode, editable) {
  const sub = mode === "teacher" ? `Sección ${esc(e.sectionId)}` : esc(e.teacherName || "Sin docente");
  const room = e.room ? ` · ${esc(e.room)}` : "";
  const btns = editable
    ? `<div style="margin-top:4px;display:flex;gap:4px"><button class="btn sm ghost" style="padding:2px 6px;font-size:.7rem" data-act="editSchedEntry" data-section="${esc(e.sectionId)}" data-id="${esc(e.id)}" title="Editar bloque">✏️</button><button class="btn sm bad" style="padding:2px 6px;font-size:.7rem" data-act="delSchedEntry" data-section="${esc(e.sectionId)}" data-id="${esc(e.id)}" title="Eliminar bloque">🗑️</button></div>`
    : "";
  return `<div class="sched-cell" style="margin-bottom:4px"><b>${esc(e.courseName)}</b><div class="muted" style="font-size:.72rem">${sub}${room}</div>${btns}</div>`;
}

/* ====================== vistas comunes ====================== */
function loginView() {
  const dev = isDevMode();
  const lockSec = checkAuthLock();
  return `<header class="top">
    <div class="brand">Portal Colegio<small>${esc(CONFIG.schoolName)} · ${CONFIG.academicYear}</small></div>
    <div class="sp"></div>
    ${dev ? `<span class="chip warn">Modo Local</span>` : ""}
  </header>
  <section class="hero">
    <span class="pill">Portal Académico · Secundaria</span>
    <h1>Gestión Educativa Integral para Secundaria.</h1>
    <p>Accede a tus clases, horarios, calificaciones y comunicados institucionales desde un solo lugar.</p>
    ${dev ? `
      <div class="card" style="max-width:740px;margin:0 auto 22px;text-align:left">
        <h3 style="margin-bottom:8px">Acceso rápido de prueba (Modo Local)</h3>
        <div class="row">
          <button class="btn" data-act="demo" data-role="alumno">🎓 Alumno</button>
          <button class="btn ghost" data-act="demo" data-role="apoderado">👨‍👩‍👧 Apoderado</button>
          <button class="btn ghost" data-act="demo" data-role="profesor">👨‍🏫 Profesor</button>
          <button class="btn ghost" data-act="demo" data-role="director">🏛️ Director</button>
          <button class="btn ghost" data-act="demo" data-role="secretaria">🗂️ Secretaría</button>
        </div>
      </div>` : ""}
    <div class="card login-card">
      <h3 style="margin-bottom:12px">Iniciar sesión</h3>
      ${lastAuthError ? `<div class="alert" style="border-left-color:var(--bad);background:rgba(248,113,113,.12);border-color:rgba(248,113,113,.4)"><b>Acceso denegado</b><p class="muted" style="margin-top:4px;color:#fecaca">${esc(lastAuthError)}</p></div>` : ""}
      ${lockSec > 0 ? `<div class="alert"><b>Protección activa:</b> demasiados intentos fallidos. Espera ${lockSec}s para volver a intentar.</div>` : ""}
      <form data-form="loginEmail" class="stack" style="margin-bottom:12px">
        <label class="lbl" style="margin:0">Correo institucional
          <input name="email" type="email" required autocomplete="email" placeholder="usuario@colegio.edu.pe">
        </label>
        <label class="lbl" style="margin:0">Contraseña
          ${pwInput(`name="password" required autocomplete="current-password" placeholder="••••••••"`)}
        </label>
        <button class="btn big full" type="submit" ${lockSec > 0 ? "disabled" : ""}>Ingresar al portal</button>
      </form>
      <p class="muted" style="font-size:.8rem;text-align:center">Ingresa con el correo y la contraseña creados por Dirección en Firebase. Si no tienes acceso, solicítalo al administrador.</p>
    </div>
  </section>`;
}

function verifyView() {
  return `<header class="top"><div class="brand">Portal Colegio<small>${esc(CONFIG.schoolName)}</small></div><div class="sp"></div><button class="btn ghost sm" data-act="logout">Salir</button></header>
  <main class="wrap"><div class="card" style="max-width:520px;margin:40px auto;text-align:center">
    <h2>Verifica tu correo</h2>
    <p class="muted" style="margin:10px 0 16px">Enviamos un enlace de verificación a <b>${esc(S.user.email)}</b>. Ábrelo y luego pulsa el botón de abajo. Sin verificar no podrás ver información del colegio.</p>
    <div class="row"><button class="btn" data-act="checkVerif">Ya verifiqué mi correo</button><button class="btn ghost" data-act="resendVerif">Reenviar correo</button></div>
  </div></main>`;
}

function topbar() {
  const u = S.user;
  return `<header class="top">
    <div class="brand">Portal Colegio<small>${esc(CONFIG.schoolName)} · ${S.schoolSettings.academicYear || CONFIG.academicYear}</small></div>
    <div class="sp"></div>
    <span class="badge">${esc(ROLE_LABEL[S.role] || "")}</span>
    <div class="avatar" title="${esc(u.email || u.name)}">${esc((u.name || "U")[0].toUpperCase())}</div>
    <button class="btn ghost sm" data-act="openSettings" title="Configuración y contraseña">⚙ <span class="top-lbl">Config.</span></button>
    <button class="btn ghost sm" data-act="logout">Salir</button>
  </header>`;
}

function nav() {
  return `<nav class="tabs">${(NAV[S.role] || []).map(([k, l]) => `<button class="${S.tab === k ? "on" : ""}" data-act="tab" data-t="${k}">${l}</button>`).join("")}</nav>`;
}

const noEnroll = () => `<div class="alert"><b>Tu matrícula aún no está registrada.</b><p class="muted" style="margin-top:4px">El correo ${esc(S.user.email)} no figura en la lista de estudiantes. Pide a Secretaría que te matricule con este mismo correo.</p></div>`;
const noAsg = () => `<div class="alert"><b>Aún no tienes cursos asignados.</b><p class="muted" style="margin-top:4px">Dirección debe asignarte cursos y secciones en el panel de Asignaciones.</p></div>`;

function courseAverages(grades) {
  const map = new Map();
  grades.forEach((g) => { if (!map.has(g.courseName)) map.set(g.courseName, []); map.get(g.courseName).push(g.score); });
  return [...map.entries()].map(([name, scores]) => ({ name, avg: avg(scores), n: scores.length })).sort((a, b) => a.name.localeCompare(b.name, "es"));
}

function courseWeights(sectionId, courseId) {
  const cfg = S.gradingConfigs.find((c) => c.id === `${sectionId}_${courseId}`);
  return cfg?.weights || S.schoolSettings.defaultWeights || { examenes: 40, practicas: 30, tareas: 20, participacion: 10 };
}

function effectiveCourseAverage(grades, sectionId, courseId) {
  const model = S.schoolSettings.gradingModel || "weighted";
  const policy = S.schoolSettings.emptyCategoryPolicy || "exclude";
  if (model === "weighted" && sectionId && courseId) {
    return computeWeightedAverage(grades, courseWeights(sectionId, courseId), { policy });
  }
  const av = avg(grades.map((g) => g.score));
  return {
    average: av,
    breakdown: [],
    policy: "simple",
    totalGrades: grades.length,
  };
}

function formatBreakdown(res) {
  if (!res || !res.breakdown?.length) return "Promedio simple";
  const parts = res.breakdown.filter((b) => b.count > 0 || res.policy === "zero").map((b) => `${b.label}: ${b.note}`);
  return parts.length ? parts.join(" · ") : "Sin evaluaciones";
}

function subStatusChip(status) {
  const map = {
    "Pendiente": "warn",
    "Entregado": "blue",
    "Entregado fuera de plazo": "warn",
    "En revisión": "blue",
    "Calificado": "ok",
    "Calificada": "ok",
    "Requiere corrección": "bad",
  };
  return `<span class="chip ${map[status] || ""}">${esc(status)}</span>`;
}

function annTypeChip(type) {
  const map = { Evento: "blue", Urgente: "bad", Notificación: "warn", Comunicado: "ok" };
  return `<span class="chip ${map[type] || "ok"}">${esc(type || "Comunicado")}</span>`;
}

function visibleAnnouncements(audienceRole) {
  const list = [...S.announcements].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || String(b.date || "").localeCompare(String(a.date || "")));
  return list.filter((a) => {
    const aud = a.audience || "todos";
    if (aud === "todos") return true;
    if (audienceRole === "alumno" || audienceRole === "apoderado") return aud === "alumnos_apoderados";
    if (audienceRole === "profesor") return aud === "docentes";
    return true;
  });
}

function renderAnnouncementsFeed(audienceRole, { allowDelete = false } = {}) {
  const f = S.annFilter || "all";
  const all = visibleAnnouncements(audienceRole);
  const rows = f === "all" ? all : all.filter((a) => (a.type || "Comunicado") === f);
  return `
    <div class="row" style="align-items:center;margin-bottom:12px">
      <h2>Notificaciones y Eventos Institucionales</h2>
      <select data-change="annFilter" style="max-width:200px">
        <option value="all" ${f === "all" ? "selected" : ""}>Todos (${all.length})</option>
        <option value="Evento" ${f === "Evento" ? "selected" : ""}>📅 Eventos</option>
        <option value="Notificación" ${f === "Notificación" ? "selected" : ""}>🔔 Notificaciones</option>
        <option value="Comunicado" ${f === "Comunicado" ? "selected" : ""}>📢 Comunicados</option>
        <option value="Urgente" ${f === "Urgente" ? "selected" : ""}>🚨 Urgentes</option>
      </select>
    </div>
    <div class="stack">
      ${rows.map((a) => `<div class="card">
        <div class="row" style="align-items:center">
          <div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px">
              ${annTypeChip(a.type)}
              ${a.eventDate ? `<span class="chip">📅 Fecha evento: ${esc(a.eventDate)}</span>` : ""}
              ${allowDelete && a.audience && a.audience !== "todos" ? `<span class="chip">${esc(a.audience === "alumnos_apoderados" ? "Alumnos y Apoderados" : "Docentes")}</span>` : ""}
            </div>
            <b>${esc(a.title)}</b>
            <p class="muted" style="margin:6px 0">${esc(a.body)}</p>
            <span class="muted" style="font-size:.75rem">${esc(a.author || "Dirección")} · Publicado ${esc(a.date || "")}</span>
          </div>
          ${allowDelete ? `<div style="text-align:right;flex:0 0 auto"><button class="btn sm bad" data-act="delAnn" data-id="${esc(a.id)}">Eliminar</button></div>` : ""}
        </div>
      </div>`).join("") || `<div class="empty">No hay notificaciones o eventos publicados en esta categoría.</div>`}
    </div>`;
}

/* ====================== PANEL DEL ALUMNO ====================== */
function alumnoView() {
  const stu = currentStudent();
  if (!stu) return noEnroll();
  return ({
    inicio: alumnoInicio,
    aula: alumnoAula,
    actividades: alumnoActividades,
    horario: alumnoHorario,
    notas: alumnoNotas,
    comunicados: () => renderAnnouncementsFeed("alumno"),
    tramites: alumnoTramites,
  }[S.tab] || alumnoInicio)(stu);
}

function taskDueStr(t) {
  return t.dueDateTime || (t.dueDate ? `${t.dueDate}T23:59` : "");
}

function isTaskLate(t) {
  const d = taskDueStr(t);
  if (!d) return false;
  const p = peruNow();
  const nowStr = `${p.getFullYear()}-${String(p.getMonth() + 1).padStart(2, "0")}-${String(p.getDate()).padStart(2, "0")}T${String(p.getHours()).padStart(2, "0")}:${String(p.getMinutes()).padStart(2, "0")}`;
  return nowStr > d;
}

function alumnoActividades(stu) {
  const f = S.alumnoActFilter || "all";
  const tsks = S.tasks.filter((t) => t.sectionId === stu.sectionId).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
  const evals = S.evaluations.filter((ev) => ev.sectionId === stu.sectionId && (ev.status === "publicada" || ev.status === "cerrada"))
    .sort((a, b) => String(a.dueDate || a.publishDate || "").localeCompare(String(b.dueDate || b.publishDate || "")));

  const filteredTasks = tsks.filter((t) => {
    const sub = S.submissions.find((s) => s.taskId === t.id);
    const late = isTaskLate(t);
    if (f === "pendientes") return !sub && !late;
    if (f === "entregadas") return Boolean(sub);
    if (f === "vencidas") return !sub && late;
    if (f === "evaluaciones") return false;
    return true;
  });

  return `
    <div class="row" style="align-items:center;margin-bottom:12px">
      <h2>Mis actividades — Sección ${esc(stu.sectionId)}</h2>
      <select data-change="alumnoActFilter" style="max-width:240px">
        ${opts([["all", "Todas las actividades"], ["pendientes", "Tareas pendientes"], ["entregadas", "Tareas entregadas"], ["vencidas", "Tareas vencidas"], ["evaluaciones", "Exámenes y Prácticas"]], f)}
      </select>
    </div>
    ${f !== "evaluaciones" ? `
      <h3 class="sec">Tareas y trabajos (${filteredTasks.length})</h3>
      <div class="stack" style="margin-bottom:18px">
        ${filteredTasks.map((t) => {
          const sub = S.submissions.find((s) => s.taskId === t.id);
          const late = isTaskLate(t);
          const canEdit = sub ? (sub.allowCorrection || (t.allowResubmit && !late) || (sub.grade == null && !late)) : true;
          const stLabel = sub ? (sub.status || "Entregado") : (late ? "Vencida" : "Pendiente");
          let action = "";
          if (sub && sub.status === "Requiere corrección") {
            action = `<button class="btn sm" data-act="openSubmit" data-id="${esc(t.id)}">Enviar corrección</button>`;
          } else if (sub && sub.grade != null) {
            action = `<span class="chip ok">Calificado · ${sub.grade}/20</span>${sub.allowCorrection ? ` <button class="btn sm ghost" data-act="openSubmit" data-id="${esc(t.id)}">Reenviar</button>` : ""}`;
          } else if (sub) {
            action = `${canEdit ? `<button class="btn sm ghost" data-act="openSubmit" data-id="${esc(t.id)}">Actualizar entrega</button>` : ""}`;
          } else {
            action = `<button class="btn sm" data-act="openSubmit" data-id="${esc(t.id)}">${late ? "Entregar (fuera de plazo)" : "Entregar trabajo"}</button>`;
          }
          return `<div class="card">
            <div class="row" style="align-items:center">
              <div>
                <span class="chip blue">${esc(t.courseName)}</span>
                <span class="chip">${esc(t.evalType || "Tarea")}</span>
                ${sub ? subStatusChip(stLabel) : `<span class="chip ${late ? "bad" : "warn"}">${stLabel}</span>`}
                <h3 style="margin-top:6px">${esc(t.title)}</h3>
                <p class="muted">${esc(t.instructions)}</p>
                <p class="muted" style="font-size:.76rem;margin-top:4px">Fecha límite: <b>${esc((t.dueDateTime || t.dueDate || "—").replace("T", " "))}</b></p>
                ${renderAttachments(t.attachments)}
                ${sub?.teacherComment ? `<p class="muted" style="margin-top:6px">💬 Profesor: "${esc(sub.teacherComment)}"</p>` : ""}
                ${sub ? renderAttachments(sub.files, sub.fileUrl) : ""}
              </div>
              <div style="text-align:right;flex:0 0 auto">${action}</div>
            </div>
          </div>`;
        }).join("") || `<div class="empty">No hay tareas en esta categoría.</div>`}
      </div>` : ""}
    ${(f === "all" || f === "evaluaciones") ? `
      <h3 class="sec">Exámenes, Prácticas y Evaluaciones (${evals.length})</h3>
      <div class="stack">
        ${evals.map((ev) => `<div class="card">
          <span class="chip blue">${esc(ev.courseName)}</span>
          <span class="chip">${esc(ev.evalType)}</span>
          <span class="chip">${esc(ev.period)}</span>
          <span class="chip ${ev.status === "publicada" ? "ok" : "bad"}">${esc(ev.status)}</span>
          <h3 style="margin-top:6px">${esc(ev.title)}</h3>
          <p class="muted">${esc(ev.description || "")}</p>
          <p class="muted" style="font-size:.76rem;margin-top:4px">Puntaje máx.: <b>${ev.maxScore ?? 20}</b>${ev.dueDate ? ` · Fecha: <b>${esc(ev.dueDate.replace("T", " "))}</b>` : ""}</p>
          ${renderAttachments(ev.attachments)}
        </div>`).join("") || `<div class="empty">No hay exámenes o prácticas programadas.</div>`}
      </div>` : ""}`;
}

function alumnoInicio(stu) {
  const present = S.attendance.filter((a) => a.status === "Presente" || a.status === "Tardanza").length;
  const attPct = S.attendance.length ? Math.round((present / S.attendance.length) * 100) : null;
  const clsNow = currentClassForSection(stu.sectionId);
  const fechaStr = peruNow().toLocaleDateString("es-PE", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const avgs = courseAverages(S.grades);
  const general = avg(avgs.map((a) => a.avg));
  const recent = [...S.grades].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 5);
  const secInfo = S.sections.find((s) => s.id === stu.sectionId);
  const myCourses = S.assignments
    .filter((a) => a.sectionId === stu.sectionId)
    .sort((a, b) => String(a.courseName).localeCompare(String(b.courseName), "es"));

  return `
    <div class="grid2" style="margin-bottom:16px">
      <div class="card">
        <span class="chip ok">${esc(stu.gradeId)}.º Secundaria · Sección ${esc(stu.section)}</span>
        ${secInfo?.room ? `<span class="chip blue" style="margin-left:6px">${esc(secInfo.room)}</span>` : ""}
        <h2 style="margin-top:8px">¡Bienvenido, ${esc(stu.name)}!</h2>
        <p class="muted" style="text-transform:capitalize">${esc(fechaStr)} · Código: ${esc(stu.code)}</p>
        <p class="muted" style="margin-top:4px">Tutor: <b>${esc(secInfo?.tutorName || secInfo?.tutorEmail || "Por asignar")}</b>${stu.guardian ? ` · Apoderado: ${esc(stu.guardian)}` : ""}</p>
        <div class="grid4" style="margin-top:14px">
          <div class="kpi"><span class="muted">Promedio general</span><b>${general ?? "—"}${general != null ? " / 20" : ""}</b></div>
          <div class="kpi"><span class="muted">Asistencia</span><b>${attPct != null ? attPct + "%" : "—"}</b></div>
          <div class="kpi"><span class="muted">Asignaturas</span><b>${myCourses.length}</b></div>
          <div class="kpi"><span class="muted">Tareas de mi sección</span><b>${S.tasks.length}</b></div>
        </div>
      </div>
      <div class="card" style="border-left:4px solid var(--accent)">
        <span class="muted">Horario en tiempo real (Hora Perú)</span>
        <h3 style="margin:6px 0">${clsNow.status === "now" ? "🟢 En clase ahora" : clsNow.status === "next" ? "🟡 Próxima clase" : "⚪ Estado del horario"}</h3>
        ${clsNow.entry ? `<p style="font-size:1.1rem;font-weight:600;color:var(--accent2)">${esc(clsNow.entry.courseName)}</p>
          <p class="muted">${esc(clsNow.entry.start)} – ${esc(clsNow.entry.end)} · ${esc(clsNow.entry.room)} · ${esc(clsNow.entry.teacherName || "Sin docente")}</p>` : `<p class="muted">${esc(clsNow.msg)}</p>`}
        <button class="btn sm ghost" style="margin-top:10px" data-act="tab" data-t="horario">Ver horario completo</button>
      </div>
    </div>
    <h3 class="sec">Mis asignaturas y profesores (${esc(stu.sectionId)})</h3>
    <div style="margin-bottom:16px">
      ${tbl(["Asignatura", "Profesor responsable", "Horas/sem", "Promedio"], myCourses.map((c) => {
        const cAvg = avgs.find((x) => x.name === c.courseName)?.avg ?? null;
        const b = gradeBand(cAvg);
        return `<tr><td><b>${esc(c.courseName)}</b></td><td>${esc(c.teacherName || "Por asignar")}</td><td>${asgHours(c)} h</td><td>${cAvg !== null ? `<span class="chip ${b.cls}">${cAvg} / 20</span>` : `<span class="muted">—</span>`}</td></tr>`;
      }).join(""))}
    </div>
    <h3 class="sec">Notificaciones y Eventos Institucionales</h3>
    <div class="stack" style="margin-bottom:16px">
      ${visibleAnnouncements("alumno").slice(0, 5).map((a) => `<div class="card">
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:4px">${annTypeChip(a.type)} ${a.eventDate ? `<span class="chip">📅 ${esc(a.eventDate)}</span>` : ""}</div>
        <b>${esc(a.title)}</b><p class="muted" style="margin:4px 0">${esc(a.body)}</p><span class="muted" style="font-size:.75rem">${esc(a.author || "Dirección")} · ${esc(a.date || "")}</span>
      </div>`).join("") || `<div class="empty">Sin notificaciones recientes.</div>`}
    </div>
    <h3 class="sec">Últimas calificaciones (Escala 0–20)</h3>
    <div class="stack">
      ${recent.map((g) => {
        const b = gradeBand(g.score);
        return `<div class="card"><div class="row" style="align-items:center"><div><b>${esc(g.courseName)}</b> · <span class="muted">${esc(g.evalName)}</span></div><div style="text-align:right"><span class="chip ${b.cls}">${g.score}/20 · ${b.label}</span></div></div>${g.comment ? `<p class="muted" style="margin-top:6px">💬 "${esc(g.comment)}"</p>` : ""}</div>`;
      }).join("") || `<div class="empty">Aún no hay calificaciones registradas.</div>`}
    </div>`;
}

function alumnoAula(stu) {
  const myCourses = S.assignments.filter((a) => a.sectionId === stu.sectionId).map((a) => ({ id: a.courseId, name: a.courseName, teacherName: a.teacherName, hours: asgHours(a) }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
  if (!myCourses.length) return `<h2>Aula Virtual — ${esc(stu.sectionId)}</h2><div class="empty" style="margin-top:12px">Dirección aún no asignó docentes a los cursos de tu sección.</div>`;
  const activeCourse = myCourses.some((c) => c.id === S.selectedCourse) ? S.selectedCourse : myCourses[0].id;
  const course = myCourses.find((c) => c.id === activeCourse);
  const mods = S.modules.filter((m) => m.courseId === activeCourse && m.published !== false).sort((a, b) => a.week - b.week);
  const tsks = S.tasks.filter((t) => t.courseId === activeCourse).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
  const today = peruToday();

  return `
    <h2>Aula Virtual — ${esc(stu.sectionId)}</h2>
    <div class="row" style="margin:12px 0">
      ${myCourses.map((c) => `<button class="btn sm ${c.id === activeCourse ? "" : "ghost"}" data-act="pickCourse" data-id="${esc(c.id)}">${esc(c.name)}</button>`).join("")}
    </div>
    <div class="card" style="margin-bottom:14px"><h3>${esc(course.name)}</h3><p class="muted">Docente: ${esc(course.teacherName || "Por asignar")} · ${course.hours} h/semana</p></div>
    <h3 class="sec">Módulos y Sesiones</h3>
    <div class="stack" style="margin-bottom:16px">
      ${mods.map((m) => `<div class="card"><span class="chip blue">${esc(m.unit)} · Semana ${esc(m.week)}</span><h3 style="margin-top:6px">${esc(m.title)}</h3><p class="muted">${esc(m.description)}</p></div>`).join("") || `<div class="empty">Aún no hay módulos publicados.</div>`}
    </div>
    <h3 class="sec">Tareas del curso</h3>
    <div class="stack">
      ${tsks.map((t) => {
        const sub = S.submissions.find((s) => s.taskId === t.id);
        const late = String(t.dueDate) < today;
        let action;
        if (sub && sub.grade != null) action = `<span class="chip ok">Calificada · ${sub.grade}/20</span>`;
        else if (sub) action = `<span class="chip blue">Entregada</span> ${late ? "" : `<button class="btn sm ghost" data-act="openSubmit" data-id="${esc(t.id)}">Reenviar</button>`}`;
        else if (late) action = `<span class="chip bad">Plazo vencido</span>`;
        else action = `<button class="btn sm" data-act="openSubmit" data-id="${esc(t.id)}">Entregar tarea</button>`;
        return `<div class="card"><div class="row" style="align-items:center">
          <div><b>${esc(t.title)}</b><p class="muted">${esc(t.instructions)}</p><span class="muted" style="font-size:.76rem">Fecha límite: ${esc((t.dueDateTime || t.dueDate || "").replace("T", " "))}</span>${renderAttachments(t.attachments)}${sub?.teacherComment ? `<p class="muted" style="margin-top:4px">💬 ${esc(sub.teacherComment)}</p>` : ""}</div>
          <div style="text-align:right">${action}</div></div></div>`;
      }).join("") || `<div class="empty">Sin tareas asignadas.</div>`}
    </div>`;
}

function alumnoHorario(stu) {
  const sched = sectionSchedule(stu.sectionId);
  if (!sched?.entries?.length) return `<h2>Horario Semanal — Sección ${esc(stu.sectionId)}</h2><div class="empty" style="margin-top:12px">Dirección aún no ha publicado el horario oficial.</div>`;
  return `<h2>Horario Semanal — Sección ${esc(stu.sectionId)}</h2><div style="margin-top:12px">${scheduleGrid(sched.entries, "section")}</div>`;
}

function alumnoNotas(stu) {
  const period = S.periodFilter || activePeriod();
  const myGrades = S.grades
    .filter((g) => period === "all" || g.period === period)
    .sort((a, b) => String(a.courseName).localeCompare(String(b.courseName), "es") || (b.createdAt || 0) - (a.createdAt || 0));
  const asgs = S.assignments.filter((a) => a.sectionId === stu.sectionId);
  const teacherForCourse = (courseName) => asgs.find((a) => a.courseName === courseName)?.teacherName || "Por asignar";

  const courseGroups = new Map();
  myGrades.forEach((g) => {
    const k = g.courseId || g.courseName;
    if (!courseGroups.has(k)) courseGroups.set(k, { courseId: g.courseId, name: g.courseName, list: [] });
    courseGroups.get(k).list.push(g);
  });
  const avgs = [...courseGroups.values()].map((cg) => {
    const res = effectiveCourseAverage(cg.list, stu.sectionId, cg.courseId);
    return { name: cg.name, n: cg.list.length, avg: res.average, res };
  }).sort((a, b) => a.name.localeCompare(b.name, "es"));

  const general = avg(avgs.map((a) => a.avg));

  return `
    <div class="row" style="align-items:center;margin-bottom:12px">
      <h2>Mis Calificaciones ${S.schoolSettings.academicYear || ""} (Escala 0–20 · Mín. ${CONFIG.gradingScale.passing})</h2>
      <select data-change="periodFilter" style="max-width:210px"><option value="all" ${period === "all" ? "selected" : ""}>Todos los periodos</option>${opts(CONFIG.periods.map((p) => [p.id, p.name]), period)}</select>
    </div>
    ${general !== null ? `<div class="card" style="margin-bottom:14px"><div class="row" style="align-items:center"><div><b>Promedio general del periodo</b><p class="muted">Escala vigesimal 0 a 20 (aprobatorio ≥ ${CONFIG.gradingScale.passing})</p></div><div style="text-align:right"><span class="chip ${gradeBand(general).cls}">${general} / 20 · ${general >= CONFIG.gradingScale.passing ? "Aprobado" : "Desaprobado"}</span></div></div></div>` : ""}
    <h3 class="sec">Promedio por asignatura</h3>
    ${tbl(["Asignatura", "Profesor", "Evaluaciones", "Promedio", "Logro", "Cómo se obtuvo", "Estado"], avgs.map((a) => {
      const b = gradeBand(a.avg);
      const ach = getAchievementLevel(a.avg);
      const passed = a.avg >= CONFIG.gradingScale.passing;
      return `<tr><td><b>${esc(a.name)}</b></td><td class="muted">${esc(teacherForCourse(a.name))}</td><td>${a.n}</td><td><b>${a.avg} / 20</b></td>
        <td>${ach ? `<span class="chip ${ach.cls}">${ach.code}</span>` : "—"}</td>
        <td class="muted" style="font-size:.76rem">${esc(formatBreakdown(a.res))}</td>
        <td><span class="chip ${b.cls}">${passed ? "Aprobado" : "Desaprobado"}</span></td></tr>`;
    }).join(""))}
    <h3 class="sec">Detalle de evaluaciones</h3>
    ${tbl(["Asignatura", "Periodo", "Evaluación", "Tipo", "Nota", "Profesor", "Comentario docente"], myGrades.map((g) => {
      const b = gradeBand(g.score);
      return `<tr><td><b>${esc(g.courseName)}</b></td><td>${esc(g.period)}</td><td>${esc(g.evalName)}</td><td class="muted">${esc(g.category || "—")}</td><td><span class="chip ${b.cls}">${g.score} / 20</span></td><td class="muted">${esc(g.teacherName || teacherForCourse(g.courseName))}</td><td class="muted">${esc(g.comment || "—")}</td></tr>`;
    }).join(""))}
    <h3 class="sec">Registro independiente de conducta</h3>
    <div class="stack">
      ${S.conduct.map((c) => { const b = gradeBand(c.score); return `<div class="card"><div class="row" style="align-items:center"><b>Conducta · ${esc(c.period)}</b><span class="chip ${b.cls}">${c.score}/20</span></div><p class="muted" style="margin-top:6px">${esc(c.observation)}</p></div>`; }).join("") || `<div class="empty">Sin registros de conducta.</div>`}
    </div>`;
}

function alumnoTramites() {
  if (!S.schoolSettings.tramitesEnabled) {
    return `<h2>Trámites Académicos</h2><div class="empty" style="margin-top:16px"><h3>🔒 Módulo temporalmente deshabilitado</h3><p class="muted" style="margin-top:8px">Este servicio institucional aún no está habilitado por Dirección.</p></div>`;
  }
  return `<h2>Trámites Académicos</h2>
  <div class="card" style="margin:12px 0">
    <form data-form="reqTramite" class="row" style="align-items:end">
      <label class="lbl">Tipo de trámite<select name="type"><option>Constancia de Estudios</option><option>Certificado Oficial de Notas</option><option>Rectificación de Datos</option></select></label>
      <label class="lbl">Detalle<input name="detail" required maxlength="500" placeholder="Motivo o destinatario"></label>
      <button class="btn" type="submit">Solicitar</button>
    </form>
  </div>
  <div class="stack">${S.tramites.map((t) => `<div class="card"><b>${esc(t.type)}</b> · <span class="chip">${esc(t.status)}</span><p class="muted">${esc(t.detail)}</p></div>`).join("") || `<div class="empty">Aún no tienes solicitudes.</div>`}</div>`;
}

/* ====================== PANEL DEL APODERADO ====================== */
function apoderadoView() {
  const par = S.parents[0];
  if (!S.students.length) {
    return `<h2>Portal del Apoderado</h2>
      <div class="alert" style="margin-top:12px"><b>Aún no tienes alumnos asociados.</b>
        <p class="muted" style="margin-top:4px">Tu cuenta (${esc(S.user.email)}) está registrada como apoderado${par?.name ? ` (${esc(par.name)})` : ""}, pero Dirección aún no ha vinculado un estudiante a tu perfil.</p>
      </div>`;
  }
  const stu = currentChild();
  const childPicker = S.students.length > 1
    ? `<div class="card" style="margin-bottom:14px"><div class="row" style="align-items:center">
        <div><b>Estudiante seleccionado</b><p class="muted">Tienes ${S.students.length} estudiantes asociados a tu cuenta.</p></div>
        <select data-change="pickChild" style="max-width:320px">${opts(S.students.map((s) => [lower(s.email), `${s.name} (${s.sectionId})`]), lower(stu.email))}</select>
      </div></div>`
    : "";

  const tabs = {
    inicio: () => apoderadoInicio(stu),
    notas: () => apoderadoNotas(stu),
    asistencia: () => apoderadoAsistencia(stu),
    tareas: () => apoderadoTareas(stu),
    horario: () => apoderadoHorario(stu),
    comunicados: () => renderAnnouncementsFeed("apoderado"),
  };
  return childPicker + (tabs[S.tab] || tabs.inicio)();
}

function apoderadoInicio(stu) {
  const secInfo = S.sections.find((s) => s.id === stu.sectionId);
  const present = S.attendance.filter((a) => a.status === "Presente" || a.status === "Tardanza").length;
  const attPct = S.attendance.length ? Math.round((present / S.attendance.length) * 100) : null;
  const avgs = courseAverages(S.grades);
  const general = avg(avgs.map((a) => a.avg));
  const tsks = S.tasks.filter((t) => t.sectionId === stu.sectionId);
  const pendingTasks = tsks.filter((t) => !S.submissions.some((s) => s.taskId === t.id)).length;
  const clsNow = currentClassForSection(stu.sectionId);
  const anns = visibleAnnouncements("apoderado").slice(0, 4);

  return `
    <div class="grid2" style="margin-bottom:16px">
      <div class="card">
        <span class="chip ok">${esc(stu.gradeId)}.º Secundaria · Sección ${esc(stu.section)}</span>
        ${secInfo?.room ? `<span class="chip blue" style="margin-left:6px">${esc(secInfo.room)}</span>` : ""}
        <h2 style="margin-top:8px">${esc(stu.name)}</h2>
        <p class="muted">Código: ${esc(stu.code || "—")}</p>
        <p class="muted" style="margin-top:6px">Tutor asignado: <b>${esc(secInfo?.tutorName || secInfo?.tutorEmail || "Por asignar")}</b>${secInfo?.tutorEmail ? ` (${esc(secInfo.tutorEmail)})` : ""}</p>
        <div class="grid4" style="margin-top:14px">
          <div class="kpi"><span class="muted">Promedio</span><b>${general ?? "—"}${general != null ? "/20" : ""}</b></div>
          <div class="kpi"><span class="muted">Asistencia</span><b>${attPct != null ? attPct + "%" : "—"}</b></div>
          <div class="kpi"><span class="muted">Tareas totales</span><b>${tsks.length}</b></div>
          <div class="kpi"><span class="muted">Por entregar</span><b>${pendingTasks}</b></div>
        </div>
      </div>
      <div class="card" style="border-left:4px solid var(--accent)">
        <span class="muted">Horario en tiempo real (Hora Perú)</span>
        <h3 style="margin:6px 0">${clsNow.status === "now" ? "🟢 En clase ahora" : clsNow.status === "next" ? "🟡 Próxima clase" : "⚪ Estado del horario"}</h3>
        ${clsNow.entry ? `<p style="font-size:1.1rem;font-weight:600;color:var(--accent2)">${esc(clsNow.entry.courseName)}</p>
          <p class="muted">${esc(clsNow.entry.start)} – ${esc(clsNow.entry.end)} · ${esc(clsNow.entry.room)} · ${esc(clsNow.entry.teacherName || "Sin docente")}</p>` : `<p class="muted">${esc(clsNow.msg)}</p>`}
        <button class="btn sm ghost" style="margin-top:10px" data-act="tab" data-t="horario">Ver horario completo y tutor</button>
      </div>
    </div>
    <h3 class="sec">Notificaciones y Eventos de Dirección</h3>
    <div class="stack" style="margin-bottom:16px">
      ${anns.map((a) => `<div class="card">
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:4px">${annTypeChip(a.type)} ${a.eventDate ? `<span class="chip">📅 ${esc(a.eventDate)}</span>` : ""}</div>
        <b>${esc(a.title)}</b>
        <p class="muted" style="margin:4px 0">${esc(a.body)}</p>
        <span class="muted" style="font-size:.75rem">${esc(a.author || "Dirección")} · ${esc(a.date || "")}</span>
      </div>`).join("") || `<div class="empty">No hay notificaciones recientes.</div>`}
    </div>`;
}

function apoderadoNotas(stu) {
  return alumnoNotas(stu);
}

function apoderadoAsistencia(stu) {
  const total = S.attendance.length;
  const pres = S.attendance.filter((a) => a.status === "Presente").length;
  const tard = S.attendance.filter((a) => a.status === "Tardanza").length;
  const just = S.attendance.filter((a) => a.status === "Justificado").length;
  const aus = S.attendance.filter((a) => a.status === "Ausente").length;
  const pct = total ? Math.round(((pres + tard) / total) * 100) : null;
  const badgeCls = (st) => ({ Presente: "ok", Tardanza: "warn", Justificado: "blue", Ausente: "bad" }[st] || "");
  return `
    <h2>Asistencia de ${esc(stu.name)} — Sección ${esc(stu.sectionId)}</h2>
    <div class="grid4" style="margin:12px 0 16px">
      <div class="card kpi"><span class="muted">% Asistencia</span><b>${pct != null ? pct + "%" : "—"}</b></div>
      <div class="card kpi"><span class="muted">Presentes</span><b>${pres}</b></div>
      <div class="card kpi"><span class="muted">Tardanzas / Just.</span><b>${tard} / ${just}</b></div>
      <div class="card kpi"><span class="muted">Ausencias</span><b>${aus}</b></div>
    </div>
    ${tbl(["Fecha", "Sección", "Estado", "Registrado por"], [...S.attendance].sort((a, b) => String(b.date).localeCompare(String(a.date))).map((a) => `<tr>
      <td><b>${esc(a.date)}</b></td><td>${esc(a.sectionId)}</td><td><span class="chip ${badgeCls(a.status)}">${esc(a.status)}</span></td><td class="muted">${esc(a.markedBy || "—")}</td>
    </tr>`).join(""))}`;
}

function apoderadoTareas(stu) {
  const tsks = S.tasks.filter((t) => t.sectionId === stu.sectionId).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
  return `
    <h2>Tareas y Entregas de ${esc(stu.name)} — Sección ${esc(stu.sectionId)}</h2>
    <div class="stack" style="margin-top:12px">
      ${tsks.map((t) => {
        const sub = S.submissions.find((s) => s.taskId === t.id);
        const late = isTaskLate(t);
        let stChip = `<span class="chip ${late ? "bad" : "warn"}">${late ? "Vencida · Sin entrega" : "Pendiente"}</span>`;
        if (sub) {
          stChip = sub.grade != null
            ? `<span class="chip ok">Calificado · ${sub.grade}/20</span>`
            : subStatusChip(sub.status || "Entregado");
        }
        return `<div class="card">
          <div class="row" style="align-items:center">
            <div>
              <span class="chip">${esc(t.courseName)}</span> <span class="muted">Límite: ${esc(t.dueDateTime ? t.dueDateTime.replace("T", " ") : t.dueDate || "—")}</span>
              <h3 style="margin-top:6px">${esc(t.title)}</h3>
              <p class="muted">${esc(t.instructions)}</p>
              ${sub?.teacherComment ? `<p class="muted" style="margin-top:6px;color:var(--accent2)">💬 Observación docente: "${esc(sub.teacherComment)}"</p>` : ""}
            </div>
            <div style="text-align:right;flex:0 0 auto">${stChip}</div>
          </div>
        </div>`;
      }).join("") || `<div class="empty">No hay tareas asignadas en la sección ${esc(stu.sectionId)}.</div>`}
    </div>`;
}

function apoderadoHorario(stu) {
  const secInfo = S.sections.find((s) => s.id === stu.sectionId);
  const sched = sectionSchedule(stu.sectionId);
  return `
    <h2>Horario Semanal y Tutor — Sección ${esc(stu.sectionId)}</h2>
    <div class="card" style="margin:12px 0">
      <div class="row" style="align-items:center">
        <div><span class="muted">Grado y Sección</span><h3>${esc(stu.gradeId)}.º Secundaria · Sección ${esc(stu.section)}</h3></div>
        <div><span class="muted">Aula</span><h3>${esc(secInfo?.room || "Por asignar")}</h3></div>
        <div><span class="muted">Tutor Asignado</span><h3>${esc(secInfo?.tutorName || "Por asignar")}</h3><p class="muted">${esc(secInfo?.tutorEmail || "")}</p></div>
      </div>
    </div>
    ${sched?.entries?.length ? scheduleGrid(sched.entries, "section") : `<div class="empty">Dirección aún no ha publicado el horario de la sección ${esc(stu.sectionId)}.</div>`}`;
}

/* ====================== PANEL DEL PROFESOR ====================== */
function profesorView() {
  return ({ inicio: profInicio, alumnos: profAlumnos, evaluaciones: profEvaluaciones, cursos: profCursos, tareas: profTareas, notas: profNotas, asistencia: profAsistencia, horario: profHorario, reportes: profReportes }[S.tab] || profInicio)();
}

function profEvaluaciones() {
  const mine = myAsg();
  if (!mine.length) return noAsg();
  const a = mine.find((x) => x.id === S.profAsg) || mine[0];
  const period = S.profPeriod || activePeriod();
  const typeF = S.profEvalType || "all";
  const list = S.evaluations
    .filter((ev) => ev.sectionId === a.sectionId && ev.courseId === a.courseId && (period === "all" || ev.period === period) && (typeF === "all" || ev.evalType === typeF))
    .sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0));

  const statusChip = (st) => {
    const cls = st === "publicada" ? "ok" : st === "cerrada" ? "bad" : "warn";
    return `<span class="chip ${cls}">${esc(st)}</span>`;
  };

  const sectionStudents = S.students.filter((st) => st.sectionId === a.sectionId && st.active !== false);
  const evalGrades = (ev) => {
    const evSlug = slug(ev.title);
    return S.grades.filter((g) =>
      g.evalId === ev.id ||
      (g.sectionId === ev.sectionId && g.courseId === ev.courseId && g.period === ev.period && slug(g.evalName || "") === evSlug)
    );
  };

  return `
    <div class="row" style="align-items:center;margin-bottom:12px">
      <h2>Evaluaciones — ${esc(a.courseName)} (${esc(a.sectionId)})</h2>
      <button class="btn sm" data-act="openNewEval" style="max-width:210px">+ Nueva Evaluación</button>
    </div>
    <div class="row" style="align-items:end;margin-bottom:12px">
      ${asgSelect()}
      <label class="lbl" style="max-width:200px">Bimestre<select data-change="profPeriod"><option value="all" ${period === "all" ? "selected" : ""}>Todos</option>${opts(CONFIG.periods.map((p) => [p.id, p.name]), period)}</select></label>
      <label class="lbl" style="max-width:220px">Tipo<select data-change="profEvalType"><option value="all" ${typeF === "all" ? "selected" : ""}>Todos los tipos</option>${opts(CONFIG.evalCategories.map((c) => [c, c]), typeF)}</select></label>
    </div>
    <div class="stack">
      ${list.map((ev) => {
        const gRows = evalGrades(ev);
        const classAvg = gRows.length ? avg(gRows.map((g) => g.score)) : (ev.classAverage ?? null);
        const b = gradeBand(classAvg);
        return `<div class="card">
        <div class="row" style="align-items:center">
          <div>
            ${statusChip(ev.status || "publicada")}
            <span class="chip blue">${esc(ev.evalType)}</span>
            <span class="chip">${esc(ev.period)}</span>
            ${ev.weight ? `<span class="chip">${ev.weight}%</span>` : ""}
            ${gRows.length ? `<span class="chip ${b.cls}">Promedio: ${classAvg}/20 (${gRows.length}/${sectionStudents.length})</span>` : `<span class="chip">Sin calificar (0/${sectionStudents.length})</span>`}
            <h3 style="margin-top:6px">${esc(ev.title)}</h3>
            <p class="muted">${esc(ev.description || "Sin instrucciones adicionales.")}</p>
            <p class="muted" style="font-size:.76rem;margin-top:4px">
              Puntaje máx.: <b>${ev.maxScore ?? 20}</b> · Publicación: ${esc(ev.publishDate || "—")}${ev.dueDate ? ` · Entrega límite: <b>${esc(ev.dueDate.replace("T", " "))}</b>` : ""}
            </p>
            ${renderAttachments(ev.attachments)}
          </div>
          <div style="text-align:right;flex:0 0 auto;display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
            ${ev.status !== "cerrada"
              ? `<button class="btn sm ok" data-act="openCloseGradeEval" data-id="${esc(ev.id)}">Cerrar y calificar</button>`
              : `<button class="btn sm" data-act="openCloseGradeEval" data-id="${esc(ev.id)}">Ver / Editar notas</button>`}
            ${ev.status === "borrador" ? `<button class="btn sm ghost" data-act="setEvalStatus" data-id="${esc(ev.id)}" data-status="publicada">Publicar</button>` : ""}
            ${ev.status === "cerrada" ? `<button class="btn sm ghost" data-act="setEvalStatus" data-id="${esc(ev.id)}" data-status="publicada">Reabrir</button>` : ""}
            <button class="btn sm ghost" data-act="openEditEval" data-id="${esc(ev.id)}">Editar</button>
            <button class="btn sm bad" data-act="delEval" data-id="${esc(ev.id)}">Eliminar</button>
          </div>
        </div>
      </div>`;
      }).join("") || `<div class="empty">No hay evaluaciones registradas para estos filtros.</div>`}
    </div>`;
}

function profAlumnos() {
  const mine = myAsg();
  if (!mine.length) return noAsg();
  const a = mine.find((x) => x.id === S.profAsg) || mine[0];
  const students = S.students.filter((s) => s.sectionId === a.sectionId && s.active !== false).sort(byName);
  const period = S.profPeriod || activePeriod();
  const secGrades = S.grades.filter((g) => g.courseId === a.courseId && g.sectionId === a.sectionId && (period === "all" || g.period === period));

  return `
    <div class="row" style="align-items:center;margin-bottom:12px">
      <h2>Mis Alumnos — ${esc(a.courseName)} (${esc(a.sectionId)})</h2>
      <select data-change="profPeriod" style="max-width:200px"><option value="all" ${period === "all" ? "selected" : ""}>Todos los periodos</option>${opts(CONFIG.periods.map((p) => [p.id, p.name]), period)}</select>
    </div>
    ${asgSelect()}
    ${tbl(["Código", "Alumno", "Correo", "Apoderado", "Evaluaciones", "Promedio (0–20)", "Estado"], students.map((st) => {
      const stGrades = secGrades.filter((g) => lower(g.studentEmail) === lower(st.email));
      const av = avg(stGrades.map((g) => g.score));
      const b = gradeBand(av);
      const passed = av !== null && av >= CONFIG.gradingScale.passing;
      return `<tr>
        <td>${esc(st.code || "—")}</td>
        <td><b>${esc(st.name)}</b></td>
        <td class="muted">${esc(st.email)}</td>
        <td class="muted">${esc(st.guardian || "—")}</td>
        <td>${stGrades.length}</td>
        <td><b>${av !== null ? `${av} / 20` : "—"}</b></td>
        <td>${av !== null ? `<span class="chip ${b.cls}">${passed ? "Aprobado" : "Desaprobado"} · ${b.label}</span>` : `<span class="muted">Sin notas</span>`}</td>
      </tr>`;
    }).join(""))}`;
}

function asgSelect() {
  const mine = myAsg();
  return `<label class="lbl" style="max-width:420px">Curso y sección<select data-change="profAsg">${opts(mine.map((a) => [a.id, `${a.courseName} — Sección ${a.sectionId}`]), S.profAsg)}</select></label>`;
}

function profInicio() {
  const mine = myAsg();
  const hours = mine.reduce((s, a) => s + asgHours(a), 0);
  const tut = tutorSections();
  const today = peruNow().getDay() - 1;
  const entries = S.schedules.flatMap((s) => (s.id === "_meta" ? [] : s.entries || [])).filter((e) => lower(e.teacherEmail) === myEmail());
  const todayList = entries.filter((e) => e.dayIdx === today).sort((a, b) => a.start.localeCompare(b.start));
  return `
    <h2>Panel Docente — ${esc(S.user.name)}</h2>
    <div class="grid4" style="margin:14px 0">
      <div class="card kpi"><span class="muted">Cursos que dicto</span><b>${new Set(mine.map((a) => a.courseId)).size}</b></div>
      <div class="card kpi"><span class="muted">Secciones</span><b>${mySections().length}</b></div>
      <div class="card kpi"><span class="muted">Horas por semana</span><b>${hours}</b></div>
      <div class="card kpi"><span class="muted">Tutoría</span><b>${tut.length ? tut.join(", ") : "—"}</b></div>
    </div>
    ${mine.length ? "" : noAsg()}
    ${todayList.length ? `<h3 class="sec">Mis clases de hoy</h3><div class="stack">${todayList.map((e) => `<div class="card"><b>${esc(e.start)}–${esc(e.end)}</b> · ${esc(e.courseName)} · Sección ${esc(e.sectionId)} · ${esc(e.room)}</div>`).join("")}</div>` : ""}
    <h3 class="sec">Mis asignaciones</h3>
    ${tbl(["Sección", "Curso", "Horas/sem"], mine.map((a) => `<tr><td><span class="chip ok">${esc(a.sectionId)}</span></td><td>${esc(a.courseName)}</td><td>${asgHours(a)} h</td></tr>`).join(""))}`;
}

function profCursos() {
  const mine = myAsg();
  if (!mine.length) return noAsg();
  const a = mine.find((x) => x.id === S.profAsg) || mine[0];
  const mods = S.modules.filter((m) => m.sectionId === a.sectionId && m.courseId === a.courseId).sort((x, y) => Number(x.week) - Number(y.week));
  return `
    <div class="row" style="align-items:center;margin-bottom:12px"><h2>Planificación de Módulos (LMS)</h2><button class="btn sm" data-act="openNewMod" style="max-width:200px">+ Nuevo Módulo</button></div>
    ${asgSelect()}
    <div class="stack">${mods.map((m) => `<div class="card"><div class="row" style="align-items:center"><div><span class="chip blue">${esc(m.courseName)} · ${esc(m.sectionId)} · Semana ${esc(m.week)}</span><h3 style="margin-top:6px">${esc(m.title)}</h3><p class="muted">${esc(m.description)}</p></div><div style="text-align:right;flex:0 0 auto"><button class="btn sm bad" data-act="delMod" data-id="${esc(m.id)}">Eliminar</button></div></div></div>`).join("") || `<div class="empty">Sin módulos para este curso y sección.</div>`}</div>`;
}

function profTareas() {
  const mine = myAsg();
  if (!mine.length) return noAsg();
  const a = mine.find((x) => x.id === S.profAsg) || mine[0];
  const period = S.profPeriod || activePeriod();
  const tsks = S.tasks
    .filter((t) => t.sectionId === a.sectionId && t.courseId === a.courseId && (period === "all" || !t.period || t.period === period))
    .sort((x, y) => String(x.dueDate).localeCompare(String(y.dueDate)));
  const ids = new Set(tsks.map((t) => t.id));
  const subs = S.submissions.filter((s) => ids.has(s.taskId)).sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0));
  return `
    <div class="row" style="align-items:center;margin-bottom:12px"><h2>Tareas y Entregas</h2><button class="btn sm" data-act="openNewTask" style="max-width:200px">+ Nueva Tarea</button></div>
    <div class="row" style="align-items:end;margin-bottom:10px">
      ${asgSelect()}
      <label class="lbl" style="max-width:200px">Bimestre<select data-change="profPeriod"><option value="all" ${period === "all" ? "selected" : ""}>Todos</option>${opts(CONFIG.periods.map((p) => [p.id, p.name]), period)}</select></label>
    </div>
    <div class="stack" style="margin:8px 0 18px">${tsks.map((t) => `<div class="card"><div class="row" style="align-items:center">
      <div>
        <b>${esc(t.title)}</b>
        <span class="chip blue">${esc(t.evalType || "Tarea")}</span>
        <span class="chip">Vence ${esc((t.dueDateTime || t.dueDate || "").replace("T", " "))}</span>
        ${t.allowResubmit ? `<span class="chip ok">Reenvío permitido</span>` : ""}
        <p class="muted" style="margin-top:4px">${esc(t.instructions)}</p>
        ${renderAttachments(t.attachments)}
      </div>
      <div style="text-align:right;flex:0 0 auto"><button class="btn sm bad" data-act="delTask" data-id="${esc(t.id)}">Eliminar</button></div></div></div>`).join("") || `<div class="empty">Sin tareas para este curso y bimestre.</div>`}</div>
    <h3 class="sec">Seguimiento de entregas (${subs.length})</h3>
    ${tbl(["Alumno", "Tarea", "Entrega y archivos", "Estado", "Nota (0–20)", "Acción"], subs.map((s) => {
      const filesHtml = renderAttachments(s.files, s.fileUrl);
      const dt = s.submittedAt ? new Date(s.submittedAt).toLocaleString("es-PE", { timeZone: CONFIG.timezone }) : "";
      return `<tr><td><b>${esc(s.studentName)}</b>${dt ? `<div class="muted" style="font-size:.72rem">${esc(dt)}</div>` : ""}</td><td>${esc(s.taskTitle)}</td>
        <td>${esc(s.answer || "")}${filesHtml || (s.answer ? "" : `<span class="muted">—</span>`)}</td>
        <td>${subStatusChip(s.status || "En revisión")}</td>
        <td><b>${s.grade != null ? `${s.grade}/20` : "—"}</b>${s.teacherComment ? `<div class="muted" style="font-size:.72rem">💬 ${esc(s.teacherComment)}</div>` : ""}</td>
        <td><button class="btn sm" data-act="gradeSub" data-id="${esc(s.id)}">Calificar / Revisar</button></td></tr>`;
    }).join(""))}`;
}

function profNotas() {
  const mine = myAsg();
  if (!mine.length) return noAsg();
  const a = mine.find((x) => x.id === S.profAsg) || mine[0];
  const students = S.students.filter((s) => s.sectionId === a.sectionId && s.active !== false).sort(byName);
  const period = S.profPeriod || activePeriod();
  const allCourseGrades = S.grades.filter((g) => g.courseId === a.courseId && g.sectionId === a.sectionId);
  const rows = allCourseGrades
    .filter((g) => period === "all" || g.period === period)
    .sort((x, y) => String(x.studentName).localeCompare(String(y.studentName), "es") || (y.createdAt || 0) - (x.createdAt || 0));
  const w = courseWeights(a.sectionId, a.courseId);
  const policyLabel = (S.schoolSettings.emptyCategoryPolicy || "exclude") === "zero"
    ? "Categorías sin notas cuentan como 0"
    : "Categorías sin notas se excluyen y se renormalizan los porcentajes activos";

  return `
    <div class="row" style="align-items:center;margin-bottom:8px">
      <h2>Registro de Notas (0–20 · Mín. aprobatoria ${CONFIG.gradingScale.passing})</h2>
      <select data-change="profPeriod" style="max-width:200px"><option value="all" ${period === "all" ? "selected" : ""}>Todos los periodos</option>${opts(CONFIG.periods.map((p) => [p.id, p.name]), period)}</select>
    </div>
    ${asgSelect()}
    <div class="card" style="margin:12px 0">
      <div class="row" style="align-items:center;margin-bottom:6px">
        <div>
          <h3>Ponderaciones de ${esc(a.courseName)} (${esc(a.sectionId)})</h3>
          <p class="muted">Modelo institucional configurable (no es fórmula oficial MINEDU). Política actual: <b>${esc(policyLabel)}</b>.</p>
        </div>
      </div>
      <form data-form="saveCourseWeights" class="row" style="align-items:end;margin-top:8px">
        <input type="hidden" name="sectionId" value="${esc(a.sectionId)}">
        <input type="hidden" name="courseId" value="${esc(a.courseId)}">
        ${WEIGHT_KEYS.map(({ key, label }) => `<label class="lbl">${esc(label)} (%)<input name="w_${key}" type="number" min="0" max="100" step="1" value="${esc(w[key] ?? 0)}" required></label>`).join("")}
        <button class="btn sm" type="submit">Guardar %</button>
      </form>
    </div>
    <div class="card" style="margin:12px 0">
      <form data-form="saveGrades" class="stack">
        <div class="row" style="align-items:end">
          <label class="lbl">Periodo<select name="period">${opts(CONFIG.periods.map((p) => [p.id, p.name]), period === "all" ? activePeriod() : period)}</select></label>
          <label class="lbl">Evaluación<input name="evalName" required maxlength="120" placeholder="Ej. Examen parcial"></label>
          <label class="lbl">Tipo<select name="category">${opts(CONFIG.evalCategories.map((c) => [c, c]), "Práctica calificada")}</select></label>
        </div>
        ${students.length ? `<div class="tbl-wrap"><table><thead><tr><th>Alumno</th><th style="width:120px">Nota (0–20)</th><th>Comentario</th></tr></thead><tbody>
          ${students.map((st) => `<tr><td><b>${esc(st.name)}</b></td><td><input name="s:${esc(st.email)}" type="number" min="0" max="20" step="0.5"></td><td><input name="c:${esc(st.email)}" maxlength="500" placeholder="Opcional"></td></tr>`).join("")}
        </tbody></table></div>
        <button class="btn" type="submit">Guardar notas de la lista</button>
        <p class="muted">Deja en blanco a quienes no rindieron. Si repites el nombre de la evaluación en el mismo periodo, se actualiza la nota existente.</p>` : `<div class="empty">No hay alumnos activos en la sección ${esc(a.sectionId)}.</div>`}
      </form>
    </div>
    <h3 class="sec">Promedios — ${esc(a.courseName)} · ${esc(a.sectionId)}</h3>
    ${tbl(["Alumno", "Evaluaciones", "Promedio", "Logro MINEDU", "Cómo se obtuvo", "Estado"], students.map((st) => {
      const sg = rows.filter((g) => lower(g.studentEmail) === lower(st.email));
      const res = effectiveCourseAverage(sg, a.sectionId, a.courseId);
      const av = res.average;
      const b = gradeBand(av);
      const ach = getAchievementLevel(av);
      return `<tr><td><b>${esc(st.name)}</b></td><td>${sg.length}</td><td><b>${av !== null ? `${av} / 20` : "—"}</b></td>
        <td>${ach ? `<span class="chip ${ach.cls}">${ach.code} · ${ach.label}</span>` : "—"}</td>
        <td class="muted" style="font-size:.76rem">${esc(formatBreakdown(res))}</td>
        <td>${av !== null ? `<span class="chip ${b.cls}">${av >= CONFIG.gradingScale.passing ? "Aprobado" : "Desaprobado"}</span>` : `<span class="muted">Sin notas</span>`}</td></tr>`;
    }).join(""))}
    <h3 class="sec">Historial de calificaciones — ${esc(a.courseName)} · ${esc(a.sectionId)}</h3>
    ${tbl(["Alumno", "Periodo", "Evaluación", "Tipo", "Nota", "Comentario", ""], rows.map((g) => {
      const b = gradeBand(g.score);
      return `<tr><td>${esc(g.studentName)}</td><td>${esc(g.period)}</td><td>${esc(g.evalName)}</td><td class="muted">${esc(g.category || "—")}</td><td><span class="chip ${b.cls}">${g.score}/20</span></td><td class="muted">${esc(g.comment || "—")}</td>
        <td style="white-space:nowrap"><button class="btn sm ghost" data-act="editGrade" data-id="${esc(g.id)}">Editar</button> <button class="btn sm bad" data-act="delGrade" data-id="${esc(g.id)}">Borrar</button></td></tr>`;
    }).join(""))}`;
}

function profAsistencia() {
  const secs = attSections();
  if (!secs.length) return `<h2>Registro de Asistencia</h2><div class="alert" style="margin-top:12px"><b>No tienes secciones para tomar asistencia.</b><p class="muted" style="margin-top:4px">${strictOn() ? "La asistencia la toma el tutor de cada sección. Pide a Dirección que te designe tutor." : "Aún no tienes cursos asignados."}</p></div>`;
  const sec = secs.includes(S.selectedSection) ? S.selectedSection : secs[0];
  const date = peruToday();
  const students = S.students.filter((s) => s.sectionId === sec && s.active !== false).sort(byName);
  return `
    <h2>Registro de Asistencia</h2>
    <div class="card" style="margin:12px 0">
      <form data-form="saveAtt" class="stack">
        <div class="row" style="align-items:end">
          <label class="lbl">Sección<select name="sectionId" data-change="selAttSection">${opts(secs.map((s) => [s, s]), sec)}</select></label>
          <label class="lbl">Fecha<input name="date" type="date" value="${date}" max="${date}" required></label>
          <button class="btn ghost" type="button" data-act="allPresent">Marcar todos presentes</button>
        </div>
        ${students.length ? `<div class="tbl-wrap"><table><thead><tr><th>Alumno</th><th style="width:200px">Estado</th></tr></thead><tbody>
          ${students.map((st) => `<tr><td><b>${esc(st.name)}</b></td><td><select name="a:${esc(st.email)}">${opts(["Presente", "Ausente", "Tardanza", "Justificado"].map((x) => [x, x]), "Presente")}</select></td></tr>`).join("")}
        </tbody></table></div><button class="btn" type="submit">Guardar asistencia de la lista</button>` : `<div class="empty">No hay alumnos activos en la sección ${esc(sec)}.</div>`}
      </form>
    </div>
    <h3 class="sec">Últimos registros — ${esc(sec)}</h3>
    ${tbl(["Fecha", "Alumno", "Estado"], [...S.attendance].sort((a, b) => String(b.date).localeCompare(a.date)).slice(0, 60).map((a) => `<tr><td>${esc(a.date)}</td><td>${esc(a.studentName)}</td><td><span class="chip">${esc(a.status)}</span></td></tr>`).join(""))}`;
}

function profHorario() {
  const entries = S.schedules.flatMap((s) => (s.id === "_meta" ? [] : s.entries || [])).filter((e) => lower(e.teacherEmail) === myEmail());
  if (!entries.length) return `<h2>Mi Horario</h2><div class="empty" style="margin-top:12px">Dirección aún no publicó un horario con tus clases.</div>`;
  return `<h2>Mi Horario Semanal</h2><div style="margin-top:12px">${scheduleGrid(entries, "teacher")}</div>`;
}

function profReportes() {
  return `<h2>Reportes Académicos</h2>
    <div class="card" style="margin-top:12px">
      <p class="muted" style="margin-bottom:10px">Se exportan las notas de la sección que tienes seleccionada (${esc(S.selectedSection || "—")}). Cambia de curso en la pestaña Notas para exportar otra.</p>
      <div class="row" style="max-width:420px"><button class="btn" data-act="exportCsv">📥 Exportar notas (CSV/Excel)</button><button class="btn ghost" onclick="window.print()">🖨️ Imprimir / PDF</button></div>
    </div>`;
}

/* ====================== PANEL DEL DIRECTOR ====================== */
function directorView() {
  return ({
    inicio: dirInicio,
    colegio: dirColegio,
    docentes: dirDocentes,
    asignaciones: dirAsignaciones,
    alumnos: dirAlumnos,
    apoderados: dirApoderados,
    horarios: dirHorarios,
    comunicados: dirComunicados,
    academico: dirAcademico,
    ajustes: dirAjustes,
    auditoria: dirAuditoria,
  }[S.tab] || dirInicio)();
}

function dirInicio() {
  const secs = getSections(), crs = getCourses();
  const profs = profesores();
  const needed = requiredAssignments();
  const done = S.assignments.length;
  const meta = S.schedules.find((s) => s.id === "_meta");
  const outdated = meta && meta.signature !== asgSignature();
  const steps = [
    { ok: secs.length > 0 && crs.length > 0, t: "Secciones y cursos creados", d: `${secs.length} secciones · ${crs.length} cursos`, tab: "colegio" },
    { ok: profs.length > 0, t: "Docentes registrados", d: `${profs.length} docentes activos`, tab: "docentes" },
    { ok: needed > 0 && done >= needed, t: "Docentes asignados por curso y sección", d: `${done} de ${needed} asignaciones`, tab: "asignaciones" },
    { ok: Boolean(meta) && !outdated, t: "Horario publicado y vigente", d: meta ? (outdated ? "Hay cambios de asignaciones: regenera el horario" : "Publicado") : "Aún no se publica", tab: "horarios" },
    { ok: strictOn(), t: "Modo estricto activado", d: strictOn() ? "Los profesores solo editan sus cursos" : "Aún permisivo (compatibilidad)", tab: "ajustes" },
  ];
  return `
    <h2>Dashboard Institucional — ${esc(CONFIG.schoolName)}</h2>
    <div class="grid4" style="margin:14px 0">
      <div class="card kpi"><span class="muted">Alumnos matriculados</span><b>${S.students.filter((s) => s.active !== false).length}</b></div>
      <div class="card kpi"><span class="muted">Docentes activos</span><b>${profs.length}</b></div>
      <div class="card kpi"><span class="muted">Secciones</span><b>${secs.length}</b></div>
      <div class="card kpi"><span class="muted">Cobertura de asignaciones</span><b>${needed ? Math.round((done / needed) * 100) : 0}%</b></div>
    </div>
    <h3 class="sec">Puesta en marcha</h3>
    <div class="stack">${steps.map((s) => `<div class="card"><div class="row" style="align-items:center"><div><span class="chip ${s.ok ? "ok" : "warn"}">${s.ok ? "Listo" : "Pendiente"}</span> <b style="margin-left:6px">${s.t}</b><p class="muted" style="margin-top:4px">${s.d}</p></div><div style="text-align:right;flex:0 0 auto"><button class="btn sm ghost" data-act="tab" data-t="${s.tab}">Abrir</button></div></div></div>`).join("")}</div>`;
}

function dirColegio() {
  const secs = getSections(), crs = getCourses();
  const profs = profesores();
  const missingSec = CONFIG.grades.reduce((n, g) => n + g.sections.filter((s) => !S.sections.some((x) => x.id === `${g.id}${s}`)).length, 0);
  const missingCrs = CONFIG.mineduAreas.filter((a) => a.hoursPerWeek > 0 && !S.courses.some((c) => c.id === `cur-${a.id}`)).length;
  const byGrade = CONFIG.grades.map((g) => ({ g, list: secs.filter((s) => s.gradeId === g.id) })).filter((x) => x.list.length);
  return `
    <h2>Colegio: secciones y cursos</h2>
    ${missingSec || missingCrs ? `<div class="alert"><b>Faltan datos base en Firebase</b> (${missingSec} secciones y ${missingCrs} cursos del currículo MINEDU).<p class="muted" style="margin:4px 0 10px">Esto crea las secciones 1.º–5.º y las áreas curriculares oficiales. No modifica lo que ya exista.</p><button class="btn" data-act="initSchool">Inicializar colegio</button></div>` : ""}
    <h3 class="sec">Secciones</h3>
    ${byGrade.map(({ g, list }) => `<div class="card" style="margin-bottom:12px"><h3 style="margin-bottom:6px">${esc(g.name)}</h3>
      ${list.map((s) => `<form data-form="saveSection" data-id="${esc(s.id)}" class="row" style="align-items:end;margin:6px 0">
        <label class="lbl" style="max-width:90px"><b>${esc(s.id)}</b></label>
        <label class="lbl">Aula<input name="room" value="${esc(s.room || "")}" maxlength="40"></label>
        <label class="lbl">Tutor<select name="tutorEmail"><option value="">— Sin tutor —</option>${opts(profs.map((p) => [lower(p.email), p.name]), lower(s.tutorEmail))}</select></label>
        <button class="btn sm ghost" type="submit">Guardar</button>
        <button class="btn sm bad" type="button" data-act="delSection" data-id="${esc(s.id)}">Eliminar</button>
      </form>`).join("")}</div>`).join("") || `<div class="empty">Aún no hay secciones.</div>`}
    <div class="card" style="margin:12px 0"><h3>Agregar sección</h3>
      <form data-form="addSection" class="row" style="align-items:end;margin-top:8px">
        <label class="lbl">Grado<select name="gradeId">${opts(CONFIG.grades.map((g) => [g.id, g.name]), "1")}</select></label>
        <label class="lbl">Letra<input name="letter" required maxlength="1" pattern="[A-Za-z]" placeholder="G"></label>
        <button class="btn" type="submit">Agregar sección</button>
      </form></div>
    <h3 class="sec">Cursos (áreas curriculares)</h3>
    <div class="card">${crs.map((c) => `<form data-form="saveCourse" data-id="${esc(c.id)}" class="row" style="align-items:end;margin:6px 0">
        <label class="lbl" style="flex:2">Nombre<input name="name" value="${esc(c.name)}" required maxlength="120"></label>
        <label class="lbl" style="max-width:130px">Horas/sem<input name="hoursPerWeek" type="number" min="0" max="20" value="${esc(c.hoursPerWeek)}" required></label>
        <button class="btn sm ghost" type="submit">Guardar</button>
        <button class="btn sm bad" type="button" data-act="delCourse" data-id="${esc(c.id)}">Eliminar</button>
      </form>`).join("") || `<div class="empty">Aún no hay cursos.</div>`}
      <p class="muted" style="margin-top:8px">Total por sección: <b>${crs.reduce((s, c) => s + Number(c.hoursPerWeek || 0), 0)} h/semana</b> (capacidad: ${buildTimeSlots(schedCfg()).slots.filter((x) => !x.isBreak).length * DAYS.length} bloques).</p></div>
    <div class="card" style="margin:12px 0"><h3>Agregar curso</h3>
      <form data-form="addCourse" class="row" style="align-items:end;margin-top:8px">
        <label class="lbl" style="flex:2">Nombre<input name="name" required maxlength="120"></label>
        <label class="lbl">Horas/sem<input name="hoursPerWeek" type="number" min="1" max="20" value="2" required></label>
        <button class="btn" type="submit">Agregar curso</button>
      </form></div>`;
}

function dirDocentes() {
  const staff = [...S.staff].sort((a, b) => ["director", "secretaria", "profesor"].indexOf(a.role) - ["director", "secretaria", "profesor"].indexOf(b.role) || byName(a, b));
  const owner = isOwnerUser();
  return `
    <h2>Docentes y personal</h2>
    <div class="card" style="margin:12px 0"><h3>Agregar personal</h3>
      <form data-form="addStaff" class="stack" style="margin-top:8px">
        <div class="row" style="align-items:end">
          <label class="lbl">Nombre completo<input name="name" required maxlength="120" placeholder="Prof. Nombre Apellido"></label>
          <label class="lbl">Correo (el mismo con el que ingresará)<input name="email" type="email" required placeholder="docente@colegio.edu.pe"></label>
          <label class="lbl">Rol<select name="role"><option value="profesor">Profesor</option><option value="secretaria">Secretaría</option>${owner ? `<option value="director">Director</option>` : ""}</select></label>
          <label class="lbl">Horas máx./semana (profesor)<input name="maxHours" type="number" min="1" max="60" value="24"></label>
        </div>
        ${owner ? `<label class="lbl" style="max-width:340px">Contraseña inicial en Firebase (opcional, mín. 6 car.)${pwInput(`name="password" minlength="6" placeholder="Dejar vacío si ya existe en Firebase"`)}</label>` : ""}
        <div><span class="muted">Días disponibles (profesor): </span>${DAYS.map((d, i) => `<label class="chk"><input type="checkbox" name="day" value="${i}" checked> ${d}</label>`).join("")}</div>
        <button class="btn" type="submit" style="max-width:220px">Agregar personal</button>
      </form></div>
    <h3 class="sec">Plantilla (${staff.length})</h3>
    <div class="stack">${staff.map((t) => {
      const editable = t.role !== "director" || owner;
      const load = teacherLoad(t.email);
      const max = teacherMax(t);
      const tAsgs = S.assignments.filter((a) => lower(a.teacherEmail) === lower(t.email));
      const tSecs = new Set(tAsgs.map((a) => a.sectionId)).size;
      const avail = Array.isArray(t.availability) ? t.availability : [0, 1, 2, 3, 4];
      return `<div class="card"><form data-form="saveStaff" data-id="${esc(t.id)}" class="stack">
        <div class="row" style="align-items:center"><div><b>${esc(t.name)}</b> <span class="chip">${esc(t.role)}</span> ${t.active === false ? `<span class="chip bad">Inactivo</span>` : ""}<div class="muted">${esc(t.email)}</div></div>
          ${t.role === "profesor" ? `<div><span class="muted">Carga: <b>${load}</b> / ${max} h · ${tAsgs.length} asig. · ${tSecs} secc.</span>${progress(load, max)}</div><div style="flex:0 0 auto"><button class="btn sm ghost" type="button" data-act="viewTeacherAsg" data-email="${esc(lower(t.email))}">Ver carga</button></div>` : ""}</div>
        ${editable ? `<div class="row" style="align-items:end">
          ${t.role === "profesor" ? `<label class="lbl" style="max-width:150px">Horas máx.<input name="maxHours" type="number" min="1" max="60" value="${max}"></label>
          <div style="flex:3"><span class="muted">Días disponibles: </span>${DAYS.map((d, i) => `<label class="chk"><input type="checkbox" name="day" value="${i}" ${avail.includes(i) ? "checked" : ""}> ${d}</label>`).join("")}</div>` : ""}
          <label class="chk"><input type="checkbox" name="active" ${t.active !== false ? "checked" : ""}> Activo</label>
          <div style="flex:0 0 auto;display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn sm ghost" type="submit">Guardar</button>
            <button class="btn sm bad" type="button" data-act="delStaff" data-id="${esc(t.id)}">Eliminar</button>
          </div></div>` : `<p class="muted">Solo el propietario puede modificar o eliminar a un director.</p>`}
      </form></div>`;
    }).join("") || `<div class="empty">Aún no hay personal registrado.</div>`}</div>`;
}

function dirAsignaciones() {
  const secs = getSections(), crs = getCourses().filter((c) => Number(c.hoursPerWeek) > 0);
  const profs = profesores();
  if (!secs.length || !crs.length) return `<h2>Asignaciones</h2><div class="alert" style="margin-top:12px">Primero crea las secciones y cursos en la pestaña <b>Colegio</b>.</div>`;
  if (!profs.length) return `<h2>Asignaciones</h2><div class="alert" style="margin-top:12px">Primero registra docentes en la pestaña <b>Docentes</b>.</div>`;
  const sec = secs.some((s) => s.id === S.asgSection) ? S.asgSection : secs[0].id;
  const tchr = profs.some((p) => lower(p.email) === S.asgTeacher) ? S.asgTeacher : lower(profs[0].email);
  const total = secs.length * crs.length;
  const inactive = S.assignments.filter((a) => !S.staff.some((t) => lower(t.email) === lower(a.teacherEmail) && t.active !== false));
  const published = allPublishedEntries();

  let body = "";
  if (S.asgView === "teacher") {
    const tObj = profs.find((p) => lower(p.email) === tchr);
    const tAsgs = S.assignments.filter((a) => lower(a.teacherEmail) === tchr)
      .sort((a, b) => sectionSort({ id: a.sectionId }, { id: b.sectionId }) || String(a.courseName).localeCompare(String(b.courseName), "es"));
    const load = teacherLoad(tchr);
    const max = teacherMax(tObj);
    const tSched = published.filter((e) => lower(e.teacherEmail) === tchr);

    body = `
      <div class="card" style="margin-bottom:14px">
        <div class="row" style="align-items:center">
          <label class="lbl" style="max-width:340px">Profesor<select data-change="asgTeacher">${opts(profs.map((p) => [lower(p.email), `${p.name} (${teacherLoad(p.email)}/${teacherMax(p)} h)`]), tchr)}</select></label>
          <div class="kpi"><span class="muted">Carga académica</span><b>${load} / ${max} h</b></div>
          <div class="kpi"><span class="muted">Secciones asignadas</span><b>${new Set(tAsgs.map((a) => a.sectionId)).size}</b></div>
          <div class="kpi"><span class="muted">Bloques en horario</span><b>${tSched.length}</b></div>
        </div>
        ${progress(load, max)}
        <div style="margin-top:12px">
          ${tbl(["Sección", "Asignatura", "Horas/sem", "Días en horario", ""], tAsgs.map((a) => {
            const days = [...new Set(tSched.filter((e) => e.sectionId === a.sectionId && e.courseId === a.courseId).map((e) => e.day))];
            return `<tr><td><span class="chip ok">${esc(a.sectionId)}</span></td><td><b>${esc(a.courseName)}</b></td><td>${asgHours(a)} h</td><td class="muted">${days.length ? esc(days.join(", ")) : "Sin programar"}</td>
              <td style="text-align:right"><button class="btn sm bad" data-act="unassignTeacher" data-section="${esc(a.sectionId)}" data-course="${esc(a.courseId)}">Retirar</button></td></tr>`;
          }).join(""))}
        </div>
      </div>
      <div class="card" style="margin-bottom:14px"><h3>Asignar nueva sección y asignatura a ${esc(tObj?.name || "")}</h3>
        <form data-form="addTeacherAsg" class="row" style="align-items:end;margin-top:8px">
          <input type="hidden" name="teacherEmail" value="${esc(tchr)}">
          <label class="lbl">Sección<select name="sectionId">${opts(secs.map((s) => [s.id, `Sección ${s.id} (${s.room || "sin aula"})`]), sec)}</select></label>
          <label class="lbl">Asignatura<select name="courseId">${opts(crs.map((c) => [c.id, `${c.name} (${c.hoursPerWeek} h)`]), "")}</select></label>
          <button class="btn" type="submit">Asignar</button>
        </form>
      </div>`;
  } else {
    body = `
      <div class="card" style="margin-bottom:14px">
        <label class="lbl" style="max-width:300px">Sección<select data-change="asgSection">${opts(secs.map((s) => [s.id, `Sección ${s.id} (${s.room || "sin aula"})`]), sec)}</select></label>
        ${tbl(["Curso", "Horas", "Docente asignado", ""], crs.map((c) => {
          const a = asgFor(sec, c.id);
          const cur = lower(a?.teacherEmail);
          return `<tr><td><b>${esc(c.name)}</b></td><td>${c.hoursPerWeek} h</td><td><select data-change="assignTeacher" data-section="${esc(sec)}" data-course="${esc(c.id)}"><option value="">— Sin asignar —</option>${profs.map((p) => `<option value="${esc(lower(p.email))}" ${lower(p.email) === cur ? "selected" : ""}>${esc(p.name)} (${teacherLoad(p.email)}/${teacherMax(p)} h)</option>`).join("")}${cur && !profs.some((p) => lower(p.email) === cur) ? `<option value="${esc(cur)}" selected>${esc(a.teacherName)} (inactivo)</option>` : ""}</select></td>
            <td style="text-align:right">${cur ? `<button class="btn sm bad" data-act="unassignTeacher" data-section="${esc(sec)}" data-course="${esc(c.id)}">Retirar</button>` : ""}</td></tr>`;
        }).join(""))}
      </div>`;
  }

  return `
    <div class="row" style="align-items:center;margin-bottom:8px">
      <h2>Asignación de docentes por curso y sección</h2>
      <select data-change="asgView" style="max-width:220px">${opts([["section", "Vista por sección"], ["teacher", "Vista por profesor"]], S.asgView)}</select>
    </div>
    <p class="muted" style="margin:6px 0 12px">Cobertura: <b>${S.assignments.length}</b> de ${total} (${Math.round((S.assignments.length / total) * 100)}%). Cada asignación es independiente y evita duplicados por sección y asignatura.</p>
    ${inactive.length ? `<div class="alert"><b>${inactive.length} asignación(es) apuntan a un docente inactivo o inexistente.</b> Reasígnalas antes de generar el horario.</div>` : ""}
    ${body}
    <div class="card"><h3>Asignación masiva por grado</h3>
      <p class="muted" style="margin:4px 0 8px">Asigna un docente a un curso en todas las secciones de un grado (o de todo el colegio). Se respeta su máximo de horas.</p>
      <form data-form="bulkAssign" class="row" style="align-items:end">
        <label class="lbl">Curso<select name="courseId">${opts(crs.map((c) => [c.id, `${c.name} (${c.hoursPerWeek} h)`]), "")}</select></label>
        <label class="lbl">Docente<select name="teacherEmail">${opts(profs.map((p) => [lower(p.email), `${p.name} (${teacherLoad(p.email)}/${teacherMax(p)} h)`]), "")}</select></label>
        <label class="lbl">Grado<select name="gradeId"><option value="all">Todos</option>${opts(CONFIG.grades.map((g) => [g.id, g.name]), "")}</select></label>
        <label class="chk"><input type="checkbox" name="overwrite"> Reemplazar existentes</label>
        <button class="btn" type="submit">Asignar</button>
      </form></div>`;
}

function studentTable(canDelete) {
  const list = (S.studFilter ? S.students.filter((s) => s.sectionId === S.studFilter) : S.students).sort(byName);
  const secs = getSections();
  return tbl(["Código", "Nombre", "Correo", "Sección", "Apoderado", "Estado", ""], list.map((s) => `<tr>
    <td>${esc(s.code)}</td><td><b>${esc(s.name)}</b></td><td>${esc(s.email)}</td>
    <td><select data-change="studSection" data-id="${esc(s.id)}" style="min-width:80px">${opts(secs.map((x) => [x.id, x.id]), s.sectionId)}</select></td>
    <td class="muted">${esc(s.guardian || "—")}</td>
    <td><span class="chip ${s.active !== false ? "ok" : "bad"}">${s.active !== false ? "Activo" : "Baja"}</span></td>
    <td style="white-space:nowrap"><button class="btn sm ghost" data-act="toggleStudent" data-id="${esc(s.id)}">${s.active !== false ? "Dar de baja" : "Reactivar"}</button>${canDelete ? ` <button class="btn sm bad" data-act="delStudent" data-id="${esc(s.id)}">Eliminar</button>` : ""}</td></tr>`).join(""));
}

function dirAlumnos() {
  const secs = getSections();
  return `
    <h2>Matrículas</h2>
    ${secs.length ? "" : `<div class="alert" style="margin-top:12px">No hay secciones. Un director debe crearlas en la pestaña <b>Colegio</b>.</div>`}
    <div class="card" style="margin:12px 0"><h3>Matricular nuevo estudiante</h3>
      <form data-form="enrollStudent" class="stack" style="margin-top:8px">
        <div class="row" style="align-items:end">
          <label class="lbl">Nombre completo<input name="name" required maxlength="120" placeholder="Apellidos y Nombres"></label>
          <label class="lbl">Correo del alumno (con el que ingresará)<input name="email" type="email" required placeholder="alumno@colegio.edu.pe"></label>
          <label class="lbl">Sección<select name="sectionId" required>${opts(secs.map((s) => [s.id, s.id]), "")}</select></label>
          <label class="lbl">Apoderado<input name="guardian" maxlength="160" placeholder="Nombre y teléfono"></label>
        </div>
        <div class="row" style="align-items:end">
          ${isOwnerUser() ? `<label class="lbl" style="max-width:340px">Contraseña inicial en Firebase (opcional, mín. 6 car.)${pwInput(`name="password" minlength="6" placeholder="Dejar vacío si ya existe en Firebase"`)}</label>` : ""}
          <button class="btn" type="submit" style="max-width:220px">Matricular</button>
        </div>
      </form></div>
    <div class="row" style="align-items:center;margin:8px 0"><h3>Estudiantes (${S.students.length})</h3>
      <select data-change="studFilter" style="max-width:200px"><option value="">Todas las secciones</option>${opts(secs.map((s) => [s.id, `Sección ${s.id}`]), S.studFilter)}</select></div>
    ${studentTable(S.role === "director")}`;
}

function dirApoderados() {
  const activeStudents = [...S.students].filter((s) => s.active !== false).sort(byName);
  const parents = [...S.parents].sort(byName);
  return `
    <h2>Gestión de Apoderados</h2>
    <p class="muted" style="margin:4px 0 12px">Registra a los padres o apoderados con su correo y asócialos a sus estudiantes para que vean notas, asistencia, tareas, horarios, tutor y comunicados.</p>
    <div class="card" style="margin:12px 0">
      <h3>Registrar nuevo apoderado</h3>
      <form data-form="addParent" class="stack" style="margin-top:8px">
        <div class="row" style="align-items:end">
          <label class="lbl">Nombre completo<input name="name" required maxlength="120" placeholder="Nombre y Apellidos"></label>
          <label class="lbl">Correo (con el que ingresará)<input name="email" type="email" required placeholder="apoderado@colegio.edu.pe"></label>
          <label class="lbl">Teléfono<input name="phone" maxlength="30" placeholder="987654321"></label>
          <label class="lbl">Parentesco<select name="relationship"><option value="Madre">Madre</option><option value="Padre">Padre</option><option value="Apoderado">Apoderado</option><option value="Tutor legal">Tutor legal</option></select></label>
        </div>
        <div class="row" style="align-items:end">
          <label class="lbl">Asociar alumno inicial<select name="studentEmail"><option value="">— Seleccionar luego —</option>${opts(activeStudents.map((s) => [lower(s.email), `${s.name} (${s.sectionId})`]), "")}</select></label>
          ${isOwnerUser() ? `<label class="lbl">Contraseña inicial en Firebase (opcional, mín. 6 car.)${pwInput(`name="password" minlength="6" placeholder="Dejar vacío si ya existe en Firebase"`)}</label>` : ""}
        </div>
        <button class="btn" type="submit" style="max-width:240px">Registrar Apoderado</button>
      </form>
    </div>
    <h3 class="sec">Apoderados registrados (${parents.length})</h3>
    <div class="stack">
      ${parents.map((p) => {
        const linked = Array.isArray(p.studentEmails) ? p.studentEmails.map(lower) : [];
        const available = activeStudents.filter((s) => !linked.includes(lower(s.email)));
        return `<div class="card">
          <div class="row" style="align-items:center">
            <div>
              <b>${esc(p.name)}</b> <span class="chip">${esc(p.relationship || "Apoderado")}</span>
              <span class="chip ${p.active !== false ? "ok" : "bad"}">${p.active !== false ? "Activo" : "Inactivo"}</span>
              <div class="muted">${esc(p.email)}${p.phone ? ` · Tel: ${esc(p.phone)}` : ""}</div>
            </div>
            <div style="text-align:right;flex:0 0 auto">
              <button class="btn sm ghost" data-act="toggleParent" data-id="${esc(p.id)}">${p.active !== false ? "Dar de baja" : "Reactivar"}</button>
              <button class="btn sm bad" data-act="delParent" data-id="${esc(p.id)}">Eliminar</button>
            </div>
          </div>
          <div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line)">
            <span class="muted" style="font-size:.8rem">Alumnos asociados (${linked.length}):</span>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin:6px 0">
              ${linked.map((se) => {
                const st = S.students.find((x) => lower(x.email) === se);
                const sec = st ? S.sections.find((x) => x.id === st.sectionId) : null;
                return `<span class="chip blue">${esc(st ? `${st.name} (${st.sectionId}${sec?.tutorName ? ` · Tutor: ${sec.tutorName}` : ""})` : se)}
                  <button type="button" data-act="unlinkParentStudent" data-parent="${esc(p.id)}" data-student="${esc(se)}" title="Desvincular" style="margin-left:4px;color:#fca5a5;font-weight:700">✕</button></span>`;
              }).join("") || `<span class="muted">Ninguno</span>`}
            </div>
            ${available.length ? `<form data-form="linkParentStudent" data-id="${esc(p.id)}" class="row" style="align-items:end;margin-top:8px;max-width:520px">
              <label class="lbl">Asociar otro alumno<select name="studentEmail" required>${opts(available.map((s) => [lower(s.email), `${s.name} (${s.sectionId})`]), "")}</select></label>
              <button class="btn sm" type="submit" style="max-width:140px">+ Asociar</button>
            </form>` : ""}
          </div>
        </div>`;
      }).join("") || `<div class="empty">Aún no hay apoderados registrados.</div>`}
    </div>`;
}

function dirComunicados() {
  return `
    <h2>Lanzar Notificaciones y Eventos</h2>
    <div class="card" style="margin:12px 0">
      <form data-form="saveAnn" class="stack">
        <div class="row" style="align-items:end">
          <label class="lbl">Tipo<select name="type"><option value="Notificación">🔔 Notificación</option><option value="Evento">📅 Evento</option><option value="Comunicado">📢 Comunicado</option><option value="Urgente">🚨 Urgente</option></select></label>
          <label class="lbl">Fecha del evento (opcional)<input name="eventDate" type="date"></label>
          <label class="lbl">Dirigido a<select name="audience"><option value="todos">Todos (Alumnos, Apoderados y Docentes)</option><option value="alumnos_apoderados">Solo Alumnos y Apoderados</option><option value="docentes">Solo Docentes</option></select></label>
        </div>
        <label class="lbl">Título<input name="title" required maxlength="120" placeholder="Ej. Reunión de Padres / Feria de Ciencias"></label>
        <label class="lbl">Mensaje / Detalles<textarea name="body" rows="3" required maxlength="1500" placeholder="Detalles, lugar, hora..."></textarea></label>
        <button class="btn" type="submit" style="max-width:260px">Publicar Notificación / Evento</button>
      </form>
    </div>
    ${renderAnnouncementsFeed("director", { allowDelete: true })}`;
}

function dirHorarios() {
  const { days, slots } = buildTimeSlots(schedCfg());
  const secs = getSections();
  const meta = S.schedules.find((s) => s.id === "_meta");
  const published = S.schedules.filter((s) => s.id !== "_meta" && s.id !== "published");
  const publishedEntries = published.flatMap((s) => s.entries || []);
  const d = S.draft;
  const src = d ? d.entries : publishedEntries;
  const lastBlock = slots.filter((x) => !x.isBreak).slice(-1)[0];
  const sec = secs.some((s) => s.id === S.schedSection) ? S.schedSection : secs[0]?.id;
  const profs = profesores();
  const tchr = profs.some((p) => lower(p.email) === S.schedTeacher) ? S.schedTeacher : lower(profs[0]?.email);
  const outdated = meta && meta.signature !== asgSignature();

  const panel = d ? `
    <div class="card" style="margin-bottom:14px">
      <h3>Borrador generado ${d.conflicts.length ? `<span class="chip bad">${d.conflicts.length} conflicto(s)</span>` : `<span class="chip ok">Sin conflictos</span>`}</h3>
      <p class="muted" style="margin:6px 0">${d.stats.placedHours} de ${d.stats.requiredHours} horas colocadas en ${d.stats.totalSections} secciones · ${d.stats.attempts} intento(s).</p>
      ${d.warnings.length ? `<div class="alert"><b>Advertencias (${d.warnings.length})</b><ul style="margin:6px 0 0 18px;list-style:disc;font-size:.84rem">${d.warnings.slice(0, 8).map((w) => `<li>${w.type === "sin_docente" ? `Sección ${esc(w.sectionId)}: ${esc(w.courseName)} sin docente asignado` : w.type === "sobrecarga" ? `${esc(w.teacherEmail)}: ${w.hours} h asignadas, máximo ${w.max} h` : `${esc(w.teacherEmail)}: docente inactivo o inexistente (${w.hours} h)`}</li>`).join("")}${d.warnings.length > 8 ? `<li>… y ${d.warnings.length - 8} más</li>` : ""}</ul></div>` : ""}
      ${d.conflicts.length ? tbl(["Sección", "Curso", "Horas sin ubicar", "Motivo"], d.conflicts.slice(0, 30).map((c) => `<tr><td>${esc(c.sectionId)}</td><td>${esc(c.courseName)}</td><td>${c.missingHours}</td><td class="muted">${esc(c.reason)}</td></tr>`).join("")) : ""}
      <div class="row" style="margin-top:10px;max-width:520px"><button class="btn ok" data-act="publishSched" ${!d.entries.length ? "disabled" : ""}>${d.conflicts.length ? "Publicar horarios (con advertencias)" : "Publicar horarios"}</button><button class="btn ghost" data-act="discardDraft">Descartar borrador</button></div>
    </div>` : "";

  const secObj = secs.find((s) => s.id === sec);
  const secAsgs = S.assignments.filter((a) => a.sectionId === sec).sort((a, b) => String(a.courseName).localeCompare(String(b.courseName), "es"));
  const manualCard = !d && secObj ? `
    <div class="card" style="margin-bottom:14px">
      <div class="row" style="align-items:center;margin-bottom:8px">
        <h3>Configurar bloque manual — Sección ${esc(sec)}</h3>
        ${published.some((s) => s.id === sec && s.entries?.length) ? `<button class="btn sm bad" style="max-width:210px" data-act="clearSectionSched" data-section="${esc(sec)}">Limpiar horario de ${esc(sec)}</button>` : ""}
      </div>
      <p class="muted" style="margin-bottom:10px">Cada sección tiene su horario independiente. Se validan intervalos horarios (sin cruces de profesor ni de sección), asignaciones activas y disponibilidad.</p>
      ${secAsgs.length ? `<form data-form="addSchedEntry" class="row" style="align-items:end">
        <input type="hidden" name="sectionId" value="${esc(sec)}">
        <label class="lbl">Día<select name="dayIdx">${opts(DAYS.map((dy, i) => [i, dy]), 0)}</select></label>
        <label class="lbl">Inicio<input name="start" type="time" value="08:00" required></label>
        <label class="lbl">Fin<input name="end" type="time" value="09:30" required></label>
        <label class="lbl" style="flex:2">Asignatura (con docente asignado)<select name="courseId" required>${opts(secAsgs.map((a) => [a.courseId, `${a.courseName} — ${a.teacherName || a.teacherEmail}`]), "")}</select></label>
        <label class="lbl">Aula<input name="room" value="${esc(secObj.room || "")}" maxlength="40" placeholder="Aula"></label>
        <button class="btn" type="submit">+ Agregar clase</button>
      </form>` : `<div class="alert">La sección ${esc(sec)} aún no tiene asignaturas con docente asignado. Ve a <b>Asignaciones</b> primero.</div>`}
    </div>` : "";

  return `
    <h2>Horarios independientes por sección</h2>
    <div class="card" style="margin:12px 0"><div class="row" style="align-items:center">
      <div><b>Generación automática (${slots[0].start} – ${lastBlock.end})</b>
        <p class="muted">${slots.filter((x) => !x.isBreak).length} bloques de ${CONFIG.scheduleDefaults.hourDurationMin} min · Recreo de ${CONFIG.scheduleDefaults.breakDurationMin} min tras el bloque ${CONFIG.scheduleDefaults.breakAfterBlock}. Usa las asignaciones, la disponibilidad y las horas máximas de cada docente.</p>
        ${meta ? `<p class="muted">Publicado ${new Date(meta.publishedAt).toLocaleString("es-PE", { timeZone: CONFIG.timezone })}${outdated ? ` · <b style="color:var(--warn)">desactualizado: cambiaron asignaciones o cursos</b>` : ""}</p>` : `<p class="muted">Aún no hay horario publicado.</p>`}</div>
      <button class="btn" data-act="genSched" ${S.busy ? "disabled" : ""}>⚡ Generar borrador</button>
      ${!d && publishedEntries.length ? `<button class="btn ok" data-act="publishCurrentSched">📢 Publicar horario actual</button>` : ""}</div></div>
    ${panel}
    <div class="row" style="align-items:center;margin:12px 0">
      <h3>Vista ${d ? "del borrador" : "publicada"}:</h3>
      <select data-change="schedView" style="max-width:170px">${opts([["section", "Por sección"], ["teacher", "Por docente"]], S.schedView)}</select>
      ${S.schedView === "teacher"
        ? `<select data-change="schedTeacher" style="max-width:300px">${opts(profs.map((p) => [lower(p.email), p.name]), tchr)}</select>`
        : `<select data-change="schedSection" style="max-width:220px">${opts(secs.map((s) => [s.id, `Sección ${s.id} (${s.room || "—"})`]), sec)}</select>`}
    </div>
    ${S.schedView === "section" ? manualCard : ""}
    ${src.length
      ? (S.schedView === "teacher"
        ? scheduleGrid(src.filter((e) => lower(e.teacherEmail) === tchr), "teacher")
        : scheduleGrid(src.filter((e) => e.sectionId === sec), "section", { editable: !d }))
      : `<div class="empty">Aún no hay clases programadas. Usa "Agregar clase" arriba o pulsa "Generar borrador".</div>`}`;
}

function dirAcademico() {
  const period = S.periodFilter || activePeriod();
  const w = S.schoolSettings.defaultWeights || { examenes: 40, practicas: 30, tareas: 20, participacion: 10 };
  const evals = S.evaluations.filter((e) => period === "all" || e.period === period);
  const subsPending = S.submissions.filter((s) => s.grade == null && s.status !== "Calificado" && s.status !== "Calificada");
  const periodGrades = S.grades.filter((g) => period === "all" || g.period === period);

  const bySection = getSections().map((sec) => {
    const sg = periodGrades.filter((g) => g.sectionId === sec.id);
    const av = avg(sg.map((g) => g.score));
    return { id: sec.id, count: sg.length, avg: av };
  }).filter((x) => x.count > 0);

  const byCourse = getCourses().map((c) => {
    const cg = periodGrades.filter((g) => g.courseId === c.id);
    const av = avg(cg.map((g) => g.score));
    return { name: c.name, count: cg.length, avg: av };
  }).filter((x) => x.count > 0);

  return `
    <div class="row" style="align-items:center;margin-bottom:12px">
      <h2>Supervisión Académica y Evaluaciones</h2>
      <select data-change="periodFilter" style="max-width:210px"><option value="all" ${period === "all" ? "selected" : ""}>Todos los periodos</option>${opts(CONFIG.periods.map((p) => [p.id, p.name]), period)}</select>
    </div>
    <div class="grid4" style="margin-bottom:16px">
      <div class="card kpi"><span class="muted">Evaluaciones creadas</span><b>${evals.length}</b></div>
      <div class="card kpi"><span class="muted">Tareas publicadas</span><b>${S.tasks.length}</b></div>
      <div class="card kpi"><span class="muted">Entregas por calificar</span><b>${subsPending.length}</b></div>
      <div class="card kpi"><span class="muted">Notas registradas</span><b>${periodGrades.length}</b></div>
    </div>
    <div class="card" style="margin-bottom:16px">
      <h3>Ponderaciones institucionales predeterminadas (Suma 100 %)</h3>
      <p class="muted" style="margin:4px 0 10px">Configuración institucional de ejemplo (no es fórmula oficial MINEDU; el modelo de competencias AD/A/B/C sigue disponible).</p>
      <form data-form="saveDefaultWeights" class="stack">
        <div class="row" style="align-items:end">
          ${WEIGHT_KEYS.map(({ key, label }) => `<label class="lbl">${esc(label)} (%)<input name="w_${key}" type="number" min="0" max="100" step="1" value="${esc(w[key] ?? 0)}" required></label>`).join("")}
        </div>
        <div class="row" style="align-items:end">
          <label class="lbl">Modelo de cálculo<select name="gradingModel">${opts([["weighted", "Promedio ponderado institucional"], ["simple", "Promedio aritmético simple"]], S.schoolSettings.gradingModel || "weighted")}</select></label>
          <label class="lbl">Política si una categoría no tiene notas<select name="emptyCategoryPolicy">${opts([["exclude", "Excluir categoría y renormalizar activas"], ["zero", "Considerar 0 en categoría vacía"]], S.schoolSettings.emptyCategoryPolicy || "exclude")}</select></label>
          <button class="btn" type="submit">Guardar configuración</button>
        </div>
      </form>
    </div>
    <div class="grid2" style="margin-bottom:16px">
      <div><h3 class="sec">Promedios por sección</h3>
        ${tbl(["Sección", "Notas", "Promedio", "Rendimiento"], bySection.map((x) => { const b = gradeBand(x.avg); return `<tr><td><b>${esc(x.id)}</b></td><td>${x.count}</td><td><b>${x.avg} / 20</b></td><td><span class="chip ${b.cls}">${b.label}</span></td></tr>`; }).join(""))}
      </div>
      <div><h3 class="sec">Promedios por asignatura</h3>
        ${tbl(["Asignatura", "Notas", "Promedio", "Rendimiento"], byCourse.map((x) => { const b = gradeBand(x.avg); return `<tr><td><b>${esc(x.name)}</b></td><td>${x.count}</td><td><b>${x.avg} / 20</b></td><td><span class="chip ${b.cls}">${b.label}</span></td></tr>`; }).join(""))}
      </div>
    </div>
    <h3 class="sec">Evaluaciones creadas por los profesores (${evals.length})</h3>
    ${tbl(["Título", "Tipo", "Asignatura", "Sección", "Docente", "Bimestre", "Estado"], evals.map((ev) => `<tr><td><b>${esc(ev.title)}</b></td><td>${esc(ev.evalType)}</td><td>${esc(ev.courseName)}</td><td>${esc(ev.sectionId)}</td><td class="muted">${esc(ev.teacherName || ev.teacherEmail)}</td><td>${esc(ev.period)}</td><td><span class="chip">${esc(ev.status || "publicada")}</span></td></tr>`).join(""))}
    <h3 class="sec">Entregas pendientes de calificación (${subsPending.length})</h3>
    ${tbl(["Alumno", "Tarea", "Sección", "Estado"], subsPending.slice(0, 50).map((s) => `<tr><td>${esc(s.studentName)}</td><td>${esc(s.taskTitle)}</td><td>${esc(s.sectionId)}</td><td>${subStatusChip(s.status || "En revisión")}</td></tr>`).join(""))}`;
}

function dirAjustes() {
  const strict = strictOn();
  const owner = isOwnerUser();
  return `
    <h2>Ajustes institucionales</h2>
    ${owner ? `<div class="card" style="margin:12px 0;border-color:rgba(201,169,106,.45)">
      <h3>👑 Crear acceso en Firebase (Correo y Contraseña)</h3>
      <p class="muted" style="margin:4px 0 10px">Solo disponible para el dueño (<code>${esc(CONFIG.ownerEmail)}</code>). Crea una cuenta de correo y contraseña directamente en Firebase Authentication sin cerrar tu sesión.</p>
      <form data-form="ownerCreateAccount" class="stack">
        <div class="row" style="align-items:end">
          <label class="lbl">Nombre completo<input name="name" maxlength="120" placeholder="Nombre del usuario"></label>
          <label class="lbl">Correo<input name="email" type="email" required placeholder="usuario@colegio.edu.pe"></label>
          <label class="lbl">Contraseña (mín. 6 car.)${pwInput(`name="password" required minlength="6" placeholder="••••••••"`)}</label>
          <label class="lbl">Confirmar contraseña${pwInput(`name="password2" required minlength="6" placeholder="••••••••"`)}</label>
        </div>
        <button class="btn" type="submit" style="max-width:260px">Crear cuenta en Firebase</button>
      </form>
    </div>` : ""}
    <div class="card" style="margin:12px 0"><div class="row" style="align-items:center">
      <div><b>Periodo académico activo</b><p class="muted">Se usa por defecto al registrar notas y conducta.</p></div>
      <select data-change="setPeriod" style="max-width:220px">${opts(CONFIG.periods.map((p) => [p.id, p.name]), activePeriod())}</select></div></div>
    <div class="card" style="margin-bottom:12px"><div class="row" style="align-items:center">
      <div><b>Módulo de Trámites para alumnos</b><p class="muted">Estado actual: ${S.schoolSettings.tramitesEnabled ? "🟢 Habilitado" : "🔒 Bloqueado"}</p></div>
      <button class="btn sm ${S.schoolSettings.tramitesEnabled ? "bad" : "ok"}" data-act="toggleTramites" style="max-width:200px">${S.schoolSettings.tramitesEnabled ? "Bloquear Trámites" : "Habilitar Trámites"}</button></div></div>
    <div class="card" style="margin-bottom:12px"><h3>Migración al modelo por correo</h3>
      <p class="muted" style="margin:6px 0 10px">Convierte estudiantes, notas, asistencias y conducta registrados con el modelo anterior (ids aleatorios) al modelo por correo. No borra información: copia, vincula y luego retira el duplicado. Se puede ejecutar varias veces.</p>
      <button class="btn" data-act="migrate" ${S.busy ? "disabled" : ""}>Migrar datos existentes</button></div>
    <div class="card"><h3>Modo estricto ${strict ? `<span class="chip ok">Activado</span>` : `<span class="chip warn">Desactivado</span>`}</h3>
      <p class="muted" style="margin:6px 0 10px">Activado: cada profesor solo puede escribir notas, tareas y módulos de los cursos y secciones que tiene asignados; la asistencia solo la toma el tutor de la sección; y los identificadores deben ser por correo. Antes de activarlo: inicializa el colegio, asigna docentes, designa tutores y ejecuta la migración.</p>
      <button class="btn ${strict ? "bad" : "ok"}" data-act="toggleStrict" ${S.busy ? "disabled" : ""}>${strict ? "Desactivar modo estricto" : "Activar modo estricto"}</button></div>`;
}

function dirAuditoria() {
  return `<h2>Auditoría de operaciones</h2><div style="margin-top:12px">${tbl(["Fecha", "Usuario", "Rol", "Acción", "Detalle"], S.auditLogs.map((l) => `<tr><td>${esc(l.dateStr || "—")}</td><td>${esc(l.actorEmail)}</td><td><span class="chip">${esc(l.actorRole)}</span></td><td><b>${esc(l.action)}</b></td><td class="muted">${esc(l.target)}</td></tr>`).join(""))}</div>`;
}

/* ====================== PANEL DE SECRETARÍA ====================== */
function secretariaView() {
  const tabs = {
    inicio: () => `<h2>Dirección / Secretaría</h2><div class="grid4" style="margin-top:12px"><div class="card kpi"><span class="muted">Estudiantes</span><b>${S.students.length}</b></div><div class="card kpi"><span class="muted">Apoderados</span><b>${S.parents.length}</b></div><div class="card kpi"><span class="muted">Secciones</span><b>${S.sections.length}</b></div><div class="card kpi"><span class="muted">Trámites pendientes</span><b>${S.tramites.filter((t) => t.status === "Pendiente").length}</b></div></div>`,
    alumnos: dirAlumnos,
    apoderados: dirApoderados,
    conducta: () => `
      <h2>Registro de Conducta (0–20)</h2>
      <div class="card" style="margin:12px 0">
        <form data-form="saveConduct" class="row" style="align-items:end">
          <label class="lbl">Alumno<select name="studentEmail">${opts([...S.students].filter((s) => s.active !== false).sort(byName).map((st) => [lower(st.email), `${st.name} (${st.sectionId})`]), "")}</select></label>
          <label class="lbl">Periodo<select name="period">${opts(CONFIG.periods.map((p) => [p.id, p.name]), activePeriod())}</select></label>
          <label class="lbl">Nota (0–20)<input name="score" type="number" min="0" max="20" required></label>
          <label class="lbl">Observación descriptiva<input name="observation" required maxlength="500"></label>
          <button class="btn" type="submit">Registrar</button>
        </form>
      </div>
      <div class="stack">${[...S.conduct].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map((c) => `<div class="card"><b>${esc(c.studentName)}</b> · <span class="chip">${esc(c.period)}</span> <span class="chip">${c.score}/20</span><p class="muted">${esc(c.observation)}</p></div>`).join("") || `<div class="empty">Sin registros de conducta.</div>`}</div>`,
    tramites: () => `
      <h2>Gestión de Trámites</h2>
      <div class="stack" style="margin-top:12px">
        ${S.tramites.map((t) => `<div class="card"><div class="row" style="align-items:center"><div><b>${esc(t.type)}</b> · ${esc(t.studentName)} · <span class="chip ${t.status === "Aprobado" ? "ok" : t.status === "Rechazado" ? "bad" : "warn"}">${esc(t.status)}</span><p class="muted">${esc(t.detail)}</p></div>
          ${t.status === "Pendiente" ? `<div style="text-align:right;flex:0 0 auto"><button class="btn sm ok" data-act="approveTramite" data-id="${esc(t.id)}">Aprobar</button> <button class="btn sm bad" data-act="rejectTramite" data-id="${esc(t.id)}">Rechazar</button></div>` : ""}</div></div>`).join("") || `<div class="empty">No hay solicitudes de trámites.</div>`}
      </div>`,
    comunicados: dirComunicados,
  };
  return (tabs[S.tab] || tabs.inicio)();
}

/* ====================== render principal ====================== */
function view() {
  if (!S.user) return loginView();
  if (S.loading || !S.role) return topbar() + `<div class="center"><div class="spin"></div></div>`;
  const body = ({ alumno: alumnoView, apoderado: apoderadoView, profesor: profesorView, director: directorView, secretaria: secretariaView }[S.role] || alumnoView)();
  return topbar() + nav() + `<main class="wrap">${errBanner()}${body}</main>`;
}

function closeModal() { $modal.innerHTML = ""; }

const modalSheet = (formName, id, inner) => `<div class="backdrop" data-act="backdrop"><form class="sheet" data-form="${formName}" ${id ? `data-id="${esc(id)}"` : ""}>${inner}</form></div>`;
const modalButtons = (ok) => `<div class="row"><button type="button" class="btn ghost" data-act="closeModal">Cancelar</button><button class="btn">${ok}</button></div>`;

/* ====================== acciones (clic) ====================== */
const A = {
  demo: (d) => data.loginDemo(d.role).then(() => toast(`Sesión iniciada como ${ROLE_LABEL[d.role]}`, "ok")).catch((e) => toast(e.message, "bad")),
  login: () => {
    const lockSec = checkAuthLock();
    if (lockSec > 0) return toast(`Espera ${lockSec}s antes de volver a intentar.`, "bad");
    return data.login().catch((e) => toast(fmtErr(e), "bad"));
  },
  openGoogleSim: () => {
    const lockSec = checkAuthLock();
    if (lockSec > 0) return toast(`Espera ${lockSec}s antes de volver a intentar.`, "bad");
    $modal.innerHTML = modalSheet("googleSimAuth", "", `<h3>Continuar con Google (Modo Local)</h3>
      <p class="muted">Ingresa el correo Gmail para verificar si existe en la base de datos del colegio.</p>
      <label class="lbl">Correo Gmail<input name="email" type="email" required placeholder="usuario@gmail.com" value="adminnegocio1923@gmail.com"></label>
      <p class="muted" style="font-size:.78rem">Cuentas de prueba en base de datos: <code>${esc(CONFIG.ownerEmail)}</code>, <code>matematicas@colegio.edu.pe</code>, <code>alumno@colegio.edu.pe</code>, <code>apoderado@gmail.com</code></p>
      ${modalButtons("Verificar e ingresar")}`);
  },
  logout: () => { clearTimeout(idleTimer); data.logout(); toast("Sesión cerrada"); },
  openSettings: () => {
    const u = S.user || {};
    $modal.innerHTML = modalSheet("changePassword", "", `<h3>⚙ Configuración de cuenta</h3>
      <p class="muted" style="margin-bottom:4px"><b>${esc(u.name || "Usuario")}</b> · ${esc(u.email || "")} (${esc(ROLE_LABEL[S.role] || "")})</p>
      <p class="muted" style="font-size:.82rem">Para cambiar tu contraseña, verifica <b>2 veces</b> tu contraseña actual y luego escribe la nueva contraseña.</p>
      <label class="lbl">Contraseña actual (1.ª verificación)${pwInput(`name="currentPass1" required autocomplete="current-password" placeholder="Escribe tu contraseña actual"`)}</label>
      <label class="lbl">Contraseña actual (2.ª verificación)${pwInput(`name="currentPass2" required autocomplete="current-password" placeholder="Repite tu contraseña actual"`)}</label>
      <label class="lbl">Nueva contraseña (mín. 6 caracteres)${pwInput(`name="newPass1" required minlength="6" autocomplete="new-password" placeholder="Nueva contraseña"`)}</label>
      <label class="lbl">Confirmar nueva contraseña${pwInput(`name="newPass2" required minlength="6" autocomplete="new-password" placeholder="Repite la nueva contraseña"`)}</label>
      ${modalButtons("Cambiar contraseña")}`);
  },
  retryLoad: async () => {
    try { const u = await data.refreshUser(); handleUser(u); } catch (e) { toast(fmtErr(e), "bad"); }
  },
  tab: (d) => { S.tab = d.t; ensureProfSelection(); scheduleRender(); },
  pickCourse: (d) => { S.selectedCourse = d.id; scheduleRender(); },
  closeModal,
  backdrop: (d, e, el) => { if (e.target === el) closeModal(); },
  allPresent: () => document.querySelectorAll('form[data-form="saveAtt"] select[name^="a:"]').forEach((s) => { s.value = "Presente"; }),

  toggleTramites: async () => {
    try {
      const next = !S.schoolSettings.tramitesEnabled;
      await data.set("settings", "school", { tramitesEnabled: next });
      await logAudit("TOGGLE_TRAMITES", `tramitesEnabled=${next}`);
      toast(next ? "Módulo de Trámites habilitado" : "Módulo de Trámites bloqueado", "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },
  approveTramite: (d) => resolveTramite(d.id, "Aprobado"),
  rejectTramite: (d) => resolveTramite(d.id, "Rechazado"),

  initSchool: async () => {
    try {
      const ops = [];
      CONFIG.grades.forEach((g) => g.sections.forEach((sec) => {
        const id = `${g.id}${sec}`;
        if (!S.sections.some((x) => x.id === id)) ops.push({ col: "sections", id, payload: { gradeId: g.id, gradeName: g.name, section: sec, room: `Aula ${g.id}0${sec.charCodeAt(0) - 64}`, tutorEmail: "" } });
      }));
      CONFIG.mineduAreas.filter((a) => a.hoursPerWeek > 0).forEach((a) => {
        const id = `cur-${a.id}`;
        if (!S.courses.some((x) => x.id === id)) ops.push({ col: "courses", id, payload: { areaId: a.id, name: a.name, hoursPerWeek: a.hoursPerWeek, competencies: a.competencies, subtopics: a.subtopics || [] } });
      });
      ops.push({ col: "settings", id: "school", payload: { academicYear: CONFIG.academicYear, schoolName: CONFIG.schoolName, activePeriod: activePeriod(), tramitesEnabled: Boolean(S.schoolSettings.tramitesEnabled), strictMode: Boolean(S.schoolSettings.strictMode) } });
      await data.batchSet(ops);
      await logAudit("INIT_SCHOOL", `${ops.length - 1} documentos creados`);
      toast("Colegio inicializado en Firebase", "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },
  delSection: async (d) => {
    if (S.students.some((s) => s.sectionId === d.id)) return toast("La sección tiene alumnos matriculados. Muévelos antes de eliminarla.", "bad");
    if (S.assignments.some((a) => a.sectionId === d.id)) return toast("La sección tiene asignaciones de docentes. Quítalas primero.", "bad");
    if (!confirm(`¿Eliminar la sección ${d.id}?`)) return;
    try { await data.remove("sections", d.id); await logAudit("DELETE_SECTION", d.id); toast("Sección eliminada", "ok"); } catch (e) { toast(fmtErr(e), "bad"); }
  },
  delCourse: async (d) => {
    if (S.assignments.some((a) => a.courseId === d.id)) return toast("El curso tiene asignaciones de docentes. Quítalas primero.", "bad");
    if (!confirm("¿Eliminar este curso?")) return;
    try { await data.remove("courses", d.id); await logAudit("DELETE_COURSE", d.id); toast("Curso eliminado", "ok"); } catch (e) { toast(fmtErr(e), "bad"); }
  },
  toggleParent: async (d) => {
    const p = S.parents.find((x) => x.id === d.id);
    if (!p) return;
    try {
      await data.set("parents", p.id, { active: p.active === false, updatedAt: data.stamp() });
      await logAudit(p.active === false ? "REACTIVATE_PARENT" : "DEACTIVATE_PARENT", p.email);
      toast(p.active === false ? "Apoderado reactivado" : "Apoderado dado de baja", "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },
  delParent: async (d) => {
    const p = S.parents.find((x) => x.id === d.id);
    if (!p || !confirm(`¿Eliminar al apoderado ${p.name} (${p.email})?`)) return;
    try {
      await data.remove("parents", p.id);
      await logAudit("DELETE_PARENT", p.email);
      toast("Apoderado eliminado", "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },
  unlinkParentStudent: async (d) => {
    const p = S.parents.find((x) => x.id === d.parent);
    if (!p) return;
    const next = (p.studentEmails || []).filter((x) => lower(x) !== lower(d.student));
    try {
      await data.set("parents", p.id, { studentEmails: next, updatedAt: data.stamp() });
      await logAudit("UNLINK_PARENT_STUDENT", `${p.email} <-/-> ${d.student}`);
      toast("Estudiante desvinculado del apoderado", "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },
  toggleStudent: async (d) => {
    const s = S.students.find((x) => x.id === d.id);
    if (!s) return;
    try { await data.set("students", s.id, { active: s.active === false }); await logAudit(s.active === false ? "REACTIVATE_STUDENT" : "DEACTIVATE_STUDENT", s.email); } catch (e) { toast(fmtErr(e), "bad"); }
  },
  togglePw: (d, e, el) => {
    const input = el.closest(".pw-wrap")?.querySelector("input");
    if (!input) return;
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    el.innerHTML = show ? EYE_OFF_SVG : EYE_OPEN_SVG;
  },
  delStaff: async (d) => {
    const t = S.staff.find((x) => x.id === d.id);
    if (!t) return;
    if (lower(t.email) === lower(CONFIG.ownerEmail)) return toast("No puedes eliminar al propietario.", "bad");
    if (t.role === "director" && !isOwnerUser()) return toast("Solo el propietario puede eliminar a un director.", "bad");
    const tAsgs = S.assignments.filter((a) => lower(a.teacherEmail) === lower(t.email));
    const msg = tAsgs.length
      ? `¿Eliminar a ${t.name} (${t.email})? También se quitarán sus ${tAsgs.length} asignación(es) de cursos.`
      : `¿Eliminar definitivamente el registro de ${t.name} (${t.email})?`;
    if (!confirm(msg)) return;
    try {
      await data.remove("staff", t.id);
      if (tAsgs.length) {
        await Promise.all(tAsgs.map((a) => data.remove("assignments", a.id)));
      }
      await logAudit("DELETE_STAFF", `${t.name} (${t.email})${tAsgs.length ? ` + ${tAsgs.length} asignaciones` : ""}`);
      toast(`Registro eliminado: ${t.name}`, "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },
  delStudent: async (d) => {
    const s = S.students.find((x) => x.id === d.id);
    if (!s || !confirm(`¿Eliminar definitivamente a ${s.name}? Sus notas quedarán sin ficha. Si solo dejó el colegio, usa "Dar de baja".`)) return;
    try { await data.remove("students", s.id); await logAudit("DELETE_STUDENT", s.email); toast("Estudiante eliminado", "ok"); } catch (e) { toast(fmtErr(e), "bad"); }
  },

  genSched: () => {
    const secs = getSections(), crs = getCourses();
    if (!secs.length || !crs.length) return toast("Primero crea secciones y cursos.", "bad");
    if (!S.assignments.length) return toast("Primero asigna docentes a los cursos.", "bad");
    S.busy = true; scheduleRender();
    setTimeout(() => {
      try {
        S.draft = generateSmartSchedule({ sections: secs, courses: crs, assignments: S.assignments, teachers: S.staff.filter((t) => t.role === "profesor"), cfg: schedCfg(), attempts: 40 });
        S.schedView = "section";
        toast(S.draft.conflicts.length ? `Borrador con ${S.draft.conflicts.length} conflicto(s). Revísalos antes de publicar.` : "Borrador generado sin conflictos.", S.draft.conflicts.length ? "bad" : "ok");
      } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
      S.busy = false; scheduleRender();
    }, 30);
  },
  discardDraft: () => { S.draft = null; scheduleRender(); },
  publishSched: async () => {
    const d = S.draft;
    if (!d) return toast("Genera un borrador primero.", "bad");
    if (!d.entries.length) return toast("El borrador no tiene bloques generados.", "bad");
    if (d.conflicts.length && !confirm(`Hay ${d.conflicts.length} conflicto(s) o curso(s) sin completar horas. ¿Publicar los ${d.entries.length} bloques generados de todas formas?`)) return;
    if (!d.conflicts.length && d.warnings.length && !confirm(`Hay ${d.warnings.length} advertencia(s) (cursos sin docente, sobrecargas). ¿Publicar de todas formas?`)) return;
    try {
      const ops = getSections().map((s) => ({ col: "schedules", id: s.id, payload: { sectionId: s.id, entries: d.entries.filter((e) => e.sectionId === s.id), generatedAt: d.generatedAt } }));
      ops.push({ col: "schedules", id: "_meta", payload: { publishedAt: Date.now(), publishedBy: myEmail(), signature: asgSignature(), requiredHours: d.stats.requiredHours, placedHours: d.stats.placedHours, sections: d.stats.totalSections } });
      await data.batchSet(ops);
      try { await data.remove("schedules", "published"); } catch { /* documento antiguo inexistente */ }
      await logAudit("PUBLISH_SCHEDULE", `${d.stats.placedHours} bloques en ${d.stats.totalSections} secciones`);
      S.draft = null;
      toast(`Horarios publicados para ${d.stats.totalSections} secciones`, "ok");
      scheduleRender();
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },
  publishCurrentSched: async () => {
    const entries = allPublishedEntries();
    if (!entries.length) return toast("No hay clases programadas para publicar.", "bad");
    try {
      await data.set("schedules", "_meta", {
        publishedAt: Date.now(),
        publishedBy: myEmail(),
        signature: asgSignature(),
        placedHours: entries.length,
        sections: getSections().length,
      });
      await logAudit("PUBLISH_SCHEDULE_MANUAL", `${entries.length} bloques publicados`);
      toast("Horarios publicados y visibles para alumnos, docentes y apoderados", "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },

  migrate: async () => {
    if (!confirm("Se migrarán estudiantes y registros antiguos al modelo por correo. ¿Continuar?")) return;
    S.busy = true; scheduleRender();
    try {
      const r = await migrateLegacy();
      await logAudit("MIGRATE_LEGACY", JSON.stringify(r));
      toast(`Migración terminada: ${r.students} estudiantes, ${r.records} registros, ${r.skipped} sin resolver, ${r.errors} con error.`, r.errors ? "bad" : "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
    S.busy = false; scheduleRender();
  },
  toggleStrict: async () => {
    S.busy = true; scheduleRender();
    try {
      if (strictOn()) {
        await data.set("settings", "school", { strictMode: false });
        await logAudit("STRICT_MODE", "off");
        toast("Modo estricto desactivado", "ok");
      } else {
        const blockers = await strictBlockers();
        if (blockers.length) toast("No se puede activar: " + blockers.join(" · "), "bad");
        else {
          await data.set("settings", "school", { strictMode: true });
          await logAudit("STRICT_MODE", "on");
          toast("Modo estricto activado", "ok");
        }
      }
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
    S.busy = false; scheduleRender();
  },

  openNewMod: () => {
    $modal.innerHTML = modalSheet("newMod", "", `<h3>Nuevo Módulo de Aprendizaje</h3>
      <label class="lbl">Curso y sección<select name="asgId">${opts(myAsg().map((a) => [a.id, `${a.courseName} — ${a.sectionId}`]), S.profAsg)}</select></label>
      <label class="lbl">Unidad<input name="unit" required maxlength="80"></label>
      <label class="lbl">Semana<input name="week" type="number" min="1" max="40" value="1" required></label>
      <label class="lbl">Título<input name="title" required maxlength="160"></label>
      <label class="lbl">Descripción<textarea name="description" rows="2" required maxlength="1500"></textarea></label>${modalButtons("Publicar")}`);
  },
  openNewEval: () => {
    const a = myAsg().find((x) => x.id === S.profAsg) || myAsg()[0];
    $modal.innerHTML = modalSheet("saveEval", "", `<h3>Nueva Evaluación</h3>
      <label class="lbl">Asignatura y sección<select name="asgId">${opts(myAsg().map((x) => [x.id, `${x.courseName} — ${x.sectionId}`]), a?.id)}</select></label>
      <div class="row">
        <label class="lbl">Bimestre<select name="period">${opts(CONFIG.periods.map((p) => [p.id, p.name]), activePeriod())}</select></label>
        <label class="lbl">Tipo<select name="evalType">${opts(CONFIG.evalCategories.map((c) => [c, c]), "Examen")}</select></label>
      </div>
      <label class="lbl">Título<input name="title" required maxlength="160" placeholder="Ej. Examen Bimestral de Álgebra"></label>
      <label class="lbl">Descripción e instrucciones<textarea name="description" rows="2" maxlength="1500"></textarea></label>
      <div class="row">
        <label class="lbl">Publicación<input name="publishDate" type="date" value="${peruToday()}"></label>
        <label class="lbl">Fecha y hora límite<input name="dueDate" type="datetime-local"></label>
      </div>
      <div class="row">
        <label class="lbl">Puntaje máximo<input name="maxScore" type="number" min="1" max="100" value="20" required></label>
        <label class="lbl">Ponderación (%)<input name="weight" type="number" min="0" max="100" value="20"></label>
        <label class="lbl">Estado<select name="status"><option value="publicada">Publicada</option><option value="borrador">Borrador</option><option value="cerrada">Cerrada</option></select></label>
      </div>
      <label class="lbl">Archivos adjuntos (JPG, PNG, PDF, DOC, DOCX)<input name="files" type="file" multiple accept=".pdf,.doc,.docx,image/jpeg,image/png,image/webp"></label>
      ${modalButtons("Guardar Evaluación")}`);
  },
  openEditEval: (d) => {
    const ev = S.evaluations.find((x) => x.id === d.id);
    if (!ev) return toast("Evaluación no encontrada.", "bad");
    $modal.innerHTML = modalSheet("saveEval", ev.id, `<h3>Editar Evaluación</h3>
      <input type="hidden" name="asgId" value="${esc(`${ev.sectionId}_${ev.courseId}`)}">
      <div class="row">
        <label class="lbl">Bimestre<select name="period">${opts(CONFIG.periods.map((p) => [p.id, p.name]), ev.period)}</select></label>
        <label class="lbl">Tipo<select name="evalType">${opts(CONFIG.evalCategories.map((c) => [c, c]), ev.evalType)}</select></label>
      </div>
      <label class="lbl">Título<input name="title" required maxlength="160" value="${esc(ev.title)}"></label>
      <label class="lbl">Descripción e instrucciones<textarea name="description" rows="2" maxlength="1500">${esc(ev.description || "")}</textarea></label>
      <div class="row">
        <label class="lbl">Publicación<input name="publishDate" type="date" value="${esc(ev.publishDate || peruToday())}"></label>
        <label class="lbl">Fecha y hora límite<input name="dueDate" type="datetime-local" value="${esc(ev.dueDate || "")}"></label>
      </div>
      <div class="row">
        <label class="lbl">Puntaje máximo<input name="maxScore" type="number" min="1" max="100" value="${esc(ev.maxScore ?? 20)}" required></label>
        <label class="lbl">Ponderación (%)<input name="weight" type="number" min="0" max="100" value="${esc(ev.weight ?? 0)}"></label>
        <label class="lbl">Estado<select name="status">${opts([["publicada", "Publicada"], ["borrador", "Borrador"], ["cerrada", "Cerrada"]], ev.status || "publicada")}</select></label>
      </div>
      <label class="lbl">Agregar más archivos (JPG, PNG, PDF, DOC, DOCX)<input name="files" type="file" multiple accept=".pdf,.doc,.docx,image/jpeg,image/png,image/webp"></label>
      ${modalButtons("Actualizar Evaluación")}`);
  },
  openCloseGradeEval: (d) => {
    const ev = S.evaluations.find((x) => x.id === d.id);
    if (!ev) return toast("Evaluación no encontrada.", "bad");
    const students = S.students.filter((s) => s.sectionId === ev.sectionId && s.active !== false).sort(byName);
    const evSlug = slug(ev.title);
    const existingFor = (email) => S.grades.find((g) =>
      lower(g.studentEmail) === lower(email) && (
        g.evalId === ev.id ||
        (g.sectionId === ev.sectionId && g.courseId === ev.courseId && g.period === ev.period && slug(g.evalName || "") === evSlug)
      )
    );
    const initialScores = students.map((st) => existingFor(st.email)?.score).filter((v) => v !== undefined && v !== null && v !== "");
    const initialAvg = avg(initialScores);
    const alreadyClosed = ev.status === "cerrada";

    $modal.innerHTML = `<div class="backdrop" data-act="backdrop"><form class="sheet" style="max-width:720px;max-height:90dvh;overflow-y:auto" data-form="closeAndGradeEval" data-id="${esc(ev.id)}">
      <h3>${alreadyClosed ? "Calificaciones del examen" : "Cerrar y calificar evaluación"}</h3>
      <p class="muted"><b>${esc(ev.title)}</b> · ${esc(ev.courseName)} (${esc(ev.sectionId)}) · <span class="chip blue">${esc(ev.evalType)}</span> <span class="chip">${esc(ev.period)}</span></p>
      <div class="alert soft" style="margin:6px 0;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <span>Las notas (escala 0–20) se guardan en el registro oficial y actualizan el <b>promedio</b> de cada alumno automáticamente.</span>
        <span class="chip ok" id="evalAvgPreview">Promedio: ${initialAvg !== null ? `${initialAvg} / 20` : "—"}</span>
      </div>
      ${students.length ? `<div class="tbl-wrap"><table><thead><tr><th>Alumno</th><th style="width:120px">Nota (0–20)</th><th>Comentario</th></tr></thead><tbody>
        ${students.map((st) => {
          const ex = existingFor(st.email);
          return `<tr>
            <td><b>${esc(st.name)}</b><div class="muted" style="font-size:.75rem">${esc(st.email)}</div></td>
            <td><input class="eval-score-input" name="s:${esc(lower(st.email))}" type="number" min="0" max="20" step="0.5" value="${ex ? esc(ex.score) : ""}" placeholder="0–20"></td>
            <td><input name="c:${esc(lower(st.email))}" maxlength="500" value="${ex ? esc(ex.comment || "") : ""}" placeholder="Opcional"></td>
          </tr>`;
        }).join("")}
      </tbody></table></div>` : `<div class="empty">No hay alumnos activos en la sección ${esc(ev.sectionId)}.</div>`}
      <label class="chk" style="margin-top:4px"><input type="checkbox" name="closeEval" ${alreadyClosed ? "checked" : "checked"}> Cerrar evaluación al guardar las notas</label>
      ${modalButtons(alreadyClosed ? "Guardar calificaciones" : "Guardar notas y cerrar")}
    </form></div>`;
  },
  setEvalStatus: async (d) => {
    const ev = S.evaluations.find((x) => x.id === d.id);
    if (!ev) return;
    const chk = validateEvaluation({ ...ev, status: d.status }, { actorRole: S.role, actorEmail: myEmail(), assignments: S.assignments, staff: S.staff });
    if (!chk.ok) return toast(chk.error, "bad");
    try {
      await data.set("evaluations", ev.id, { status: d.status, updatedAt: data.stamp() });
      await logAudit("EVAL_STATUS", `${ev.title} -> ${d.status}`);
      toast(`Evaluación marcada como ${d.status}`, "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },
  delEval: async (d) => {
    const ev = S.evaluations.find((x) => x.id === d.id);
    if (!ev || !confirm(`¿Eliminar la evaluación "${ev.title}"?`)) return;
    try {
      await data.remove("evaluations", ev.id);
      await logAudit("DELETE_EVALUATION", ev.title);
      toast("Evaluación eliminada", "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },
  openNewTask: () => {
    $modal.innerHTML = modalSheet("newTask", "", `<h3>Nueva Tarea</h3>
      <label class="lbl">Curso y sección<select name="asgId">${opts(myAsg().map((a) => [a.id, `${a.courseName} — ${a.sectionId}`]), S.profAsg)}</select></label>
      <div class="row">
        <label class="lbl">Bimestre<select name="period">${opts(CONFIG.periods.map((p) => [p.id, p.name]), activePeriod())}</select></label>
        <label class="lbl">Tipo<select name="evalType">${opts(["Tarea", "Práctica domiciliaria", "Trabajo individual", "Trabajo grupal", "Proyecto"].map((c) => [c, c]), "Tarea")}</select></label>
      </div>
      <label class="lbl">Título<input name="title" required maxlength="160" placeholder="Ej. Investigación sobre el sistema solar"></label>
      <label class="lbl">Instrucciones<textarea name="instructions" rows="2" required maxlength="1500"></textarea></label>
      <div class="row">
        <label class="lbl">Fecha y hora límite<input name="dueDateTime" type="datetime-local" min="${peruToday()}T00:00" required></label>
        <label class="chk" style="margin-top:24px"><input type="checkbox" name="allowResubmit"> Permitir reenvío / corrección</label>
      </div>
      <label class="lbl">Materiales adjuntos (JPG, PNG, PDF, DOC, DOCX)<input name="files" type="file" multiple accept=".pdf,.doc,.docx,image/jpeg,image/png,image/webp"></label>
      ${modalButtons("Crear Tarea")}`);
  },
  openSubmit: (d) => {
    const t = S.tasks.find((x) => x.id === d.id);
    const prev = S.submissions.find((s) => s.taskId === d.id);
    $modal.innerHTML = modalSheet("submitTask", d.id, `<h3>Entregar: ${esc(t?.title || "")}</h3>
      <label class="lbl">Comentarios / Respuesta escrita<textarea name="answer" rows="3" maxlength="5000" placeholder="Escribe tu respuesta o comentario...">${esc(prev?.answer || "")}</textarea></label>
      <label class="lbl">Archivos adjuntos (JPG, PNG, PDF, DOC, DOCX · máx 10 MB)<input name="files" type="file" multiple accept=".pdf,.doc,.docx,image/jpeg,image/png,image/webp"></label>${modalButtons("Enviar Entrega")}`);
  },
  gradeSub: (d) => {
    const s = S.submissions.find((x) => x.id === d.id);
    $modal.innerHTML = modalSheet("gradeSub", d.id, `<h3>Revisar entrega de ${esc(s?.studentName || "")}</h3>
      <p class="muted">${esc(s?.taskTitle || "")}</p>
      <div class="row">
        <label class="lbl">Estado<select name="status">${opts([["Calificado", "Calificado"], ["En revisión", "En revisión"], ["Requiere corrección", "Requiere corrección"]], s?.status === "Requiere corrección" ? "Requiere corrección" : "Calificado")}</select></label>
        <label class="lbl">Nota (0–20)<input name="grade" type="number" min="0" max="20" step="0.5" value="${s?.grade ?? ""}"></label>
      </div>
      <label class="lbl">Observaciones del profesor<textarea name="teacherComment" rows="2" maxlength="500">${esc(s?.teacherComment || "")}</textarea></label>
      <label class="chk"><input type="checkbox" name="allowCorrection" ${s?.allowCorrection ? "checked" : ""}> Autorizar nueva entrega / corrección del alumno</label>
      ${modalButtons("Guardar Revisión")}`);
  },
  delMod: async (d) => { if (confirm("¿Eliminar este módulo?")) try { await data.remove("modules", d.id); toast("Módulo eliminado", "ok"); } catch (e) { toast(fmtErr(e), "bad"); } },
  delTask: async (d) => { if (confirm("¿Eliminar esta tarea?")) try { await data.remove("tasks", d.id); toast("Tarea eliminada", "ok"); } catch (e) { toast(fmtErr(e), "bad"); } },
  delGrade: async (d) => {
    const g = S.grades.find((x) => x.id === d.id);
    if (!g) return;
    if (S.role === "profesor") {
      const chk = validateGradeWrite({
        actorRole: S.role, actorEmail: myEmail(), sectionId: g.sectionId, courseId: g.courseId,
        score: g.score, period: g.period, assignments: S.assignments, staff: S.staff,
      });
      if (!chk.ok) return toast(chk.error, "bad");
    }
    if (!confirm("¿Borrar esta nota?")) return;
    try {
      await data.remove("grades", d.id);
      await logAudit("DELETE_GRADE", `${g.studentName} · ${g.courseName} · ${g.evalName}`);
      toast("Nota eliminada", "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },
  editGrade: (d) => {
    const g = S.grades.find((x) => x.id === d.id);
    if (!g) return toast("No se encontró la calificación.", "bad");
    if (S.role === "profesor") {
      const chk = validateGradeWrite({
        actorRole: S.role, actorEmail: myEmail(), sectionId: g.sectionId, courseId: g.courseId,
        score: g.score, period: g.period, assignments: S.assignments, staff: S.staff,
      });
      if (!chk.ok) return toast(chk.error, "bad");
    }
    $modal.innerHTML = modalSheet("editGrade", d.id, `<h3>Editar nota — ${esc(g.studentName)}</h3>
      <p class="muted">${esc(g.courseName)} (${esc(g.sectionId)}) · ${esc(g.period)} · ${esc(g.evalName)}</p>
      <label class="lbl">Nota (0–20)<input name="score" type="number" min="0" max="20" step="0.5" required value="${esc(g.score)}"></label>
      <label class="lbl">Comentario docente<textarea name="comment" rows="2" maxlength="500">${esc(g.comment || "")}</textarea></label>
      ${modalButtons("Actualizar Nota")}`);
  },
  delAnn: async (d) => { if (confirm("¿Eliminar este comunicado?")) try { await data.remove("announcements", d.id); await logAudit("DELETE_ANNOUNCEMENT", d.id); } catch (e) { toast(fmtErr(e), "bad"); } },

  viewTeacherAsg: (d) => { S.tab = "asignaciones"; S.asgView = "teacher"; S.asgTeacher = lower(d.email); scheduleRender(); },
  unassignTeacher: async (d) => {
    await removeOrChangeAssignment(d.section, d.course, "");
  },
  editSchedEntry: (d) => {
    const sched = sectionSchedule(d.section);
    const entry = sched?.entries?.find((x) => x.id === d.id);
    if (!entry) return toast("No se encontró el bloque de horario.", "bad");
    const secAsgs = S.assignments.filter((a) => a.sectionId === d.section).sort((a, b) => String(a.courseName).localeCompare(String(b.courseName), "es"));
    $modal.innerHTML = modalSheet("editSchedEntry", d.id, `<h3>Editar clase — Sección ${esc(d.section)}</h3>
      <input type="hidden" name="sectionId" value="${esc(d.section)}">
      <label class="lbl">Día<select name="dayIdx">${opts(DAYS.map((dy, i) => [i, dy]), entry.dayIdx)}</select></label>
      <div class="row">
        <label class="lbl">Hora de inicio<input name="start" type="time" value="${esc(entry.start)}" required></label>
        <label class="lbl">Hora de finalización<input name="end" type="time" value="${esc(entry.end)}" required></label>
      </div>
      <label class="lbl">Asignatura<select name="courseId" required>${opts(secAsgs.map((a) => [a.courseId, `${a.courseName} — ${a.teacherName || a.teacherEmail}`]), entry.courseId)}</select></label>
      <label class="lbl">Aula<input name="room" value="${esc(entry.room || "")}" maxlength="40"></label>
      ${modalButtons("Guardar cambios")}`);
  },
  delSchedEntry: async (d) => {
    const sched = sectionSchedule(d.section);
    if (!sched?.entries) return;
    if (!confirm("¿Eliminar este bloque del horario?")) return;
    const next = sched.entries.filter((x) => x.id !== d.id);
    try {
      await data.set("schedules", d.section, { sectionId: d.section, entries: next, generatedAt: Date.now() });
      await logAudit("DELETE_SCHEDULE_ENTRY", `${d.section} (${d.id})`);
      toast("Bloque eliminado del horario", "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },
  clearSectionSched: async (d) => {
    if (!confirm(`¿Limpiar todo el horario de la sección ${d.section}?`)) return;
    try {
      await data.set("schedules", d.section, { sectionId: d.section, entries: [], generatedAt: Date.now() });
      await logAudit("CLEAR_SECTION_SCHEDULE", d.section);
      toast(`Horario de ${d.section} limpiado`, "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },

  exportCsv: () => {
    const rows = [["Alumno", "Correo", "Seccion", "Curso", "Periodo", "Evaluacion", "Nota", "Comentario"]];
    S.grades.forEach((g) => rows.push([g.studentName, g.studentEmail || "", g.sectionId, g.courseName, g.period, g.evalName, g.score, g.comment || ""]));
    const cell = (v) => { let s = String(v ?? ""); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const blob = new Blob(["\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `reporte_notas_${S.selectedSection || "colegio"}_${S.schoolSettings.academicYear || ""}.csv`;
    a.click();
    toast("Reporte CSV descargado", "ok");
  },
};

async function resolveTramite(id, status) {
  try {
    await data.set("tramites", id, { status, resolvedBy: myEmail(), resolvedAt: data.stamp() });
    await logAudit(status === "Aprobado" ? "APPROVE_TRAMITE" : "REJECT_TRAMITE", id);
    toast(`Trámite ${status.toLowerCase()}`, "ok");
  } catch (e) { toast(fmtErr(e), "bad"); }
}

/* ====================== migración y modo estricto ====================== */
async function migrateLegacy() {
  const r = { students: 0, records: 0, skipped: 0, errors: 0 };
  const students = await data.list("students");
  const uidToEmail = {};
  students.forEach((s) => { const e = lower(s.email); if (e) { uidToEmail[s.id] = e; if (s.uid) uidToEmail[s.uid] = e; } });

  for (const s of students) {
    const email = lower(s.email);
    if (!email || s.id === email) continue;
    try {
      if (!students.some((x) => x.id === email)) {
        const { id, uid, ...rest } = s;
        await data.set("students", email, { ...rest, email });
      }
      await data.remove("students", s.id);
      r.students++;
    } catch (e) { console.warn("migrar estudiante", s.id, e); r.errors++; }
  }

  for (const col of ["grades", "conduct", "attendance"]) {
    const rows = await data.list(col);
    for (const row of rows) {
      try {
        const email = lower(row.studentEmail) || uidToEmail[row.studentUid];
        if (!email) { r.skipped++; continue; }
        if (col === "attendance") {
          const newId = `${email}_${row.date}`;
          if (row.id === newId && row.studentEmail) continue;
          if (row.id !== newId) {
            if (!rows.some((x) => x.id === newId)) {
              const { id, ...rest } = row;
              await data.set(col, newId, { ...rest, studentEmail: email });
            }
            await data.remove(col, row.id);
          } else {
            await data.set(col, row.id, { studentEmail: email });
          }
          r.records++;
        } else if (!row.studentEmail) {
          await data.set(col, row.id, { studentEmail: email });
          r.records++;
        }
      } catch (e) { console.warn("migrar registro", col, row.id, e); r.errors++; }
    }
  }
  return r;
}

async function strictBlockers() {
  const out = [];
  if (!S.sections.length || !S.courses.length) out.push("faltan secciones o cursos");
  if (!S.assignments.length) out.push("no hay asignaciones de docentes");
  const students = await data.list("students");
  const badStu = students.filter((s) => s.id !== lower(s.email)).length;
  if (badStu) out.push(`${badStu} estudiante(s) sin migrar`);
  let bad = 0;
  for (const col of ["grades", "conduct"]) bad += (await data.list(col)).filter((x) => !x.studentEmail).length;
  bad += (await data.list("attendance")).filter((x) => !x.studentEmail || x.id !== `${x.studentEmail}_${x.date}`).length;
  if (bad) out.push(`${bad} registro(s) sin migrar`);
  if (out.length) out.push("ejecuta la migración en Ajustes");
  return out;
}

/* ====================== listeners globales ====================== */
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-act]");
  if (!el) return;
  const fn = A[el.dataset.act];
  if (fn) fn(el.dataset, e, el);
});

const C = {
  pickChild: (el) => { S.selectedChildEmail = lower(el.value); rescope(); scheduleRender(); },
  annFilter: (el) => { S.annFilter = el.value; scheduleRender(); },
  periodFilter: (el) => { S.periodFilter = el.value; scheduleRender(); },
  profPeriod: (el) => { S.profPeriod = el.value; scheduleRender(); },
  profEvalType: (el) => { S.profEvalType = el.value; scheduleRender(); },
  alumnoActFilter: (el) => { S.alumnoActFilter = el.value; scheduleRender(); },
  profAsg: (el) => { S.profAsg = el.value; ensureProfSelection(); scheduleRender(); },
  selAttSection: (el) => { S.selectedSection = el.value; rescope(); scheduleRender(); },
  asgView: (el) => { S.asgView = el.value; scheduleRender(); },
  asgSection: (el) => { S.asgSection = el.value; scheduleRender(); },
  asgTeacher: (el) => { S.asgTeacher = el.value; scheduleRender(); },
  studFilter: (el) => { S.studFilter = el.value; scheduleRender(); },
  schedSection: (el) => { S.schedSection = el.value; scheduleRender(); },
  schedTeacher: (el) => { S.schedTeacher = el.value; scheduleRender(); },
  schedView: (el) => { S.schedView = el.value; scheduleRender(); },
  setPeriod: async (el) => {
    try { await data.set("settings", "school", { activePeriod: el.value }); await logAudit("SET_PERIOD", el.value); toast("Periodo activo actualizado", "ok"); } catch (e) { toast(fmtErr(e), "bad"); }
  },
  studSection: async (el) => {
    const s = S.students.find((x) => x.id === el.dataset.id);
    const sec = S.sections.find((x) => x.id === el.value);
    if (!s || !sec) return;
    try {
      await data.set("students", s.id, { sectionId: sec.id, gradeId: sec.gradeId, section: sec.section });
      await logAudit("CHANGE_SECTION", `${s.email}: ${s.sectionId} -> ${sec.id}`);
      toast("Sección actualizada", "ok");
    } catch (e) {
      console.error("[PortalColegio] error:", e?.code, e?.message, e);
      toast(fmtErr(e), "bad");
    }
  },
  assignTeacher: async (el) => {
    await removeOrChangeAssignment(el.dataset.section, el.dataset.course, lower(el.value));
  },
};

async function removeOrChangeAssignment(section, course, email) {
  const id = asgId(section, course);
  const c = courseById(course);
  const sched = sectionSchedule(section);
  const schedMatches = (sched?.entries || []).filter((e) => e.courseId === course);

  try {
    if (!email) {
      if (schedMatches.length && !confirm(`Esta asignatura tiene ${schedMatches.length} bloque(s) en el horario de ${section}. Al retirar la asignación se eliminarán esos bloques. ¿Continuar?`)) {
        scheduleRender();
        return;
      }
      await data.remove("assignments", id);
      if (schedMatches.length) {
        await data.set("schedules", section, { sectionId: section, entries: sched.entries.filter((e) => e.courseId !== course), generatedAt: Date.now() });
      }
      await logAudit("UNASSIGN", id);
      return toast("Asignación retirada", "ok");
    }

    const chk = validateAssignment({
      sectionId: section, courseId: course, teacherEmail: email,
      sections: S.sections, courses: S.courses, staff: S.staff, assignments: S.assignments, allowReplace: true,
    });
    if (!chk.ok) { toast(chk.error, "bad"); scheduleRender(); return; }

    const t = chk.teacher;
    const prev = asgFor(section, course);
    const projected = teacherLoad(email) - (prev && lower(prev.teacherEmail) === email ? asgHours(prev) : 0) + Number(c?.hoursPerWeek || 0);
    if (projected > teacherMax(t) && !confirm(`${t.name} quedaría con ${projected} h y su máximo es ${teacherMax(t)} h. ¿Asignar de todos modos?`)) {
      scheduleRender();
      return;
    }

    await data.set("assignments", id, { sectionId: section, courseId: course, courseName: c.name, teacherEmail: email, teacherName: t.name });
    if (schedMatches.length) {
      const updated = sched.entries.map((e) => (e.courseId === course ? { ...e, teacherEmail: email, teacherName: t.name } : e));
      await data.set("schedules", section, { sectionId: section, entries: updated, generatedAt: Date.now() });
    }
    await logAudit("ASSIGN", `${id} -> ${email}`);
    toast("Docente asignado", "ok");
  } catch (e) { toast(fmtErr(e), "bad"); scheduleRender(); }
}

async function saveManualSchedEntry(fd, editId) {
  const sectionId = String(fd.get("sectionId") || "").trim();
  const dayIdx = Number(fd.get("dayIdx"));
  const start = String(fd.get("start") || "").trim();
  const end = String(fd.get("end") || "").trim();
  const courseId = String(fd.get("courseId") || "").trim();
  const roomInput = String(fd.get("room") || "").trim();

  const asg = asgFor(sectionId, courseId);
  const sec = S.sections.find((s) => s.id === sectionId);
  const course = courseById(courseId);
  if (!asg) throw new Error(`No existe asignación académica para ${course?.name || courseId} en ${sectionId}.`);

  const entryId = editId || `${sectionId}-${dayIdx}-${start.replace(":", "")}-${courseId}`;
  const candidate = {
    id: entryId,
    sectionId,
    dayIdx,
    day: DAYS[dayIdx] || "",
    block: null,
    start,
    end,
    courseId,
    courseName: course?.name || asg.courseName,
    teacherEmail: lower(asg.teacherEmail),
    teacherName: asg.teacherName || "",
    room: roomInput || sec?.room || "",
  };

  const chk = validateScheduleEntry(candidate, {
    sections: S.sections,
    courses: S.courses,
    staff: S.staff,
    assignments: S.assignments,
    existingEntries: allPublishedEntries(),
    ignoreEntryId: editId,
    checkAvailability: true,
  });
  if (!chk.ok) throw new Error(chk.error);

  const curSched = sectionSchedule(sectionId);
  const curEntries = curSched?.entries || [];
  const nextEntries = editId
    ? curEntries.map((x) => (x.id === editId ? candidate : x))
    : [...curEntries, candidate];

  await data.set("schedules", sectionId, { sectionId, entries: nextEntries, generatedAt: Date.now() });
  await data.set("schedules", "_meta", { publishedAt: Date.now(), publishedBy: myEmail(), signature: asgSignature(), sections: getSections().length });
  await logAudit(editId ? "EDIT_SCHEDULE_ENTRY" : "ADD_SCHEDULE_ENTRY", `${sectionId} ${DAYS[dayIdx]} ${start}-${end} (${candidate.courseName})`);
  toast(editId ? "Bloque de horario actualizado" : `Clase agregada y publicada en el horario de ${sectionId}`, "ok");
}

document.addEventListener("change", (e) => {
  const el = e.target.closest("[data-change]");
  if (!el) return;
  const fn = C[el.dataset.change];
  if (fn) fn(el);
});

/* ====================== formularios ====================== */
const F = {
  loginEmail: async (fd) => {
    const lockSec = checkAuthLock();
    if (lockSec > 0) throw new Error(`Demasiados intentos fallidos. Espera ${lockSec}s.`);
    const email = lower(fd.get("email"));
    const pass = String(fd.get("password") || "");
    if (!email || !/.+@.+\..+/.test(email)) throw new Error("Ingresa un correo válido.");
    if (!pass) throw new Error("Ingresa tu contraseña.");
    try {
      await data.loginEmail(email, pass);
      clearAuthFail();
    } catch (err) {
      recordAuthFail();
      throw err;
    }
  },
  ownerCreateAccount: async (fd, form) => {
    if (!isOwnerUser()) throw new Error("Solo el propietario puede crear cuentas de acceso.");
    const email = lower(fd.get("email"));
    const name = String(fd.get("name") || "").trim();
    const p1 = String(fd.get("password") || "");
    const p2 = String(fd.get("password2") || "");
    if (!email || !/.+@.+\..+/.test(email)) throw new Error("Ingresa un correo válido.");
    if (p1.length < 6) throw new Error("La contraseña debe tener al menos 6 caracteres.");
    if (p1 !== p2) throw new Error("Las contraseñas no coinciden.");
    await data.createUserAccount(email, p1, name);
    await logAudit("CREATE_AUTH_ACCOUNT", email);
    resetForm(form);
    toast(`Cuenta creada en Firebase: ${email}`, "ok");
  },
  changePassword: async (fd) => {
    const c1 = String(fd.get("currentPass1") || "");
    const c2 = String(fd.get("currentPass2") || "");
    const n1 = String(fd.get("newPass1") || "");
    const n2 = String(fd.get("newPass2") || "");
    if (!c1 || !c2) throw new Error("Debes escribir tu contraseña actual 2 veces.");
    if (c1 !== c2) throw new Error("Las dos verificaciones de tu contraseña actual no coinciden.");
    if (n1.length < 6) throw new Error("La nueva contraseña debe tener al menos 6 caracteres.");
    if (n1 !== n2) throw new Error("La nueva contraseña y su confirmación no coinciden.");
    if (n1 === c1) throw new Error("La nueva contraseña debe ser diferente a la actual.");
    await data.changePassword(c1, n1);
    if (["director", "secretaria", "profesor"].includes(S.role)) {
      await logAudit("CHANGE_PASSWORD", myEmail());
    }
    closeModal();
    toast("Contraseña actualizada correctamente.", "ok");
  },
  googleSimAuth: async (fd) => {
    const email = lower(fd.get("email"));
    if (!email || !/.+@.+\..+/.test(email)) throw new Error("Ingresa un correo Gmail válido.");
    closeModal();
    await data.loginGoogleSim(email);
  },

  /* --- director: estructura --- */
  saveSection: async (fd, form) => {
    const tutorEmail = lower(fd.get("tutorEmail"));
    const t = S.staff.find((x) => lower(x.email) === tutorEmail);
    await data.set("sections", form.dataset.id, { room: String(fd.get("room")).trim(), tutorEmail, tutorName: t?.name || "" });
    await logAudit("ASSIGN_TUTOR", `${form.dataset.id} -> ${tutorEmail || "sin tutor"}`);
    toast(tutorEmail ? `Sección ${form.dataset.id} y tutor (${t?.name || tutorEmail}) guardados` : "Sección actualizada", "ok");
  },
  addSection: async (fd, form) => {
    const gradeId = String(fd.get("gradeId"));
    const letter = String(fd.get("letter")).trim().toUpperCase();
    if (!/^[A-Z]$/.test(letter)) throw new Error("La letra debe ser una sola letra de la A a la Z.");
    const id = `${gradeId}${letter}`;
    if (S.sections.some((s) => s.id === id)) throw new Error(`La sección ${id} ya existe.`);
    const g = CONFIG.grades.find((x) => x.id === gradeId);
    await data.set("sections", id, { gradeId, gradeName: g?.name || `${gradeId}.º de Secundaria`, section: letter, room: `Aula ${gradeId}0${letter.charCodeAt(0) - 64}`, tutorEmail: "" });
    await logAudit("ADD_SECTION", id);
    resetForm(form); toast(`Sección ${id} creada`, "ok");
  },
  saveCourse: async (fd, form) => {
    const hours = Number(fd.get("hoursPerWeek"));
    if (!Number.isInteger(hours) || hours < 0 || hours > 20) throw new Error("Las horas deben ser un entero entre 0 y 20.");
    await data.set("courses", form.dataset.id, { name: String(fd.get("name")).trim(), hoursPerWeek: hours });
    await logAudit("EDIT_COURSE", form.dataset.id);
    toast("Curso actualizado. Regenera el horario si cambiaste las horas.", "ok");
  },
  addCourse: async (fd, form) => {
    const name = String(fd.get("name")).trim();
    const hours = Number(fd.get("hoursPerWeek"));
    const base = slug(name);
    if (!base) throw new Error("El nombre del curso no es válido.");
    if (!Number.isInteger(hours) || hours < 1 || hours > 20) throw new Error("Las horas deben ser un entero entre 1 y 20.");
    const id = `cur-${base}`;
    if (S.courses.some((c) => c.id === id)) throw new Error("Ya existe un curso con ese nombre.");
    await data.set("courses", id, { areaId: base, name, hoursPerWeek: hours, competencies: [] });
    await logAudit("ADD_COURSE", name);
    resetForm(form); toast("Curso agregado", "ok");
  },

  /* --- director: personal y asignaciones --- */
  addStaff: async (fd, form) => {
    const email = lower(fd.get("email"));
    const role = fd.get("role");
    if (role === "director" && !isOwnerUser()) throw new Error("Solo el propietario puede crear directores.");
    if (S.staff.some((s) => lower(s.email) === email)) throw new Error("Ese correo ya está registrado como personal.");
    if (email === lower(CONFIG.ownerEmail)) throw new Error("Ese correo es el del propietario.");
    const payload = { email, name: String(fd.get("name")).trim(), role, active: true };
    if (role === "profesor") {
      const days = fd.getAll("day").map(Number);
      const maxHours = Number(fd.get("maxHours"));
      if (!days.length) throw new Error("Marca al menos un día disponible.");
      if (!Number.isInteger(maxHours) || maxHours < 1 || maxHours > 60) throw new Error("Las horas máximas deben estar entre 1 y 60.");
      Object.assign(payload, { availability: days, maxHours });
    }
    const pass = String(fd.get("password") || "");
    if (pass && isOwnerUser()) {
      if (pass.length < 6) throw new Error("La contraseña inicial debe tener al menos 6 caracteres.");
      await data.createUserAccount(email, pass, payload.name);
    }
    await data.set("staff", email, payload);
    await logAudit("ADD_STAFF", `${payload.name} (${role})${pass ? " [acceso Firebase creado]" : ""}`);
    resetForm(form); toast(pass ? "Personal agregado y cuenta creada en Firebase" : "Personal agregado correctamente", "ok");
  },
  saveStaff: async (fd, form) => {
    const t = S.staff.find((x) => x.id === form.dataset.id);
    if (!t) return;
    const payload = { active: fd.get("active") === "on" };
    if (t.role === "profesor") {
      const days = fd.getAll("day").map(Number);
      const maxHours = Number(fd.get("maxHours"));
      if (!days.length) throw new Error("Marca al menos un día disponible.");
      if (!Number.isInteger(maxHours) || maxHours < 1 || maxHours > 60) throw new Error("Las horas máximas deben estar entre 1 y 60.");
      Object.assign(payload, { availability: days, maxHours });
    }
    await data.set("staff", t.id, payload);
    await logAudit("EDIT_STAFF", t.email);
    toast("Cambios guardados. Regenera el horario para aplicarlos.", "ok");
  },
  addTeacherAsg: async (fd, form) => {
    const sectionId = String(fd.get("sectionId"));
    const courseId = String(fd.get("courseId"));
    const teacherEmail = lower(fd.get("teacherEmail"));
    const chk = validateAssignment({
      sectionId, courseId, teacherEmail,
      sections: S.sections, courses: S.courses, staff: S.staff, assignments: S.assignments, allowReplace: false,
    });
    if (!chk.ok) throw new Error(chk.error);
    const projected = teacherLoad(teacherEmail) + Number(chk.course.hoursPerWeek || 0);
    if (projected > teacherMax(chk.teacher) && !confirm(`${chk.teacher.name} quedaría con ${projected} h y su máximo es ${teacherMax(chk.teacher)} h. ¿Asignar de todos modos?`)) return;
    await data.set("assignments", asgId(sectionId, courseId), {
      sectionId, courseId, courseName: chk.course.name, teacherEmail, teacherName: chk.teacher.name,
    });
    await logAudit("ASSIGN", `${asgId(sectionId, courseId)} -> ${teacherEmail}`);
    resetForm(form);
    toast(`${chk.course.name} asignado en ${sectionId}`, "ok");
  },
  addSchedEntry: async (fd) => {
    await saveManualSchedEntry(fd, null);
  },
  editSchedEntry: async (fd, form) => {
    await saveManualSchedEntry(fd, form.dataset.id);
    closeModal();
  },
  bulkAssign: async (fd) => {
    const courseId = fd.get("courseId");
    const email = lower(fd.get("teacherEmail"));
    const gradeId = fd.get("gradeId");
    const overwrite = fd.get("overwrite") === "on";
    const c = courseById(courseId);
    const t = S.staff.find((x) => lower(x.email) === email);
    if (!c || !t) throw new Error("Selecciona un curso y un docente.");
    const targets = getSections().filter((s) => (gradeId === "all" || s.gradeId === gradeId) && (overwrite || !asgFor(s.id, courseId)));
    if (!targets.length) throw new Error("No hay secciones por asignar con esos criterios.");
    const freed = targets.reduce((s, x) => { const a = asgFor(x.id, courseId); return s + (a && lower(a.teacherEmail) === email ? asgHours(a) : 0); }, 0);
    const projected = teacherLoad(email) - freed + targets.length * Number(c.hoursPerWeek);
    if (projected > teacherMax(t)) throw new Error(`${t.name} quedaría con ${projected} h y su máximo es ${teacherMax(t)} h. Elige menos secciones, otro docente o sube su máximo.`);
    for (const s of targets) {
      await data.set("assignments", asgId(s.id, courseId), { sectionId: s.id, courseId, courseName: c.name, teacherEmail: email, teacherName: t.name });
    }
    await logAudit("BULK_ASSIGN", `${c.name}: ${targets.length} secciones -> ${email}`);
    toast(`${t.name} asignado a ${c.name} en ${targets.length} sección(es)`, "ok");
  },

  /* --- matrículas --- */
  enrollStudent: async (fd, form) => {
    const email = lower(fd.get("email"));
    const secId = fd.get("sectionId");
    const sec = S.sections.find((s) => s.id === secId);
    if (!sec) throw new Error("Selecciona una sección válida.");
    if (S.students.some((s) => lower(s.email) === email)) throw new Error("Ya existe un estudiante con ese correo.");
    const nums = S.students.filter((s) => s.sectionId === secId).map((s) => Number(String(s.code || "").split("-").pop()) || 0);
    const next = Math.max(0, ...nums) + 1;
    const pass = String(fd.get("password") || "");
    if (pass && isOwnerUser()) {
      if (pass.length < 6) throw new Error("La contraseña inicial debe tener al menos 6 caracteres.");
      await data.createUserAccount(email, pass, String(fd.get("name")).trim());
    }
    await data.set("students", email, {
      email, name: String(fd.get("name")).trim(), gradeId: sec.gradeId, section: sec.section, sectionId: secId,
      guardian: String(fd.get("guardian") || "").trim(), code: `${S.schoolSettings.academicYear || CONFIG.academicYear}-${secId}-${String(next).padStart(2, "0")}`,
      active: true, createdAt: data.stamp(),
    });
    await logAudit("ENROLL_STUDENT", `${fd.get("name")} -> ${secId}${pass ? " [acceso Firebase creado]" : ""}`);
    resetForm(form); toast(pass ? "Estudiante matriculado y cuenta creada en Firebase" : "Estudiante matriculado", "ok");
  },
  addParent: async (fd, form) => {
    const email = lower(fd.get("email"));
    const name = String(fd.get("name") || "").trim();
    if (!email || !/.+@.+\..+/.test(email)) throw new Error("Ingresa un correo válido para el apoderado.");
    if (!name) throw new Error("Ingresa el nombre del apoderado.");
    if (S.parents.some((p) => lower(p.email) === email)) throw new Error("Ya existe un apoderado registrado con ese correo.");
    const stuEmail = lower(fd.get("studentEmail"));
    const studentEmails = stuEmail ? [stuEmail] : [];
    const pass = String(fd.get("password") || "");
    if (pass && isOwnerUser()) {
      if (pass.length < 6) throw new Error("La contraseña inicial debe tener al menos 6 caracteres.");
      await data.createUserAccount(email, pass, name);
    }
    await data.set("parents", email, {
      email,
      name,
      phone: String(fd.get("phone") || "").trim(),
      relationship: String(fd.get("relationship") || "Apoderado"),
      studentEmails,
      active: true,
      createdAt: data.stamp(),
    });
    await logAudit("ADD_PARENT", `${name} (${email})${stuEmail ? ` -> ${stuEmail}` : ""}${pass ? " [acceso Firebase creado]" : ""}`);
    resetForm(form);
    toast(pass ? "Apoderado registrado y cuenta creada en Firebase" : "Apoderado registrado correctamente", "ok");
  },
  linkParentStudent: async (fd, form) => {
    const p = S.parents.find((x) => x.id === form.dataset.id);
    if (!p) throw new Error("No se encontró el apoderado.");
    const stuEmail = lower(fd.get("studentEmail"));
    if (!stuEmail) throw new Error("Selecciona un estudiante.");
    const current = Array.isArray(p.studentEmails) ? p.studentEmails.map(lower) : [];
    if (current.includes(stuEmail)) throw new Error("Ese estudiante ya está asociado a este apoderado.");
    await data.set("parents", p.id, { studentEmails: [...current, stuEmail], updatedAt: data.stamp() });
    await logAudit("LINK_PARENT_STUDENT", `${p.email} -> ${stuEmail}`);
    toast("Estudiante asociado al apoderado", "ok");
  },

  /* --- profesor --- */
  newMod: async (fd) => {
    const a = myAsg().find((x) => x.id === fd.get("asgId"));
    if (!a) throw new Error("Selecciona uno de tus cursos.");
    await data.set("modules", data.newId(), {
      courseId: a.courseId, courseName: a.courseName, sectionId: a.sectionId, unit: fd.get("unit"), week: Number(fd.get("week")),
      title: fd.get("title"), description: fd.get("description"), published: true, createdBy: myEmail(), createdAt: data.stamp(),
    });
    closeModal(); toast("Módulo publicado", "ok");
  },
  closeAndGradeEval: async (fd, form) => {
    const ev = S.evaluations.find((x) => x.id === form.dataset.id);
    if (!ev) throw new Error("Evaluación no encontrada.");
    const closeEval = fd.get("closeEval") === "on";
    const evalSlug = slug(ev.title);
    const jobs = [];
    for (const [k, v] of fd.entries()) {
      if (!k.startsWith("s:") || String(v).trim() === "") continue;
      const email = lower(k.slice(2));
      const chk = validateGradeWrite({
        actorRole: S.role, actorEmail: myEmail(), sectionId: ev.sectionId, courseId: ev.courseId,
        studentEmail: email, score: v, period: ev.period, assignments: S.assignments, staff: S.staff, students: S.students,
      });
      if (!chk.ok) throw new Error(chk.error);
      const st = S.students.find((x) => lower(x.email) === email);
      if (!st) continue;
      jobs.push({
        id: `${ev.period}_${ev.courseId}_${evalSlug}_${email}`,
        st,
        score: chk.score,
        comment: String(fd.get(`c:${email}`) || "").trim(),
      });
    }
    if (!jobs.length && !closeEval) throw new Error("Ingresa al menos una calificación.");
    await Promise.all(jobs.map((j) => data.set("grades", j.id, {
      evalId: ev.id,
      studentEmail: lower(j.st.email),
      studentName: j.st.name,
      sectionId: ev.sectionId,
      courseId: ev.courseId,
      courseName: ev.courseName,
      period: ev.period,
      evalName: ev.title,
      category: ev.evalType,
      categoryKey: ev.categoryKey || mapCategoryToWeightKey(ev.evalType),
      score: j.score,
      comment: j.comment,
      teacherEmail: myEmail(),
      teacherName: S.user.name,
      createdAt: data.stamp(),
      updatedAt: data.stamp(),
      updatedBy: myEmail(),
    })));
    const classAverage = jobs.length ? avg(jobs.map((j) => j.score)) : (ev.classAverage ?? null);
    await data.set("evaluations", ev.id, {
      ...(closeEval ? { status: "cerrada", closedAt: data.stamp() } : {}),
      gradedCount: jobs.length,
      classAverage,
      updatedAt: data.stamp(),
    });
    await logAudit(closeEval ? "CLOSE_AND_GRADE_EVAL" : "GRADE_EVAL", `${ev.title} (${ev.sectionId}): ${jobs.length} nota(s), prom. ${classAverage ?? "—"}`);
    closeModal();
    toast(closeEval
      ? `Evaluación cerrada: ${jobs.length} nota(s) guardada(s)${classAverage !== null ? ` · Promedio ${classAverage}/20` : ""}`
      : `${jobs.length} calificación(es) guardada(s)`, "ok");
  },
  saveEval: async (fd, form) => {
    const a = myAsg().find((x) => x.id === fd.get("asgId"));
    if (!a) throw new Error("Selecciona una asignatura y sección asignada.");
    const editId = form.dataset.id || "";
    const existing = editId ? S.evaluations.find((x) => x.id === editId) : null;
    const evalId = editId || data.newId();
    const payload = {
      title: String(fd.get("title") || "").trim(),
      description: String(fd.get("description") || "").trim(),
      evalType: String(fd.get("evalType") || "Examen"),
      categoryKey: mapCategoryToWeightKey(fd.get("evalType")),
      courseId: a.courseId,
      courseName: a.courseName,
      sectionId: a.sectionId,
      period: String(fd.get("period") || activePeriod()),
      publishDate: String(fd.get("publishDate") || peruToday()),
      dueDate: String(fd.get("dueDate") || ""),
      maxScore: Number(fd.get("maxScore") || 20),
      weight: Number(fd.get("weight") || 0),
      status: String(fd.get("status") || "publicada"),
      teacherEmail: myEmail(),
      teacherName: S.user.name,
    };
    const chk = validateEvaluation(payload, { actorRole: S.role, actorEmail: myEmail(), assignments: S.assignments, staff: S.staff });
    if (!chk.ok) throw new Error(chk.error);

    const files = fd.getAll("files").filter((f) => f && f.size > 0);
    const uploaded = [];
    for (const f of files) {
      uploaded.push(await data.uploadAcademicFile(f, { kind: "evaluaciones", taskId: evalId }));
    }
    const attachments = [...(existing?.attachments || []), ...uploaded];
    await data.set("evaluations", evalId, {
      ...payload,
      attachments,
      ...(existing ? { updatedAt: data.stamp() } : { createdAt: data.stamp(), updatedAt: data.stamp() }),
    });
    await logAudit(existing ? "EDIT_EVALUATION" : "CREATE_EVALUATION", `${payload.title} (${a.courseName} · ${a.sectionId})`);
    closeModal();
    toast(existing ? "Evaluación actualizada" : "Evaluación creada", "ok");
  },
  newTask: async (fd) => {
    const a = myAsg().find((x) => x.id === fd.get("asgId"));
    if (!a) throw new Error("Selecciona uno de tus cursos.");
    const taskId = data.newId();
    const dueDateTime = String(fd.get("dueDateTime") || "");
    const dueDate = dueDateTime ? dueDateTime.slice(0, 10) : String(fd.get("dueDate") || "");
    const files = fd.getAll("files").filter((f) => f && f.size > 0);
    const attachments = [];
    for (const f of files) {
      attachments.push(await data.uploadAcademicFile(f, { kind: "materiales", taskId }));
    }
    await data.set("tasks", taskId, {
      courseId: a.courseId,
      courseName: a.courseName,
      sectionId: a.sectionId,
      period: String(fd.get("period") || activePeriod()),
      evalType: String(fd.get("evalType") || "Tarea"),
      title: String(fd.get("title") || "").trim(),
      instructions: String(fd.get("instructions") || "").trim(),
      dueDate,
      dueDateTime,
      allowResubmit: fd.get("allowResubmit") === "on",
      attachments,
      maxScore: 20,
      createdBy: myEmail(),
      teacherName: S.user.name,
      createdAt: data.stamp(),
    });
    await logAudit("CREATE_TASK", `${fd.get("title")} (${a.sectionId})`);
    closeModal(); toast("Tarea publicada con sus materiales", "ok");
  },
  saveDefaultWeights: async (fd) => {
    const raw = {};
    WEIGHT_KEYS.forEach(({ key }) => { raw[key] = fd.get(`w_${key}`); });
    const chk = validateWeights(raw);
    if (!chk.ok) throw new Error(chk.error);
    const gradingModel = String(fd.get("gradingModel") || "weighted");
    const emptyCategoryPolicy = String(fd.get("emptyCategoryPolicy") || "exclude");
    await data.set("settings", "school", { defaultWeights: chk.weights, gradingModel, emptyCategoryPolicy });
    await logAudit("SET_DEFAULT_WEIGHTS", `${gradingModel}/${emptyCategoryPolicy}: ${JSON.stringify(chk.weights)}`);
    toast("Ponderaciones institucionales actualizadas", "ok");
  },
  saveCourseWeights: async (fd) => {
    const sectionId = String(fd.get("sectionId") || "");
    const courseId = String(fd.get("courseId") || "");
    const asg = asgFor(sectionId, courseId);
    if (!asg || lower(asg.teacherEmail) !== myEmail()) throw new Error("Solo puedes configurar ponderaciones en tus asignaturas asignadas.");
    const raw = {};
    WEIGHT_KEYS.forEach(({ key }) => { raw[key] = fd.get(`w_${key}`); });
    const chk = validateWeights(raw);
    if (!chk.ok) throw new Error(chk.error);
    await data.set("gradingConfigs", `${sectionId}_${courseId}`, {
      sectionId, courseId, weights: chk.weights, updatedBy: myEmail(), updatedAt: data.stamp(),
    });
    await logAudit("SET_COURSE_WEIGHTS", `${sectionId}_${courseId}: ${JSON.stringify(chk.weights)}`);
    toast("Ponderaciones de la asignatura guardadas", "ok");
  },
  saveGrades: async (fd, form) => {
    const a = myAsg().find((x) => x.id === S.profAsg);
    if (!a) throw new Error("Selecciona un curso.");
    const period = fd.get("period");
    const evalName = String(fd.get("evalName")).trim();
    const evalSlug = slug(evalName);
    if (!evalSlug) throw new Error("Escribe el nombre de la evaluación.");
    const jobs = [];
    for (const [k, v] of fd.entries()) {
      if (!k.startsWith("s:") || String(v).trim() === "") continue;
      const email = k.slice(2);
      const chk = validateGradeWrite({
        actorRole: S.role, actorEmail: myEmail(), sectionId: a.sectionId, courseId: a.courseId,
        studentEmail: email, score: v, period, assignments: S.assignments, staff: S.staff, students: S.students,
      });
      if (!chk.ok) throw new Error(chk.error);
      const st = S.students.find((x) => lower(x.email) === email);
      jobs.push({ id: `${period}_${a.courseId}_${evalSlug}_${email}`, st, score: chk.score, comment: String(fd.get(`c:${email}`) || "").trim() });
    }
    if (!jobs.length) throw new Error("Ingresa al menos una nota.");
    await Promise.all(jobs.map((j) => data.set("grades", j.id, {
      studentEmail: lower(j.st.email), studentName: j.st.name, sectionId: a.sectionId, courseId: a.courseId, courseName: a.courseName,
      period, evalName, category: fd.get("category"), categoryKey: mapCategoryToWeightKey(fd.get("category")),
      score: j.score, comment: j.comment, teacherEmail: myEmail(), teacherName: S.user.name,
      createdAt: data.stamp(), updatedAt: data.stamp(), updatedBy: myEmail(),
    })));
    await logAudit("REGISTER_GRADES", `${a.courseName} (${a.sectionId}) · ${evalName}: ${jobs.length} nota(s)`);
    resetForm(form); toast(`${jobs.length} nota(s) guardada(s)`, "ok");
  },
  editGrade: async (fd, form) => {
    const g = S.grades.find((x) => x.id === form.dataset.id);
    if (!g) throw new Error("No se encontró la calificación.");
    const chk = validateGradeWrite({
      actorRole: S.role, actorEmail: myEmail(), sectionId: g.sectionId, courseId: g.courseId,
      score: fd.get("score"), period: g.period, assignments: S.assignments, staff: S.staff,
    });
    if (!chk.ok) throw new Error(chk.error);
    await data.set("grades", g.id, {
      score: chk.score,
      comment: String(fd.get("comment") || "").trim(),
      updatedAt: data.stamp(),
      updatedBy: myEmail(),
    });
    await logAudit("EDIT_GRADE", `${g.studentName} · ${g.courseName} (${g.sectionId}) · ${g.evalName}: ${g.score} -> ${chk.score}`);
    closeModal();
    toast("Calificación actualizada", "ok");
  },
  saveAtt: async (fd, form) => {
    const sec = fd.get("sectionId");
    const date = String(fd.get("date"));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > peruToday()) throw new Error("La fecha no es válida (no puede ser futura).");
    const jobs = [];
    for (const [k, v] of fd.entries()) {
      if (!k.startsWith("a:")) continue;
      const email = k.slice(2);
      const st = S.students.find((x) => lower(x.email) === email && x.sectionId === sec);
      if (!st) continue;
      const prev = S.attendance.find((x) => x.date === date && lower(x.studentEmail) === email);
      jobs.push({ id: prev?.id || `${email}_${date}`, payload: { studentEmail: email, studentName: st.name, sectionId: sec, date, status: v, markedBy: myEmail() } });
    }
    if (!jobs.length) throw new Error("No hay alumnos en la lista.");
    await Promise.all(jobs.map((j) => data.set("attendance", j.id, j.payload)));
    toast(`Asistencia de ${jobs.length} alumno(s) guardada`, "ok");
  },
  gradeSub: async (fd, form) => {
    const sub = S.submissions.find((x) => x.id === form.dataset.id);
    if (!sub) throw new Error("No se encontró la entrega.");
    const task = S.tasks.find((t) => t.id === sub.taskId);
    const sectionId = sub.sectionId || task?.sectionId || "";
    const courseId = sub.courseId || task?.courseId || "";
    const status = String(fd.get("status") || "Calificado");
    const allowCorrection = fd.get("allowCorrection") === "on" || status === "Requiere corrección";
    const rawGrade = String(fd.get("grade") ?? "").trim();
    let score = null;
    if (status === "Calificado" || rawGrade !== "") {
      const chk = validateGradeWrite({
        actorRole: S.role, actorEmail: myEmail(), sectionId, courseId,
        score: rawGrade, period: task?.period || activePeriod(), assignments: S.assignments, staff: S.staff,
      });
      if (!chk.ok) throw new Error(chk.error);
      score = chk.score;
    }
    const comment = String(fd.get("teacherComment") || "").trim();
    await data.set("submissions", sub.id, {
      ...(score !== null ? { grade: score } : {}),
      teacherComment: comment,
      status,
      allowCorrection,
      gradedAt: data.stamp(),
      gradedBy: myEmail(),
    });
    if (task && score !== null) {
      const gid = `tarea_${sub.id}`;
      const exists = S.grades.some((g) => g.id === gid);
      await data.set("grades", gid, {
        studentEmail: lower(sub.studentEmail), studentName: sub.studentName, sectionId: task.sectionId, courseId: task.courseId, courseName: task.courseName,
        period: task.period || activePeriod(), evalName: `Tarea: ${task.title}`, category: task.evalType || "Tarea",
        categoryKey: mapCategoryToWeightKey(task.evalType || "Tarea"), score, comment,
        teacherEmail: myEmail(), teacherName: S.user.name, ...(exists ? { updatedAt: data.stamp(), updatedBy: myEmail() } : { createdAt: data.stamp() }),
      });
    }
    await logAudit("REVIEW_SUBMISSION", `${sub.studentName} · ${sub.taskTitle}: ${status}${score !== null ? ` (${score}/20)` : ""}`);
    closeModal(); toast(status === "Requiere corrección" ? "Corrección solicitada al alumno" : "Entrega calificada y registrada en la libreta", "ok");
  },

  /* --- alumno --- */
  submitTask: async (fd, form) => {
    const t = S.tasks.find((x) => x.id === form.dataset.id);
    const stu = currentStudent();
    if (!t || !stu) throw new Error("No se encontró la tarea o tu matrícula.");
    if (t.sectionId !== stu.sectionId) throw new Error("Esta tarea no pertenece a tu sección.");
    const prev = S.submissions.find((s) => s.taskId === t.id);
    if (prev && prev.grade != null && !prev.allowCorrection && !t.allowResubmit) {
      throw new Error("Esta entrega ya fue calificada y no admite reenvíos.");
    }
    const late = isTaskLate(t);
    const answer = String(fd.get("answer") || "");
    const files = fd.getAll("files").filter((f) => f && f.size > 0);
    const uploaded = [];
    for (const f of files) {
      uploaded.push(await data.uploadAcademicFile(f, { kind: "entregas", taskId: t.id }));
    }
    const allFiles = [...(prev?.files || []), ...uploaded];
    const primaryUrl = uploaded[0]?.url || prev?.fileUrl || "";
    if (!answer.trim() && !allFiles.length && !primaryUrl) throw new Error("Escribe un comentario o adjunta al menos un archivo.");
    const nextStatus = late ? "Entregado fuera de plazo" : "Entregado";
    if (prev) {
      await data.set("submissions", prev.id, {
        answer,
        files: allFiles,
        ...(primaryUrl ? { fileUrl: primaryUrl } : {}),
        status: nextStatus,
        late,
        submittedAt: Date.now(),
        updatedAt: data.stamp(),
      });
    } else {
      await data.set("submissions", `${t.id}_${lower(stu.email)}`, {
        taskId: t.id, taskTitle: t.title, sectionId: t.sectionId, courseId: t.courseId,
        period: t.period || activePeriod(),
        studentEmail: lower(stu.email), studentName: stu.name,
        answer, files: allFiles, fileUrl: primaryUrl,
        status: nextStatus, late, submittedAt: Date.now(), createdAt: data.stamp(),
      });
    }
    closeModal(); toast(late ? "Trabajo entregado (fuera de plazo)" : "Trabajo entregado correctamente", "ok");
  },
  reqTramite: async (fd, form) => {
    const stu = currentStudent();
    if (!stu) throw new Error("No tienes matrícula registrada.");
    await data.set("tramites", data.newId(), { studentEmail: lower(stu.email), studentName: stu.name, type: fd.get("type"), detail: String(fd.get("detail")), status: "Pendiente", createdAt: data.stamp() });
    resetForm(form); toast("Solicitud enviada a Secretaría", "ok");
  },

  /* --- secretaría --- */
  saveConduct: async (fd, form) => {
    const st = S.students.find((x) => lower(x.email) === lower(fd.get("studentEmail")));
    if (!st) throw new Error("Selecciona un alumno.");
    const score = Number(fd.get("score"));
    if (Number.isNaN(score) || score < 0 || score > 20) throw new Error("La nota debe estar entre 0 y 20.");
    await data.set("conduct", data.newId(), { studentEmail: lower(st.email), studentName: st.name, sectionId: st.sectionId, period: fd.get("period"), score, observation: String(fd.get("observation")), createdAt: data.stamp() });
    await logAudit("REGISTER_CONDUCT", `${st.name}: ${score}/20`);
    resetForm(form); toast("Conducta registrada", "ok");
  },
  saveAnn: async (fd, form) => {
    const title = String(fd.get("title") || "").trim();
    const body = String(fd.get("body") || "").trim();
    const type = String(fd.get("type") || "Comunicado");
    const eventDate = String(fd.get("eventDate") || "").trim();
    const audience = String(fd.get("audience") || "todos");
    await data.set("announcements", data.newId(), {
      title,
      body,
      type,
      eventDate,
      audience,
      author: S.user?.name || "Dirección",
      date: peruToday(),
      createdAt: Date.now(),
    });
    await logAudit("PUBLISH_ANNOUNCEMENT", `[${type}] ${title}`);
    resetForm(form);
    toast(`${type} publicado correctamente`, "ok");
  },
};

document.addEventListener("input", (e) => {
  if (!e.target.classList?.contains("eval-score-input")) return;
  const form = e.target.closest("form[data-form='closeAndGradeEval']");
  const preview = form?.querySelector("#evalAvgPreview");
  if (!preview) return;
  const vals = [...form.querySelectorAll(".eval-score-input")]
    .map((el) => el.value.trim())
    .filter((v) => v !== "")
    .map(Number)
    .filter((n) => !Number.isNaN(n) && n >= 0 && n <= 20);
  const a = avg(vals);
  preview.textContent = `Promedio: ${a !== null ? `${a} / 20 (${vals.length})` : "—"}`;
});

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("[data-form]");
  if (!form) return;
  e.preventDefault();
  const fn = F[form.dataset.form];
  if (!fn) return;
  try {
    await fn(new FormData(form), form, e);
  } catch (err) {
    toast(fmtErr(err), "bad");
  }
});
