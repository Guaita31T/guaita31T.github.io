# Guaita31T (v3.5.0)

**Aplicació Web Progressiva (PWA) 100% offline-first per a la triangulació col·laborativa en temps real de columnes de fum i detecció primerenca d'incendis forestals en coordenades oficials ETRS89 UTM Fus 31T (EPSG:25831).**

Dissenyada específicament com a eina operativa interna per al **Programa de Vigilància d'Incendis (PVI / PICFOR)** de la Diputació de Barcelona, Guardes de Parcs Naturals, torres de guaita i ADF — amb un mòdul de participació ciutadana opcional desactivat per defecte.

---

## Arquitectura i Funcionalitats Clau (v3.5.0)

### 1. Mode Intern per Defecte i Control d'Accés (RBAC + RLS Endurit)
* **Eina 100% interna per defecte (`citizenPortalEnabled: false`):** Els usuaris sense sessió veuen una pantalla institucional neta d'accés restringit amb accés prioritari directe al **112** i els portals **Accés Vigilant / Agent** i **Accés Coordinació**. El portal ciutadà (wizard 3 passos + anti-spam + Edge Function) resta disponible com a mòdul opcional activable per configuració (`js/config/env.js`).
* **Vigilant / Agent, Torre Fixa, Guarda de Parc i ADF (`pvi`, `tower`, `park_ranger`, `adf`):** Compte individual amb indicatiu bloquejat des de `public.profiles`, captura per càmera **HUD 3D** amb segell fotogràfic, descripció tàctil opcional de la columna (sense camps preseleccionats) i cua local IndexedDB.
* **Coordinació / Sala de Control (`coord`):** Tauler de 3 columnes amb safata intel·ligent (*z-score* adaptatiu + creuament sobre 1 visual), **Arxiu de visuals descartades** recuperable en 1 clic, **+ Visual per Ràdio**, **Catàleg dinàmic de 21 torres** (CRUD + CSV), **Fusió d'incidents**, **Estadístiques KPIs**, **Mode Demo Interactiu** (`DIBA2027`, 14 passos en sandbox) i **Gestió completa de Personal**.
* **Visor Directe de Focus ICGC (`?focus=lat,lon`):** Sempre accessible sense login per despatxar equips d'extinció amb marcador exacte, cercle 95%, GPS en directe, GPX 1.1 i Codi QR offline.

### 2. Gestió d'Altes, Baixes i Canvis de Torn sense tocar Supabase
* **Panell de Personal integrat (`coord-modals.js` + Edge Function `manage-staff-users`):** Permet donar d'alta correus i contrasenyes nous (amb generador criptogràfic), importar lots d'altes i baixes massives via **CSV** (`email,password,callsign,role,sector_id,is_active`), filtrar per sector i executar **baixes massives per sector/torn** en 1 clic (sense afectar mai els comptes de Coordinació).
* **Integració amb directori corporatiu:** L'arquitectura d'autenticació sobre Supabase Auth és compatible de forma nativa amb **SAML 2.0 / OIDC** (Microsoft Entra ID / Azure AD / Keycloak) per a desplegaments institucionals.

### 3. Nucli Geodèsic Blindat, Sensors 3D i Offline-First
* **Nucli matemàtic (`js/core/geo-math.js`):** Projecció Krüger 4t ordre ETRS89 UTM 31T (< 1 mm), validació de domini (`isValidUtm31T` / `isInsideZone31T`), solver IRLS invariant a l'escala amb control de línia base per parells (`short_baseline`), límit oficial 60 km (`too_far`), el·lipse 95% sense doble penalització i filtre iteratiu d'outliers LOO (*stepwise*).
* **Brúixola 3D i Radar SVG (`compass-hud.js`, `offline-radar.js`):** Quaternions validats, correcció de Nord Vertader a iOS (`webkitCompassHeading` sense doble declinació), filtre circular EMA blindat i Radar Vectorial SVG offline amb motor anti-solapament d'etiquetes (`computeRadarLabelLayout`).
* **Arrencada en fred 100% offline:** Llibreries Leaflet 1.9.4 i Supabase JS v2 servides localment des de `./vendor/`, perfil autenticat en cau IndexedDB (`cached_auth_profile`) i Service Worker `v3.5.0`.
* **Geocodificació oficial sense Nominatim (`geocoder-service.js`):** Consulta primària PostGIS RPC (`public.get_municipi_by_utm31t` sobre `public.municipis` en EPSG:25831) amb fallback automàtic al Geocodificador Invers oficial de l'ICGC.
* **Seguretat XSS i Immutabilitat Forense:** Mòdul `js/utils/sanitize.js` aplicat a totes les vistes, popups i informes; polítiques RLS endurides (`06_rls_hardening.sql`) amb `sightings` i `incident_audit_log` immutables (sense `DELETE`).

