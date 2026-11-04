// Províncies d'Espanya (codi INE = IDProvincia de l'API) amb el seu centre geogràfic aproximat.
// S'utilitzen per deduir quines províncies cal descarregar segons la zona visible del mapa.
window.PROVINCES = [
  ['01', 'Araba/Álava', 42.83, -2.72],
  ['02', 'Albacete', 38.83, -1.98],
  ['03', 'Alacant', 38.48, -0.57],
  ['04', 'Almería', 37.20, -2.34],
  ['05', 'Ávila', 40.57, -4.95],
  ['06', 'Badajoz', 38.71, -6.14],
  ['07', 'Illes Balears', 39.60, 2.90],
  ['08', 'Barcelona', 41.73, 1.98],
  ['09', 'Burgos', 42.37, -3.59],
  ['10', 'Cáceres', 39.71, -6.16],
  ['11', 'Cádiz', 36.55, -5.76],
  ['12', 'Castelló', 40.24, -0.15],
  ['13', 'Ciudad Real', 38.93, -3.83],
  ['14', 'Córdoba', 37.99, -4.81],
  ['15', 'A Coruña', 43.13, -8.46],
  ['16', 'Cuenca', 39.90, -2.19],
  ['17', 'Girona', 42.13, 2.67],
  ['18', 'Granada', 37.31, -3.27],
  ['19', 'Guadalajara', 40.82, -2.62],
  ['20', 'Gipuzkoa', 43.14, -2.17],
  ['21', 'Huelva', 37.57, -6.83],
  ['22', 'Huesca', 42.20, -0.07],
  ['23', 'Jaén', 37.99, -3.44],
  ['24', 'León', 42.62, -5.84],
  ['25', 'Lleida', 42.04, 1.05],
  ['26', 'La Rioja', 42.28, -2.52],
  ['27', 'Lugo', 43.01, -7.50],
  ['28', 'Madrid', 40.49, -3.72],
  ['29', 'Málaga', 36.82, -4.70],
  ['30', 'Murcia', 38.00, -1.49],
  ['31', 'Navarra', 42.67, -1.65],
  ['32', 'Ourense', 42.20, -7.59],
  ['33', 'Asturias', 43.29, -5.99],
  ['34', 'Palencia', 42.39, -4.53],
  ['35', 'Las Palmas', 28.40, -14.80],
  ['36', 'Pontevedra', 42.43, -8.46],
  ['37', 'Salamanca', 40.80, -6.06],
  ['38', 'Santa Cruz de Tenerife', 28.30, -16.90],
  ['39', 'Cantabria', 43.20, -4.03],
  ['40', 'Segovia', 41.17, -4.05],
  ['41', 'Sevilla', 37.43, -5.68],
  ['42', 'Soria', 41.62, -2.59],
  ['43', 'Tarragona', 41.09, 0.83],
  ['44', 'Teruel', 40.66, -0.81],
  ['45', 'Toledo', 39.79, -4.15],
  ['46', 'València', 39.37, -0.78],
  ['47', 'Valladolid', 41.63, -4.85],
  ['48', 'Bizkaia', 43.24, -2.85],
  ['49', 'Zamora', 41.73, -6.04],
  ['50', 'Zaragoza', 41.62, -1.06],
  ['51', 'Ceuta', 35.89, -5.32],
  ['52', 'Melilla', 35.29, -2.94],
];

// Retorna els codis de província que probablement cobreixen la zona visible.
// Mostreja una graella de punts i, per a cadascun, agafa la província més propera
// (i la segona si és gairebé igual de propera, per cobrir bé les fronteres).
window.provincesForBounds = function (bounds) {
  const south = bounds.getSouth(), north = bounds.getNorth();
  const west = bounds.getWest(), east = bounds.getEast();
  const steps = 4;
  const result = new Set();
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      const lat = south + (north - south) * (i / steps);
      const lon = west + (east - west) * (j / steps);
      const cos = Math.cos(lat * Math.PI / 180);
      const ranked = window.PROVINCES
        .map(p => {
          const dLat = p[2] - lat, dLon = (p[3] - lon) * cos;
          return { id: p[0], d: Math.sqrt(dLat * dLat + dLon * dLon) };
        })
        .sort((a, b) => a.d - b.d);
      result.add(ranked[0].id);
      if (ranked[1].d < ranked[0].d * 1.35) result.add(ranked[1].id);
    }
  }
  return [...result];
};
