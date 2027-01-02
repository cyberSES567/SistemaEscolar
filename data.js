// data.js
// Capa de datos real: Firebase (Auth, Firestore, Storage) en producción
// y modo desarrollo (?env=dev) separado explícitamente.
import { CONFIG } from "./config.js";

export const isDevMode = () => {
  const params = new URLSearchParams(location.search);
  if (params.get("env") === "dev") return true;
  if (params.get("env") === "prod") return false;
  if (location.hostname === "localhost" || location.hostname === "127.0.0.1" || location.protocol === "file:") return true;
  return CONFIG.env === "development";
};

export const isCloud = Boolean(CONFIG.firebase && CONFIG.firebase.apiKey) && !isDevMode();

const ALLOWED_MIME = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];
const ALLOWED_EXT = /\.(pdf|jpe?g|png|webp|docx?)$/i;
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export function validateFile(file) {
  if (!file) throw new Error("No se seleccionó ningún archivo.");
  const extOk = ALLOWED_EXT.test(file.name || "");
  const mimeOk = ALLOWED_MIME.includes(file.type) || (!file.type && extOk);
  if (!mimeOk || !extOk) {
    throw new Error("Formato no permitido. Solo JPG, JPEG, PNG, WEBP, PDF, DOC o DOCX.");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("El archivo supera el límite de 10 MB.");
  }
}

