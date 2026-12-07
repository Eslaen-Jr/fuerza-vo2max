# Especificación de app de entrenamiento para Claude Code

Dec 6, 2026 · @Eslaen

## Objetivo, alcance y principios de diseño

La app es una PWA móvil que funciona sin conexión: calcula el TM y todas las cargas de cuatro métodos de entrenamiento, registra cada serie y cada sesión de cardio, y propone ajustes de progresión con reglas explícitas. Este documento está escrito para que Claude Code lo implemente; los valores numéricos de cada método están en la sección de configuración y en el documento de métodos.

### Alcance de la versión 1

- **Incluye:** perfil y RM por levantamiento, cálculo del TM, cuatro métodos configurables, calendario semanal, registro de series (peso, repeticiones, RIR y nota), registro de cardio con zonas de frecuencia cardíaca, test de Cooper, semana de test que actualiza los RM, exportación e importación de respaldo y tema claro u oscuro.
- **No incluye:** cuentas, servidor, sincronización entre dispositivos, nutrición ni notificaciones.

### Principios de diseño

1. **Motor puro.** Toda la matemática vive en funciones de TypeScript sin dependencias de interfaz y con tests.
2. **Métodos como datos.** Cada método es un archivo JSON validado. Agregar o cambiar uno no exige tocar el motor.
3. **Todo editable.** El usuario puede cambiar ejercicios, series, repeticiones, porcentajes y días desde la app, siempre sobre una copia del método, nunca sobre el original.
4. **Explicable.** Cada carga muestra su fórmula (TM × porcentaje × factor) y cada cambio de TM o de factor muestra la regla que lo causó.
5. **Datos a salvo.** Persistencia en IndexedDB más exportación e importación en JSON. La versión anterior guardaba en localStorage y un borrado del navegador perdía todo.
6. **Móvil primero.** Se maneja con una mano, con botones grandes, y funciona sin conexión.

### Lo que se hereda de la app actual

- Pestañas Hoy, Semana, Registro, Test y Ajustes.
- Registro de cada serie con peso, repeticiones, RIR y nota.
- RM y peso corporal editables, y redondeo de carga configurable (por defecto 2,5 kg).
- Zonas de FC a partir de la edad (fórmula de Tanaka) o de una FCmáx medida.
- Semana de test que traspasa los resultados a los RM y reinicia el ciclo.
- Razones de fuerza relativa (RM ÷ peso corporal).
- Tema automático, claro u oscuro.

## Modelo de datos

Todo el estado del usuario cabe en siete colecciones: perfil, levantamientos, ejercicios, programas, sesiones, cardio y tests de Cooper. El método (la plantilla de entrenamiento) es dato de configuración y se describe en la sección de métodos.

```ts
type LiftId = 'squat' | 'bench' | 'deadlift' | 'press';
type Role = 'P' | 'V' | 'C' | 'TH' | 'TV' | 'H' | 'L' | 'A' | 'K' | 'G';
type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

interface Profile {
  age: number;
  bodyWeightKg: number;
  hrMaxMeasured?: number;   // si existe, reemplaza la estimación de Tanaka
  roundingKg: number;       // 2.5 por defecto
  tmPct: number;            // 0.90 por defecto
  theme: 'auto' | 'light' | 'dark';
}

interface LiftState {
  id: LiftId;
  rmKg: number;
  tmKg: number;             // derivado de rmKg y tmPct; editable a mano
  tmOverride: boolean;
  history: { date: string; rmKg: number; tmKg: number; reason: string }[];
}

interface Exercise {
  id: string;
  name: string;
  role: Role;
  ref?: LiftId;             // levantamiento principal del que deriva (rol V)
  factor: number;           // f; 1 si no aplica
  factorHistory: { date: string; f: number; reason: string }[];
  free: boolean;            // true: peso a criterio, sin cálculo por TM
  defaults?: { sets: number; reps: [number, number]; rir?: number };
  custom: boolean;          // creado por el usuario
  notes?: string;
}

interface ProgramInstance {
  id: string;
  baseMethodId: string;     // método de fábrica, inmutable
  method: Method;           // copia editable por el usuario
  cycle: number;            // 1-based
  week: number;             // 1-based
  startedAt: string;
  status: 'active' | 'archived';
}

interface SetLog {
  exerciseId: string;
  setIndex: number;
  kind: 'main' | 't2' | 'supp' | 'backoff' | 'acc';
  plannedKg?: number;       // se guarda como instantánea, no se recalcula
  actualKg: number;
  reps: number;
  rir?: number;
  amrap?: boolean;
  note?: string;
}

interface SessionLog {
  id: string;
  programId: string;
  date: string;             // ISO, día local
  cycle: number;
  week: number;
  day: DayKey;
  sets: SetLog[];
  sessionNote?: string;
}

interface CardioLog {
  id: string;
  date: string;
  kind: 'vo2_4x4' | 'zone2' | 'other';
  durationMin?: number;
  avgHr?: number;
  peakHr?: number;
  avgPowerW?: number;
  rounds?: { avgHr: number; avgPowerW?: number }[];
  rpe?: number;
  note?: string;
}

interface CooperTest { id: string; date: string; distanceM: number; vo2max: number }

interface Backup {
  schemaVersion: number;
  exportedAt: string;
  profile: Profile;
  lifts: LiftState[];
  exercises: Exercise[];
  programs: ProgramInstance[];
  sessions: SessionLog[];
  cardio: CardioLog[];
  cooper: CooperTest[];
}
```

### Reglas de persistencia

- **Almacenamiento:** IndexedDB a través de Dexie, con una tabla por colección e índices por fecha y por programa.
- **Instantáneas:** cada serie guarda la carga planificada que se mostró ese día. Cambiar el TM después no altera el historial.
- **Migraciones:** el campo schemaVersion del respaldo y de la base permite migrar sin perder datos.
- **Importación:** el JSON importado se valida con un esquema (zod) antes de reemplazar o fusionar datos, y la app pide confirmación y ofrece exportar el estado actual primero.
- **Valores iniciales:** la primera ejecución pide RM (sentadilla 130, banca 120, peso muerto 150, press militar 75), peso corporal (73 kg) y edad (25), todos editables, y carga la biblioteca de ejercicios y los cuatro métodos.

## Motor de cálculo y reglas de progresión

El motor es un módulo de TypeScript sin dependencias de interfaz. Toda carga se obtiene con la misma fórmula y toda recomendación de cambio devuelve el valor propuesto junto con la regla que lo causó; la interfaz nunca aplica un cambio de TM o de factor sin que el usuario lo confirme.

### Funciones base

```ts
export const roundTo = (x: number, step: number) => Math.floor(x / step + 0.5) * step; // mitad hacia arriba
export const computeTM = (rm: number, pct = 0.9, step = 2.5) => roundTo(rm * pct, step);
export const calcLoad = (tm: number, pct: number, f = 1, step = 2.5) => roundTo(tm * pct * f, step);
export const e1rm = (kg: number, reps: number) => kg * (1 + reps / 30);
export const hrMax = (age: number, measured?: number) => measured ?? Math.round(208 - 0.7 * age);
export const hrZone = (max: number, lo: number, hi: number): [number, number] =>
  [Math.round(max * lo), Math.round(max * hi)];
export const cooperVo2 = (meters: number) => (meters - 504.9) / 44.73;

// "4x5@0.87", "1x3+@1.00" (AMRAP), "1x6@0.89rir2"
export function parseSet(s: string): { count: number; reps: number; amrap: boolean; pct: number; rir?: number };
```

