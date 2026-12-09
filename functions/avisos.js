// Lógica de los avisos, separada para poder probarla sin Firebase.
const DIAS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n) => String(n).padStart(2, "0");

// Fecha y hora local de la persona según su zona horaria.
function local(ahora, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short"
  }).formatToParts(ahora).map((x) => [x.type, x.value]));
  return { k: `${p.year}-${p.month}-${p.day}`, hora: +p.hour, dow: DIAS.indexOf(p.weekday) };
}
const sumar = (k, n) => { const d = new Date(k + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const mesDe = (k) => "mes-" + k.slice(0, 7);
const plural = (n, s, p) => n + " " + (n === 1 ? s : p);
const corto = (t) => (t.length > 40 ? t.slice(0, 39) + "…" : t);

async function armarAvisos(av, ahora, leer) {
  const aj = (await leer("ajustes")) || {};
  const apodo = String(aj.apodo || "").trim().slice(0, 14);
  let tz = av.tz || "America/Mexico_City";
  try { local(ahora, tz); } catch (e) { tz = "America/Mexico_City"; }
  const { k, hora, dow } = local(ahora, tz);
  const ult = av.ult || {};
  const mensajes = [], marcas = {};
  const meses = {};
  const mes = async (kk) => { const id = mesDe(kk); if (!(id in meses)) meses[id] = await leer(id); return meses[id]; };
  const dia = async (kk) => { const m = await mes(kk); return (m && m.dias && m.dias[kk]) || { p: [], a: [] }; };

  // 1. Resumen de la mañana: solo si hay algo que contar.
  if (av.manana !== false && hora === (Number.isInteger(av.hora) ? av.hora : 8) && ult.manana !== k) {
    const pend = ((await dia(k)).p || []).filter((p) => !p.done).length;
    const notas = ((await leer("notas")) || {}).items || [];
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
  return { mensajes, marcas };
}

module.exports = { armarAvisos, local };