export async function validateFileContent(file) {
  validateFile(file);
  if (typeof file.slice !== "function") return;
  const buf = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const hex = [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
  const ext = String(file.name || "").split(".").pop().toLowerCase();
  if ((ext === "jpg" || ext === "jpeg") && !hex.startsWith("ffd8ff")) {
    throw new Error("El contenido del archivo no corresponde a una imagen JPEG válida.");
  }
  if (ext === "png" && !hex.startsWith("89504e47")) {
    throw new Error("El contenido del archivo no corresponde a una imagen PNG válida.");
  }
  if (ext === "webp" && !hex.startsWith("52494646")) {
    throw new Error("El contenido del archivo no corresponde a una imagen WEBP válida.");
  }
  if (ext === "pdf" && !hex.startsWith("25504446")) {
    throw new Error("El contenido del archivo no corresponde a un documento PDF válido.");
  }
  if (ext === "doc" && !hex.startsWith("d0cf11e0")) {
    throw new Error("El contenido del archivo no corresponde a un documento Word (.doc) válido.");
  }
  if (ext === "docx" && !hex.startsWith("504b0304")) {
    throw new Error("El contenido del archivo no corresponde a un documento Word (.docx) válido.");
  }
}

function cloudinaryResourceType(file) {
  return String(file?.type || "").startsWith("image/") ? "image" : "raw";
}

// ==========================================
// DATOS DE DESARROLLO (SOLO ?env=dev)
// ==========================================
export function buildSeedData() {
  const sections = [];
  CONFIG.grades.forEach((g) => {
    g.sections.forEach((sec) => {
      sections.push({
        id: `${g.id}${sec}`,
        gradeId: g.id,
        gradeName: g.name,
        section: sec,
        room: `Aula ${g.id}0${sec.charCodeAt(0) - 64}`,
        tutorEmail: `${g.id}${sec}` === "3A" ? "matematicas@colegio.edu.pe" : "",
        tutorName: `${g.id}${sec}` === "3A" ? "Prof. Carlos Mendoza" : "",
      });
    });
  });

  const staff = [
    { id: "matematicas@colegio.edu.pe", email: "matematicas@colegio.edu.pe", name: "Prof. Carlos Mendoza", role: "profesor", areaId: "mat", areaName: "Matemática", active: true, availability: [0, 1, 2, 3, 4], maxHours: 24 },
    { id: "comunicacion@colegio.edu.pe", email: "comunicacion@colegio.edu.pe", name: "Prof. Lucía Fernández", role: "profesor", areaId: "com", areaName: "Comunicación", active: true, availability: [0, 1, 2, 3, 4], maxHours: 24 },
    { id: "ciencias@colegio.edu.pe", email: "ciencias@colegio.edu.pe", name: "Prof. Jorge Quispe", role: "profesor", areaId: "cyt", areaName: "Ciencia y Tecnología", active: true, availability: [0, 1, 2, 3, 4], maxHours: 24 },
    { id: "secretaria@colegio.edu.pe", email: "secretaria@colegio.edu.pe", name: "Lic. Carmen Soto", role: "secretaria", active: true },
  ];

  const students = [
    { id: "alumno@colegio.edu.pe", email: "alumno@colegio.edu.pe", name: "Mateo Silva Rojas", gradeId: "3", section: "A", sectionId: "3A", active: true, code: "2027-3A-01", guardian: "María Rojas (987654321)" },
    { id: "valeria.torres@colegio.edu.pe", email: "valeria.torres@colegio.edu.pe", name: "Valeria Torres Díaz", gradeId: "3", section: "A", sectionId: "3A", active: true, code: "2027-3A-02", guardian: "Luis Torres (987654322)" },
  ];

  const courses = CONFIG.mineduAreas.filter((a) => a.hoursPerWeek > 0).map((a) => ({
    id: `cur-${a.id}`,
    areaId: a.id,
    name: a.name,
    hoursPerWeek: a.hoursPerWeek,
    competencies: a.competencies,
    subtopics: a.subtopics || [],
  }));

  const assignments = [];
  sections.forEach((sec) => {
    courses.forEach((c) => {
      const t = staff.find((x) => x.role === "profesor" && x.areaId === c.areaId);
      if (t) assignments.push({ id: `${sec.id}_${c.id}`, sectionId: sec.id, courseId: c.id, courseName: c.name, teacherEmail: t.email, teacherName: t.name });
    });
  });

  const parents = [
    {
      id: "apoderado@gmail.com",
      email: "apoderado@gmail.com",
      name: "María Rojas",
      phone: "987654321",
      relationship: "Madre",
      studentEmails: ["alumno@colegio.edu.pe"],
      active: true,
      createdAt: Date.now(),
    },
  ];

  const announcements = [
    {
      id: "ann-bienvenida",
      title: "Inicio del Año Escolar 2027",
      body: "Bienvenidos al Portal Colegio. Revisen sus horarios y comunicados institucionales.",
      type: "Comunicado",
      audience: "todos",
      eventDate: "2027-03-01",
      author: "Dirección",
      date: "2027-03-01",
      createdAt: Date.now(),
    },
    {
      id: "ann-reunion",
      title: "Reunión General de Apoderados",
      body: "Se convoca a todos los padres y apoderados a la reunión informativa de inicio de bimestre.",
      type: "Evento",
      audience: "alumnos_apoderados",
      eventDate: "2027-03-10",
      author: "Dirección",
      date: "2027-03-02",
      createdAt: Date.now() - 1000,
    },
  ];

  const settings = [
    {
      id: "school",
      tramitesEnabled: false,
      strictMode: false,
      academicYear: CONFIG.academicYear,
      activePeriod: "B1",
      schoolName: CONFIG.schoolName,
      gradingModel: "weighted",
      emptyCategoryPolicy: "exclude",
      defaultWeights: { examenes: 40, practicas: 30, tareas: 20, participacion: 10 },
    },
  ];

  return { sections, staff, students, parents, courses, assignments, evaluations: [], gradingConfigs: [], modules: [], tasks: [], submissions: [], grades: [], attendance: [], conduct: [], announcements, schedules: [], tramites: [], auditLogs: [], settings };
}

// ==========================================
// IMPLEMENTACIÓN DESARROLLO (SOLO ?env=dev)
// ==========================================
const SEED_FLAG = "portal_dev_seeded_v3";
const devImpl = {
  _listeners: {},
  _docListeners: {},
  _authCb: null,
  _user: JSON.parse(localStorage.getItem("portal_dev_user") || "null"),

  _ensureSeed() {
    if (localStorage.getItem(SEED_FLAG)) return;
    Object.keys(localStorage).filter((k) => k.startsWith("portal_dev_") && k !== "portal_dev_user").forEach((k) => localStorage.removeItem(k));
    const seed = buildSeedData();
    Object.entries(seed).forEach(([col, rows]) => {
      localStorage.setItem("portal_dev_" + col, JSON.stringify(rows));
    });
    localStorage.setItem(SEED_FLAG, "1");
  },
  resetDevData() {
    Object.keys(localStorage).filter((k) => k.startsWith("portal_dev_")).forEach((k) => localStorage.removeItem(k));
    this._ensureSeed();
  },
  onAuth(cb) {
    this._ensureSeed();
    this._authCb = cb;
    setTimeout(() => cb(this._user), 0);
    return () => { this._authCb = null; };
  },
  async loginDemo(role = "alumno") {
    const map = {
      alumno: { uid: "demo-alumno", email: "alumno@colegio.edu.pe", name: "Mateo Silva Rojas", verified: true, demoRole: "alumno", google: true },
      apoderado: { uid: "demo-apoderado", email: "apoderado@gmail.com", name: "María Rojas (Apoderado)", verified: true, demoRole: "apoderado", google: true },
      profesor: { uid: "demo-profesor", email: "matematicas@colegio.edu.pe", name: "Prof. Carlos Mendoza", verified: true, demoRole: "profesor", google: true },
      director: { uid: "demo-director", email: CONFIG.ownerEmail, name: "Dr. Ricardo Palma (Director)", verified: true, demoRole: "director", google: true },
      secretaria: { uid: "demo-secretaria", email: "secretaria@colegio.edu.pe", name: "Lic. Carmen Soto (Secretaría)", verified: true, demoRole: "secretaria", google: true },
    };
    this._setUser(map[role] || map.alumno);
  },
  async loginGoogleSim(email) {
    const clean = String(email || "").trim().toLowerCase();
    this._setUser({ uid: "google-" + clean, email: clean, name: clean.split("@")[0], verified: true, google: true });
  },
  async login() { await this.loginDemo("director"); },
  async logout() { this._setUser(null); },
  async loginEmail(email, pass) {
    const clean = String(email || "").trim().toLowerCase();
    const accounts = JSON.parse(localStorage.getItem("portal_dev_accounts") || "{}");
    const known = accounts[clean];
    if (known && known.pass !== pass) {
      throw new Error("Correo o contraseña incorrectos.");
    }
    this._setUser({ uid: "dev-" + clean, email: clean, name: known?.name || clean.split("@")[0], verified: true, google: false });
  },
  async createUserAccount(email, pass, name) {
    const clean = String(email || "").trim().toLowerCase();
    if (!clean || !/.+@.+\..+/.test(clean)) throw new Error("Ingresa un correo válido.");
    if (!pass || String(pass).length < 6) throw new Error("La contraseña debe tener al menos 6 caracteres.");
    const accounts = JSON.parse(localStorage.getItem("portal_dev_accounts") || "{}");
    if (accounts[clean]) throw new Error("Ese correo ya tiene una cuenta registrada.");
    accounts[clean] = { pass: String(pass), name: String(name || clean.split("@")[0]).trim() };
    localStorage.setItem("portal_dev_accounts", JSON.stringify(accounts));
    return { uid: "dev-" + clean, email: clean };
  },
  async changePassword(currentPass, newPass) {
    if (!this._user) throw new Error("No hay sesión activa.");
    const clean = String(this._user.email || "").toLowerCase();
    const accounts = JSON.parse(localStorage.getItem("portal_dev_accounts") || "{}");
    if (accounts[clean] && accounts[clean].pass !== currentPass) {
      throw new Error("La contraseña actual es incorrecta.");
    }
    if (!newPass || String(newPass).length < 6) throw new Error("La nueva contraseña debe tener al menos 6 caracteres.");
    accounts[clean] = { ...(accounts[clean] || { name: this._user.name }), pass: String(newPass) };
    localStorage.setItem("portal_dev_accounts", JSON.stringify(accounts));
    return true;
  },
  async register() { throw new Error("El registro público está deshabilitado. Solicita acceso a Dirección."); },
  async resetPassword() { throw new Error("Solicita a Dirección el restablecimiento de tu contraseña."); },
  async refreshUser() { return this._user; },
  async resendVerification() { return true; },
  async claims() { return this._user ? { email: this._user.email, verified: true, provider: this._user.google ? "google.com" : "password" } : null; },
  _setUser(u) {
    this._user = u;
    if (u) localStorage.setItem("portal_dev_user", JSON.stringify(u));
    else localStorage.removeItem("portal_dev_user");
    if (this._authCb) this._authCb(u);
  },
  _getStore(col) {
    this._ensureSeed();
    return JSON.parse(localStorage.getItem("portal_dev_" + col) || "[]");
  },
  _setStore(col, rows) {
    localStorage.setItem("portal_dev_" + col, JSON.stringify(rows));
    if (this._listeners[col]) {
      this._listeners[col].forEach((entry) => entry.cb(this._query(rows, entry.where, entry.opts)));
    }
    rows.forEach((r) => {
      const docKey = `${col}/${r.id}`;
      if (this._docListeners[docKey]) this._docListeners[docKey].forEach((cb) => cb(r));
    });
  },
  _query(rows, where, opts) {
    let out = where ? rows.filter((r) => r[where[0]] === where[1]) : [...rows];
    if (opts && opts.orderBy) {
      const [f, dir] = opts.orderBy;
      out.sort((a, b) => (a[f] > b[f] ? 1 : a[f] < b[f] ? -1 : 0) * (dir === "desc" ? -1 : 1));
    }
    if (opts && opts.limit) out = out.slice(0, opts.limit);
    return out;
  },
  watch(col, cb, where, onErr, opts) {
    if (!this._listeners[col]) this._listeners[col] = [];
    const entry = { cb, where, opts };
    this._listeners[col].push(entry);
    const rows = this._query(this._getStore(col), where, opts);
    setTimeout(() => cb(rows), 0);
    return () => { this._listeners[col] = this._listeners[col].filter((f) => f !== entry); };
  },
  watchDoc(col, id, cb) {
    const docKey = `${col}/${id}`;
    if (!this._docListeners[docKey]) this._docListeners[docKey] = [];
    this._docListeners[docKey].push(cb);
    const doc = this._getStore(col).find((r) => r.id === id);
    setTimeout(() => cb(doc || null), 0);
    return () => { this._docListeners[docKey] = this._docListeners[docKey].filter((f) => f !== cb); };
  },
  async get(col, id) {
    return this._getStore(col).find((r) => r.id === id) || null;
  },
  async list(col, where) { return this._query(this._getStore(col), where, null); },
  async set(col, id, payload) {
    const rows = this._getStore(col);
    const idx = rows.findIndex((r) => r.id === id);
    if (idx >= 0) rows[idx] = { ...rows[idx], ...payload, id };
    else rows.push({ ...payload, id });
    this._setStore(col, rows);
  },
  async batchSet(ops) { for (const o of ops) await this.set(o.col, o.id, o.payload); },
  async remove(col, id) {
    const rows = this._getStore(col).filter((r) => r.id !== id);
    this._setStore(col, rows);
  },
  newId() { return "id-" + Math.random().toString(36).substring(2, 9); },
  stamp() { return Date.now(); },
  async uploadFile(file) {
    await validateFileContent(file);
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.readAsDataURL(file);
    });
  },
  async uploadAcademicFile(file, opts = {}) {
    const url = await this.uploadFile(file);
    const kind = opts.kind || "materiales";
    const taskId = opts.taskId || "general";
    const folder = `${CONFIG.cloudinary?.folder || "tareas"}/${kind}/${taskId}`;
    const ext = String(file.name || "").split(".").pop().toLowerCase();
    return {
      name: file.name,
      url,
      publicId: `${folder}/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`,
      resourceType: cloudinaryResourceType(file),
      format: ext,
      bytes: file.size,
      mime: file.type || "application/octet-stream",
      folder,
      storage: "dev",
    };
  },
  async deleteAcademicFile() { return { ok: true }; },
};