Carga de una serie: `calcLoad(tm[ref], pct, f)`. Si el ejercicio es libre (`free: true`), la carga es nula, la interfaz muestra "peso a criterio" y sugiere el último peso usado.

### Reglas de progresión

Cada regla es una función pura `evaluate(context) => Recommendation[]`, se asocia a un método en su JSON y se evalúa en el momento indicado.

| Regla | Método | Se evalúa | Condición | Recomendación |
| --- | --- | --- | --- | --- |
| tm\_from\_test | Todos | Al cerrar la semana de test | Hay un top single por levantamiento | RM = single (o RM estimado si RIR > 0) y TM = 90% del RM |
| dup\_block | DUP | Al cerrar la semana 3 | Última serie al 100% con RIR 0 o repeticiones perdidas | El TM del ciclo siguiente no sube |
| tm\_from\_amrap | GZCL y powerbuilding | Al cerrar el ciclo | RM estimado de la mejor AMRAP | TM = mayor entre el actual y 90% del RM estimado, con tope de +5 kg en sentadilla y peso muerto y +2,5 kg en banca y press militar |
| gzcl\_drop | GZCL | Al cerrar las semanas 1 y 2 | AMRAP por debajo del mínimo | TM − 5% el ciclo siguiente |
| pb\_amrap\_floor | Powerbuilding | Al cerrar la semana 4 | AMRAP con menos de 3 repeticiones | El TM se mantiene |
| fixed\_increment | 5/3/1 | Al cerrar el ciclo | Siempre | TM + 5 kg en sentadilla y peso muerto, + 2,5 kg en banca y press militar |
| fixed\_drop | 5/3/1 | Al cerrar las semanas 1 a 3 | AMRAP por debajo del mínimo (5, 3 y 1) | TM − 10% el ciclo siguiente |
| bbb\_step | 5/3/1 | Al cerrar el ciclo | Número de ciclo | Porcentaje suplementario 0,50, luego 0,55 y luego 0,60 (tope); un escalón antes si todas las series quedaron a RIR 3 o más |
| factor\_calibration | Todos (rol V) | Tras la primera serie de trabajo | RIR registrado entre 2 y 3 | f = peso usado ÷ (TM × porcentaje) |
| gzcl\_factor | GZCL | Al cerrar el ciclo | Todas las series de T2 a RIR 3 o más, o a RIR 0-1 | f + 0,02 o f − 0,02 respectivamente |
| pb\_top\_rir | Powerbuilding | Al cerrar la serie top | RIR real de 3 o más | + 2,5 kg la próxima vez que aparezca ese porcentaje |
| double\_progression | Todos (accesorios y back-off) | Al cerrar la sesión | Todas las series en el tope del rango con el RIR objetivo | + incremento mínimo configurable (2,5 kg por defecto) y repeticiones al extremo bajo |

Una recomendación incluye `ruleId`, valor anterior, valor propuesto y un texto de una línea que explica por qué. El usuario la acepta, la ignora o la edita, y la decisión se guarda en el historial del levantamiento o del ejercicio.

### Vectores de prueba

Los tests del motor deben reproducir estos resultados con los RM de partida y un redondeo de 2,5 kg.

| Caso | Entrada | Resultado |
| --- | --- | --- |
| TM de partida | RM 130, 120, 150 y 75 | 117,5 / 107,5 / 135 / 67,5 kg |
| DUP, semana 1, sentadilla | TM 117,5 × 0,87 | 102,5 kg |
| 5/3/1, semana 1, sentadilla | 0,65 / 0,75 / 0,85 | 77,5 / 87,5 / 100 kg |
| 5/3/1, semana 2, sentadilla | 0,70 / 0,80 / 0,90 | 82,5 / 95 / 105 kg |
| 5/3/1, semana 3, banca | 0,75 / 0,85 / 0,95 | 80 / 92,5 / 102,5 kg |
| GZCL, semana 1, T2 al 0,80 | rumano, press militar, frontal e inclinado | 87,5 / 55 / 75 / 72,5 kg |
| Redondeo en la mitad | roundTo(71,25; 2,5) | 72,5 |
| FCmáx y zonas | Edad 25 | 191 lpm; zona 2 de 115 a 134; 4×4 de 172 a 181 |
| Cooper | 2600 m | 46,84 ml/kg/min |
| RM estimado | e1rm(100; 5) | 116,67 kg |

## Los cuatro métodos como configuración JSON

Cada método es un archivo JSON que el motor interpreta; la app carga cuatro de fábrica (dup\_peak, gzcl, five31\_bbb y powerbuilding) y deja al usuario duplicarlos y editarlos. Los valores numéricos son los del documento de métodos.

### Esquema y lenguaje de series

```ts
interface Method {
  id: string; name: string; cycleWeeks: number;
  testWeek: { enabled: boolean; everyCycles: number };
  rules: string[];                                   // ids de la tabla de reglas
  tiers?: Record<string, string[]>;                  // series constantes por nivel
  bbb?: { pctByCycle: number[] };                    // solo 5/3/1
  weeks: { w: number; label: string;
           main: Record<LiftId | 'all', string[]>;   // series del levantamiento principal
           tiers?: Record<string, string[]> }[];     // series de variantes por semana
  days: { day: DayKey; slots: string[] }[];
}
```

- **Series:** `"4x5@0.87"` son 4 series de 5 al 87%; `"1x3+@1.00"` es una AMRAP de mínimo 3; `"1x6@0.89rir2"` pide RIR 2.
- **Slots de un día:** `main:<levantamiento>` usa `weeks[].main`; `tier:<ejercicio>:<clave>` usa las series de ese nivel; `supp:<ejercicio>:<levantamiento>:<series>x<reps>` es el suplementario del 5/3/1; `acc:<ejercicio>[:<series>x<mín>[-<máx>][@rir<n>]]` es un accesorio con los valores por defecto de la biblioteca si se omite el detalle; `cardio:vo2_4x4` y `cardio:zone2` son sesiones de cardio.
- **Fórmulas de carga:** `main` es TM × porcentaje. `tier` es TM del levantamiento de referencia × f del ejercicio × porcentaje. `supp` es TM del levantamiento indicado × porcentaje BBB, sin f. `acc` es peso libre.
- **Semana de test:** no está en `weeks`. El motor la inserta al final del ciclo cuando `testWeek.enabled` y el número de ciclo es múltiplo de `everyCycles`.
- **Sustitución:** cambiar un ejercicio es cambiar su id en el slot. La interfaz solo ofrece ejercicios del mismo rol.

### Biblioteca de ejercicios

