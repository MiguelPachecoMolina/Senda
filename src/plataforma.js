// Puente entre la interfaz de Senda y Firebase.
// La interfaz pide servicios con claude.use("db") / claude.use("user"), igual que en la
// versión original; aquí esos servicios se implementan con Firebase Auth y Firestore.
import { initializeApp } from "firebase/app";
import {
  getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, signOut
} from "firebase/auth";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, setDoc, onSnapshot, deleteField,
  collection, addDoc, serverTimestamp
} from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { getMessaging, getToken, deleteToken, isSupported } from "firebase/messaging";
import { getStorage, ref as sref, uploadBytes, getDownloadURL, deleteObject } from "firebase/storage";
import { firebaseConfig, vapidKey } from "./config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
auth.languageCode = "es";
// Caché local en IndexedDB: la app abre y guarda sin internet y sincroniza al volver.
const fs = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});

const storage = getStorage(app);
const $ = (id) => document.getElementById(id);
let usuario = null;
let resolverUsuario;
const usuarioListo = new Promise((r) => (resolverUsuario = r));

// ---- servicio "db": misma forma que usa la interfaz ----
const errorCodigo = (e) => (e && e.code === "permission-denied" ? "revoked" : "unavailable");
const dbApi = Object.freeze({
  collection(ruta) {
    return {
      doc(id) {
        const ref = doc(fs, ruta + "/" + id);
        return {
          set: (datos) => setDoc(ref, datos),
          onSnapshot: (next, error) =>
            onSnapshot(
              ref,
              { includeMetadataChanges: true },
              (s) => next({ id: s.id, exists: s.exists(), data: () => s.data(), metadata: s.metadata }),
              (e) => error && error({ code: errorCodigo(e), message: e.message })
            )
        };
      }
    };
  }
});
const userApi = Object.freeze({ id: async () => (usuario ? usuario.uid : null) });

// ---- servicio "assets": fotos en Firebase Storage, en usuarios/{uid}/fotos/{id} ----
// La interfaz guarda solo el id en la nota; la dirección para mostrarla se pide aparte.
const urls = new Map();
const rutaFoto = (id) => sref(storage, "usuarios/" + usuario.uid + "/fotos/" + id);
const assetsApi = Object.freeze({
  async upload(blob, opciones) {
    const tipo = (opciones && opciones.type) || blob.type || "image/jpeg";
    const ext = tipo === "image/png" ? "png" : tipo === "image/webp" ? "webp" : "jpg";
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + "." + ext;
    try { await uploadBytes(rutaFoto(id), blob, { contentType: tipo }); }
    catch (e) {
      const code = e && e.code === "storage/quota-exceeded" ? "quota_or_state"
        : e && e.code === "storage/unauthorized" ? "not_granted" : "upstream_error";
      throw { code, message: e && e.message };
    }
    const url = await getDownloadURL(rutaFoto(id));
    urls.set(id, url);
    return { id, url, sizeBytes: blob.size, contentType: tipo };
  },
  // Borra una foto de Storage (al borrar la nota o quitar la foto al editar).
  async remove(id) {
    urls.delete(id);
    try { await deleteObject(rutaFoto(id)); }
    catch (e) { if (!e || e.code !== "storage/object-not-found") throw e; }
  },
  async url(id) {
    if (urls.has(id)) return urls.get(id);
    const p = getDownloadURL(rutaFoto(id));
    urls.set(id, p);
    try { const u = await p; urls.set(id, u); return u; }
    catch (e) { urls.delete(id); throw e; }
  }
});

async function use(nombre) {
  await usuarioListo;
  if (nombre === "db") return dbApi;
  if (nombre === "user") return userApi;
  if (nombre === "assets") return assetsApi;
  return null;
}
if (window.__sendaR) window.__sendaR({ use });