// ==========================================
// IMPLEMENTACIÓN PRODUCCIÓN (FIREBASE REAL)
// ==========================================
let cloudImpl = null;

if (isCloud) {
  const base = "https://www.gstatic.com/firebasejs/10.12.2/";
  let appM, authM, fs, stM;
  try {
    [appM, authM, fs, stM] = await Promise.all([
      import(base + "firebase-app.js"),
      import(base + "firebase-auth.js"),
      import(base + "firebase-firestore.js"),
      import(base + "firebase-storage.js"),
    ]);
  } catch (e) {
    document.body.innerHTML = '<div style="padding:40px;font-family:sans-serif;color:#eee;background:#0b101b;min-height:100vh"><h2>No se pudo cargar el portal</h2><p>Revisa tu conexión a internet y recarga la página.</p></div>';
    throw e;
  }

  const app = appM.initializeApp(CONFIG.firebase);
  const auth = authM.getAuth(app);
  const db = fs.getFirestore(app);
  const storage = stM.getStorage(app);

  // App secundaria para que el dueño cree cuentas sin cerrar su propia sesión.
  let _secondaryAuth = null;
  const getSecondaryAuth = () => {
    if (!_secondaryAuth) {
      const secApp = appM.initializeApp(CONFIG.firebase, "AdminCreateUser");
      _secondaryAuth = authM.getAuth(secApp);
    }
    return _secondaryAuth;
  };

  const fixTs = (v) => {
    if (v && typeof v.toMillis === "function") return v.toMillis();
    if (Array.isArray(v)) return v.map(fixTs);
    if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
      const o = {};
      for (const k in v) o[k] = fixTs(v[k]);
      return o;
    }
    return v;
  };
  const readDoc = (doc) => fixTs(doc.data({ serverTimestamps: "estimate" }));

  const toUser = (u) => u && {
    uid: u.uid,
    email: u.email || "",
    name: u.displayName || u.email || "Usuario",
    photo: u.photoURL || "",
    verified: u.emailVerified,
    google: u.providerData.some((p) => p.providerId === "google.com"),
  };

  cloudImpl = {
    onAuth(cb) {
      return authM.onAuthStateChanged(auth, (u) => cb(toUser(u)));
    },
    async login() {
      const provider = new authM.GoogleAuthProvider();
      await authM.signInWithPopup(auth, provider);
    },
    async logout() { await authM.signOut(auth); },
    async loginEmail(email, pass) { await authM.signInWithEmailAndPassword(auth, email, pass); },
    async createUserAccount(email, pass, name) {
      const clean = String(email || "").trim().toLowerCase();
      if (!clean || !/.+@.+\..+/.test(clean)) throw new Error("Ingresa un correo válido.");
      if (!pass || String(pass).length < 6) throw new Error("La contraseña debe tener al menos 6 caracteres.");
      const secAuth = getSecondaryAuth();
      try {
        const cred = await authM.createUserWithEmailAndPassword(secAuth, clean, String(pass));
        if (name) await authM.updateProfile(cred.user, { displayName: String(name).trim() });
        const uid = cred.user.uid;
        await authM.signOut(secAuth);
        return { uid, email: clean };
      } catch (e) {
        try { await authM.signOut(secAuth); } catch { /* noop */ }
        throw e;
      }
    },
    async changePassword(currentPass, newPass) {
      const user = auth.currentUser;
      if (!user || !user.email) throw new Error("No hay sesión activa.");
      const cred = authM.EmailAuthProvider.credential(user.email, String(currentPass));
      await authM.reauthenticateWithCredential(user, cred);
      await authM.updatePassword(user, String(newPass));
      return true;
    },
    async register(email, pass, name) {
      const cred = await authM.createUserWithEmailAndPassword(auth, email, pass);
      if (name) await authM.updateProfile(cred.user, { displayName: name });
    },
    async resetPassword(email) { await authM.sendPasswordResetEmail(auth, email); },
    // Tras verificar el correo hay que recargar al usuario y renovar el token (las reglas leen email_verified).
    async refreshUser() {
      if (!auth.currentUser) return null;
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      return toUser(auth.currentUser);
    },
    async resendVerification() {
      if (auth.currentUser) await authM.sendEmailVerification(auth.currentUser);
    },
    // Lo que Firestore realmente ve de tu sesión (las reglas leen estos mismos datos).
    async claims() {
      if (!auth.currentUser) return null;
      const r = await auth.currentUser.getIdTokenResult(true);
      return { email: r.claims.email || "", verified: r.claims.email_verified === true, provider: (r.claims.firebase && r.claims.firebase.sign_in_provider) || "" };
    },
    watch(col, cb, where, onErr, opts) {
      const cs = [];
      if (where) cs.push(fs.where(where[0], "==", where[1]));
      if (opts && opts.orderBy) cs.push(fs.orderBy(opts.orderBy[0], opts.orderBy[1] || "asc"));
      if (opts && opts.limit) cs.push(fs.limit(opts.limit));
      const q = fs.query(fs.collection(db, col), ...cs);
      return fs.onSnapshot(q, (snap) => {
        cb(snap.docs.map((d) => ({ ...readDoc(d), id: d.id })));
      }, (err) => {
        console.error("[PortalColegio] Firestore watch error:", col, err);
        if (onErr) onErr(err);
      });
    },
    watchDoc(col, id, cb, onErr) {
      return fs.onSnapshot(fs.doc(db, col, id), (d) => {
        cb(d.exists() ? { ...readDoc(d), id: d.id } : null);
      }, (err) => {
        console.error("[PortalColegio] Firestore doc error:", col, id, err);
        if (onErr) onErr(err);
      });
    },
    async get(col, id) {
      const snap = await fs.getDoc(fs.doc(db, col, id));
      return snap.exists() ? { ...readDoc(snap), id: snap.id } : null;
    },
    async list(col, where) {
      let q = fs.collection(db, col);
      if (where) q = fs.query(q, fs.where(where[0], "==", where[1]));
      const snap = await fs.getDocs(q);
      return snap.docs.map((d) => ({ ...readDoc(d), id: d.id }));
    },
    async set(col, id, payload) {
      await fs.setDoc(fs.doc(db, col, id), payload, { merge: true });
    },
    async batchSet(ops) {
      // Lotes de 10 para no exceder el límite de 20 lecturas (get/exists) de reglas Firestore por batch.
      for (let i = 0; i < ops.length; i += 10) {
        const b = fs.writeBatch(db);
        ops.slice(i, i + 10).forEach((o) => b.set(fs.doc(db, o.col, o.id), o.payload, { merge: true }));
        await b.commit();
      }
    },
    async remove(col, id) {
      await fs.deleteDoc(fs.doc(db, col, id));
    },
    newId() { return fs.doc(fs.collection(db, "_")).id; },
    stamp() { return fs.serverTimestamp(); },
    async uploadFile(file, pathPrefix = "uploads") {
      await validateFileContent(file);
      const uid = auth.currentUser?.uid || "anon";
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const ref = stM.ref(storage, `${pathPrefix}/${uid}/${Date.now()}_${safeName}`);
      await stM.uploadBytes(ref, file, { contentType: file.type || "application/octet-stream" });
      return await stM.getDownloadURL(ref);
    },
    async uploadAcademicFile(file, opts = {}) {
      await validateFileContent(file);
      const cld = CONFIG.cloudinary || {};
      const cloudName = cld.cloudName || "awzutojp";
      const rootFolder = cld.folder || "tareas";
      const kind = String(opts.kind || "materiales").replace(/[^a-z0-9_-]/gi, "");
      const taskId = String(opts.taskId || "general").replace(/[^a-z0-9_-]/gi, "");
      const resourceType = cloudinaryResourceType(file);
      const ext = String(file.name || "").split(".").pop().toLowerCase();

      // 1. Si hay uploadPreset sin firma configurado (ej. "tareas"), subir directo a Cloudinary
      if (cld.uploadPreset) {
        const folder = `${rootFolder}/${kind}/${taskId}`;
        const form = new FormData();
        form.append("file", file);
        form.append("upload_preset", cld.uploadPreset);
        form.append("folder", folder);
        const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/auto/upload`, {
          method: "POST",
          body: form,
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error?.message || "Error al subir el archivo a Cloudinary.");
        return {
          name: file.name,
          url: json.secure_url,
          publicId: json.public_id,
          resourceType: json.resource_type || resourceType,
          format: json.format || ext,
          bytes: json.bytes || file.size,
          mime: file.type || "application/octet-stream",
          folder,
          storage: "cloudinary",
        };
      }

      // 2. Carga firmada mediante Cloud Function (respaldo si no hay uploadPreset)
      try {
        const fnM = await import(base + "firebase-functions.js");
        const functions = fnM.getFunctions(app);
        const signFn = fnM.httpsCallable(functions, cld.signFunctionName || "getCloudinarySignature");
        const { data: sig } = await signFn({ kind, taskId });
        const form = new FormData();
        form.append("file", file);
        form.append("api_key", sig.apiKey);
        form.append("timestamp", String(sig.timestamp));
        form.append("signature", sig.signature);
        form.append("folder", sig.folder);
        const res = await fetch(`https://api.cloudinary.com/v1_1/${sig.cloudName || cloudName}/auto/upload`, {
          method: "POST",
          body: form,
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error?.message || "Error al subir a Cloudinary.");
        return {
          name: file.name,
          url: json.secure_url,
          publicId: json.public_id,
          resourceType: json.resource_type || resourceType,
          format: json.format || ext,
          bytes: json.bytes || file.size,
          mime: file.type || "application/octet-stream",
          folder: sig.folder,
          storage: "cloudinary",
        };
      } catch (signErr) {
        // 3. Respaldo compatible con Firebase Storage si Cloud Functions aún no están desplegadas
        console.warn("[Cloudinary] Usando respaldo Firebase Storage:", signErr?.message || signErr);
        const url = await this.uploadFile(file, `${rootFolder}/${kind}`);
        return {
          name: file.name,
          url,
          publicId: "",
          resourceType,
          format: ext,
          bytes: file.size,
          mime: file.type || "application/octet-stream",
          folder: `${rootFolder}/${kind}`,
          storage: "firebase",
        };
      }
    },
    async deleteAcademicFile(asset) {
      if (!asset || asset.storage !== "cloudinary" || !asset.publicId) return { ok: true };
      const fnM = await import(base + "firebase-functions.js");
      const functions = fnM.getFunctions(app);
      const delFn = fnM.httpsCallable(functions, CONFIG.cloudinary?.deleteFunctionName || "deleteCloudinaryAsset");
      const { data: res } = await delFn({ publicId: asset.publicId, resourceType: asset.resourceType || "image" });
      return res;
    },
  };
}