```json
[
 {"id":"squat","name":"Sentadilla trasera","role":"P","ref":"squat","factor":1,"free":false},
 {"id":"bench","name":"Press banca","role":"P","ref":"bench","factor":1,"free":false},
 {"id":"deadlift","name":"Peso muerto","role":"P","ref":"deadlift","factor":1,"free":false},
 {"id":"press","name":"Press militar","role":"P","ref":"press","factor":1,"free":false},
 {"id":"rdl","name":"Peso muerto rumano","role":"V","ref":"deadlift","factor":0.80,"free":false},
 {"id":"front_squat","name":"Sentadilla frontal","role":"V","ref":"squat","factor":0.80,"free":false},
 {"id":"incline","name":"Press inclinado","role":"V","ref":"bench","factor":0.85,"free":false},
 {"id":"hack_squat","name":"Hack squat","role":"C","free":true,"defaults":{"sets":3,"reps":[8,12],"rir":2}},
 {"id":"leg_ext","name":"Extensión de cuádriceps","role":"C","free":true,"defaults":{"sets":3,"reps":[12,15],"rir":1}},
 {"id":"hip_thrust","name":"Hip thrust","role":"C","free":true,"defaults":{"sets":3,"reps":[8,12],"rir":2}},
 {"id":"leg_curl","name":"Curl femoral","role":"C","free":true,"defaults":{"sets":3,"reps":[10,12],"rir":2}},
 {"id":"calf","name":"Gemelo de pie","role":"G","free":true,"defaults":{"sets":3,"reps":[10,15]}},
 {"id":"dragon_flag","name":"Dragon flag","role":"K","free":true,"defaults":{"sets":3,"reps":[8,12]}},
 {"id":"cable_crunch","name":"Cable crunch","role":"K","free":true,"defaults":{"sets":3,"reps":[12,15]}},
 {"id":"row_bb","name":"Remo con barra","role":"TH","free":true,"defaults":{"sets":4,"reps":[6,10],"rir":2}},
 {"id":"row_tbar","name":"Remo en punta o T-bar","role":"TH","free":true,"defaults":{"sets":4,"reps":[8,10],"rir":2}},
 {"id":"pullup_w","name":"Dominadas lastradas","role":"TV","free":true,"defaults":{"sets":3,"reps":[6,10]}},
 {"id":"face_pull","name":"Face pulls","role":"H","free":true,"defaults":{"sets":3,"reps":[15,20]}},
 {"id":"lateral_raise","name":"Elevaciones laterales","role":"L","free":true,"defaults":{"sets":3,"reps":[12,20],"rir":1}},
 {"id":"curl_bb","name":"Curl con barra","role":"A","free":true,"defaults":{"sets":3,"reps":[8,12],"rir":2}},
 {"id":"curl_hammer","name":"Curl martillo con mancuernas","role":"A","free":true,"defaults":{"sets":3,"reps":[10,12],"rir":2}},
 {"id":"tri_pushdown","name":"Extensión de tríceps en polea","role":"A","free":true,"defaults":{"sets":3,"reps":[10,15],"rir":2}},
 {"id":"tri_overhead","name":"Extensión de tríceps tras la nuca con mancuernas","role":"A","free":true,"defaults":{"sets":3,"reps":[10,15],"rir":2}}
]
```

Los factores 0,80, 0,80 y 0,85 son valores iniciales conservadores. La calibración con series reales los corrige.

### Método 0: dup\_peak

Los porcentajes de las variantes (rumano, frontal, inclinado) van sobre el TM de la variante, es decir TM × f. Por eso difieren de los del documento de métodos, que estaban sobre el TM del levantamiento principal: se dividieron por f (0,61 ÷ 0,80 = 0,763; 0,72 ÷ 0,80 = 0,90; 0,71 ÷ 0,85 = 0,835).

```json
{
 "id":"dup_peak","name":"DUP con pico","cycleWeeks":5,
 "testWeek":{"enabled":true,"everyCycles":1},
 "rules":["tm_from_test","dup_block","factor_calibration","double_progression"],
 "tiers":{"rdl_fixed":["3x8@0.763"],"fsq_fixed":["3x6@0.90"]},
 "weeks":[
  {"w":1,"label":"Acumulación","main":{"squat":["4x5@0.87"],"bench":["4x5@0.87"],"deadlift":["4x4@0.87"],"press":["4x5@0.83"]},
   "tiers":{"press_vol":["5x5@0.78"],"incline_vol":["4x8@0.835"]}},
  {"w":2,"label":"Acumulación","main":{"squat":["4x5@0.91"],"bench":["4x5@0.91"],"deadlift":["4x4@0.92"],"press":["4x5@0.88"]},
   "tiers":{"press_vol":["5x5@0.80"],"incline_vol":["4x8@0.859"]}},
  {"w":3,"label":"Intensificación","main":{"squat":["3x3@1.00"],"bench":["3x3@1.00"],"deadlift":["3x2@1.00"],"press":["3x3@0.97"]},
   "tiers":{"press_vol":["4x5@0.83"],"incline_vol":["3x6@0.929"]}},
  {"w":4,"label":"Pico","main":{"all":["1x1@1.06","3x3@0.97"]},
   "tiers":{"press_vol":["3x5@0.61"],"incline_vol":["3x8@0.671"]}},
  {"w":5,"label":"Descarga","main":{"squat":["3x5@0.67"],"bench":["3x5@0.67"],"deadlift":["3x4@0.67"],"press":["3x5@0.64"]},
   "tiers":{"press_vol":["3x5@0.61"],"incline_vol":["3x8@0.671"]}}
 ],
 "days":[
  {"day":"mon","slots":["main:squat","tier:rdl:rdl_fixed","acc:hack_squat:3x8@rir2","acc:calf:3x10","acc:dragon_flag:3x8"]},
  {"day":"tue","slots":["main:bench","tier:press:press_vol","acc:row_bb:4x6@rir2","acc:pullup_w:3x6","acc:curl_bb:3x10@rir2","acc:tri_pushdown:3x12@rir2","cardio:zone2"]},
  {"day":"wed","slots":["cardio:vo2_4x4"]},
  {"day":"thu","slots":["main:deadlift","tier:front_squat:fsq_fixed","acc:hip_thrust:3x10","acc:leg_curl:3x10","acc:cable_crunch:3x15"]},
  {"day":"fri","slots":["main:press","acc:row_tbar:4x8@rir2","tier:incline:incline_vol","acc:face_pull:3x15","acc:curl_hammer:3x10@rir2","acc:tri_overhead:3x12@rir2","cardio:zone2"]},
  {"day":"sat","slots":["cardio:vo2_4x4"]}
 ]
}
```

### Método A: gzcl

El nivel `t2` se calcula sobre el TM de la variante (TM × f). En las series AMRAP del T1 la app pide siempre peso, repeticiones y RIR.

```json
{
 "id":"gzcl","name":"GZCL adaptado","cycleWeeks":5,
 "testWeek":{"enabled":true,"everyCycles":3},
 "rules":["tm_from_amrap","gzcl_drop","gzcl_factor","factor_calibration","double_progression","tm_from_test"],
 "weeks":[
  {"w":1,"label":"Volumen T1","main":{"all":["4x3@0.94","1x3+@0.94"]},"tiers":{"t2":["4x8@0.80"]}},
  {"w":2,"label":"Intensidad","main":{"all":["4x2@1.00","1x2+@1.00"]},"tiers":{"t2":["4x6@0.85"]}},
  {"w":3,"label":"Intensidad alta","main":{"all":["3x2@1.03","1x2+@1.03"]},"tiers":{"t2":["4x5@0.89"]}},
  {"w":4,"label":"Pico","main":{"all":["1x1@1.06","2x3@0.97"]},"tiers":{"t2":["3x5@0.78"]}},
  {"w":5,"label":"Descarga","main":{"all":["3x3@0.67"]},"tiers":{"t2":["2x6@0.62"]}}
 ],
 "days":[
  {"day":"mon","slots":["main:squat","tier:rdl:t2","acc:hack_squat:3x10-12@rir2","acc:calf:3x12-15","acc:dragon_flag:3x8-12"]},
  {"day":"tue","slots":["main:bench","tier:press:t2","acc:row_bb:4x8-10@rir2","acc:pullup_w:3x6-10","acc:curl_bb:3x10-12","acc:tri_pushdown:3x12-15","cardio:zone2"]},
  {"day":"wed","slots":["cardio:vo2_4x4"]},
  {"day":"thu","slots":["main:deadlift","tier:front_squat:t2","acc:hip_thrust:3x10-12","acc:leg_curl:3x12-15@rir2","acc:cable_crunch:3x12-15"]},
  {"day":"fri","slots":["main:press","tier:incline:t2","acc:row_tbar:4x8-10@rir2","acc:face_pull:3x15-20","acc:curl_hammer:3x10-12","acc:tri_overhead:3x12-15","cardio:zone2"]},
  {"day":"sat","slots":["cardio:vo2_4x4"]}
 ]
}
```

