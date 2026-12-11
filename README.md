# Guaita31T v2.1.0 — PWA de Triangulació Forestal Col·laborativa (ETRS89 UTM 31T)

© 2026 Lluís Calsina Pipó. Tots els drets reservats.

## 1. Mode Simulador DIBA (sense servidor, llest per a GitHub Pages)
Per defecte, si `js/config/supabase-config.js` té `url` i `anonKey` buits, **Guaita31T** funciona en **Mode Simulador DIBA** (amb `BroadcastChannel` + `IndexedDB` i 3 escenaris precàrregats de la província de Barcelona).

1. Puja el contingut de dins de `guaita31t/` a l'arrel del teu repositori de GitHub.
2. Activa **Settings → Pages → Branch: `main` / `(root)`**.
3. Obre la URL HTTPS al PC i al mòbil (per habilitar GPS, brúixola, càmera HUD i instal·lació PWA).

## 2. Mode Producció en Temps Real (Supabase + PostGIS + RLS)
1. Crea un projecte a Supabase (regió **EU West / Frankfurt**).
2. Executa `supabase/01_schema_rls_realtime.sql` a **SQL Editor**.
3. Crea els usuaris operatius a **Authentication → Users** i insereix el seu rol a `public.profiles`:
   ```sql
   INSERT INTO public.profiles (id, callsign, role, sector_id)
   VALUES ('<UUID_USUARI_AUTH>', 'CECOR-BCN', 'coord', 'METRO_NORD');
   ```
4. Afegeix `url` i `anonKey` a `js/config/supabase-config.js` i torna a pujar a GitHub Pages.

## 3. Novetats v2.1.0 (Brúixola Tàctica 3D sense Gimbal Lock)
- **Sensor de Quaternions (`AbsoluteOrientationSensor`)** amb fallback a **Matriu de Rotació 3D ($R_z R_x R_y$)** projectant el vector òptic de la càmera posterior `(0, 0, -1)` al pla ENU (Est-Nord-Amunt).
- **Canvi automàtic amb histèresi** entre mòbil pla i vertical (càmera) + estabilització específica per a iOS (`webkitCompassHeading` + ancoratge 3D).
- **Filtre de pas baix circular adaptatiu (EMA)** per eliminar el tremolor del pols sense afegir retard en girs ràpids.
- **Botó "Congelar 1,5 s" al visor HUD:** calcula la mitjana circular i la dispersió angular (`±σ°`) abans de disparar la foto segellada.
