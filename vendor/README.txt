Carpeta de dependències locals offline (Leaflet 1.9.4 + Supabase JS v2 + MapLibre GL JS 4.7.1 per a Vista 3D).

Fitxers obligatoris (mapa 2D + Supabase):
  ./vendor/leaflet/leaflet.css
  ./vendor/leaflet/leaflet.js
  ./vendor/supabase/supabase.min.js

Fitxers per a la Vista 3D Tàctica (MapLibre GL JS 4.7.1, llicència BSD-3-Clause):
  ./vendor/maplibre/maplibre-gl.css
  ./vendor/maplibre/maplibre-gl.js

Comanda PowerShell ràpida per descarregar els 2 fitxers de Vista 3D des de l'arrel del projecte:
  New-Item -ItemType Directory -Force -Path ".\vendor\maplibre" | Out-Null
  Invoke-WebRequest "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js" -OutFile ".\vendor\maplibre\maplibre-gl.js"
  Invoke-WebRequest "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css" -OutFile ".\vendor\maplibre\maplibre-gl.css"

Nota: El Service Worker cacheja automàticament ./vendor/maplibre/* el primer cop que s'obre la Vista 3D
sense bloquejar la instal·lació offline si encara no s'han descarregat.