### Método B: five31\_bbb

El porcentaje suplementario se toma de `bbb.pctByCycle[ciclo − 1]` y se queda en el último valor a partir del ciclo 3. La bandera `noSupp` de una semana omite los slots `supp`.

```json
{
 "id":"five31_bbb","name":"5/3/1 con BBB cruzado y reducido","cycleWeeks":4,
 "testWeek":{"enabled":true,"everyCycles":3},
 "rules":["fixed_increment","fixed_drop","bbb_step","double_progression","tm_from_test"],
 "bbb":{"pctByCycle":[0.50,0.55,0.60]},
 "weeks":[
  {"w":1,"label":"5s","main":{"all":["1x5@0.65","1x5@0.75","1x5+@0.85"]}},
  {"w":2,"label":"3s","main":{"all":["1x3@0.70","1x3@0.80","1x3+@0.90"]}},
  {"w":3,"label":"5/3/1","main":{"all":["1x5@0.75","1x3@0.85","1x1+@0.95"]}},
  {"w":4,"label":"Descarga","main":{"all":["1x5@0.40","1x5@0.50","1x5@0.60"]},"noSupp":true}
 ],
 "days":[
  {"day":"mon","slots":["main:squat","supp:rdl:deadlift:3x8","acc:hack_squat:3x10@rir2","acc:calf:3x12","acc:dragon_flag:3x8"]},
  {"day":"tue","slots":["main:bench","supp:press:press:5x10","acc:row_bb:4x8@rir2","acc:pullup_w:3x8","acc:tri_pushdown:3x12","acc:curl_bb:3x10","cardio:zone2"]},
  {"day":"wed","slots":["cardio:vo2_4x4"]},
  {"day":"thu","slots":["main:deadlift","supp:squat:squat:3x8","acc:hip_thrust:3x10","acc:leg_curl:3x12@rir2","acc:cable_crunch:3x15"]},
  {"day":"fri","slots":["main:press","supp:bench:bench:5x10","acc:row_tbar:4x8@rir2","acc:face_pull:3x15","acc:curl_hammer:3x10","acc:tri_overhead:3x12","cardio:zone2"]},
  {"day":"sat","slots":["cardio:vo2_4x4"]}
 ]
}
```

### Método C: powerbuilding

El nivel `v` da la carga inicial de las variantes; el rango final es de 6 a 10 repeticiones y se ajusta con el RIR. La bandera `halveAccessories` de una semana reduce a la mitad las series de los slots `acc`.

```json
{
 "id":"powerbuilding","name":"Powerbuilding top set y back-off","cycleWeeks":5,
 "testWeek":{"enabled":true,"everyCycles":3},
 "rules":["tm_from_amrap","pb_amrap_floor","pb_top_rir","factor_calibration","double_progression","tm_from_test"],
 "weeks":[
  {"w":1,"label":"Hipertrofia-fuerza","main":{"all":["1x6@0.89rir2","3x6@0.80"]},"tiers":{"v":["3x8@0.85"]}},
  {"w":2,"label":"Hipertrofia-fuerza","main":{"all":["1x5@0.93rir2","3x5@0.84"]},"tiers":{"v":["3x8@0.85"]}},
  {"w":3,"label":"Fuerza","main":{"all":["1x4@0.96rir1","3x4@0.86"]},"tiers":{"v":["3x8@0.85"]}},
  {"w":4,"label":"Rep-out","main":{"all":["1x3+@1.00","2x5@0.85"]},"tiers":{"v":["3x8@0.85"]}},
  {"w":5,"label":"Descarga","main":{"all":["3x5@0.65"]},"tiers":{"v":["2x8@0.62"]},"halveAccessories":true}
 ],
 "days":[
  {"day":"mon","slots":["main:squat","tier:rdl:v","acc:hack_squat:3x8-12@rir1","acc:leg_ext:3x12-15@rir0","acc:calf:4x10-15","acc:dragon_flag:3x8-12"]},
  {"day":"tue","slots":["main:bench","tier:press:v","acc:row_bb:4x8@rir2","acc:pullup_w:3x6-10","acc:lateral_raise:3x12-20@rir1","acc:curl_bb:3x8-12","acc:tri_pushdown:3x10-15","cardio:zone2"]},
  {"day":"wed","slots":["cardio:vo2_4x4"]},
  {"day":"thu","slots":["main:deadlift","tier:front_squat:v","acc:hip_thrust:3x8-12","acc:leg_curl:3x10-12@rir0","acc:cable_crunch:3x12-15"]},
  {"day":"fri","slots":["main:press","tier:incline:v","acc:row_tbar:4x8-10@rir2","acc:lateral_raise:4x12-20@rir1","acc:face_pull:3x15-20","acc:curl_hammer:3x10-12","acc:tri_overhead:3x10-12","cardio:zone2"]},
  {"day":"sat","slots":["cardio:vo2_4x4"]}
 ]
}
```

## Módulo de cardio y VO2max

El cardio es común a los cuatro métodos y se configura aparte de ellos: dos 4×4 en días sin fuerza pesada, dos sesiones de zona 2 después de la fuerza, y un seguimiento del VO2max con el test de Cooper.

### Configuración

```json
{
 "vo2_4x4":{"warmupMin":10,"rounds":4,"workMin":4,"recoveryMin":3,"cooldownMin":5,
           "workHrPct":[0.90,0.95],"recoveryHrPct":[0.60,0.70]},
 "zone2":{"durationMin":[40,50],"hrPct":[0.60,0.70],"addMinEveryWeeks":2,"maxMin":60},
 "deloadRule":{"enabled":true,"day":"sat","replaceWith":"cardio:zone2"}
}
```

La regla de descarga convierte el 4×4 del sábado en zona 2 durante la semana de descarga de cualquier método, y el usuario puede desactivarla en Ajustes. Las zonas se calculan con `hrMax(edad, FCmáx medida)` y se muestran siempre en lpm.

### Pantalla de sesión de cardio

- **4×4:** temporizador guiado con las fases de calentamiento, trabajo, recuperación y enfriamiento. Muestra la cuenta regresiva, el rango de FC objetivo de la fase y avisa con vibración y sonido en cada cambio. Al terminar cada ronda pide FC media y potencia media (opcional).
- **Zona 2:** cronómetro con el rango de FC objetivo. Al terminar pide duración, FC media y, de forma opcional, la FC media de cada mitad para calcular la deriva.
- **Respaldo manual:** cualquier sesión se puede cargar a mano después, sin usar el temporizador.

### Reglas del cardio

