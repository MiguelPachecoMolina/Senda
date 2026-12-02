// Decide qué fotos borrar: solo de notas hechas hace más de `dias` días.
function fotosViejas(notas, dias, ahora) {
  const limite = new Date(ahora.getTime() - dias * 864e5).toISOString().slice(0, 10);
  const borrar = [];
  const items = ((notas && notas.items) || []).map((n) => {
    if (!n.done || !n.hecha || n.hecha > limite || !(n.f || []).length) return n;
    borrar.push(...n.f);
    return { ...n, f: [], fb: (n.fb || 0) + n.f.length };
  });
  return { items, borrar };
}
module.exports = { fotosViejas };
