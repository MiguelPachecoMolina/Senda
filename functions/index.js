// Avisos de Senda. Corre cada hora en punto y, para cada persona, revisa si en su
// zona horaria le toca algún aviso. Máximo un mensaje por tipo y por día.
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { logger } = require("firebase-functions");
const admin = require("firebase-admin");
const { armarAvisos } = require("./avisos");

admin.initializeApp();

exports.avisos = onSchedule(
  { schedule: "0 * * * *", timeZone: "UTC", region: "us-central1", memory: "256MiB", timeoutSeconds: 120 },
  async () => {
    const db = admin.firestore();
    // Cada persona tiene su colección en data/users/{uid}.
    const personas = await db.doc("data/users").listCollections();
    for (const col of personas) {
      try { await revisar(db, col); } catch (e) { logger.error("Error con " + col.id, e); }
    }
  }
);

async function revisar(db, col) {
  const refAv = col.doc("avisos");
  const av = (await refAv.get()).data();
  const tokens = Object.keys((av && av.tokens) || {});
  if (!av || !tokens.length) return;

  const leer = async (id) => (await col.doc(id).get()).data() || null;
  const { mensajes, marcas } = await armarAvisos(av, new Date(), leer);
  if (!mensajes.length) return;

  const malos = new Set();
  for (const m of mensajes) {
    const r = await admin.messaging().sendEachForMulticast({
      tokens,
      data: m,
      webpush: { headers: { Urgency: "high", TTL: "14400" } }
    });
    r.responses.forEach((x, i) => {
      const c = x.error && x.error.code;
      if (c === "messaging/registration-token-not-registered" || c === "messaging/invalid-argument") malos.add(tokens[i]);
    });
  }
  // Guardamos qué avisos ya salieron hoy y quitamos los dispositivos que ya no existen.
  const upd = [];
  for (const [k, v] of Object.entries(marcas)) upd.push(k, v);
  for (const t of malos) upd.push(new admin.firestore.FieldPath("tokens", t), admin.firestore.FieldValue.delete());
  if (upd.length) await refAv.update(...upd);
}