| Regla | Condición | Recomendación |
| --- | --- | --- |
| vo2\_progress | La caída de potencia entre la ronda 1 y la 4 es menor al 5% en dos sesiones seguidas | Subir la carga de la sesión siguiente entre un 2% y un 3% |
| vo2\_fatigue | La potencia media cae más del 5% en dos sesiones seguidas | Sugerir bajar el volumen de pierna de esa semana y revisar sueño y FC en reposo |
| z2\_extend | Han pasado dos semanas desde el último aumento y la duración es menor a 60 min | Añadir 5 minutos a la duración objetivo |
| z2\_drift | La deriva de FC es menor al 5% | Marcar la sesión como bien dosificada; si supera el 5%, sugerir bajar la intensidad |
| hrmax\_update | La FC pico de un 4×4 supera la FCmáx actual | Proponer registrar ese pico como FCmáx medida |
| cooper\_reminder | Han pasado 8 semanas desde el último test | Recordar el test para la próxima semana de descarga |

La deriva se calcula como (FC de la segunda mitad − FC de la primera mitad) ÷ FC de la primera mitad.

### Test de Cooper

- **Entrada:** distancia recorrida en 12 minutos. El VO2max se calcula con `cooperVo2` y se guarda junto con el test.
- **Vista:** historial, gráfico de evolución del VO2max, cambio respecto al test anterior y categoría.
- **Categorías:** para hombres de 20 a 29 años, bajo el promedio por debajo de 42, promedio de 42 a 45,9, bueno de 46 a 51,9, excelente de 52 a 56,9 y superior desde 57 ml/kg/min. Son valores aproximados y se pueden editar en Ajustes.
- **Compatibilidad:** exportación e importación en CSV con las columnas Fecha y Distancia, para usar la misma plantilla de Excel de seguimiento.
- **Base de partida:** 2600 m, equivalente a 46,84 ml/kg/min.

## Flexibilidad: qué puede cambiar el usuario y cómo

La app es flexible en cuatro niveles: un ejercicio dentro de una sesión, la plantilla del método, el método completo y el calendario de la semana. Ningún cambio toca el método de fábrica ni reescribe el historial.

### Capacidades

| Capacidad | Comportamiento | Alcance |
| --- | --- | --- |
| Sustituir un ejercicio | La app lista solo ejercicios del mismo rol. Al elegir uno, pregunta si el cambio vale para hoy, para el ciclo o para siempre en la copia del método | Hoy, ciclo o permanente |
| Crear un ejercicio propio | Nombre, rol, series y repeticiones por defecto, y si es de peso libre o deriva de un levantamiento con factor f | Biblioteca del usuario |
| Sustituir con un ejercicio de otro rol | Se permite con una advertencia que muestra el requisito del rol original. La decisión es del usuario | Mismo alcance que arriba |
| Editar la plantilla | Agregar, quitar y reordenar slots de cada día; cambiar series, repeticiones, RIR y porcentajes de cada semana | Copia del método, solo sesiones futuras |
| Duplicar y restaurar | Duplicar un método para probar variantes y restaurar los valores de fábrica de una copia | Copia del método |
| Cambiar de método | Asistente que conserva RM, TM y factores f, pide la semana de inicio, ofrece una semana de test intermedia y archiva el programa anterior | Programa activo |
| Mover un día | Mover, saltar o repetir una sesión dentro de la semana, y marcar la semana como descarga manualmente | Semana actual |
| Cambiar una carga | Editar el peso planificado de una serie en el momento. Se guarda en el registro y el motor lo usa para sugerir ajustes | Esa serie |
| Fijar un TM a mano | Reemplazar el TM calculado por un valor propio, con la marca `tmOverride` | Levantamiento |
| Ajustar el día | Botón de "hoy voy justo" que baja un 5% las cargas o quita una serie de cada ejercicio, y lo anota en la sesión | Sesión |
| Redondeo e incrementos | Redondeo por ejercicio (barra, mancuerna, máquina) e incremento mínimo propio para la doble progresión | Ejercicio |
| Automático o manual | Ajuste para aplicar las recomendaciones siempre con confirmación (por defecto), solo los factores f o nunca | Aplicación |

### Reglas que protegen al usuario

- **Instantáneas:** cambiar la plantilla o un TM no modifica sesiones ya registradas.
- **Cambios reversibles:** cada edición de la copia del método se guarda con fecha y se puede deshacer.
- **Validación del método:** al editar, el esquema valida que los porcentajes estén entre 0,3 y 1,15, que las series cumplan el formato y que cada slot apunte a un ejercicio existente. Si falla, el cambio no se guarda y se muestra el motivo.
- **Sustitución con calibración:** un ejercicio nuevo con factor f arranca con el valor del ejercicio anterior o con 0,80, y se calibra con la primera serie a RIR 2.
- **Carga crítica:** si el usuario edita una carga más de un 10% por encima de la planificada en un levantamiento principal, la app pide confirmación.

## Pantallas, stack técnico y criterios de aceptación

La app tiene cinco pestañas y se construye con TypeScript, Vite y React, empezando por el motor y sus tests y dejando la interfaz para después.

### Pantallas

| Pestaña | Contenido |
| --- | --- |
| Hoy | Selector de semana y día; lista de slots con la carga calculada y su fórmula al mantener pulsado; registro de series con peso, repeticiones, RIR, nota y marca AMRAP; botón "hoy voy justo"; sustitución de ejercicio; sesiones de cardio con temporizador |
| Ciclo | Vista de todas las semanas del ciclo con el levantamiento clave de cada día y sus cargas; marca de la semana actual; mover o saltar un día |
| Progreso | Historial por ejercicio, RM estimado de cada AMRAP, evolución del TM, razones de fuerza relativa, cardio (potencia y FC por ronda) y test de Cooper |
| Revisión | Bandeja de recomendaciones del motor al cerrar semana o ciclo, con aplicar, ignorar o editar; asistente de la semana de test que traspasa los singles a RM y TM |
| Ajustes | Perfil, RM y TM, redondeo, edad y FCmáx, método (elegir, duplicar, editar plantilla), biblioteca de ejercicios, respaldo y tema |

### Stack

- **Lenguaje y build:** TypeScript estricto y Vite.
- **Interfaz y estado:** React 18 y Zustand.
- **Persistencia:** Dexie sobre IndexedDB, sin backend.
- **Validación:** zod para los métodos, la biblioteca y los respaldos.
- **Tests:** Vitest para el motor y los esquemas.
- **PWA:** vite-plugin-pwa para instalación y uso sin conexión.
- **Gráficos:** una librería ligera como Recharts.
- **Estilos:** variables CSS con tema automático, claro u oscuro.

### Estructura del proyecto

```text
src/
  engine/     funciones puras: math, parse, load, cardio y rules/
  methods/    library.json, dup_peak.json, gzcl.json, five31_bbb.json, powerbuilding.json
  schema/     esquemas zod de Method, Exercise y Backup
  db/         Dexie, migraciones y backup
  state/      stores de Zustand
  ui/         pantallas y componentes
tests/
  engine/     vectores de prueba de la sección del motor
```

### Orden de implementación

