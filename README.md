# Guaita31T (v2.5.0)

**Aplicació Web Progressiva (PWA) per a la triangulació col·laborativa en temps real de columnes de fum i detecció primerenca d'incendis forestals en coordenades oficials ETRS89 UTM Fus 31T.**

Dissenyada específicament per al protocol operatiu del **Programa de Vigilància d'Incendis (PVI / PICFOR)** de la Diputació de Barcelona, Guardes de Parcs Naturals, ADF i participació ciutadana controlada.

---

## Funcionalitats principals (v2.5.0)

### 1. Control d'Accés Diferenciat per Rols (RBAC UI + Seguretat RLS)
* **Sense sessió (Ciutadà):** Interfície institucional neta en 3 passos sense emojis, accés directe `tel:112`, càmera HUD i control anti-spam en client i servidor (60 s per dispositiu).
* **Vigilant / Agent (`pvi`, `tower`, `park_ranger`):** Accés individual via **Accés Agent** (`?acc=agent`), indicatiu oficial bloquejat des de `public.profiles`, captura per càmera HUD 3D, protocol tàctil **Cant de Columna** i enviament directe a la safata de Sala de Control.
* **Coordinació / Sala de Control (`coord`):** Accés exclusiu via **Accés Coordinació** (`?acc=coord`) directament al tauler operatiu.

### 2. Intel·ligència Operativa i Nucli Geodèsic (`js/core/geo-math.js`)
* **Projecció nativa exacta (offline):** WGS84/ETRS89 ↔ **UTM 31T (EPSG:25831)** per sèrie de Krüger de 4t ordre (< 1 mm) amb declinació magnètica (`+1,9°`) i convergència de meridians aplicades en segon pla.
* **Triangulació ponderada IRLS:** El·lipse d'error al 95%, control **GDOP** (angle de tall < 15°), validació frontal de semirectes, filtre automàtic d'**Outliers** (*Leave-One-Out*) i blindatge híbrid **Oficial vs. Preliminar**.
* **Suggeriment de confirmació per ràdio:** Calcula automàticament les 2 millors torres del catàleg (rumb UTM exacte, distància en km i angle de tall estimat) per demanar creuament immediat per emissora.
* **Associació suggerida a la safata pendent:** Detecta quan una visual entrant coincideix (< 1,5 km perpendiculars i <= 12°) amb un incident actiu i permet agrupar-la en 1 clic.
* **Gestió neta de safata i eliminació forense:** Descart individual o massiu (**Buidar safata**) i eliminació d'incidents arxivant les visuals associades com a `descartada` sense retornar-les a pendents.

### 3. Exportació SIG, Auditoria i Avís Acústic
* **Exportació immediata:** Text estructurat per ràdio/WhatsApp, enllaços a **ICGC Vissir** i **Google Maps**, descàrrega **KML** (Google Earth Pro / QGIS), **GeoJSON**, **CSV**, **JSON** i **Informe imprimible**.
* **Historial d'auditoria visible:** Mostra al peu de cada incident la traçabilitat completa (`incident_audit_log`) amb indicatiu de l'operador, hora i detall del canvi.
* **Avís acústic discret (Web Audio API):** To bitonal suau i parpelleig de la safata en rebre una visual nova en temps real, amb botó **So ON / Silenci** a la barra superior.

### 4. Brúixola Tàctica 3D i Mode 100% Offline
* **Sense *gimbal lock*:** `AbsoluteOrientationSensor` (quaternions) + fallback a matriu de rotació 3D ($R_z R_x R_y$) sobre la càmera posterior `(0, 0, -1)` + filtre de pas baix circular adaptatiu.
* Capes oficials **ICGC Topogràfic**, **ICGC Ortofoto**, **OpenStreetMap**, **Radar Vectorial Offline (SVG)** i cua **IndexedDB** amb sincronització automàtica.

---

## Autoria i Propietat Intel·lectual
* **Autor i titular dels drets:** Lluís Calsina Pipó — *Guaita31T*
* **Copyright:** © 2026 Lluís Calsina Pipó. Tots els drets reservats.
* **Llicència:** Programari propietari preparat per a inscripció al **Registre de la Propietat Intel·lectual (RPI)**.
