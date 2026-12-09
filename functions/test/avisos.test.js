// Pruebas de los avisos: node --test (desde la carpeta functions).
const test = require("node:test");
const assert = require("node:assert");
const { armarAvisos, local, hora12 } = require("../avisos");
const Rec = require("../recordatorios");

// Base de datos falsa: un objeto con los documentos de una persona.
const leerDe = (docs) => async (id) => docs[id] || null;
const MX = "America/Mexico_City";
const utc = (s) => new Date(s);

test("local: fecha, hora y minutos en la zona de la persona", () => {
  const l = local(utc("2026-12-10T02:05:00Z"), MX);
  assert.deepStrictEqual([l.k, l.hm, l.dow], ["2026-12-09", "20:05", 3]);
  const m = local(utc("2026-12-10T02:05:00Z"), "Europe/Madrid");
  assert.deepStrictEqual([m.k, m.hm], ["2026-12-10", "03:05"]);
});

test("un día antes, 8 PM: sale a su hora y una sola vez", async () => {
  const docs = { notas: { items: [{ id: "t1", sub: "Reporte semanal", ent: "2026-12-10", rec: [{ k: "d1" }, { k: "d0" }], done: false }] } };
  const av = { tz: MX, manana: false };
  // 19:45: todavía no.
  let r = await armarAvisos(av, utc("2026-12-10T01:45:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 0);
  // 20:00: sale.
  r = await armarAvisos(av, utc("2026-12-10T02:00:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 1);
  assert.strictEqual(r.mensajes[0].title, "Reporte semanal");
  assert.strictEqual(r.mensajes[0].body, "Vence mañana, jueves 10.");
  assert.strictEqual(r.mensajes[0].ref, "n:t1");
  const marca = Object.keys(r.marcas).find((k) => k.startsWith("env."));
  assert.ok(marca);
  // 20:15, con la marca guardada: no se repite.
  const av2 = { ...av, env: { [marca.slice(4)]: "2026-12-09" } };
  r = await armarAvisos(av2, utc("2026-12-10T02:15:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 0);
  // Jueves 8 AM: «Ese día».
  r = await armarAvisos(av2, utc("2026-12-10T14:00:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 1);
  assert.strictEqual(r.mensajes[0].body, "Vence hoy.");
});

test("una tarea hecha no avisa", async () => {
  const docs = { notas: { items: [{ id: "t1", sub: "X", ent: "2026-12-10", rec: [{ k: "d1" }], done: true }] } };
  const r = await armarAvisos({ tz: MX, manana: false }, utc("2026-12-10T02:00:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 0);
});

test("respeta otra zona horaria (Madrid)", async () => {
  const docs = { notas: { items: [{ id: "t1", sub: "X", ent: "2026-12-10", rec: [{ k: "d0" }], done: false }] } };
  // 8:00 en Madrid = 7:00 UTC.
  const r = await armarAvisos({ tz: "Europe/Madrid", manana: false }, utc("2026-12-10T07:00:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 1);
  const r2 = await armarAvisos({ tz: MX, manana: false }, utc("2026-12-10T07:00:00Z"), leerDe(docs));
  assert.strictEqual(r2.mensajes.length, 0);
});

test("cada día: cerca de medianoche no se pierde ni se repite", async () => {
  const docs = { notas: { items: [{ id: "t1", sub: "Llamar al contador", ent: "", rec: [{ k: "diario", h: "23:50", desde: "2026-12-08" }], done: false }] } };
  const av = { tz: MX, manana: false };
  // La corrida de las 23:45 no lo alcanza; la de las 00:00 sí (aviso del día anterior).
  let r = await armarAvisos(av, utc("2026-12-09T05:45:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 0);
  r = await armarAvisos(av, utc("2026-12-09T06:00:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 1);
  assert.strictEqual(r.mensajes[0].body, "Te lo recuerdo cada día hasta que lo hagas.");
  assert.strictEqual(r.mensajes[0].diario, "1");
  const env = Object.fromEntries(Object.entries(r.marcas).filter(([k]) => k.startsWith("env.")).map(([k, v]) => [k.slice(4), v]));
  r = await armarAvisos({ ...av, env }, utc("2026-12-09T06:15:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 0);
});

test("cada día: no empieza antes de «desde»", async () => {
  const docs = { notas: { items: [{ id: "t1", sub: "X", rec: [{ k: "diario", h: "09:00", desde: "2026-12-10" }], done: false }] } };
  const r = await armarAvisos({ tz: MX, manana: false }, utc("2026-12-09T15:00:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 0);
  const r2 = await armarAvisos({ tz: MX, manana: false }, utc("2026-12-10T15:00:00Z"), leerDe(docs));
  assert.strictEqual(r2.mensajes.length, 1);
});

test("un aviso que se pasó hace más de 90 minutos ya no sale", async () => {
  const docs = { notas: { items: [{ id: "t1", sub: "X", rec: [{ k: "hoy", d: "2026-12-09", h: "08:00" }], done: false }] } };
  const r = await armarAvisos({ tz: MX, manana: false }, utc("2026-12-09T16:00:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 0);
});

test("domingo: plan de la semana y recordatorio en la misma corrida", async () => {
  // Domingo 13 de diciembre de 2026, 6 PM en México = lunes 00:00 UTC.
  const docs = { semanas: { w: {} }, notas: { items: [{ id: "t1", sub: "Lavar ropa", rec: [{ k: "otra", d: "2026-12-13", h: "18:00" }], done: false }] } };
  const r = await armarAvisos({ tz: MX, manana: false }, utc("2026-12-14T00:00:00Z"), leerDe(docs));
  assert.deepStrictEqual(r.mensajes.map((m) => m.tag).sort(), ["domingo", "rec-t1"]);
  // 6:15 PM, con la marca del domingo: solo vuelve a evaluar, no repite.
  const r2 = await armarAvisos({ tz: MX, manana: false, ult: { domingo: "2026-12-13" }, env: { "n:t1|otra|2026-12-13T18:00": "2026-12-13" } }, utc("2026-12-14T00:15:00Z"), leerDe(docs));
  assert.strictEqual(r2.mensajes.length, 0);
});

test("Lista de hoy: recordatorio a una hora", async () => {
  const docs = { "mes-2026-12": { dias: { "2026-12-09": { p: [{ id: "p1", t: "Comprar proteína", r: "18:00", done: false }, { id: "p2", t: "Hecho", r: "18:00", done: true }], a: [] } } } };
  const r = await armarAvisos({ tz: MX, manana: false }, utc("2026-12-10T00:00:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 1);
  assert.strictEqual(r.mensajes[0].ref, "p:2026-12-09:p1");
});

test("«En 1 hora»: el aviso pospuesto sale y se borra", async () => {
  const docs = { notas: { items: [{ id: "t1", sub: "X", done: false }] } };
  const av = { tz: MX, manana: false, pos: { "n:t1": "2026-12-09T10:30" } };
  let r = await armarAvisos(av, utc("2026-12-09T16:15:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 0);
  r = await armarAvisos(av, utc("2026-12-09T16:30:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 1);
  assert.ok(r.borrar.includes("pos.n:t1"));
});

test("se olvidan las marcas de hace más de 3 días", async () => {
  const r = await armarAvisos({ tz: MX, manana: false, env: { viejo: "2026-12-01", nuevo: "2026-12-08" } }, utc("2026-12-09T16:00:00Z"), leerDe({}));
  assert.ok(r.borrar.includes("env.viejo"));
  assert.ok(!r.borrar.includes("env.nuevo"));
});

test("sin «Recordatorios de tareas» no manda recordatorios", async () => {
  const docs = { notas: { items: [{ id: "t1", sub: "X", ent: "2026-12-10", rec: [{ k: "d1" }], done: false }] } };
  const r = await armarAvisos({ tz: MX, manana: false, tareas: false }, utc("2026-12-10T02:00:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 0);
});

test("resumen de la mañana habla de tareas", async () => {
  const docs = { notas: { items: [{ id: "t1", sub: "Reporte", ent: "2026-12-09", done: false }] }, "mes-2026-12": { dias: {} } };
  const r = await armarAvisos({ tz: MX }, utc("2026-12-09T14:00:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes[0].body, "Hoy vence «Reporte».");
  assert.strictEqual(r.mensajes[0].url, "./#tareas");
});

test("Rec.proximos: ordena y el diario sale una vez", () => {
  const rec = [{ k: "d0" }, { k: "d1" }, { k: "diario", h: "09:00" }];
  const p = Rec.proximos(rec, "2026-12-12", "2026-12-09", "10:00");
  assert.deepStrictEqual(p.map((x) => x.k + " " + x.d + " " + x.h), ["diario 2026-12-10 09:00", "d1 2026-12-11 20:00", "d0 2026-12-12 08:00"]);
  assert.strictEqual(hora12("20:00"), "8 PM");
  assert.strictEqual(hora12("07:30"), "7:30 AM");
  assert.strictEqual(hora12("00:00"), "12 AM");
});

test("datos raros no rompen nada", async () => {
  const docs = { notas: { items: [null, { id: "t1" }, { id: "t2", rec: "x" }, { id: "t3", rec: [null, { k: 3 }, { k: "otra" }] }] } };
  const r = await armarAvisos({ tz: "Zona/Inventada", manana: false }, utc("2026-12-10T02:00:00Z"), leerDe(docs));
  assert.strictEqual(r.mensajes.length, 0);
});

test("3 mañanas antes: tres avisos a las 8 AM, sin repetir el día con «un día antes»", () => {
  const solo = Rec.fijas([{ k: "m3" }], "2026-12-12").map((o) => o.d + " " + o.h);
  assert.deepStrictEqual(solo, ["2026-12-09 08:00", "2026-12-10 08:00", "2026-12-11 08:00"]);
  const con = Rec.fijas([{ k: "m3" }, { k: "d1" }], "2026-12-12").map((o) => o.k + " " + o.d + " " + o.h);
  assert.deepStrictEqual(con, ["m3 2026-12-09 08:00", "m3 2026-12-10 08:00", "d1 2026-12-11 20:00"]);
  // Los que ya pasaron no cuentan: el 10 a las 9 AM solo falta uno.
  assert.strictEqual(Rec.proximos([{ k: "m3" }], "2026-12-12", "2026-12-10", "09:00").length, 1);
});

test("3 mañanas antes: cada mañana sale una vez", async () => {
  const docs = { notas: { items: [{ id: "t1", sub: "Examen", ent: "2026-12-12", rec: [{ k: "m3" }], done: false }] } };
  const av = { tz: MX, manana: false };
  let env = {};
  const salen = [];
  for (const t of ["2026-12-09T14:00:00Z", "2026-12-09T14:15:00Z", "2026-12-10T14:00:00Z", "2026-12-11T14:00:00Z", "2026-12-12T14:00:00Z"]) {
    const r = await armarAvisos({ ...av, env }, utc(t), leerDe(docs));
    salen.push(r.mensajes.length);
    for (const [k, v] of Object.entries(r.marcas)) if (k.startsWith("env.")) env[k.slice(4)] = v;
  }
  assert.deepStrictEqual(salen, [1, 0, 1, 1, 0]);
});