1. Motor y tests: redondeo, TM, carga, RM estimado, FCmáx y zonas, Cooper y los parsers de series y de slots, con los vectores de prueba.
2. Esquemas zod y carga de los cuatro métodos, con un test que valida cada JSON y comprueba que la semana 1 coincide con las tablas del documento de métodos.
3. Base de datos, perfil, primera ejecución y respaldo en JSON.
4. Pantalla Hoy con registro de series.
5. Reglas de progresión y bandeja de Revisión.
6. Cardio con temporizador, reglas de cardio y test de Cooper.
7. Editor de plantillas, sustitución de ejercicios y asistente de cambio de método.
8. PWA, tema, pulido y pruebas en el teléfono.

### Criterios de aceptación

- [ ] Con RM 130, 120, 150 y 75 la app muestra TM de 117,5, 107,5, 135 y 67,5 kg.
- [ ] Todos los vectores de prueba del motor pasan.
- [ ] La semana 1 del DUP muestra la sentadilla en 4×5 a 102,5 kg.
- [ ] Cambiar un RM recalcula las cargas futuras y no altera las ya registradas.
- [ ] Cada carga muestra su fórmula (TM × porcentaje × factor).
- [ ] Sustituir un ejercicio ofrece solo ejercicios del mismo rol y advierte si el usuario elige otro rol.
- [ ] La app funciona sin conexión tras la primera carga y se instala en la pantalla de inicio.
- [ ] Exportar e importar un respaldo devuelve un estado idéntico (test de ida y vuelta).
- [ ] Con 25 años, las zonas dan 115 a 134 lpm en zona 2 y 172 a 181 lpm en el 4×4.
- [ ] Al cerrar un ciclo, la bandeja de Revisión propone el TM según las reglas del método y no aplica nada sin confirmación.
- [ ] Al cambiar de método se conservan los RM, los TM y los factores f.
- [ ] A 360 px de ancho no hay desplazamiento horizontal y los botones miden al menos 44 px.

### Instrucción inicial para Claude Code

```text
Lee esta especificación y el documento de métodos. Implementa por hitos en el orden indicado.
Escribe los tests del motor antes de la interfaz. No uses backend. No modifiques los JSON de
métodos de fábrica salvo que un test demuestre un error. Antes de cada hito, resume qué vas a
hacer y al terminar muestra qué criterios de aceptación cumple.
```

## Modo original: métodos de referencia

La app incluye, junto a los métodos adaptados, las versiones originales de 5/3/1 con BBB y de GZCL Jacked & Tan 2.0, para que el usuario los corra tal cual o los compare con las adaptaciones. Los valores vienen de la sección "Versiones originales de referencia" del documento de métodos, que cita sus fuentes; esas fuentes se contradicen en detalles menores, y los JSON de abajo siguen la tabla de ese documento.

### Cómo conviven con los adaptados

- Todo método lleva un campo `variant` con valor `adapted` u `original`. Los cuatro de fábrica existentes son `adapted`; los dos nuevos son `original`.
- Cada método original declara `adaptedTo` con el id de su adaptación (`five31_bbb`, `gzcl`). La pantalla de ciclo ofrece una vista de diferencias entre ambos, alimentada por el campo `diffs`.
- Cambiar entre un original y su adaptación conserva RM, TM, factores f y logs, igual que cualquier cambio de método.
- Un original es de solo lectura. Para modificarlo, la app lo duplica como `custom` con `basedOn` apuntando al original.
- El modo original no incluye cardio. La app muestra un aviso al activarlo ("este método no contempla 4×4 ni zona 2") y deja al usuario conservar la plantilla de cardio del método adaptado si quiere.

### Extensiones del DSL de series

El original de GZCL necesita tres cosas que el DSL actual no expresa: una serie a repeticiones máximas, series cuyo peso depende de esa serie y reglas de TM propias.

| Token | Significado | Registro |
| --- | --- | --- |
| `1x10rm@0.75` | Serie al RM indicado, llevada a 1 o 2 repeticiones en reserva. El porcentaje es solo la estimación inicial (porcentaje × RM) | El usuario ingresa el peso logrado y las repeticiones; se guarda como `rmWeight` de ese día |
| `3x10+@same` | Series al máximo de repeticiones con el mismo peso que la primera serie del bloque | Reutiliza `rmWeight`; el usuario ingresa solo las repeticiones |
| `4x3@0.85of1st` | Porcentaje del peso de la primera serie del día, no del TM | Calculado desde `rmWeight` |
| `1x5+@0.85` | Igual que hoy: AMRAP sobre el TM | Sin cambios |

`parseSet` devuelve un campo `base` con `tm`, `first` o `same`, y un campo `rm` booleano. `calcLoad` recibe el `rmWeight` del día cuando `base` no es `tm` y rechaza con error claro el cálculo si falta.

### Reglas propias de los originales

| Regla | Aplica a | Comportamiento |
| --- | --- | --- |
| `tm_fixed_step` | 5/3/1 original | +2,5 kg en banca y press, +5 kg en sentadilla y peso muerto, por ciclo |
| `tm_reset_90` | 5/3/1 original | Si una AMRAP no llega al mínimo (5, 3 y 1 repeticiones en las semanas 1, 2 y 3), el TM de ese levantamiento queda en el 90% del actual. La app recomienda una semana de test del TM cada tres ciclos y la ofrece tras cada reinicio |
| `bbb_fixed_pct` | 5/3/1 original | El BBB usa el mismo porcentaje del TM en todos los ciclos; el usuario lo elige entre 50% y 60% al iniciar (50% por defecto) |
| `tm_raise_prompt` | GZCL original | Si una AMRAP basada en el TM supera unas 12 repeticiones, la app propone subir el TM y el usuario decide |
| `rm_first_set` | GZCL original | La primera serie de T1, T2b y T3 es una serie al RM; el peso se ingresa en el registro |
| `rm_test_weeks` | GZCL original | Las semanas 6 y 12 son un test de 1RM; sus resultados actualizan los RM y recalculan el TM al 90% |

### Método original 1: original\_five31\_bbb

Ciclo de 4 semanas, cuatro días con un levantamiento principal cada uno y BBB del mismo levantamiento por defecto. El usuario puede cambiar `bbbPairing` a `cross` (press con banca, peso muerto con sentadilla, y viceversa).

```json
{
 "id":"original_five31_bbb","variant":"original","adaptedTo":"five31_bbb",
 "name":"5/3/1 Boring But Big (original de Wendler)","cycleWeeks":4,
 "testWeek":{"enabled":true,"everyCycles":3},
 "rules":["tm_fixed_step","tm_reset_90","bbb_fixed_pct","double_progression"],
 "bbb":{"pct":0.50,"allowedRange":[0.30,0.60],"sets":"5x10","bbbPairing":"same","deload":"3x10"},
 "weeks":[
  {"w":1,"label":"5s","main":{"all":["1x5@0.65","1x5@0.75","1x5+@0.85"]}},
  {"w":2,"label":"3s","main":{"all":["1x3@0.70","1x3@0.80","1x3+@0.90"]}},
  {"w":3,"label":"5/3/1","main":{"all":["1x5@0.75","1x3@0.85","1x1+@0.95"]}},
  {"w":4,"label":"Descarga","main":{"all":["1x5@0.40","1x5@0.50","1x5@0.60"]}}
 ],
 "days":[
  {"day":"mon","slots":["main:squat","supp:squat:squat:5x10","acc:cable_crunch:5x10"]},
  {"day":"tue","slots":["main:bench","supp:bench:bench:5x10","acc:lat_pulldown:5x10"]},
  {"day":"thu","slots":["main:deadlift","supp:deadlift:deadlift:5x10","acc:cable_crunch:5x10"]},
  {"day":"fri","slots":["main:press","supp:press:press:5x10","acc:lat_pulldown:5x10"]}
 ],
 "diffs":["bbb_lower_5x10_vs_3x8","bbb_pct_fixed_vs_ramp","no_cardio","no_extra_accessories","reset_after_miss_same_rule","deload_has_bbb"]
}
```

