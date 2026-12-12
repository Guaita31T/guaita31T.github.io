# ADF Sabadell 247 · App Operativa (v16.17)

Aplicació web progressiva (**PWA**) d'ús intern per al voluntariat de l'**Agrupació de Defensa Forestal de Sabadell (L247)**. Combina eines operatives de campanya **100% funcionals sense cobertura (offline)** amb gestió en temps real connectada a **Google Sheets / Drive** i notificacions **Push (OneSignal)**.

## Funcionalitats principals

### 1. Accés, Rols, Càrrecs i Seguretat

* **Inici de sessió individual:** accés amb usuari i contrasenya (xifrada amb `SHA-256` a Google Apps Script). Respecta exactament les majúscules i minúscules en desar el nom d'usuari (p. ex. `247/GI/105`), mentre que el login i el control de duplicats funcionen sense distinció de majúscules. Inclou caducitat automàtica per inactivitat (45 min) o temps màxim (8 h).

* **Etiquetatge visual per càrrec i carnet:**

  * **Caps Operatius** en **blau** (`SBD 10/11`) i **Caps de Colla** en **vermell** (`SBD 20–60`).

  * **Voluntaris (sense càrrec de cap):** identificats automàticament pel color del seu carnet — **Carnet Groc en groc** i **Carnet Verd en verd** — a la barra superior, al bàner de sessió del Quiz, al modal de perfil i al llistat de gestió d'usuaris.

* **Carnet bloquejat per a usuaris registrats:** en iniciar sessió amb compte personal, el selector de Carnet Verd / Groc queda fixat automàticament al carnet assignat al perfil (sense possibilitat de modificar-lo manualment). En l'accés general amb codi de formació continua obert per escollir-lo abans del Quiz.

* **Accés general amb codi (Formació):** entrada ràpida amb el codi general (`ACCESS_PIN`) limitada exclusivament a **Quiz, Lliga, Entrenador i Temari / Formació Oberta**, mantenint protegida tota l'operativa interna (Manual, Info Operativa, Flota, GPS, Memòria, Notificacions i Gestió).

* **Control per rols:**

  * **Voluntari:** accés operatiu complet (Quiz, Lliga, Manual amb *Info Operativa* i *Formació Oberta* de Drive, Cabina/Flota/Triangulació, pujada de fotos a Memòria, Temari i botó 112).

  * **Formacions:** projector i sala de Quiz en directe (QR, podi animat, sons, resum WhatsApp), bloqueig/desbloqueig del Mode Refresc i radar de punts fluixos.

  * **Manteniment:** panell **Flota 360º** amb semàfor de vehicles, gestió i tancament d'avaries obertes, edició de caducitats (**ITV i extintors**) i històric de check-lists.

  * **Administració:** supervisió del **Pla Alfa automàtic** (amb sincronització directa amb Agents Rurals), gestió d'usuaris (altes, baixes, carnets, càrrec operatiu i rols), enviament i neteja de notificacions Push/in-app, caducitat automàtica d'avisos, **control del Mode Demo**, registre d'incendis/guàrdies i generació oficial de la **Memòria Anual editable en Word (`.docx`)**.

* **Assistent inicial d'instal·lació (només el primer cop):** pantalla recomanada per instal·lar la PWA i activar OneSignal. Un cop es prem *Continuar al navegador*, la preferència queda desada permanentment (`localStorage`) perquè no torni a mostrar-se en futures visites. Inclou avís de privacitat (RGPD) integrat.

### 2. Formacions 2027 (Quiz, Lliga, Temari i Formació Oberta)

* **Mode Directe (tipus Kahoot):** sala sincronitzada amb codi QR per a projector, compte enrere, pregunta final x2, ratxes, confeti i mini-valoració de 10 segons.

* **Mode Refresc:** test autònom al ritme de cada voluntari (bloquejable des del panell de Formacions).

* **Lliga Formacions 2027:** classificació general i per sessió (F1–F6) + semàfor individual *El meu progrés* (objectiu >51% i tall de 7/10).

* **Temari F1–F6:** resum operatiu offline i calendari de sessions amb exportació `.ics` al calendari del mòbil.

* **Formació Oberta (Google Drive en directe):** biblioteca sincronitzada automàticament amb la carpeta **Formació Oberta** de Drive (accessible tant des de *Temari* com des de *Manual*). Mostra subcarpetes desplegables, cercador instantani, etiqueta `Actualitzat` per a arxius recents, visor integrat dins l'app, accés directe a Drive i còpia local de l'índex offline.

### 3. Manual i Xuleta de Guàrdia (100% Offline + Carpetes Drive)