const activeImpl = isCloud ? cloudImpl : devImpl;

export const data = {
  isCloud,
  isDevMode,
  resetDevData: () => devImpl.resetDevData(),
  onAuth: (cb) => activeImpl.onAuth(cb),
  login: () => activeImpl.login(),
  loginGoogleSim: (email) => {
    if (isCloud) throw new Error("Simulación solo disponible en modo local");
    return devImpl.loginGoogleSim(email);
  },
  loginDemo: (role) => {
    if (isCloud) throw new Error("El modo demo solo está disponible en ?env=dev");
    return devImpl.loginDemo(role);
  },
  logout: () => activeImpl.logout(),
  loginEmail: (e, p) => activeImpl.loginEmail(e, p),
  createUserAccount: (e, p, n) => activeImpl.createUserAccount(e, p, n),
  changePassword: (cur, next) => activeImpl.changePassword(cur, next),
  register: (e, p, n) => activeImpl.register(e, p, n),
  resetPassword: (e) => activeImpl.resetPassword(e),
  refreshUser: () => activeImpl.refreshUser(),
  resendVerification: () => activeImpl.resendVerification(),
  claims: () => activeImpl.claims(),
  watch: (c, cb, w, onErr, opts) => activeImpl.watch(c, cb, w, onErr, opts),
  watchDoc: (c, id, cb, onErr) => activeImpl.watchDoc(c, id, cb, onErr),
  get: (c, id) => activeImpl.get(c, id),
  list: (c, w) => activeImpl.list(c, w),
  set: (c, id, d) => activeImpl.set(c, id, d),
  batchSet: (ops) => activeImpl.batchSet(ops),
  remove: (c, id) => activeImpl.remove(c, id),
  newId: () => activeImpl.newId(),
  stamp: () => activeImpl.stamp(),
  uploadFile: (f, prefix) => activeImpl.uploadFile(f, prefix),
  uploadAcademicFile: (f, opts) => activeImpl.uploadAcademicFile(f, opts),
  deleteAcademicFile: (asset) => activeImpl.deleteAcademicFile(asset),
};
