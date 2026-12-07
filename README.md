# Fuerza + VO2max

PWA móvil offline para planificar y registrar entrenamiento de fuerza (DUP, GZCL, 5/3/1 BBB, Powerbuilding y los originales 5/3/1 BBB y GZCL J&T 2.0) y cardio (4×4, zona 2, test de Cooper).

Stack: Vite + React 18 + TypeScript, Zustand, Dexie (IndexedDB), zod, Recharts, Vitest, vite-plugin-pwa. Sin backend: los datos se guardan en el dispositivo y se respaldan en JSON.

## Uso

```bash
npm install
npm run dev     # http://localhost:5173
npm test        # tests del motor
npm run build   # build de producción en dist/
```

La especificación completa está en `Especificación de app de entrenamiento para Claude Code.md`.
