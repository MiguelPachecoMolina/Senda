# Senda

Tus metas, hábitos, pendientes y plan semanal en un solo lugar. App web instalable (PWA) con Firebase.

## Cómo está hecha

| Pieza | Qué hace |
| --- | --- |
| `index.html` | Toda la interfaz: pantallas, temas, gráficas y lógica. |
| `src/plataforma.js` | Puente con Firebase: inicio de sesión (Auth) y datos (Firestore). |
| `src/config.js` | Coordenadas del proyecto de Firebase. No son secretas. |
| `js/plataforma.js` | El puente ya empaquetado (lo genera `npm run build`). |
| `sw.js` + `manifest.webmanifest` + `icons/` | Lo que la hace instalable y le permite abrir sin internet. |
| `firestore.rules` / `storage.rules` | Reglas de seguridad: cada persona solo ve lo suyo. |

Los datos de cada persona viven en Firestore en `data/users/{uid}/…`.

## Desarrollo

```bash
npm install
npm run build   # vuelve a generar js/plataforma.js tras cambiar src/
npx serve .     # o cualquier servidor estático
```

Se publica con GitHub Pages desde la raíz del repositorio.

Hecho por Mike Pacheco y Claude.
