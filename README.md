# Guaita31T (v3.2.5)

**Aplicació Web Progressiva (PWA) per a la triangulació col·laborativa en temps real de columnes de fum i detecció primerenca d'incendis forestals en coordenades oficials ETRS89 UTM Fus 31T.**

Dissenyada específicament per al protocol operatiu del **Programa de Vigilància d'Incendis (PVI / PICFOR)** de la Diputació de Barcelona, Guardes de Parcs Naturals, ADF i participació ciutadana controlada.

---

## Funcionalitats principals (v3.2.5)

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

## Millores v3.2.5 (Versió definitiva pre-RPI)
* **Etiquetes ortogràficament netes (`js/core/labels.js`):** Estats d'incident (*Detectat, En verificació, Confirmat, Falsa alarma, Tancat*), validacions i Cant de Columna sense barres baixes a tota la interfície i exportacions.
* **Despatx directe a Equips d'Emergència (`Enviar ubicació a Equips d'Emergència`):** Enviament en 1 clic per WhatsApp, compartir natiu, porta-retalls i descàrrega **GPX 1.1** (OsmAnd / OruxMaps / Garmin), amb coordenades ETRS89 UTM 31T, ruta carretera Google Maps i topogràfic forestal ICGC Vissir.
* **Radar Vectorial Offline millorat (`js/map/offline-radar.js`):** Retall `<clipPath>` net dins el marc, torres de referència del catàleg, anells de distància (2/5/10 km), cons d'error angular (`±σ`) i barra d'escala.
* **Visor GIS i gestió de campanya:** Coordenades ETRS89 UTM 31T en directe sota el cursor al mapa, detecció automàtica del terme municipal del focus (`js/services/geocoder-service.js`) i filtre **Actius / Tots / Arxivats** a la columna d'incidents.

## Millores v3.2.5 (Flux Ciutadà Guiat i Confirmació a Pantalla Completa)
* **Flux ciutadà pantalla per pantalla (`js/ui/citizen-view.js`):** 3 pantalles independents amb barra de progrés (*1. Ubicació GPS → 2. Direcció amb càmera o graus de brúixola física → 3. Revisió i enviament*), eliminant el control lliscant d'ordinador.
* **Confirmació a pantalla completa (`js/ui/confirm-overlay.js`):** Pantalla institucional completa en enviar un avís (Ciutadà) o una visual (Vigilant / Agent) amb resum de dades enviades i opcions d'acció següent (*Enviar un altre avís* / *Trucar al 112*).

## Millores v3.2.5 (Classificació de Visuals i Tancament Ciutadà)
* **Visuals associades classificades en 3 pestanyes (`js/ui/coord-view.js`):** Separació estricta en **Validades**, **Nous avisos** (pendents de validació) i **Descartades** (arxivades, restaurables en 1 clic), amb comptadors i selecció intel·ligent en canviar d'incident.
* **Confirmació ciutadana amb opció «Tancar» (`js/ui/citizen-view.js`, `js/ui/confirm-overlay.js`):** Substitueix *Enviar un altre avís* per un tancament directe i net un cop enviat l'avís.

## Millores v3.2.5 (Sala de Control Institucional — Edició DIBA)
* **Visor de Focus adaptat a Ordinador i Mòbil (`js/ui/focus-view.js`, `js/utils/qr-svg.js`):** A ordinador substitueix l'enllaç mòbil `geo:` per **Descarregar GPX** i un **Codi QR SVG 100% offline** escanejable amb el mòbil; al mòbil manté l'obertura directa a OsmAnd/OruxMaps.
* **Entrada ràpida «+ Visual per Ràdio» (`js/ui/coord-modals.js`):** Permet a Coordinació introduir rumbs cantats per emissora (des de torre del catàleg, clic directe al mapa o coordenades UTM 31T) en menys de 5 segons.
* **Capes WMS oficials i Mesurador Tàctic (`js/map/map-engine.js`):** Superposició de **Límits municipals i comarcals (ICGC WMS)**, **Cadastre (SEC WMS)**, visibilitat de torres i **Regle Tàctic de 2 clics** amb distància i rumb UTM directe/invers.
* **Catàleg dinàmic de Torres (`fixed_points` + CSV):** Alta, edició, activació/desactivació, selecció al mapa i importació/exportació massiva en CSV sincronitzada en temps real amb tots els agents.
* **Estadístiques de Campanya (KPIs):** Resum per sector/comarca, precisió mitjana (`±m`), temps mitjà de creuament, rànquing d'activitat, exportació CSV i informe imprimible.
* **Fusió d'incidents duplicats i Gestió de Personal sense SQL:** Fusió d'incidents traslladant visuals i auditoria, i panell de gestió de `public.profiles` (indicatiu, rol, sector i bloqueig/activació d'accés).

## Millores v3.2.5 (Versió Final Instal·lable — Candidata RPI & DIBA)
* **Instal·lació PWA completa (`js/services/pwa-install.js`, `manifest.json`):** Icones PNG oficials (`180×180` iOS, `192×192`, `512×512` i `maskable 512×512`), botó **Instal·lar App** a la capçalera amb diàleg natiu (`beforeinstallprompt`) a Android i escriptori, guia pas a pas per a iOS Safari, ocultació automàtica un cop instal·lada i dreceres d'escriptori (*Accés Agent* i *Accés Coordinació*).
* **Diàleg «Quant a Guaita31T»:** Accessible fent clic al logotip `31T`, amb versió, autoria, avís de propietat intel·lectual (RPI), estat del backend i comprovació manual d'actualitzacions del Service Worker.

## Millores v3.2.5 (Refinament Ciutadà i Correcció Triangulació Preliminar)
* **Triangulació Preliminar corregida (`js/core/geo-math.js`, `js/ui/coord-view.js`):** Eliminat el llindar ocult de 6.000 m que descartava silenciosament creuaments reals entre 2 avisos ciutadans a 6–15 km, suport per a 1 visual validada + 1 avís ciutadà pendent en mode Preliminar (mantenint l'aïllament estricte de la Triangulació Oficial), avís diagnòstic de visuals divergents i badge d'estat consistent (*Pendent / Preliminar / Oficial*).
* **Flux ciutadà refinat (`js/ui/citizen-view.js`):** Confirmació visual ràpida en obtenir la ubicació GPS abans d'avançar al Pas 2, requadre d'ús responsable (art. 561 CP) amb casella de confirmació d'observació real i botó directe **Enviar avís**.

## Millores v3.2.5 (Mode Demo Interactiu Sandbox + Tutorial Pas a Pas)
* **Mode Demo activable per codi (`js/ui/demo-tour.js`, `js/services/sync-service.js`):** Accessible des del botó **Mode Demo (Tutorial)** de Coordinació mitjançant el codi `DIBA2026`. Executa un **DemoSandboxAdapter 100% en memòria** que pausa Supabase Realtime, guarda una instantània de les dades reals i impedeix qualsevol escriptura o modificació sobre producció.
* **Recorregut guiat en 14 passos amb focus visual (*spotlight*):** Finestres explicatives pas a pas (amb navegació per botons i teclat `←`/`→`/`Esc`) que ressalten cada eina de Sala de Control, activen en directe el Radar Offline SVG i canvien automàticament entre els 3 escenaris reals (Triangulació Oficial, Preliminar Ciutadana i Detecció d'Outlier LOO), amb opció d'exploració lliure i restauració instantània en sortir.

## Correcció crítica v3.2.5 (Estabilitat numèrica IRLS)
* **Normalització invariant a l'escala (`js/core/geo-math.js`):** Corregit el fals avís de *«Visuals divergents o paral·leles»* en visuals ciutadanes (`σ = ±6°`) o llunyanes: el determinant del sistema normal IRLS ara es resol amb pesos normalitzats (`Σ w = 1`) i coordenades centrades al baricentre dels observadors, eliminant tant el subdesbordament numèric (`det < 1e-12`) com la cancel·lació en coma flotant sobre coordenades UTM.

## Millores v3.2.5 (Auditoria Geodèsica, Blindatge Sensors i Tests Unitaris)
* **Nucli matemàtic blindat (`js/core/geo-math.js`):** Sanejament estricte contra `NaN`/`Infinity`, validació per parells de línia base (`short_baseline`), separació de geometria/pesos a IRLS, el·lipse 95% sense doble penalització (`timeAndManualFactor`), límit oficial `60 km` (`too_far`), filtre LOO iteratiu amb protecció contra *swamping*, validació de domini `isValidUtm31T`/`isInsideZone31T` i agrupació adaptativa per *z-score* + suport a incidents d'1 sola visual.
* **Brúixola 3D i sensors (`js/hardware/compass-hud.js`):** Protecció de `AdaptiveCircularLowPass` contra `NaN` i `fastDeg <= deadbandDeg`, validació/normalització de quaternions, correcció de Nord Vertader a iOS (`webkitCompassHeading` sense doble declinació `+1,9°`), avís de calibratge vertical i detecció d'orientació relativa no calibrada.
* **Catàleg, modals i mapes (`towers-catalog.js`, `coord-modals.js`, `coord-view.js`, `focus-view.js`, `citizen-view.js`, `map-engine.js`, `offline-radar.js`):** Preservació de `lon === 0` (Greenwich) i `"" -> null`, validació `isValidUtm31T` amb diagnòstic d'intercanvi X/Y, alertes diferenciades (`too_far`/`short_baseline`), defensa `Number.isFinite` a Leaflet i Radar SVG, i suite de tests `tests/geo-math.test.mjs` + `tests/sensors-and-data.test.mjs`.

## Correcció v3.2.5 (Col·lisió `incidents_code_key` després de fusions o eliminacions)
* **Generació segura de codis (`js/core/state.js`, `js/services/sync-service.js`):** Substituït `state.incidents.length + 1` per `generateNextIncidentCode()`, que calcula el màxim correlatiu real de l'any (`G31T-YYYY-NNNN` / `DEMO-YYYY-NNNN`) perquè fusionar o eliminar incidents no repeteixi mai codis existents.
* **Reintent automàtic a Supabase (`SupabaseAdapter.pushIncident`):** En cas de col·lisió concurrent o d'outbox offline (`23505` / `incidents_code_key`), consulta els codis vigents a Supabase, calcula el següent codi lliure i reintenta la inserció automàticament.

## Millora v3.2.5 (Arxiu de visuals descartades i recuperació en 1 clic)
* **Arxiu consultable des de Coordinació (`js/ui/coord-modals.js`, `js/ui/coord-view.js`, `js/core/state.js`):** Afegit botó discret **Arxiu (N)** al peu de la safata d'entrada que obre l'arxiu de visuals descartades o procedents d'incidents eliminats, amb cerca per text, filtre per rol i recuperació en 1 clic (**Tornar a la safata**, **Assignar a l'incident actiu** o **+ Nou incident**).

## Millores v3.2.5 (Radar Offline sense solapament d'etiquetes i ajust avís ciutadà)
* **Etiquetes intel·ligents al Radar Vectorial Offline (`js/map/offline-radar.js`):** Nou motor anti-solapament (`computeRadarLabelLayout`) que col·loca automàticament l'etiqueta `FOCUS`/`PRELIMINAR`, els observadors i les torres en quadrats lliures amb càpsula fosca llegible i línia guia quan cal desplaçar-les, a més de reubicar la barra d'estat del radar perquè la barra de botons superior no la tapi mai.
* **Avís d'ús responsable ciutadà (`js/ui/citizen-view.js`):** Substituït «vapor» per «fum de xemeneia» a l'exemple d'avisos de bona fe sense conseqüències legals.

## Millora v3.2.5 (Descripció de columna simplificada i sense preseleccions)
* **Vista de camp neta (`js/ui/field-view.js`, `js/data/towers-catalog.js`, `js/core/labels.js`):** Canviat el títol a *«3. Descripció de la columna (opcional)»*, eliminats els camps *Direcció del vent* i *Distància estimada*, totes les opcions arrenquen desmarcades (amb selecció/desselecció tàctil sense salt d'scroll) i només s'envien a Sala els camps realment marcats per l'agent, incloent *Base visible* al resum de Coordinació.

## Correccions v3.2.5 (Catàleg Dinàmic de Torres)
* **Gestor de Torres (`js/ui/coord-modals.js`):** Eliminada la referència impròpia «(Pla Alfa)» del formulari (*«Afegir nova torre o punt fix»*), preservada automàticament la comarca composta en editar torres (ex. *Maresme / Vallès Oriental*, *Alt Penedès / Garraf*) perquè el desplegable no la sobreescrigui, i afegit `white-space: nowrap` a codis, altituds i coordenades UTM de la taula per evitar talls de línia.
