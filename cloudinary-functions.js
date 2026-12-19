// ============================================================
//  CLOUD FUNCTIONS — CLOUDINARY FIRMADO (awzutojp / carpeta: tareas)
//  Desplegar junto a owner-2fa-functions.js con secretos:
//    firebase functions:secrets:set CLOUDINARY_API_KEY
//    firebase functions:secrets:set CLOUDINARY_API_SECRET
// ============================================================
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");
const crypto = require("crypto");

if (!admin.apps.length) admin.initializeApp();
const db = admin.firestore();

const CLOUD_NAME = "awzutojp";
const ROOT_FOLDER = "tareas";
const OWNER_EMAIL = "adminnegocio1923@gmail.com";

const CLOUDINARY_API_KEY = defineSecret("CLOUDINARY_API_KEY");
const CLOUDINARY_API_SECRET = defineSecret("CLOUDINARY_API_SECRET");

function signParams(params, apiSecret) {
  const toSign = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return crypto.createHash("sha1").update(toSign + apiSecret).digest("hex");
}

async function assertVerifiedUser(req) {
  const t = req.auth && req.auth.token;
  if (!t || t.email_verified !== true || !t.email) {
    throw new HttpsError("unauthenticated", "Debes iniciar sesión con un correo verificado.");
  }
  const email = String(t.email).toLowerCase();
  if (email === OWNER_EMAIL && t.firebase && t.firebase.sign_in_provider === "google.com") {
    return { email, role: "director", uid: req.auth.uid };
  }
  const staffSnap = await db.collection("staff").doc(email).get();
  if (staffSnap.exists && staffSnap.data().active !== false) {
    return { email, role: staffSnap.data().role || "profesor", uid: req.auth.uid };
  }
  const stuSnap = await db.collection("students").doc(email).get();
  if (stuSnap.exists && stuSnap.data().active !== false) {
    return { email, role: "alumno", uid: req.auth.uid };
  }
  throw new HttpsError("permission-denied", "No tienes un rol activo en la institución.");
}

exports.getCloudinarySignature = onCall(
  { secrets: [CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET] },
  async (req) => {
    const user = await assertVerifiedUser(req);
    const kind = String((req.data && req.data.kind) || "entregas").replace(/[^a-z0-9_-]/gi, "");
    const taskId = String((req.data && req.data.taskId) || "general").replace(/[^a-z0-9_-]/gi, "");

    // Los alumnos solo pueden subir a su propia subcarpeta de entregas
    const safeUser = user.email.replace(/[^a-z0-9._-]/gi, "_");
    const folder = user.role === "alumno"
      ? `${ROOT_FOLDER}/entregas/${taskId}/${safeUser}`
      : `${ROOT_FOLDER}/${kind}/${taskId}`;

    const timestamp = Math.floor(Date.now() / 1000);
    const params = { folder, timestamp };
    const signature = signParams(params, CLOUDINARY_API_SECRET.value());

    return {
      cloudName: CLOUD_NAME,
      apiKey: CLOUDINARY_API_KEY.value(),
      timestamp,
      folder,
      signature,
    };
  }
);

exports.deleteCloudinaryAsset = onCall(
  { secrets: [CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET] },
  async (req) => {
    const user = await assertVerifiedUser(req);
    if (!["director", "profesor", "secretaria"].includes(user.role)) {
      throw new HttpsError("permission-denied", "Solo el personal autorizado puede eliminar archivos.");
    }
    const publicId = String((req.data && req.data.publicId) || "").trim();
    const resourceType = String((req.data && req.data.resourceType) || "image").trim();
    if (!publicId || !publicId.startsWith(`${ROOT_FOLDER}/`)) {
      throw new HttpsError("invalid-argument", "Identificador de archivo inválido.");
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const signature = signParams({ public_id: publicId, timestamp }, CLOUDINARY_API_SECRET.value());

    const form = new URLSearchParams({
      public_id: publicId,
      timestamp: String(timestamp),
      api_key: CLOUDINARY_API_KEY.value(),
      signature,
    });

    const resp = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD_NAME}/${resourceType}/destroy`, {
      method: "POST",
      body: form,
    });
    const json = await resp.json();
    if (!resp.ok || (json.result !== "ok" && json.result !== "not found")) {
      throw new HttpsError("internal", json.error?.message || "No se pudo eliminar el archivo en Cloudinary.");
    }
    return { ok: true, result: json.result };
  }
);
