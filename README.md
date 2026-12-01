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

## Avisos (fase 4)

- La app guarda en `data/users/{uid}/avisos` las preferencias y los tokens de cada dispositivo.
- `functions/` tiene la función `avisos`, que corre cada hora y manda como máximo: el resumen de la mañana (si hay algo), el recordatorio del domingo a las 6 PM y, si la persona lo activa, el de la racha a las 8 PM.
- `.github/workflows/funciones.yml` la publica en Firebase al cambiar `functions/`. Necesita el secreto `FIREBASE_SERVICE_ACCOUNT`.
- `src/config.js` necesita `vapidKey` (Cloud Messaging → Certificados push web) y luego `npm run build`.