// ---- pantalla de inicio de sesión ----
const MENSAJES = {
  "auth/invalid-email": "Ese correo no parece válido.",
  "auth/invalid-credential": "Correo o contraseña incorrectos.",
  "auth/wrong-password": "Correo o contraseña incorrectos.",
  "auth/user-not-found": "No hay una cuenta con ese correo. Toca «Crear cuenta».",
  "auth/email-already-in-use": "Ya existe una cuenta con ese correo. Toca «Entrar».",
  "auth/weak-password": "La contraseña debe tener al menos 6 caracteres.",
  "auth/too-many-requests": "Demasiados intentos. Espera un momento y vuelve a probar.",
  "auth/network-request-failed": "Sin conexión. Revisa tu internet.",
  "auth/popup-closed-by-user": "Se cerró la ventana de Google antes de terminar."
};
const mostrarError = (e) => {
  const el = $("lgErr");
  if (el) el.textContent = (e && MENSAJES[e.code]) || "Algo salió mal. Intenta de nuevo.";
};
let modoCrear = false;
function pintarModo() {
  $("lgEntrar").textContent = modoCrear ? "Crear cuenta" : "Entrar";
  $("lgCambiar").textContent = modoCrear ? "Ya tengo cuenta" : "Crear cuenta nueva";
  $("lgPass").autocomplete = modoCrear ? "new-password" : "current-password";
  $("lgErr").textContent = "";
}
function conectarLogin() {
  $("lgGoogle").onclick = async () => {
    $("lgErr").textContent = "";
    const prov = new GoogleAuthProvider();
    prov.setCustomParameters({ prompt: "select_account" });
    try { await signInWithPopup(auth, prov); }
    catch (e) {
      if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") {
        try { await signInWithRedirect(auth, prov); } catch (e2) { mostrarError(e2); }
      } else mostrarError(e);
    }
  };
  $("lgForm").onsubmit = async (ev) => {
    ev.preventDefault();
    const correo = $("lgMail").value.trim(), pass = $("lgPass").value;
    $("lgEntrar").disabled = true;
    try {
      if (modoCrear) await createUserWithEmailAndPassword(auth, correo, pass);
      else await signInWithEmailAndPassword(auth, correo, pass);
    } catch (e) { mostrarError(e); }
    $("lgEntrar").disabled = false;
  };
  $("lgCambiar").onclick = () => { modoCrear = !modoCrear; pintarModo(); };
  $("lgOlvido").onclick = async () => {
    const correo = $("lgMail").value.trim();
    if (!correo) { $("lgErr").textContent = "Escribe tu correo arriba y vuelve a tocar aquí."; $("lgMail").focus(); return; }
    try { await sendPasswordResetEmail(auth, correo); $("lgErr").textContent = "Te mandamos un correo para cambiar tu contraseña."; }
    catch (e) { mostrarError(e); }
  };
  pintarModo();
}
conectarLogin();

// ---- cuenta en Ajustes ----
const salir = $("ajSalir");
// Al cerrar sesión, este dispositivo deja de recibir los avisos de esa cuenta.
if (salir) salir.onclick = async () => {
  try {
    if (miToken && usuario) {
      await setDoc(refAvisos(), { tokens: { [miToken]: deleteField() } }, { merge: true });
      try { await deleteToken(getMessaging(app)); } catch (e) {}
      localStorage.removeItem("senda-fcm");
    }
  } catch (e) {}
  await signOut(auth);
};

