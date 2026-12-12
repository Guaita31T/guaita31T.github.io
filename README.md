# 🔥 Guaita31T (v2.1.1)

**Aplicació Web Progressiva (PWA) per a la triangulació col·laborativa en temps real de columnes de fum i detecció primerenca d'incendis forestals en coordenades oficials ETRS89 UTM Fus 31T.**

Dissenyada específicament per al protocol operatiu del **Programa de Vigilància d'Incendis (PVI / PICFOR)** de la Diputació de Barcelona, Guardes de Parcs Naturals, ADF i participació ciutadana controlada.

---

## 🚀 Funcionalitats principals

### 1. Arquitectura Multi-Rol
* **Coordinació / Sala de Control (CeCor / Tècnics PVI):** Tauler cartogràfic en temps real, filtratge per sector i comarca, validació/descart/reponderació de visuals, agrupació d'entrades pendents, gestió d'estats d'incident i exportació immediata (text estructurat per ràdio/WhatsApp, enllaços directes a ICGC Vissir i Google Maps, CSV, JSON i informe imprimible).
* **Vigilant / Professional (Torres fixes, Unitats mòbils PVI, Guardes de Parc):** Captura ràpida per GPS (**ETRS89 UTM 31T**) o catàleg de 8 torres de referència de la província de Barcelona, **brúixola tàctica 3D sense *gimbal lock***, visor de càmera **HUD** amb segell fotogràfic automàtic i fitxa tàctil de **Cant de Columna** (protocol PVI).
* **Ciutadà / Civil:** Flux simplificat en 3 passos sense registre, avís prioritari del **112**, càmera HUD i control anti-spam en client i servidor (60 s per dispositiu). Les visuals entren aïllades com a *Pendent de validació*.

### 2. Nucli Geodèsic i Triangulació Ponderada (`js/core/geo-math.js`)
* **Projecció nativa exacta (offline):** Conversió directa i inversa WGS84/ETRS89 ↔ **UTM 31T (EPSG:25831)** mitjançant sèrie de Krüger de 4t ordre (precisió < 1 mm).
* **Correcció automàtica d'azimut:** Aplica en segon pla la declinació magnètica local (`+1,9°`) i la convergència de meridians per obtenir l'azimut real de quadrícula UTM.
* **Algoritme IRLS (Mínims Quadrats Ponderats Iteratius):** Pondera cada visual per rol, precisió GPS, antiguitat temporal i variància lateral física segons distància.
* **Control de qualitat geomètrica:** Calcula l'el·lipse d'error al 95%, alerta de geometria desfavorable (**GDOP**, angle de tall < 15°), valida semirectes frontals i exclou automàticament visuals discrepants (**Outliers** via *Leave-One-Out*).
* **Blindatge híbrid (Oficial vs. Preliminar):** Les visuals ciutadanes pendents mai alteren una triangulació oficial; sense visuals professionals, ≥ 2 avisos ciutadans coherents generen una *Triangulació Preliminar (No Confirmada)* que passa automàticament a *Oficial* en entrar una confirmació professional.

### 3. Brúixola Tàctica 3D i Visor HUD (`js/hardware/compass-hud.js`)
* **Sense *gimbal lock*:** Prioritza `AbsoluteOrientationSensor` (quaternions de fusió de maquinari) amb fallback universal a matriu de rotació 3D ($R_z R_x R_y$) projectant el vector òptic de la càmera posterior `(0, 0, -1)` al pla ENU, i ancoratge específic per a iOS (`webkitCompassHeading`).
* **Filtre de pas baix circular adaptatiu (EMA):** Elimina el tremolor del pols en apuntar quiet sense introduir retard en girs ràpids.
* **Bloqueig de rumb (`🔒 Congelar 1,5 s`):** Promitja una ràfega durant 1,5 s, calcula la dispersió angular (`±σ°`) i estampa coordenades, rumb, inclinació i hora sobre la foto.

### 4. Cartografia Oficial ICGC i Mode 100% Offline
* Capes base **ICGC Topogràfic**, **ICGC Ortofoto** i **OpenStreetMap** amb memòria cau de tessel·les al Service Worker (`sw.js`).
* **Radar Vectorial Offline (SVG):** Operatiu sense cobertura ni mapes base.
* **Cua local IndexedDB:** Desa visuals sense xarxa i les sincronitza automàticament en recuperar cobertura.
* **Mode Dia (DIBA alt contrast)** i **Mode Nit (pissarra baixa fatiga visual)**.

---

## 🛠️ Desplegament i ús

### A. Mode Simulador DIBA (sense servidor)
Si `js/config/supabase-config.js` té `url` i `anonKey` buits, la PWA arrenca automàticament en **Mode Simulador** amb 3 escenaris precàrregats de la província de Barcelona i sincronització entre pestanyes via `BroadcastChannel`.

1. Puja el contingut del repositori a **GitHub**.
2. Activa **Settings → Pages → Branch: `main` / `(root)`**.
3. Obre la URL HTTPS al mòbil o a l'ordinador (HTTPS obligatori per a GPS, brúixola 3D, càmera HUD i instal·lació PWA).

### B. Mode Producció en Temps Real (Supabase + PostGIS + RLS)
1. Crea un projecte a [Supabase](https://supabase.com) (regió EU West / Frankfurt).
2. Executa `supabase/01_schema_rls_realtime.sql` a **SQL Editor** (crea taules PostGIS EPSG:25831, polítiques RLS per rols, control anti-spam, auditoria immutable, bucket privat `sightings-photos` i les 8 torres reals).
3. Crea els usuaris professionals a **Authentication → Users** (amb *Auto Confirm User*) i assigna'ls el rol a `public.profiles`:
   ```sql
   INSERT INTO public.profiles (id, callsign, role, sector_id)
   VALUES ('<USER_UID>', 'CECOR-BCN', 'coord', 'METRO_NORD');