// Avisos de Senda. Corre cada hora en punto y, para cada persona, revisa si en su
// zona horaria le toca algún aviso. Máximo un mensaje por tipo y por día.
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { logger } = require("firebase-functions");
const admin = require("firebase-admin");
const { armarAvisos } = require("./avisos");
const { fotosViejas } = require("./limpieza");

admin.initializeApp();

exports.avisos = onSchedule(
  { schedule: "0 * * * *", timeZone: "UTC", region: "us-central1", memory: "256MiB", timeoutSeconds: 120 },
  async () => {
    const db = admin.firestore();
    // Cada persona tiene su colección en data/users/{uid}.
    const personas = await db.doc("data/users").listCollections();
    // Una vez al día (9:00 UTC, de madrugada en México) se limpian las fotos viejas.
    const limpiar = new Date().getUTCHours() === 9;
    for (const col of personas) {
      try { await revisar(db, col); } catch (e) { logger.error("Error con " + col.id, e); }
      if (limpiar) {
        try { await limpiarFotos(db, col); } catch (e) { logger.error("Limpieza " + col.id, e); }
        try { await fotosHuerfanas(col); } catch (e) { logger.error("Huérfanas " + col.id, e); }
      }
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

// Borra las fotos de notas hechas hace más de N días (si la persona lo eligió en Ajustes).
async function limpiarFotos(db, col) {
  const dias = +(((await col.doc("ajustes").get()).data() || {}).fotosDias) || 0;
  if (!dias) return;
  const ref = col.doc("notas");
  await db.runTransaction(async (tx) => {
    const notas = (await tx.get(ref)).data();
    const { items, borrar } = fotosViejas(notas, dias, new Date());
    if (!borrar.length) return;
    const bucket = admin.storage().bucket();
    for (const id of borrar) {
      await bucket.file(`usuarios/${col.id}/fotos/${id}`).delete({ ignoreNotFound: true });
    }
    tx.update(ref, { items });
    logger.info(`Fotos borradas para ${col.id}: ${borrar.length}`);
  });
}

// Borra fotos que ya ninguna nota usa (notas borradas, fotos quitadas o subidas sin guardar).
// Solo las de más de un día, para no tocar una que se esté subiendo en este momento.
async function fotosHuerfanas(col) {
  const notas = ((await col.doc("notas").get()).data() || {}).items || [];
  const usadas = new Set(notas.flatMap((n) => n.f || []));
  const prefijo = `usuarios/${col.id}/fotos/`;
  const [archivos] = await admin.storage().bucket().getFiles({ prefix: prefijo });
  const ayer = Date.now() - 864e5;
  let n = 0;
  for (const f of archivos) {
    const id = f.name.slice(prefijo.length);
    if (!id || usadas.has(id) || new Date(f.metadata.timeCreated).getTime() > ayer) continue;
    await f.delete({ ignoreNotFound: true }); n++;
  }
  if (n) logger.info(`Fotos huérfanas borradas para ${col.id}: ${n}`);
}

// Borra la cuenta de quien la llama: sus datos, fotos, comentarios y su usuario.
exports.borrarCuenta = onCall({ region: "us-central1", timeoutSeconds: 120 }, async (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Inicia sesión para borrar tu cuenta.");
  const uid = req.auth.uid;
  const db = admin.firestore();
  await db.recursiveDelete(db.collection(`data/users/${uid}`));
  await admin.storage().bucket().deleteFiles({ prefix: `usuarios/${uid}/` });
  const coms = await db.collection("comentarios").where("uid", "==", uid).get();
  await Promise.all(coms.docs.map((d) => d.ref.delete()));
  await admin.auth().deleteUser(uid);
  logger.info("Cuenta borrada", uid);
  return { ok: true };
});