onAuthStateChanged(auth, (u) => {
  document.documentElement.classList.remove("auth-pendiente");
  if (u) {
    const primera = !usuario;
    usuario = u;
    document.documentElement.classList.remove("sin-sesion");
    const nom = u.displayName || (u.email ? u.email.split("@")[0] : "Tu cuenta");
    if ($("ajNom")) { $("ajNom").dataset.def = nom; $("ajNom").textContent = nom; }
    if ($("ajCuenta")) $("ajCuenta").textContent = u.email || "Tu cuenta de Senda";
    if ($("ajAv")) $("ajAv").textContent = (nom.trim()[0] || "S").toUpperCase();
    if (window.__pintarCuenta) window.__pintarCuenta();
    if (primera) { resolverUsuario(u); iniciarAvisos(); }
  } else {
    // Al cerrar sesión recargamos para limpiar los datos de la persona anterior.
    if (usuario) { location.reload(); return; }
    document.documentElement.classList.add("sin-sesion");
    setTimeout(() => $("lgMail") && $("lgMail").focus(), 50);
  }
});

// ---- avisos (notificaciones) ----
// Las preferencias son de la cuenta (data/users/{uid}/avisos); cada dispositivo
// que activa avisos agrega su token en "tokens". Una función programada los manda.
const PREF0 = { manana: true, hora: 8, domingo: true, racha: false, tareas: true };
let prefs = {}, miToken = localStorage.getItem("senda-fcm") || "";
const iOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const instalada = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const refAvisos = () => doc(fs, "data/users/" + usuario.uid + "/avisos");
const zona = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { return ""; } };
const pv = (k) => (prefs[k] === undefined ? PREF0[k] : prefs[k]);

async function soporta() {
  if (!vapidKey) return "pronto";
  if (iOS && !instalada) return "ios";
  if (!("Notification" in window) || !("serviceWorker" in navigator)) return "no";
  try { return (await isSupported()) ? "si" : "no"; } catch (e) { return "no"; }
}
const activoAqui = () => Notification.permission === "granted" && miToken && prefs.tokens && prefs.tokens[miToken];

function pintarAvisos(sop) {
  const est = $("avEstado"), btn = $("avActivar"), box = $("avPrefs");
  if (!est) return;
  const msg = {
    pronto: "Los avisos estarán disponibles muy pronto.",
    ios: "En iPhone, primero instala Senda: en Safari toca Compartir → «Agregar a inicio», y ábrela desde el ícono.",
    no: "Este navegador no permite avisos."
  };
  const res = $("avResumen");
  if (sop !== "si") { est.textContent = msg[sop]; btn.hidden = true; box.hidden = true; if (res) res.textContent = sop === "ios" ? "Instala la app" : "No disponible"; return; }
  const on = activoAqui();
  if (res) res.textContent = on ? "Activados" : "Apagados";
  if (Notification.permission === "denied") est.textContent = "Bloqueaste los avisos para Senda. Actívalos en los ajustes del navegador o del celular.";
  else est.textContent = on ? "Activados en este dispositivo." : "Solo cuando haya algo que valga la pena, y los recordatorios que tú pidas.";
  btn.hidden = Notification.permission === "denied";
  btn.textContent = on ? "Desactivar en este dispositivo" : "Activar avisos";
  btn.className = on ? "ghost" : "btn";
  box.hidden = !on;
  $("avManana").checked = pv("manana"); $("avHora").value = String(pv("hora"));
  $("avDomingo").checked = pv("domingo"); $("avRacha").checked = pv("racha"); $("avTareas").checked = pv("tareas");
}

