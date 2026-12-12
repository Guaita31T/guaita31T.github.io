# 🔥 Guaita31T (v2.3.0)

**Aplicació Web Progressiva (PWA) per a la triangulació col·laborativa en temps real de columnes de fum i detecció primerenca d'incendis forestals en coordenades oficials ETRS89 UTM Fus 31T.**

Dissenyada específicament per al protocol operatiu del **Programa de Vigilància d'Incendis (PVI / PICFOR)** de la Diputació de Barcelona, Guardes de Parcs Naturals, ADF i participació ciutadana controlada.

---

## 🚀 Funcionalitats principals

### 1. Control d'Accés per Rols (RBAC UI + Seguretat RLS)
En mode producció (Supabase), l'aplicació adapta automàticament les vistes permeses segons la sessió iniciada:
* **Sense sessió (Ciutadà):** Obre directament el flux ciutadà en 3 passos + avís del **112**. Les pestanyes de Coordinació i Vigilant / Agent queden ocultes i el rol `anon` no té permís de lectura sobre cap incident ni foto.
* **Vigilant / Professional (`tower`, `pvi`, `park_ranger`):** En iniciar sessió via **Accés Staff** (o amb `/?staff=1`), accedeix exclusivament a la vista de camp amb el seu indicatiu oficial bloquejat des de `public.profiles`.
* **Coordinació / Sala de Control (`coord`):** Accés complet al tauler cartogràfic, validació/descart/reponderació de visuals, agrupació d'entrades, gestió d'estats i exportació (Ràdio/WhatsApp, ICGC, Maps, CSV, JSON, informe imprimible).
* **Tancament de sessió segur:** En sortir, s'esborren automàticament les dades operatives en memòria i a IndexedDB, i es tanca el canal Realtime.

### 2. Nucli Geodèsic i Triangulació Ponderada (`js/core/geo-math.js`)
* **Projecció nativa exacta (offline):** WGS84/ETRS89 ↔ **UTM 31T (EPSG:25831)** mitjançant sèrie de Krüger de 4t ordre (precisió < 1 mm).
* **Correcció automàtica d'azimut:** Aplica en segon pla la declinació magnètica local (`+1,9°`) i la convergència de meridians del Fus 31T.
* **Algoritme IRLS (Mínims Quadrats Ponderats Iteratius):** Pondera cada visual per rol, precisió GPS, antiguitat temporal i variància lateral física.
* **Control geomètric:** El·lipse d'error al 95%, alerta **GDOP** (angle de tall < 15°), validació frontal de semirectes i exclusió automàtica d'**Outliers** (*Leave-One-Out*).
* **Blindatge híbrid (Oficial vs. Preliminar):** Les visuals ciutadanes pendents mai alteren una triangulació oficial; sense visuals professionals, ≥ 2 avisos ciutadans coherents generen una *Triangulació Preliminar (No Confirmada)*.

### 3. Brúixola Tàctica 3D i Visor HUD (`js/hardware/compass-hud.js`)
* **Sense *gimbal lock*:** Prioritza `AbsoluteOrientationSensor` (quaternions) amb fallback universal a matriu de rotació 3D ($R_z R_x R_y$) projectant el vector òptic de la càmera posterior `(0, 0, -1)` al pla ENU, i estabilització específica per a iOS.
* **Filtre de pas baix circular adaptatiu (EMA):** Elimina el tremolor del pols sense afegir retard en girs ràpids.
* **Captura directa amb segell:** Estampa sobre la fotografia l'indicatiu, data/hora, coordenades ETRS89 UTM 31T, rumb i inclinació.

### 4. Cartografia Oficial ICGC i Mode 100% Offline
* Capes **ICGC Topogràfic**, **ICGC Ortofoto** i **OpenStreetMap** amb caché de tessel·les al Service Worker (`sw.js`).
* **Radar Vectorial Offline (SVG)** i cua local **IndexedDB** amb sincronització automàtica en recuperar cobertura.
* **Mode Dia (paleta DIBA alt contrast)** i **Mode Nit (pissarra baixa fatiga visual)**.

---

## 🛠️ Desplegament i ús

### A. Mode Producció en Temps Real (Supabase + PostGIS + RLS)
1. Executa `supabase/01_schema_rls_realtime.sql` a **SQL Editor** de Supabase.
2. Crea els usuaris operatius a **Authentication → Users** (amb *Auto Confirm User*) i assigna'ls el rol a `public.profiles`:
   ```sql
   INSERT INTO public.profiles (id, callsign, role, sector_id)
   VALUES ('<USER_UID>', 'CECOR-BCN', 'coord', 'METRO_NORD');
   ```
3. Configura `url` i `anonKey` a `js/config/supabase-config.js` i publica a **GitHub Pages**.
4. **Accés ciutadà:** URL principal (`https://.../`). **Accés ràpid personal operatiu:** `https://.../?acc=agent` (Agents) o `https://.../?acc=coord` (Coordinació).

### B. Mode Simulador DIBA (sense servidor)
Si `url` i `anonKey` a `js/config/supabase-config.js` es deixen buits, l'app habilita les 3 pestanyes en mode demostració local via `BroadcastChannel`.

---

## 📄 Autoria i Propietat Intel·lectual
* **Autor i titular dels drets:** Lluís Calsina Pipó — *Guaita31T*
* **Copyright:** © 2026 Lluís Calsina Pipó. Tots els drets reservats.
* **Llicència:** Programari propietari preparat per a inscripció al **Registre de la Propietat Intel·lectual (RPI)**.
