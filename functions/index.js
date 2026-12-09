// Avisos de Senda. Corre cada 15 minutos y, para cada persona, revisa si en su zona
// horaria le toca algún aviso: el resumen de la mañana, el del domingo, la racha y los
// recordatorios de sus tareas. Cada aviso se anota para no mandarlo dos veces.
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { logger } = require("firebase-functions");
const admin = require("firebase-admin");
const crypto = require("crypto");
const { armarAvisos, local } = require("./avisos");
const { fotosViejas } = require("./limpieza");

admin.initializeApp();

exports.avisos = onSchedule(
  { schedule: "*/15 * * * *", timeZone: "UTC", region: "us-central1", memory: "256MiB", timeoutSeconds: 120 },
  async () => {
    const db = admin.firestore();
    // Cada persona tiene su colección en data/users/{uid}.
    const personas = await db.doc("data/users").listCollections();
    // Una vez al día (9:00 UTC, de madrugada en México) se limpian las fotos viejas.
    const ahora = new Date();
    const limpiar = ahora.getUTCHours() === 9 && ahora.getUTCMinutes() < 15;
    const clave = await claveAcciones(db);
    for (const col of personas) {
      try { await revisar(db, col, clave); } catch (e) { logger.error("Error con " + col.id, e); }
      if (limpiar) {
        try { await limpiarFotos(db, col); } catch (e) { logger.error("Limpieza " + col.id, e); }
        try { await fotosHuerfanas(col); } catch (e) { logger.error("Huérfanas " + col.id, e); }
      }
    }
  }
);

const FP = (...p) => new admin.firestore.FieldPath(...p);
// «env.algo» o «pos.algo» → campo dentro de un mapa (la clave puede traer «:» o «|»).
const campo = (k) => { const i = k.indexOf("."); return i < 0 ? FP(k) : FP(k.slice(0, i), k.slice(i + 1)); };

// Clave secreta para firmar las acciones de los avisos («Ya lo hice», «En 1 hora»).
// Vive en config/acciones, que las reglas no dejan leer desde la app.
async function claveAcciones(db) {
  const ref = db.doc("config/acciones");
  return db.runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data();
    if (d && d.clave) return d.clave;
    const c = crypto.randomBytes(32).toString("hex");
    tx.set(ref, { clave: c });
    return c;
  });
}
const firmar = (clave, u, ref) => crypto.createHmac("sha256", clave).update(u + "|" + ref).digest("base64url");

async function revisar(db, col, clave) {
  const refAv = col.doc("avisos");
  const av = (await refAv.get()).data();
  const tokens = Object.keys((av && av.tokens) || {});
  if (!av || !tokens.length) return;

  const leer = async (id) => (await col.doc(id).get()).data() || null;
  const { mensajes, marcas, borrar } = await armarAvisos(av, new Date(), leer);
  if (!mensajes.length) {
    if (borrar.length) await refAv.update(...borrar.flatMap((k) => [campo(k), admin.firestore.FieldValue.delete()]));
    return;
  }

  const malos = new Set();
  for (const m of mensajes) {
    const datos = { ...m };
    if (m.ref) { datos.u = col.id; datos.firma = firmar(clave, col.id, m.ref); }
    delete datos.clave;
    const r = await admin.messaging().sendEachForMulticast({
      tokens,
      data: datos,
      webpush: { headers: { Urgency: "high", TTL: "14400" } }
    });
    r.responses.forEach((x, i) => {
      const c = x.error && x.error.code;
      if (c === "messaging/registration-token-not-registered" || c === "messaging/invalid-argument") malos.add(tokens[i]);
    });
  }
  // Guardamos qué avisos ya salieron hoy y quitamos los dispositivos que ya no existen.
  const upd = [];
  for (const [k, v] of Object.entries(marcas)) upd.push(campo(k), v);
  for (const k of borrar) if (!(k in marcas)) upd.push(campo(k), admin.firestore.FieldValue.delete());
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

// Acciones de un aviso, desde el service worker (sin sesión): la firma prueba que el
// aviso lo mandó esta función. «hecha» marca la tarea o el elemento de la lista como
// hecho; «pos» lo vuelve a avisar en una hora.
exports.accion = onCall({ region: "us-central1", timeoutSeconds: 30 }, async (req) => {
  const { u, ref, a, firma } = req.data || {};
  const ok = (x) => typeof x === "string" && x.length > 0 && x.length < 200;
  if (![u, ref, a, firma].every(ok) || !/^[\w-]+$/.test(u) || !["hecha", "pos"].includes(a)) throw new HttpsError("invalid-argument", "Datos incompletos.");
  const db = admin.firestore();
  const esperada = firmar(await claveAcciones(db), u, ref);
  if (esperada.length !== firma.length || !crypto.timingSafeEqual(Buffer.from(esperada), Buffer.from(firma))) throw new HttpsError("permission-denied", "Firma no válida.");
  const col = db.collection(`data/users/${u}`);
  const av = (await col.doc("avisos").get()).data() || {};
  let tz = av.tz || "America/Mexico_City";
  try { local(new Date(), tz); } catch (e) { tz = "America/Mexico_City"; }
  const { k, hm } = local(new Date(), tz);
  if (a === "pos") {
    const Rec = require("./recordatorios");
    const t = Rec.deMins(Rec.mins(k, hm) + 60);
    await col.doc("avisos").update(FP("pos", ref), `${t.d}T${t.h}`);
    return { ok: true };
  }
  if (ref.startsWith("n:")) {
    const id = ref.slice(2), r = col.doc("notas");
    await db.runTransaction(async (tx) => {
      const d = (await tx.get(r)).data();
      const items = (d && d.items) || [];
      const n = items.find((x) => x.id === id);
      if (!n || n.done) return;
      Object.assign(n, { done: true, hecha: k, hh: hm });
      tx.update(r, { items });
    });
  } else if (ref.startsWith("p:")) {
    const [, dk, id] = ref.split(":");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dk || "")) throw new HttpsError("invalid-argument", "Fecha no válida.");
    const r = col.doc("mes-" + dk.slice(0, 7));
    await db.runTransaction(async (tx) => {
      const d = (await tx.get(r)).data();
      const p = d && d.dias && d.dias[dk] && (d.dias[dk].p || []).find((x) => x.id === id);
      if (!p || p.done) return;
      Object.assign(p, { done: true, hh: hm });
      tx.update(r, { dias: d.dias });
    });
  }
  return { ok: true };
});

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