* Cercador instantani offline i 7 blocs operatius: **Ràdio i indicatius** (150 MHz, 80 MHz, RESCAT, ICAO, control ràdio), **Flota i material** (S-200, S-401, S-402, S-403), **Guàrdia i Pla Alfa**, **Intervenció i cant de columnes**, **Bomba, hidrant EDAR i combustible**, **Primers auxilis** i **Telèfons institucionals**.

* **Dues pestanyes sincronitzades amb Google Drive:**

  * **Info Operativa:** accés en directe a la carpeta **Informació Operativa** de Drive (cercador, visor integrat, botó *Actualitzar ara* i còpia de l'índex offline).

  * **Formació Oberta:** accés directe a tota la biblioteca de **Formació Oberta** compartida amb la pestanya *Temari*.

### 4. Cabina i Camp

* **GPS ETRS89 UTM Fus 31T:** càlcul exacte offline de coordenades UTM i Lat/Lon, còpia ràpida i obertura a Google Maps.

* **Meteo en directe i Pla Alfa automàtic:** lectura de l'estació XEMA Sabadell - Parc Agrari amb **Radar 30-30-30** i indicador del **Pla Alfa d'avui 100% automàtic** des de la capa oficial d'Agents Rurals.

* **Assistent de cant de columna:** generador de guió (Guia Bombers) llest per copiar o enviar per WhatsApp al Cap Operatiu.

* **Triangulació de columnes:** accés a TowerCat, **sala col·laborativa en directe** entre dotacions i triangulador manual/offline UTM 31T amb **brúixola en directe** i mapa interactiu (ICGC Topogràfic, Satèl·lit i OSM).

* **Flota 360º:** enllaç al formulari oficial de km, semàfor d'estat en temps real (avaries obertes i alertes d'ITV/extintors) i **Check-List per vehicle** amb fotografies de referència ampliables (S-401 oficial, S-402, S-403, S-200).

* **Entrenador operatiu offline:** pràctica de canals, alfabet ICAO, control ràdio i decisions tàctiques de camp.

* **Botó 112 (Emergència):** accés en 1 toc amb coordenades UTM en lletra gegant, trucada directa al 112 i protocol PAS / cremades greus.

### 5. Memòria d'Activitat (Word `.docx`) i Notificacions

* **Registre de campanya:** pujada de fotografies comprimides directament a Google Drive (`ADF247_Memoria_Fotos`) per a tots els voluntaris; registre d'intervencions d'incendi i hores de guàrdia/activitats reservat a **Administració**.

* **Generador de Memòria editable en Word (`.docx`) en 1 clic:** exportació nativa a document `.docx` editable (compatible amb Microsoft Word, Google Docs i LibreOffice Writer) en format **A4 Vertical o Horitzontal**. Inclou portada i contraportada, capçalera i numeració dinàmica de pàgines, títols estructurats, taules natives (intervencions, Catalunya, emissores, Pla Alfa, KPIs i formacions), Mapa 03 i gràfics 2020–actual en PNG i fotografies incrustades des de Drive amb peu editable.

* **Notificacions Push + Campaneta:** enviament segmentat per col·lectiu (tots, carnet groc, carnet verd, rols), neteja manual individual o total per a Administració i esborrat automàtic configurable (24 h per defecte).

### 6. Mode Demo (Exclusiu Administració · Novetat v16.17)

* **Activació global protegida:** commutador al **Panell d'Administració** (i al menú del Google Sheet *ADF 247 Quiz → Activar / Desactivar Mode Demo*) protegit al servidor amb rol `admin`. Quan està actiu, mostra una franja daurada superior (`MODE DEMO ACTIU`) a tots els dispositius.

