// High Risk Area (HRA) / war-risk outlines, as [lat, lon] polygons, for voyage-cost
// awareness (war-risk premiums, crew bonuses, routing decisions). The Gulf of Aden/Somali
// Basin and Gulf of Guinea boundaries use the published corner points from the Joint War
// Committee's current listed areas (JWC circulars, 2023 Indian Ocean reduction and Gulf of
// Guinea redraw) with a hand-traced coastline between them — still a simplification of the
// legal listed-area text, not the authoritative coordinates, but anchored to real reference
// points instead of a coarse guess.
const HraZones = (() => {
  const dms = (d, m, s) => d + m / 60 + s / 3600;

  const ZONES = [
    {
      // Southern Red Sea / Bab el-Mandeb: Red Sea portion south of 18°N down to the strait.
      name: "Southern Red Sea & Bab el-Mandeb HRA",
      polygon: [
        [18.0, 38.5], [18.0, 41.0], [16.5, 42.0], [15.0, 42.3], [13.5, 42.8],
        [12.6, 43.4], [11.8, 43.3], [12.3, 42.0], [13.3, 40.8], [15.0, 39.8],
        [17.0, 39.0],
      ],
    },
    {
      // Gulf of Aden / Indian Ocean HRA (JWC, reduced 1 Jan 2023): eastern boundary is the
      // published line 14°55'N,53°50'E -> 10°48'N,60°15'E -> 6°45'S,48°45'E; remainder
      // traced along the Yemen/Oman coast in the north and the Somali coast in the south.
      name: "Gulf of Aden & Somali Basin HRA",
      polygon: [
        [11.8, 43.3], [12.6, 43.4], [13.0, 45.0], [13.6, 47.5], [14.5, 49.0],
        [dms(14, 55, 0), 53.833], [dms(10, 48, 0), 60.25], [-dms(6, 45, 0), 48.75],
        [-2.0, 45.3], [0.0, 42.9], [2.0, 45.6], [5.0, 48.4], [7.9, 49.8],
        [10.4, 51.2], [11.5, 51.3],
      ],
    },
    {
      // Gulf of Guinea HRA (JWC listed area, 2024 review): west corner at Lomé, Togo
      // (6°06'45"N,1°12'E), south corner at a high-seas point (0°40'S,3°00'E), east corner
      // at Cape Lopez, Gabon (0°40'S,8°42'E), with the coastline traced between them.
      name: "Gulf of Guinea HRA",
      polygon: [
        [dms(6, 6, 45), 1.2], [6.35, 2.43], [6.45, 3.4], [5.6, 5.1], [4.5, 6.0],
        [4.4, 7.2], [4.0, 8.7], [3.75, 9.35], [0.39, 9.45], [-dms(0, 40, 0), 8.7],
        [-dms(0, 40, 0), 3.0],
      ],
    },
    {
      name: "Persian Gulf & Strait of Hormuz (war-risk area)",
      polygon: [
        [30.2, 47.8], [29.8, 50.0], [27.5, 52.5], [27.2, 56.8], [25.7, 57.5],
        [24.3, 54.5], [25.5, 52.5], [27.5, 49.5], [29.5, 47.9],
      ],
    },
  ];

  function normalizeLon(lon) {
    let l = lon;
    while (l > 180) l -= 360;
    while (l < -180) l += 360;
    return l;
  }

  function pointInPolygon(lat, lon, polygon) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [latI, lonI] = polygon[i];
      const [latJ, lonJ] = polygon[j];
      if (
        latI > lat !== latJ > lat &&
        lon < ((lonJ - lonI) * (lat - latI)) / (latJ - latI) + lonI
      ) {
        inside = !inside;
      }
    }
    return inside;
  }

  function isInHra(lat, lon) {
    const l = normalizeLon(lon);
    return ZONES.some((z) => pointInPolygon(lat, l, z.polygon));
  }

  // Nautical miles of a route (array of [lat, lon]) inside any HRA zone.
  function hraDistanceNm(latLngs, maxChunkNm = 20) {
    let hraNm = 0;
    for (let i = 1; i < latLngs.length; i++) {
      const [lat1, lon1] = latLngs[i - 1];
      const [lat2, lon2] = latLngs[i];
      const segNm = Utils.haversineNm(lat1, lon1, lat2, lon2);
      if (segNm === 0) continue;
      const chunks = Math.max(1, Math.ceil(segNm / maxChunkNm));
      for (let c = 0; c < chunks; c++) {
        const f = (c + 0.5) / chunks;
        if (isInHra(lat1 + (lat2 - lat1) * f, lon1 + (lon2 - lon1) * f)) {
          hraNm += segNm / chunks;
        }
      }
    }
    return hraNm;
  }

  function addToMap(map) {
    const group = L.layerGroup();
    ZONES.forEach((z) => {
      L.polygon(z.polygon, {
        color: "#fab219",
        weight: 1,
        dashArray: "4 3",
        fillColor: "#fab219",
        fillOpacity: 0.1,
        interactive: true,
      })
        .bindPopup(`${z.name}`)
        .addTo(group);
    });
    group.addTo(map);
    return group;
  }

  return { ZONES, isInHra, hraDistanceNm, addToMap };
})();