async function iniciarAvisos() {
  const sop = await soporta();
  pintarAvisos(sop);
  if (sop !== "si") return;
  const messaging = getMessaging(app);
  const guardar = (datos) => setDoc(refAvisos(), datos, { merge: true });
  onSnapshot(refAvisos(), (s) => { prefs = s.data() || {}; pintarAvisos(sop); }, () => {});

  async function pedirToken() {
    const reg = await navigator.serviceWorker.ready;
    const t = await getToken(messaging, { vapidKey, serviceWorkerRegistration: reg });
    if (t && t !== miToken) {
      const viejo = miToken;
      miToken = t; localStorage.setItem("senda-fcm", t);
      const d = { tz: zona(), tokens: { [t]: Date.now() } };
      if (viejo) d.tokens[viejo] = deleteField();
      await guardar(d);
    }
    return t;
  }
  // Si ya diste permiso, refrescamos el token por si cambió.
  if (Notification.permission === "granted" && miToken) pedirToken().catch(() => {});

  $("avActivar").onclick = async () => {
    const btn = $("avActivar"); btn.disabled = true;
    try {
      if (activoAqui()) {
        const t = miToken; miToken = ""; localStorage.removeItem("senda-fcm");
        try { await deleteToken(messaging); } catch (e) {}
        await guardar({ tokens: { [t]: deleteField() } });
      } else {
        const p = await Notification.requestPermission();
        if (p === "granted") {
          const t = await pedirToken();
          const d = { tz: zona(), tokens: { [t]: Date.now() } };
          for (const k of Object.keys(PREF0)) if (prefs[k] === undefined) d[k] = PREF0[k];
          await guardar(d);
        }
      }
    } catch (e) { $("avEstado").textContent = "No se pudieron activar los avisos. Intenta de nuevo."; }
    btn.disabled = false; pintarAvisos(sop);
  };
  $("avManana").onchange = (e) => guardar({ manana: e.target.checked });
  $("avHora").onchange = (e) => guardar({ hora: +e.target.value, tz: zona() });
  $("avDomingo").onchange = (e) => guardar({ domingo: e.target.checked });
  $("avRacha").onchange = (e) => guardar({ racha: e.target.checked });
  $("avTareas").onchange = (e) => guardar({ tareas: e.target.checked, tz: zona() });
  $("avProbar").onclick = async () => {
    const reg = await navigator.serviceWorker.ready;
    reg.showNotification("Así se verán tus avisos", { body: "Tu lista de hoy tiene 2 cosas. Mañana vence «Deber de cálculo».", icon: "icons/icon-192.png", badge: "icons/badge-96.png", tag: "prueba" });
  };
}

// ---- comentarios y borrar cuenta ----
const fCom = $("fCom");
if (fCom) fCom.onsubmit = async (ev) => {
  ev.preventDefault();
  const tx = $("comTx").value.trim();
  if (!tx) { $("comTx").focus(); return; }
  $("comBtn").disabled = true; $("comEstado").textContent = "Enviando…";
  try {
    await addDoc(collection(fs, "comentarios"), {
      uid: usuario.uid, correo: usuario.email || "", texto: tx.slice(0, 1000),
      fecha: serverTimestamp(), dispositivo: navigator.userAgent.slice(0, 160)
    });
    $("comTx").value = ""; $("comEstado").textContent = "¡Gracias! Ya llegó tu comentario.";
  } catch (e) { $("comEstado").textContent = "No se pudo enviar. Revisa tu internet e intenta de nuevo."; }
  $("comBtn").disabled = false;
};
const brTx = $("brTx");
if (brTx) brTx.oninput = () => { $("brBtn").disabled = brTx.value.trim().toUpperCase() !== "BORRAR"; };
const fBorrar = $("fBorrar");
if (fBorrar) fBorrar.onsubmit = async (ev) => {
  ev.preventDefault();
  if (brTx.value.trim().toUpperCase() !== "BORRAR") return;
  $("brBtn").disabled = true; $("brEstado").textContent = "Borrando tu cuenta…";
  try {
    try { await deleteToken(getMessaging(app)); } catch (e) {}
    await httpsCallable(getFunctions(app, "us-central1"), "borrarCuenta")();
    ["senda-fcm", "senda-intro"].forEach((k) => localStorage.removeItem(k));
    $("brEstado").textContent = "Listo. Tu cuenta y tus datos se borraron.";
    setTimeout(() => signOut(auth).catch(() => location.reload()), 1200);
  } catch (e) {
    $("brEstado").textContent = "No se pudo borrar. Revisa tu internet e intenta de nuevo.";
    $("brBtn").disabled = false;
  }
};

// ---- app instalable: service worker ----
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}
