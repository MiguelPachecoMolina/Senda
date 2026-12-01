// Puente entre la interfaz de Senda y Firebase.
// La interfaz pide servicios con claude.use("db") / claude.use("user"), igual que en la
// versión original; aquí esos servicios se implementan con Firebase Auth y Firestore.
import { initializeApp } from "firebase/app";
import {
  getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, signOut
} from "firebase/auth";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, setDoc, onSnapshot
} from "firebase/firestore";
import { firebaseConfig } from "./config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
auth.languageCode = "es";
// Caché local en IndexedDB: la app abre y guarda sin internet y sincroniza al volver.
const fs = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});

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

async function use(nombre) {
  await usuarioListo;
  if (nombre === "db") return dbApi;
  if (nombre === "user") return userApi;
  return null; // "assets" (fotos) llega en la fase 3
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
if (salir) salir.onclick = async () => { await signOut(auth); };

onAuthStateChanged(auth, (u) => {
  document.documentElement.classList.remove("auth-pendiente");
  if (u) {
    const primera = !usuario;
    usuario = u;
    document.documentElement.classList.remove("sin-sesion");
    const c = $("ajCuenta");
    if (c) c.textContent = "Conectado como " + (u.email || u.displayName || "tu cuenta");
    if (primera) resolverUsuario(u);
  } else {
    // Al cerrar sesión recargamos para limpiar los datos de la persona anterior.
    if (usuario) { location.reload(); return; }
    document.documentElement.classList.add("sin-sesion");
    setTimeout(() => $("lgMail") && $("lgMail").focus(), 50);
  }
});

// ---- app instalable: service worker ----
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}