Para quien lo corra con peso muerto 5×10, la app ofrece sustituir ese suplementario por peso muerto con piernas rígidas o buenos días, que es la salida que propone la fuente.

### Método original 2: original\_gzcl\_jt2

Ciclo de 12 semanas con test de 1RM en las semanas 6 y 12. Los porcentajes de las series de descarga de las semanas 1 a 5 son los de la fuente; la fuente es ambigua sobre si se aplican al RM o al TM, y la app los interpreta como porcentaje del RM salvo que el usuario cambie `dropBase` a `tm`. Las semanas 11 y 12 no tienen T2 ni T3 publicados: la app marca esos huecos con `gaps` y deja que el usuario los complete.

```json
{
 "id":"original_gzcl_jt2","variant":"original","adaptedTo":"gzcl",
 "name":"GZCL Jacked & Tan 2.0 (original de Lefever)","cycleWeeks":12,
 "testWeek":{"enabled":false},"dropBase":"rm",
 "rules":["rm_first_set","rm_test_weeks","tm_raise_prompt","double_progression"],
 "rest":{"t1":[180,300],"t2":[120,180],"t3":[30,90]},
 "weeks":[
  {"w":1,"t1":["1x10rm@0.75","2x6@0.65","1x6+@0.65"],"t2a":"4x10@0.50","t2b":["1x15rm@0.60","3x10+@same"],"t3":["1x20rm@0.50","3x10+@same"]},
  {"w":2,"t1":["1x8rm@0.80","2x6@0.70","1x6+@0.70"],"t2a":"4x8@0.60","t2b":["1x12rm@0.68","3x8+@same"],"t3":["1x18rm@0.50","3x10+@same"]},
  {"w":3,"t1":["1x6rm@0.85","2x4@0.75","1x4+@0.75"],"t2a":"4x6@0.70","t2b":["1x10rm@0.73","3x6+@same"],"t3":["1x16rm@0.55","3x8+@same"]},
  {"w":4,"t1":["1x4rm@0.90","2x4@0.75","1x4+@0.75"],"t2a":"5x4@0.70","t2b":["1x8rm@0.73","3x5+@same"],"t3":["1x14rm@0.65","3x8+@same"]},
  {"w":5,"t1":["1x2rm@0.95","3x2@0.80","1x2+@0.80"],"t2a":"7x2@0.80","t2b":["1x6rm@0.83","3x3+@same"],"t3":["1x12rm@0.70","3x7+@same"]},
  {"w":6,"label":"Test","t1":["1x1rm@1.00"],"t2a":null,"t2b":null,"t3":["1x10rm@0.75","3x5+@same"]},
  {"w":7,"t1":["1x6rm@0.85","4x3@0.85of1st","1x3+@0.85of1st"],"t2a":"6x5@0.70","t2b":["1x12rm@0.68","3x8+@same"],"t3":null},
  {"w":8,"t1":["1x4rm@0.90","4x2@0.85of1st","1x2+@0.85of1st"],"t2a":"5x5@0.75","t2b":["1x10rm@0.73","3x6+@same"],"t3":["1x18rm@0.50","3x10+@same"]},
  {"w":9,"t1":["1x2rm@0.95","4x1@0.85of1st","1x1+@0.85of1st"],"t2a":"5x4@0.80","t2b":["1x8rm@0.78","3x4+@same"],"t3":["1x16rm@0.55","3x8+@same"]},
  {"w":10,"t1":["1x5rm@0.85","2x2@0.90of1st","1x2+@0.90of1st"],"t2a":"6x3@0.825","t2b":["1x6rm@0.83","3x3+@same"],"t3":["1x14rm@0.65","3x8+@same"]},
  {"w":11,"t1":["1x3rm@0.92","2x1@0.90of1st","1x1+@0.90of1st"],"t2a":null,"t2b":null,"t3":null,"gaps":["t2a","t2b","t3"]},
  {"w":12,"label":"Test","t1":["1x1rm@1.00"],"t2a":null,"t2b":null,"t3":null,"gaps":["t2a","t2b","t3"]}
 ],
 "days":[
  {"day":"mon","slots":["main:squat","tier:t2a:deficit_deadlift","tier:t2b:incline_row","tier:t3:tri_pushdown","tier:t3:row_bb","tier:t3:curl_hammer"]},
  {"day":"tue","slots":["main:bench","tier:t2a:close_grip_bench","tier:t2b:shoulder_press","tier:t3:shrug","tier:t3:pec_deck","tier:t3:face_pull"]},
  {"day":"thu","slots":["main:deadlift","tier:t2a:front_squat","tier:t2b:lat_pulldown","tier:t3:leg_extension","tier:t3:one_arm_row","tier:t3:curl_ez"]},
  {"day":"fri","slots":["main:press","tier:t2a:incline_bench","tier:t2b:push_press","tier:t3:tri_pushdown","tier:t3:shrug","tier:t3:curl_incline"]}
 ],
 "diffs":["cycle_12w_vs_5w","rm_first_set_vs_fixed_tm","one_main_lift_per_day","no_cardio","tm_weekly_vs_cycle"]
}
```

#### Ejercicios nuevos para library.json

| id | Nombre | Rol |
| --- | --- | --- |
| `deficit_deadlift` | Peso muerto con déficit | V |
| `close_grip_bench` | Press banca agarre cerrado | V |
| `shoulder_press` | Press de hombros | V |
| `push_press` | Push press | V |
| `incline_row` | Remo inclinado | TH |
| `one_arm_row` | Remo a una mano | TH |
| `lat_pulldown` | Jalón al pecho | TV |
| `leg_extension` | Extensión de cuádriceps | C |
| `shrug` | Encogimientos | A |
| `pec_deck` | Pec deck | A |
| `curl_ez` | Curl con barra EZ | A |
| `curl_incline` | Curl inclinado | A |

#### Vectores de prueba de los métodos originales

Con TM de 117,5 / 107,5 / 135 / 67,5 kg (sentadilla, banca, peso muerto, press militar) y redondeo a 2,5 kg:

| Caso | Resultado esperado |
| --- | --- |
| 5/3/1 original, semana 1, sentadilla | 77,5 / 87,5 / 100 |
| 5/3/1 original, semana 1, banca | 70 / 80 / 92,5 |
| 5/3/1 original, semana 1, peso muerto | 87,5 / 102,5 / 115 |
| 5/3/1 original, semana 1, press militar | 45 / 50 / 57,5 |
| 5/3/1 original, semana 3, sentadilla | 87,5 / 100 / 112,5 |
| BBB al 50%, semana 1: sentadilla, banca, peso muerto, press | 60 / 55 / 67,5 / 35 |
| `tm_reset_90` sobre el TM de sentadilla | 105 |
| `parseSet("3x10+@same")` | 3 series, 10 repeticiones, AMRAP, base `same` |
| `parseSet("4x3@0.85of1st")` con `rmWeight` de 100 kg | 85 kg |
| `calcLoad` de `4x3@0.85of1st` sin `rmWeight` | Error con mensaje claro |

