# Reposta

Aplicació web (PWA) per consultar ràpidament el preu de la gasolina i el gasoil a les gasolineres d'Espanya, situades en un mapa.

- Dades oficials en temps real del [Ministeri per a la Transició Ecològica](https://geoportalgasolineras.es) (API pública, s'actualitza cada ~30 min).
- Mapa d'[OpenStreetMap](https://www.openstreetmap.org) amb [Leaflet](https://leafletjs.com).
- Instal·lable al mòbil ("Afegeix a la pantalla d'inici") i funciona sense connexió amb els últims preus guardats.

## Provar-la a l'ordinador

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```

I obre http://localhost:8080

## Estructura

| Fitxer | Què fa |
|---|---|
| `index.html` | La pàgina |
| `css/styles.css` | Disseny i colors (mode clar i fosc) |
| `js/data.js` | Descàrrega de l'API, normalització i cache (IndexedDB) |
| `js/provinces.js` | Quines províncies cal descarregar segons la zona del mapa |
| `js/app.js` | Mapa, marcadors, llista i fitxa de detall |
| `sw.js` | Service worker (funcionament sense connexió). Puja `VERSION` a cada canvi |
| `manifest.webmanifest` | Nom, icones i colors de l'app instal·lada |
| `tools/make-icons.ps1` | Genera les icones PNG |
