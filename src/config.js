// Coordenadas del proyecto de Firebase. No son secretas: viajan dentro de la app.
// Lo que protege los datos son las reglas de seguridad (firestore.rules, storage.rules).
export const firebaseConfig = {
  apiKey: "AIzaSyAppAxvy6w9eilRqLJ073LpZrUxOB322fU",
  authDomain: "senda-d46c5.firebaseapp.com",
  projectId: "senda-d46c5",
  storageBucket: "senda-d46c5.firebasestorage.app",
  messagingSenderId: "865967226782",
  appId: "1:865967226782:web:82b23b1a6f7f1afd7b208f"
};

// Clave pública para notificaciones web (Firebase → Configuración → Cloud Messaging →
// Certificados push web). Es pública, como la de arriba. Vacía = avisos desactivados.
export const vapidKey = "BLuu8m7a-L28Epn9ZUSYPrLFFm6IpqG9_RZMTwfAXcNdzBVd2I4TSM_VDHiSNDTd7pB88g9JM0bL1LZfafmENDc";