---

## Separació de Configuració d'Entorn (`js/config/env.js`)
Les credencials d'entorn estan desacoblades del codi font base:
1. Copia `js/config/env.example.js` a `js/config/env.js`.
2. Configura `supabaseUrl`, `supabaseAnonKey` (només clau pública `anon`/`publishable`, mai `service_role`) i els `featureFlags`:
   * `citizenPortalEnabled`: `false` (recomanat per a ús intern PVI/DIBA) o `true` (activa el canal ciutadà opcional).
   * `citizenEdgeFunctionName`: `''` o `'submit-citizen-sighting'` (si s'activa el canal ciutadà amb rate limit per IP/Turnstile).
   * `staffAdminEdgeFunctionName`: `'manage-staff-users'`.

---

## Desplegament i Verificació

### 1. Descàrrega de llibreries locals `./vendor/` (PowerShell)
Executa dins la carpeta arrel `guaita31t/` abans de pujar a GitHub Pages o servidor corporatiu:
```powershell
New-Item -ItemType Directory -Force -Path ".\vendor\leaflet", ".\vendor\supabase" | Out-Null
Invoke-WebRequest -Uri "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" -OutFile ".\vendor\leaflet\leaflet.css"
Invoke-WebRequest -Uri "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" -OutFile ".\vendor\leaflet\leaflet.js"
Invoke-WebRequest -Uri "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js" -OutFile ".\vendor\supabase\supabase.min.js"
```

### 2. Scripts SQL a Supabase (ordre recomanat)
1. `supabase/01_schema_rls_realtime.sql` — Esquema base PostGIS, triggers, RLS i 21 torres.
2. `supabase/04_substituir_torres_reals.sql` — (Opcional) Sincronització neta de les 21 torres reals.
3. `supabase/05_municipis_postgis.sql` — Taula `public.municipis` (EPSG:25831) + RPC `get_municipi_by_utm31t`.
4. `supabase/06_rls_hardening.sql` — Enduriment RLS (`incidents` només `coord`, `sightings` blindat, immutabilitat forense i `ip_hash`).

### 3. Edge Functions (Supabase CLI)
```bash
supabase functions deploy manage-staff-users
# Opcional, només si s'activa el portal ciutadà:
supabase functions deploy submit-citizen-sighting --no-verify-jwt
```

### 4. Suite de Tests Unitaris (Node 18+, zero dependències)
```bash
node --test tests/geo-math.test.mjs tests/sensors-and-data.test.mjs
```

---

## Registre de Versió `v3.4.2` (Tancament Pre-Auditoria)
* **Gestió integral de personal sense consola Supabase:** Edge Function `manage-staff-users` (altes individuals, importació massiva CSV d'altes/baixes, baixa massiva per sector i reset de contrasenya) integrada als 3 adaptadors (Supabase, Simulador i Mode Demo) i al modal de Personal.
* **Desacoblament d'entorn:** Separació de URL/claus a `js/config/env.js` (+ plantilla `js/config/env.example.js` i `.gitignore`).
* **Mode intern PVI per defecte:** `citizenPortalEnabled: false` per defecte, presentant la pantalla institucional d'accés restringit amb avís directe al 112.
* **Unificació de versió i neteja UTF-8:** Font única `APP_VERSION = '3.4.2'` importada per tots els serveis i exportadors, totes les capçaleres `@version`, `sw.js` i `README.md` unificats a `3.4.2`, i verificació UTF-8 neta (sense BOM ni *mojibake*) de tots els fitxers.

### Millores `v3.4.2` (Coherència RPI, Simulador Manual Demo i Animacions Tàctiques)
* **Unificació legal RPI:** Totes les capçaleres del codi font (`.js`, `.mjs`, `.ts`, `.sql`) i el diàleg *Quant a Guaita31T* (`pwa-install.js`) utilitzen exactament la mateixa declaració jurídica (*«Obra registrada al Registre de la Propietat Intel·lectual (RPI)»*).
* **Simulació manual de visuals en Mode Demo (`coord-modals.js`, `coord-view.js`, `auth-service.js`):** Nou modal **«+ Simular visual (Agent / Ciutadà)»** a la barra del Mode Demo amb selecció de perfil (Ciutadà pendent, Vigilant/Agent, Torre, Guarda), clic al mapa per situar observador i punt de fum (auto-rumb), apuntament a l'incident actiu i desviació angular configurable per provar el detector d'Outliers LOO; a més, dins el Mode Demo es desbloquegen temporalment les pestanyes **Vigilant / Agent** i **Ciutadà** (sense límit de 60 s) per fer proves reals directament cap a la safata simulada.
* **Suite d'animacions tàctiques (`css/components.css`, `css/hud.css`, `map-engine.js`, `offline-radar.js`, `confirm-overlay.js`):** Micro-interaccions spring a botons/pills/targetes, modals amb desenfocament i pop-in, toasts amb barra de progrés i sortida fluida, confirmació SVG amb traçat animat del check + ripple, balisa sonar polsant al focus del mapa Leaflet, escombrat radar giratori subtil i pols al Radar Offline SVG, i suport complet a `prefers-reduced-motion`.

### Millores `v3.4.2` (Eliminació individual de personal i Plantilla CSV Excel en català)
* **Eliminació individual d'usuaris (`manage-staff-users` + `coord-modals.js` + `sync-service.js`):** Afegida l'acció `delete_user` a l'Edge Function (amb protecció contra auto-eliminació i preservació íntegra de `sightings` i `incident_audit_log`) i el botó **Eliminar** a cada fila del panell de Personal (operatiu en producció, Simulador i Mode Demo).
* **Plantilla CSV Excel neta en català (`towers-catalog.js`, `coord-modals.js`):** Exportació en UTF-8 amb BOM (`;`) perquè Excel obri directament les 6 columnes alineades (`Correu;Contrasenya;Indicatiu;Rol;Sector;Estat`) amb valors llegibles (*Vigilant*, *Torre*, *Guarda de Parc*, *Metropolità Nord*, *Actiu*, *Bloquejat*) i parser retrocompatible amb el format tècnic.

### Millores `v3.4.2` (Control del Portal Ciutadà des de Coordinació Especial)
* **Interruptor real en servidor sense tocar Supabase (`supabase/07_app_settings_portal_control.sql`):** Nova taula global `public.app_settings` amb Realtime, columna `is_admin` (Coordinació Especial) a `public.profiles` amb trigger anti-escalada de privilegis, auditoria forense automàtica (`APP_SETTING_CHANGED`) i tancament real de les polítiques RLS anònimes (`sightings_insert_citizen_anon`, `photos_upload_citizen_folder`) i de l'Edge Function `submit-citizen-sighting`.
* **Disseny asimètric de seguretat (`coord-modals.js`, `coord-view.js`):** Per **activar** el portal ciutadà, un Coordinador Especial ha de revisar l'avís de seguretat (112, falses alarmes, moderació, protecció anti-abús), marcar les 3 caselles de responsabilitat, escriure un motiu operatiu i teclejar la frase exacta `ACTIVAR PORTAL CIUTADA`. Per **tancar-lo**, disposa d'un botó immediat d'1 clic que torna tota la plataforma a mode intern a l'instant.

### Correcció `v3.4.2` (Capa `z-index` dels avisos Toast)
* **Notificacions visibles sobre qualsevol modal (`css/components.css`):** Apujat `z-index` de `.toast-container` de `2000` a `4000` (per sobre de modals `2500–2700`, visor HUD `3000`, tutorial Demo `3150` i pantalla de confirmació `3500`) amb `pointer-events: none` perquè els avisos de confirmació i error surtin sempre nítids en primer pla sense quedar difuminats darrere el fons dels modals.

### Ajust `v3.4.2` (Codi d'accés Mode Demo `DIBA2027`)
* **Actualització d'any de presentació (`js/ui/demo-tour.js`):** Actualitzat el codi d'activació del Mode Demo a **`DIBA2027`** i alineats els codis dels escenaris simulats a `DEMO-2027-0101`, `DEMO-2027-0102` i `DEMO-2027-0103`.

### Millores `v3.4.2` (Paginació real sense tall de 150/500, 0 visuals òrfenes i Filtre de Campanya)
* **Paginació real PostgREST amb `.range()` (`js/services/sync-service.js`):** Eliminat el límit fix de 150 incidents i 500 visuals a `pullRemoteSnapshot()`. Ara descarrega en blocs paginats de 1.000 registres (`fetchAllPages`), garanteix sempre el 100% d'incidents actius i vincula per lots (`chunkArray`) **totes** les visuals de cada incident carregat més la safata pendent, eliminant incidents orfes.
* **Signatura per lots de fotografies (`hydrateSightingsBatch`) i caché atòmica IndexedDB (`replaceOperationalSnapshot`):** Signa les fotografies de Storage en lots de 100 amb caché de TTL i actualitza IndexedDB en una sola transacció ràpida.
* **Selector de Campanya / Rang de dates (`coord-view.js`, `coord-modals.js`, `state.js`):** Permet alternar entre *Campanya actual*, *Últims 30 dies*, *Campanya anterior*, *Tot l'històric* o *Rang personalitzat* tant a la barra d'Incidents com al modal d'**Estadístiques de Campanya** (incloent-hi CSV Excel en UTF-8 BOM i informe imprimible).
* **Índexs temporals recomanats (`supabase/08_pagination_indexes.sql`):** Script SQL opcional i re-executable per accelerar les consultes paginades per rang de dates a Supabase.

### Novetats `v3.4.2` (Vista 3D Tàctica per a Coordinació · Relleu Real)
* **Motor 3D complementari (`js/map/terrain-3d.js`, `map-engine.js`, `coord-view.js`):** Nou botó **Vista 3D** a la barra cartogràfica de Sala de Control basat en **MapLibre GL JS** carregat sota demanda des de `./vendor/maplibre/` (zero CDN externs, llicència BSD-3-Clause).
* **Relleu 3D real amb cartografia oficial ICGC:** Projecta les capes oficials **ICGC Ortofoto**, **ICGC Topogràfic** o **OSM** sobre tessel·les DEM Terrarium amb ombrejat topogràfic (*hillshade*), exageració vertical ajustable (`1× / 1.4× / 2×`) i lectura en directe de coordenades `ETRS89 UTM 31T` + cota aproximada del terreny (`~XXX m`).
* **Perspectiva directa des de cada torre / observador i Òrbita 360°:** Permet situar la càmera darrere qualsevol torre o agent de l'incident mirant directament al llarg del seu raig cap al focus triangulat per inspeccionar carenes i valls en 3D, a més d'un mode **Òrbita 360°** pensat per a pantalles de Sala i presentacions institucionals.
* **Degradació segura i memòria cau offline (`sw.js`):** Si el dispositiu no té WebGL o encara falten els 2 fitxers a `./vendor/maplibre/`, mostra un avís clar amb botó de retorn a 2D sense afectar Leaflet ni el Radar Offline SVG; un cop visitades, les tessel·les DEM i la llibreria local es guarden al Service Worker.

### Novetats `v3.4.2` (Correu de benvinguda i activació per enllaç d'un sol ús · Via 1 + Opció A)
* **Alta segura sense contrasenyes en text pla (`manage-staff-users/index.ts`, `coord-modals.js`, `sync-service.js`):** En crear un usuari nou (individualment o per CSV amb la columna *Contrasenya* buida), `manage-staff-users` envia via SMTP de Supabase (`inviteUserByEmail`) un correu de benvinguda amb la guia d'ús i un enllaç personal d'un sol ús. Inclou també el botó **Enllaç clau** a cada fila de Personal per reenviar la invitació o enviar un enllaç de restabliment.
* **Pantalla d'activació i creació de contrasenya (`js/ui/auth-modal.js`, `js/services/auth-service.js`, `js/app.js`):** En clicar l'enllaç del correu (`type=invite` o `type=recovery`), Guaita31T mostra automàticament el diàleg per definir la contrasenya personal (mín. 8 caràcters), neteja els tokens de l'URL i inicia la sessió operativa. També inclou autorecuperació (*«Has oblidat la contrasenya?»*) al modal d'accés.
* **Plantilla HTML institucional llesta per a Supabase (`supabase/email_template_benvinguda_rpi.html`):** Plantilla responsive amb els colors corporatius, indicatiu oficial, rol, sector, botó d'activació i guia ràpida de 4 passos per enganxar directament a *Authentication → Email Templates → Invite user*.

### Novetats `v3.4.2` (Importació nativa d'Excel `.xlsx`, Plantilla Oficial i Previsualització de Correus)
* **Lector natiu `.xlsx` sense dependències (`js/utils/xlsx-reader.js`):** Llegeix directament fitxers Excel moderns (`.xlsx` d'Excel, LibreOffice o Google Sheets) mitjançant `DecompressionStream('deflate-raw')` sense afegir cap llibreria externa ni CDN.
* **Plantilla oficial d'Excel amb desplegables i resum (`assets/templates/guaita31t_plantilla_personal.xlsx`):** Descarregable amb un clic des de **Coordinació → Personal → Plantilla Excel (.xlsx)** (i disponible offline via Service Worker). Inclou 3 pestanyes (*Personal* amb desplegables de Rol, Sector i Estat + format condicional, *Resum* amb fórmules i gràfic, i *Instruccions*).
* **Pantalla de previsualització i informe de resultat (`js/ui/coord-modals.js`, `towers-catalog.js`):** Abans d'enviar cap correu mostra quantes altes noves, quants correus de benvinguda ENS, quantes actualitzacions/baixes i quins errors o duplicats hi ha fila per fila.
* **Control de ritme SMTP i recompte d'enviaments (`manage-staff-users/index.ts`, `sync-service.js`):** Nova acció `list_staff_emails` per identificar comptes existents abans d'importar, pausa de 250 ms entre invitacions SMTP per evitar bloquejos de ràfega en lots grans i retorn detallat fila per fila (`invitesSent` + `results`).

### Novetats `v3.5.0` (Integració nativa de les ADF — Agrupacions de Defensa Forestal)
* **Rol operatiu dedicat `adf` (PostgreSQL / RLS / Edge Function / Nucli geodèsic):** Nou valor `'adf'` a l'`ENUM public.user_role` amb script incremental idempotent (`supabase/09_rol_adf.sql`), actualització completa de polítiques RLS (`incidents`, `sightings`, `storage.objects`), perfil propi a `ROLE_PROFILE` (`±3,0°`, pes base `0,78`, etiqueta `ADF`) i suport a l'Edge Function `manage-staff-users` (altes ENS, importació massiva i baixa per rol).
* **Gestió independent d'ADF a Sala de Control (`coord-modals.js`, `field-view.js`, `auth-modal.js`):** Selector de filtre per rol al panell de Personal (`Tots els rols`, `Vigilant / Agent`, `Torre / Guaita`, `Guarda de Parc`, `ADF`, `Coordinació`) amb baixa massiva segmentada per sector i rol, suport a `+ Visual per Ràdio`, Arxiu de descartades, Estadístiques i Mode Demo (`ADF-247`).
* **Plantilla oficial Excel `.xlsx` i CSV actualitzats (`guaita31t_plantilla_personal.xlsx`, `towers-catalog.js`):** Desplegable de rol ampliat amb `ADF`, fila d'exemple `ADF-247`, pestanya `Resum` i gràfic actualitzats amb comptador propi d'ADF.
* **Service Worker `v3.5.0` (`sw.js`):** Actualització neta de la memòria cau (`guaita31t-shell-v3.5.0`).
