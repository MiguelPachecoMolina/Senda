// Recordatorios de tareas: la misma lógica corre en la app (window.Rec) y en el servidor
// (functions/recordatorios.js es una copia exacta; la acción de GitHub revisa que no cambien por separado).
// Todo se calcula con fechas y horas locales de la persona: "AAAA-MM-DD" y "HH:MM".
(function (raiz) {
  // Recordatorios relativos a la fecha límite: días antes y hora.
  const REL = { m3: [-3, "08:00"], d1: [-1, "20:00"], d0: [0, "08:00"] };
  const sumar = (k, n) => { const d = new Date(k + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  // Minutos desde 1970 de un día y hora locales (sirve para comparar y restar).
  const mins = (d, h) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), +h.slice(0, 2), +h.slice(3, 5)) / 6e4;
  const deMins = (m) => { const x = new Date(m * 6e4).toISOString(); return { d: x.slice(0, 10), h: x.slice(11, 16) }; };
  const valido = (r) => r && typeof r.k === "string";
  // Avisos de una sola vez: los relativos (si hay fecha límite) y los de día y hora fijos.
  function fijas(rec, ent) {
    const out = [];
    (Array.isArray(rec) ? rec : []).filter(valido).forEach((r) => {
      if (REL[r.k]) { if (ent) out.push({ k: r.k, d: sumar(ent, REL[r.k][0]), h: REL[r.k][1] }); }
      else if (r.k !== "diario" && r.d && r.h) out.push({ k: r.k, d: r.d, h: r.h });
    });
    return out;
  }
  const diario = (rec) => (Array.isArray(rec) ? rec : []).find((r) => valido(r) && r.k === "diario" && r.h) || null;
  // Los que tocan ahora: su momento ya llegó y pasó hace menos de «ventana» minutos.
  function pendientes(rec, ent, d, h, ventana) {
    const t = mins(d, h), toca = (o) => { const m = mins(o.d, o.h); return m <= t && m > t - ventana; };
    const out = fijas(rec, ent).filter(toca);
    const di = diario(rec);
    if (di && (!di.desde || di.desde <= d)) {
      // Cerca de medianoche, el aviso diario de ayer también puede tocar.
      for (const dd of [d, sumar(d, -1)]) { const o = { k: "diario", d: dd, h: di.h }; if ((!di.desde || di.desde <= dd) && toca(o)) out.push(o); }
    }
    return out;
  }
  // Los que faltan, del más cercano al más lejano. El diario aparece una vez, en su próximo día.
  function proximos(rec, ent, d, h) {
    const t = mins(d, h), out = fijas(rec, ent).filter((o) => mins(o.d, o.h) > t);
    const di = diario(rec);
    if (di) { let dd = di.desde && di.desde > d ? di.desde : d; if (mins(dd, di.h) <= t) dd = sumar(dd, 1); out.push({ k: "diario", d: dd, h: di.h }); }
    return out.sort((a, b) => mins(a.d, a.h) - mins(b.d, b.h));
  }
  // Clave única de un aviso, para no mandarlo dos veces.
  const clave = (ref, o) => `${ref}|${o.k}|${o.d}T${o.h}`;
  const api = { REL, sumar, mins, deMins, fijas, diario, pendientes, proximos, clave };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else raiz.Rec = api;
})(this);
