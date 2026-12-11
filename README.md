# Guaita31T — PWA de Triangulació Forestal Col·laborativa (ETRS89 UTM 31T)

© 2026 Lluís Calsina Pipó. Tots els drets reservats.

## Execució ràpida
1. Descomprimeix la carpeta `guaita31t/`.
2. Inicia un servidor HTTP local des de dins de la carpeta (necessari per a ES Modules i Service Worker):
   ```bash
   python3 -m http.server 8080
   ```
   o bé amb Node.js:
   ```bash
   npx serve .
   ```
3. Obre `http://localhost:8080` al navegador.
4. Per provar **GPS, brúixola i visor de càmera HUD al mòbil**, puja el contingut directament a un repositori amb **GitHub Pages** (HTTPS obligatori per als sensors).

## Prova multi-rol en temps real (Mode Simulador DIBA)
- Obre dues pestanyes simultànies: una en rol **Coordinació** i l'altra en rol **Vigilant / PVI** o **Ciutadà**.
- Les visuals enviades es sincronitzen a l'instant via `BroadcastChannel` i IndexedDB sense necessitat de servidor.