* **Lliga 2027 (demostració per a Formacions):** carrega una classificació realista de mostra (F1–F5 i 8 voluntaris, incloent l'usuari actiu perquè funcioni *El meu progrés 2027*) sense alterar el Google Sheet.

* **Flota 360º interactiva (demostració per a Manteniment):** simula tots els estats del semàfor (S-401 avaria urgent + extintor a 18 dies, S-402 incidència lleu, S-403 operatiu, S-200 extintor caducat). Permet resoldre avaries, editar caducitats i registrar check-lists en directe (disparant un Push `[DEMO]` real a Manteniment) sense escriure al Sheet real, amb botó **Reiniciar Demo**.

* **Proves de notificacions Push (`[DEMO]`):** 3 botons directes per provar avisos reals (OneSignal + Campaneta) a *Formacions*, *Manteniment* i *Tots (Pla Alfa)*, i botó **Netejar avisos \[DEMO\]** per eliminar-los de cop sense tocar les notificacions reals.

## Estructura del repositori

```
├── index.html               # Aplicació completa (HTML + CSS + JS + exportador .docx + Mode Demo)
├── sw.js                    # Service Worker unificat (cau Offline PWA + OneSignal)
├── OneSignalSDKWorker.js    # Worker de compatibilitat OneSignal (delega a sw.js)
├── manifest.json            # Manifest PWA (nom, colors i icones)
├── s401_photos.js           # Fotografies integrades del Check-List S-401 (offline)
├── memoria_2025_photos.js   # Pack fotogràfic de la Memòria 2025 (càrrega sota demanda)
├── Code.gs                  # Backend Google Apps Script (NO s'executa a GitHub Pages)
├── logo.png / favicon.png   # Imatges i icones PWA (192, 512, maskable, apple-touch-icon)
└── README.md                # Aquesta documentació
```

## Desplegament i actualització

### 1. Backend (Google Sheets + Apps Script)

1. Obre el Google Sheet de control de l'ADF Sabadell 247 i ves a **Extensions → Apps Script**.
2. Enganxa el contingut de **`Code.gs`** i desa el projecte.
3. Ves a **Implementa → Gestiona les implementacions → Edita → Nova versió → Implementa** (accés: *Qualsevol usuari*).
4. Verifica que la constant `API_URL` dins d'`index.html` apunta a la URL `/exec` de la implementació activa.
5. *(Opcional recomanat)* Al menú del Google Sheet **ADF 247 Quiz**, activa l'**actualització diària del Pla Alfa (08:15 h)** perquè cada matí consulti automàticament el nivell oficial.

### 2. Carpetes sincronitzades de Google Drive

1. Comprova que el compte de Google que executa Google Apps Script té accés (com a mínim *Lector*) a les carpetes **Formació Oberta** i **Informació Operativa** configurades a `Code.gs`.
2. Qualsevol arxiu o subcarpeta que s'afegeixi, modifiqui o elimini al Drive s'actualitza automàticament a l'app (cau de 5 minuts al servidor + botó **Actualitzar ara** dins l'app i opció *Actualitzar cau carpetes Drive* al menú del Sheet).

### 3. Frontend (GitHub Pages)

1. Puja a l'arrel del repositori (branca `main`) els fitxers **`index.html`**, **`sw.js`**, **`OneSignalSDKWorker.js`**, **`s401_photos.js`** i **`memoria_2025_photos.js`** (juntament amb `manifest.json` i les icones).
2. Assegura't que **GitHub Pages** està activat en HTTPS (requisit per al Service Worker, GPS, brúixola i notificacions Push).
3. En actualitzar de versió, el `CACHE_NAME` dins `sw.js` renova automàticament la memòria cau dels mòbils.

### 4. Notificacions Push (OneSignal)

1. Al panell d'OneSignal (Web Push), configura el domini de GitHub Pages i el Service Worker apuntant a `sw.js`.
2. Dins l'app, entra com a **Administració → Configuració OneSignal** i introdueix l'**App ID** i la **REST API Key** (la clau privada es desa exclusivament a `ScriptProperties` de Google Apps Script, mai al repositori públic).

## Privacitat i ús intern (RGPD)

* Aquesta aplicació és d'ús exclusiu per al voluntariat de l'**ADF Sabadell (L247)** amb finalitats operatives, formatives i de prevenció d'incendis forestals.
* Les dades operatives i documentals s'emmagatzemen a **Google Workspace / Drive** i les notificacions Push es gestionen mitjançant **OneSignal** (únicament per a avisos interns).
* Els telèfons de WhatsApp del Cap Operatiu i de Manteniment configurables a *Cabina* es guarden **exclusivament en local al dispositiu del voluntari** (`localStorage`) i mai s'envien a cap servidor.
* Les notificacions Push són opcionals i es poden silenciar o desactivar en qualsevol moment des dels ajustos del telèfon.

## Autoria, Propietat Intel·lectual i Llicència d'Ús

* **Autor i titular exclusiu:** Lluís Calsina Pipó
* **Registre de Propietat Intel·lectual (Safe Creative):** `#2612127915242` (Codi de verificació: `2612127915242-7X2PCU`, 12/12/2026)
* **Llicència:** Ús intern gratuït, no exclusiu i intransferible cedit a l'**Agrupació de Defensa Forestal de Sabadell (ADF Sabadell · L247)**. Prohibida la reproducció, redistribució, venda o ús comercial per part de tercers sense autorització expressa per escrit de l'autor.

> © 2026 Lluís Calsina Pipó · Registre Safe Creative #2612127915242 · Tots els drets reservats.