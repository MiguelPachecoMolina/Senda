// Lógica de los avisos, separada para poder probarla sin Firebase.
const Rec = require("./recordatorios");
const DIAS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n) => String(n).padStart(2, "0");

// Fecha y hora local de la persona según su zona horaria.
function local(ahora, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short"
  }).formatToParts(ahora).map((x) => [x.type, x.value]));
  return { k: `${p.year}-${p.month}-${p.day}`, hora: +p.hour, min: +p.minute, hm: `${p.hour}:${p.minute}`, dow: DIAS.indexOf(p.weekday) };
}
const sumar = (k, n) => { const d = new Date(k + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const mesDe = (k) => "mes-" + k.slice(0, 7);
const plural = (n, s, p) => n + " " + (n === 1 ? s : p);
const lista = (x) => (Array.isArray(x) ? x.filter((n) => n && typeof n === "object") : []);
const corto = (t) => (t.length > 40 ? t.slice(0, 39) + "…" : t);

const DIAL = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const diaSem = (k) => DIAL[new Date(k + "T12:00:00Z").getUTCDay()];
const hora12 = (h) => { const [a, b] = h.split(":").map(Number); const x = a % 12 || 12; return x + (b ? ":" + pad(b) : "") + (a < 12 ? " AM" : " PM"); };
const VENTANA = 90; // minutos: si una corrida se atrasa, el aviso sale en la siguiente.
const titulo = (n) => corto(n.sub || (n.t || "").split("\n")[0] || "Tarea");
function cuerpo(n, o, k) {
  if (o.k === "diario") return "Te lo recuerdo cada día hasta que lo hagas.";
  if (!n.ent) return "Tu recordatorio de las " + hora12(o.h) + ".";
  const dif = Math.round((Rec.mins(n.ent, "00:00") - Rec.mins(k, "00:00")) / 1440);
  if (dif < 0) return `Venció el ${diaSem(n.ent)} ${+n.ent.slice(8)}.`;
  if (dif === 0) return "Vence hoy.";
  if (dif === 1) return `Vence mañana, ${diaSem(n.ent)} ${+n.ent.slice(8)}.`;
  return `Vence en ${dif} días, el ${diaSem(n.ent)} ${+n.ent.slice(8)}.`;
}

async function armarAvisos(av, ahora, leer) {
  const aj = (await leer("ajustes")) || {};
  const apodo = String(aj.apodo || "").trim().slice(0, 14);
  let tz = av.tz || "America/Mexico_City";
  try { local(ahora, tz); } catch (e) { tz = "America/Mexico_City"; }
  const { k, hora, dow, hm } = local(ahora, tz);
  const ult = av.ult || {};
  const mensajes = [], marcas = {};
  const meses = {};
  const mes = async (kk) => { const id = mesDe(kk); if (!(id in meses)) meses[id] = await leer(id); return meses[id]; };
  const dia = async (kk) => { const m = await mes(kk); return (m && m.dias && m.dias[kk]) || { p: [], a: [] }; };

  // 1. Resumen de la mañana: solo si hay algo que contar.
  if (av.manana !== false && hora === (Number.isInteger(av.hora) ? av.hora : 8) && ult.manana !== k) {
    const pend = lista((await dia(k)).p).filter((p) => !p.done).length;
    const notas = lista(((await leer("notas")) || {}).items);
    const abiertas = notas.filter((n) => !n.done && n.ent);
    const nombre = (n) => corto(n.sub || (n.t || "").split("\n")[0] || "Tarea");
    const venc = abiertas.filter((n) => n.ent < k), hoyE = abiertas.filter((n) => n.ent === k), manE = abiertas.filter((n) => n.ent === sumar(k, 1));
    const partes = [];
    if (pend) partes.push("Tu lista de hoy tiene " + plural(pend, "cosa", "cosas") + ".");
    if (hoyE.length) partes.push(hoyE.length === 1 ? `Hoy vence «${nombre(hoyE[0])}».` : `Hoy vencen ${hoyE.length} tareas.`);
    if (manE.length) partes.push(manE.length === 1 ? `Mañana vence «${nombre(manE[0])}».` : `Mañana vencen ${manE.length} tareas.`);
    if (venc.length) partes.push(plural(venc.length, "tarea vencida", "tareas vencidas") + ".");
    if (partes.length) {
      mensajes.push({ title: apodo ? `Buenos días, ${apodo}` : "Buenos días", body: partes.join(" "), url: venc.length || hoyE.length ? "./#tareas" : "./#hoy", tag: "manana", badge: String(pend) });
      marcas["ult.manana"] = k;
    }
  }

  // 2. Domingo 6 PM: planear la semana si aún no hay objetivos para el lunes.
  if (av.domingo !== false && dow === 0 && hora === 18 && ult.domingo !== k) {
    const sem = (await leer("semanas")) || {};
    const lunes = sumar(k, 1);
    if (!sem.w || sem.w[lunes] === undefined) {
      mensajes.push({ title: apodo ? `${apodo}, planea tu semana` : "Planea tu semana", body: "Ponte 2 o 3 objetivos para arrancar el lunes con claridad.", url: "./#plan", tag: "domingo", badge: "" });
      marcas["ult.domingo"] = k;
    }
  }

  // 3. Racha (opcional): 8 PM, si llevas 3 días o más y hoy no has registrado nada.
  if (av.racha === true && hora === 20 && ult.racha !== k) {
    const tiene = async (kk) => (((await dia(kk)).a) || []).length > 0;
    if (!(await tiene(k))) {
      let n = 0, kk = sumar(k, -1);
      while (n < 60 && (await tiene(kk))) { n++; kk = sumar(kk, -1); }
      if (n >= 3) {
        mensajes.push({ title: `Cuida tu racha de ${n} días${apodo ? ", " + apodo : ""}`, body: "Registra cualquier actividad hoy para no perderla.", url: "./#hoy", tag: "racha", badge: "" });
        marcas["ult.racha"] = k;
      }
    }
  }
  // 4. Recordatorios de tareas y de la Lista de hoy (cada 15 minutos).
  if (av.tareas !== false) {
    const env = av.env || {}, pos = av.pos || {}, borrar = [];
    const yaSalio = (c) => env[c] || marcas["env." + c];
    const mandar = (c, m) => { if (yaSalio(c)) return; mensajes.push(m); marcas["env." + c] = k; };
    const notas = lista(((await leer("notas")) || {}).items);
    const porId = new Map(notas.map((n) => [n.id, n]));
    const deTarea = (n, o, c) => ({ title: titulo(n), body: cuerpo(n, o, k), url: "./#tareas", tag: "rec-" + n.id, badge: "", ref: "n:" + n.id, diario: o.k === "diario" ? "1" : "", clave: c });
    for (const n of notas) {
      if (!n || n.done || !n.id) continue;
      for (const o of Rec.pendientes(n.rec, n.ent, k, hm, VENTANA)) { const c = Rec.clave("n:" + n.id, o); mandar(c, deTarea(n, o, c)); }
    }
    // Lista de hoy (y la de ayer, por si el aviso era cerca de medianoche).
    for (const dk of [k, sumar(k, -1)]) {
      for (const p of lista((await dia(dk)).p)) {
        if (!p || p.done || !p.r || !p.id) continue;
        const o = { k: "lista", d: dk, h: p.r }, m = Rec.mins(dk, p.r), t = Rec.mins(k, hm);
        if (m > t || m <= t - VENTANA) continue;
        const c = Rec.clave(`p:${dk}:${p.id}`, o);
        mandar(c, { title: corto(p.t || "Tu lista"), body: "De tu lista de hoy.", url: "./#hoy", tag: "rec-" + p.id, badge: "", ref: `p:${dk}:${p.id}`, diario: "", clave: c });
      }
    }
    // Pospuestos con «En 1 hora».
    for (const [ref, cuando] of Object.entries(pos)) {
      const [d, h] = String(cuando).split("T");
      if (!d || !h) { borrar.push("pos." + ref); continue; }
      if (Rec.mins(d, h) > Rec.mins(k, hm)) continue;
      borrar.push("pos." + ref);
      if (Rec.mins(d, h) <= Rec.mins(k, hm) - VENTANA * 4) continue;
      const c = `${ref}|pos|${cuando}`;
      if (ref.startsWith("n:")) { const n = porId.get(ref.slice(2)); if (n && !n.done) mandar(c, deTarea(n, { k: "pos", d, h }, c)); }
      else if (ref.startsWith("p:")) {
        const [, dk, id] = ref.split(":"); const p = lista((await dia(dk)).p).find((x) => x.id === id);
        if (p && !p.done) mandar(c, { title: corto(p.t || "Tu lista"), body: "De tu lista de hoy.", url: "./#hoy", tag: "rec-" + p.id, badge: "", ref, diario: "", clave: c });
      }
    }
    // Se olvidan los avisos mandados hace más de 3 días.
    const lim = sumar(k, -3);
    for (const [c, d] of Object.entries(env)) if (String(d) < lim) borrar.push("env." + c);
    return { mensajes, marcas, borrar };
  }
  return { mensajes, marcas, borrar: [] };
}

module.exports = { armarAvisos, local, hora12 };