#### Criterios de aceptación del modo original

- [ ] `parseSet` acepta `rm`, `same` y `of1st`, y todos los vectores de arriba pasan.
- [ ] Los dos métodos originales cargan, se validan con zod y aparecen en la biblioteca con la etiqueta "original".
- [ ] Un método original no se puede editar; duplicarlo crea un `custom` con `basedOn`.
- [ ] Cambiar entre un original y su adaptación conserva RM, TM, factores f y logs.
- [ ] La vista de diferencias lista los `diffs` de cada par en lenguaje claro.
- [ ] Las semanas 6 y 12 de GZCL original actualizan los RM con el resultado del test y recalculan el TM al 90%.
- [ ] Las semanas con `gaps` se muestran como incompletas en la fuente y permiten al usuario agregar ejercicios.
- [ ] Los doce ejercicios nuevos están en `library.json` con su rol y funcionan como sustitutos según la regla de roles.

## Rotación de ejercicios complementarios

La app ayuda a rotar un complementario cuando se estanca, sin tocar los principales. Las reglas y las sugerencias por rol salen de la sección "Rotación de ejercicios complementarios" del documento de métodos; la app las carga desde `library.json`, no desde el código.

### Datos

```ts
interface Exercise {
  // campos existentes...
  role: 'V'|'C'|'TH'|'TV'|'H'|'L'|'A'|'K'|'G'|'P';
  altIds: string[];        // sugerencias del mismo rol, en orden de preferencia
  fatigueNote?: string;     // aviso corto que se muestra al elegir (por ejemplo, fatiga lumbar)
}

interface RotationEvent {
  id: string;
  date: string;            // ISO
  slotKey: string;         // por ejemplo "thu:acc:hip_thrust"
  fromId: string;
  toId: string;            // puede ser un id de la biblioteca o un ejercicio propio
  reason: 'stall'|'pain'|'manual';
  cycle: number;
  startLoadFactor?: number; // 0.95 en un rol V; se descarta tras calibrar f
}
```

El historial de cada ejercicio (carga, repeticiones, RIR) se guarda por `exerciseId`, no por hueco del día, para que al volver a un ejercicio rotado la app recupere su último registro.

### Reglas del motor

| Regla | Comportamiento |
| --- | --- |
| `stall_detect` | Un complementario entra en estado `stalled` cuando dos ciclos seguidos no suben carga ni repeticiones al mismo RIR. El dolor lo marca el usuario a mano |
| `rotation_suggest` | En un ejercicio `stalled`, la app muestra una tarjeta con `altIds` y la opción "elegir otro" que acepta un ejercicio propio |
| `rotation_lock` | Un ejercicio recién rotado no puede volver a marcarse `stalled` hasta cumplir dos ciclos; el primero se etiqueta "calibración" |
| `rotation_one_per_day` | Si ya hay una rotación abierta ese día, la app avisa antes de abrir otra, pero no la bloquea |
| `rotation_v_factor` | En un rol V, el sustituto arranca con `startLoadFactor` de 0,95 sobre la carga que predice el f anterior, hasta calibrar con la primera serie a RIR 2 |
| `rotation_return` | Al volver a un ejercicio rotado, la primera carga propuesta es el 90% de su último registro |
| `rotation_p_locked` | Un ejercicio de rol P no ofrece rotación |

Un ejercicio propio se acepta si el usuario le asigna un rol; la app muestra el requisito de ese rol como lista de comprobación antes de guardarlo.

### Criterios de aceptación de la rotación

- [ ] Un complementario con dos ciclos sin progreso aparece como `stalled` y muestra sus `altIds`.
- [ ] Elegir un sustituto crea un `RotationEvent` y mantiene el historial del ejercicio anterior.
- [ ] El sustituto de un rol V arranca con 0,95 de la carga predicha y deja de aplicarlo al calibrar f.
- [ ] Un ejercicio rotado no puede marcarse `stalled` durante dos ciclos.
- [ ] Volver a un ejercicio rotado propone el 90% de su última carga.
- [ ] Un ejercicio de rol P no muestra opción de rotar.
- [ ] Un ejercicio propio se guarda solo con rol asignado y comprobación del requisito.
- [ ] Cada ejercicio de `library.json` tiene `role` y al menos dos `altIds` válidos, salvo los de rol P.

## Cluster sets

La app permite convertir series tradicionales en cluster sets sin cambiar las repeticiones totales ni la carga. Las reglas, la tabla de divisiones y la evidencia están en la sección "Cluster sets" del documento de métodos.

### Extensión del DSL de series

| Token | Significado |
| --- | --- |
| `3x(1+1+1)@1.00c20` | 3 series de 3 repeticiones divididas en 3 bloques de 1, con 20 s de descanso entre bloques |
| `4x(2+3)@0.87c25` | 4 series de 5 repeticiones divididas en bloques de 2 y 3, con 25 s entre bloques |

`parseSet` devuelve `clusters: number[]` e `intraRestSec: number`. La suma de `clusters` es `reps`. Una serie sin cluster devuelve `clusters: null`.

### Transformación automática

```ts
toCluster(set: ParsedSet, intraRestSec = 25): ParsedSet
// reps 3 -> [1,1,1], 4 -> [2,2], 5 -> [3,2], 6 -> [3,3], 8 -> [4,4], 10 -> [5,5]
// sin cambios si reps <= 2, si amrap, si es single de pico, si es test o si el slot es acc
```

Cada slot tiene un interruptor `cluster` (activo o no) y la app lo guarda por método, no por ciclo. La configuración de fábrica es desactivado en todos los slots; en el método adaptado de 5/3/1, el BBB de tren inferior ofrece activarlo con una sugerencia al abrir el método.

### Interfaz

- La tarjeta de la serie muestra los bloques como casillas (por ejemplo 1 | 1 | 1) y marca cada una al completarla.
- Un temporizador de descanso corto arranca al marcar un bloque, con aviso sonoro opcional al terminar.
- El registro guarda las repeticiones totales y el RIR de la serie; las repeticiones por bloque son opcionales.
- Si el usuario desactiva el cluster, los datos históricos del slot se conservan.

### Vectores de prueba

| Entrada | Salida esperada |
| --- | --- |
| `toCluster("3x3@1.00")` | `3x(1+1+1)@1.00c25` |
| `toCluster("4x5@0.87")` | `4x(3+2)@0.87c25` |
| `toCluster("3x8@0.50")` | `3x(4+4)@0.50c25` |
| `toCluster("1x5+@0.85")` | sin cambios (AMRAP) |
| `toCluster("1x1@0.95")` | sin cambios (single) |
| `toCluster("2x2@0.90")` | sin cambios (2 repeticiones o menos) |
| `parseSet("4x(2+3)@0.87c25")` | 4 series, `clusters` \[2,3\], `reps` 5, `intraRestSec` 25 |

### Criterios de aceptación de los cluster sets

- [ ] `parseSet` acepta la notación de cluster y rechaza una suma de bloques distinta de `reps`.
- [ ] `toCluster` pasa todos los vectores de arriba.
- [ ] Activar el cluster en un slot no cambia la carga calculada ni las repeticiones totales.
- [ ] Las AMRAP, los singles y los tests nunca se convierten, aunque el usuario active el interruptor del slot.
- [ ] El temporizador de descanso corto arranca al completar un bloque y no al completar la serie.
- [ ] Desactivar el cluster conserva los registros anteriores del slot.
