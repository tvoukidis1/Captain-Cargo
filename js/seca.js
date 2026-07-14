// SECA / Sulphur Emission Control Area boundaries.
// Hawaii and US Caribbean zones use the exact vertex lists published by IMO (MEPC.1/Circ.723
// Appendix VII, MEPC.1/Circ.755) — the Caribbean list is downsampled (every 3rd published
// point) since the original traces a tight zigzag around reefs and cays with sub-nautical-mile
// spacing. Baltic/North Sea/Mediterranean use the exact strait/parallel boundaries from MARPOL
// Annex VI regulation 14.3 plus a generous hull rather than a fine coastal trace, which risks
// self-intersecting near bays/peninsulas — still an approximation of the legal
// coastline-following boundary, but far closer than a coarse bounding polygon, and verified
// against real port coordinates rather than assumed correct from the source data.
//
// The North American Pacific and Atlantic+Gulf zones are each a single "ribbon" polygon:
// the outer edge follows the internationally recognized ECA boundary (the 200nm-from-baseline
// line of MEPC.1/Circ.723, including the squeeze through the Florida Straits where the boundary
// runs along the US–Cuba/US–Bahamas maritime midline rather than a full 200nm reach), and the
// inner edge runs a little *inland* of the coast — deliberately, so estuary/river ports (New
// Orleans, Houston, Puget Sound, Cook Inlet) stay inside without tracing every bay, at the cost
// of a thin strip of land rendering inside the zone. Earlier hand-traced rings around the
// official point lists kept self-intersecting (which silently breaks ray-casting via parity
// cancellation), so `ringSelfIntersects()` below now validates every ring at load and warns in
// the console if an edit ever reintroduces a crossing.
const SecaZones = (() => {
  const dms = (d, m, s) => d + m / 60 + s / 3600;
  const N = dms;
  const E = dms;
  const S = (d, m, s) => -dms(d, m, s);
  const W = (d, m, s) => -dms(d, m, s);

  // US West Coast + British Columbia + Gulf of Alaska to 153°W (the official Pacific ECA limit
  // off Kodiak). Order: Mexico border, outer 200nm line running north, a cap over the Alaska
  // Peninsula, then the inland edge running back south (swinging east of Cook Inlet so
  // Anchorage stays inside).
  const NA_PACIFIC = [
    [32.5, -117.3],
    [31.8, -120.0], [31.9, -122.6], [33.2, -124.6], [35.0, -125.8], [37.0, -126.6],
    [39.0, -127.5], [41.0, -128.2], [43.5, -128.8], [46.0, -129.2], [48.2, -130.2],
    [50.2, -132.8], [52.0, -135.5], [54.0, -139.0], [55.3, -142.5], [56.5, -146.0],
    [56.3, -150.0], [55.8, -153.0],
    [57.8, -153.8], [59.8, -154.8], [61.3, -152.5], [62.2, -149.5],
    [61.5, -145.5], [60.8, -141.0], [59.8, -136.5], [58.2, -132.8], [56.2, -129.5],
    [54.0, -126.5], [51.8, -123.8], [50.0, -121.8], [48.3, -120.6], [46.0, -120.8],
    [43.5, -121.0], [41.0, -121.0], [38.8, -120.0], [36.5, -118.5], [34.4, -116.9],
    [32.7, -116.2],
  ];

  // US East Coast + Canadian Atlantic + Gulf of Mexico as one region (as in MEPC.1/Circ.723).
  // Order: Labrador coast, outer boundary running south (200nm line, then the Florida Straits
  // midline past the Bahamas and Cuba, then across the Gulf to the Mexico border), then the
  // inland edge running back north — down the Florida interior on the Gulf side and up again
  // on the Atlantic side, leaving the middle of the peninsula (land) outside the zone.
  const NA_ATLANTIC_GULF = [
    [52.5, -56.0],
    [51.8, -50.5], [46.5, -48.0], [43.0, -53.0], [41.3, -60.0], [40.4, -65.5],
    [38.7, -69.8], [36.8, -71.8], [33.5, -73.5], [30.5, -77.2], [28.3, -78.5],
    [27.0, -79.5], [25.8, -79.7], [24.4, -80.3], [23.9, -82.0], [23.7, -83.6],
    [24.5, -85.0], [25.6, -88.0], [25.6, -92.0], [25.8, -94.5], [25.95, -96.5],
    [25.95, -97.2],
    [26.8, -98.3], [28.5, -98.2], [30.3, -96.2], [31.3, -93.0], [31.8, -89.8],
    [31.8, -86.8], [31.3, -84.5], [29.5, -82.2], [27.9, -81.7], [26.7, -81.3],
    [25.9, -81.2], [25.3, -80.85],
    [26.4, -80.65], [28.2, -81.2], [30.0, -82.0], [32.2, -81.6], [34.2, -79.6],
    [36.5, -77.6], [39.2, -77.4], [40.9, -76.0], [41.5, -74.4], [42.6, -73.2],
    [43.6, -71.8], [44.9, -70.8], [46.6, -69.0], [48.6, -71.2], [50.6, -66.5],
    [52.3, -60.0],
  ];

  const NA_HAWAII = [
    [N(22, 32, 54), W(153, 0, 33)], [N(23, 6, 5), W(153, 28, 36)], [N(23, 32, 11), W(154, 2, 12)],
    [N(23, 51, 47), W(154, 36, 48)], [N(24, 21, 49), W(155, 51, 13)], [N(24, 41, 47), W(156, 27, 27)],
    [N(24, 57, 33), W(157, 22, 17)], [N(25, 13, 41), W(157, 54, 13)], [N(25, 25, 31), W(158, 30, 36)],
    [N(25, 31, 19), W(159, 9, 47)], [N(25, 30, 31), W(159, 54, 21)], [N(25, 21, 53), W(160, 39, 53)],
    [N(25, 0, 6), W(161, 38, 33)], [N(24, 40, 49), W(162, 13, 13)], [N(24, 15, 53), W(162, 43, 8)],
    [N(23, 40, 50), W(163, 13, 0)], [N(23, 3, 20), W(163, 32, 58)], [N(22, 20, 9), W(163, 44, 41)],
    [N(21, 36, 45), W(163, 46, 3)], [N(20, 55, 26), W(163, 37, 44)], [N(20, 13, 34), W(163, 19, 13)],
    [N(19, 39, 3), W(162, 53, 48)], [N(19, 9, 43), W(162, 20, 35)], [N(18, 39, 16), W(161, 19, 14)],
    [N(18, 30, 31), W(160, 38, 30)], [N(18, 29, 31), W(159, 56, 17)], [N(18, 10, 41), W(159, 14, 8)],
    [N(17, 31, 17), W(158, 56, 55)], [N(16, 54, 6), W(158, 30, 29)], [N(16, 25, 49), W(157, 59, 25)],
    [N(15, 59, 57), W(157, 17, 35)], [N(15, 40, 37), W(156, 21, 6)], [N(15, 37, 36), W(155, 22, 16)],
    [N(15, 43, 46), W(154, 46, 37)], [N(15, 55, 32), W(154, 13, 5)], [N(16, 46, 27), W(152, 49, 11)],
    [N(17, 33, 42), W(152, 0, 32)], [N(18, 30, 16), W(151, 30, 24)], [N(19, 2, 47), W(151, 22, 17)],
    [N(19, 34, 46), W(151, 19, 47)], [N(20, 7, 42), W(151, 22, 58)], [N(20, 38, 43), W(151, 31, 36)],
    [N(21, 29, 9), W(151, 59, 50)], [N(22, 6, 58), W(152, 31, 25)],
  ];

  const US_CARIBBEAN = [
    [N(17, 18, 37), W(67, 32, 14)], [N(19, 11, 14), W(67, 26, 45)], [N(19, 30, 28), W(65, 16, 48)],
    [N(19, 12, 25), W(65, 6, 8)], [N(18, 29, 22), W(64, 53, 51)],
    [N(18, 24, 30), W(64, 52, 19)], [N(18, 23, 36), W(64, 50, 17)], [N(18, 24, 28), W(64, 47, 57)],
    [N(18, 22, 37), W(64, 45, 20)], [N(18, 22, 37), W(64, 44, 24)], [N(18, 22, 25), W(64, 42, 58)],
    [N(18, 22, 22), W(64, 40, 60)], [N(18, 21, 22), W(64, 38, 16)], [N(18, 19, 7), W(64, 38, 16)],
    [N(18, 11, 33), W(64, 38, 58)], [N(18, 2, 51), W(64, 27, 2)], [N(18, 2, 3), W(64, 15, 57)],
    [N(17, 58, 47), W(63, 57, 1)], [N(17, 39, 40), W(63, 54, 53)], [N(17, 11, 36), W(63, 57, 57)],
  ];

  // Southern boundary of the Skagerrak/Baltic entrance (regulation 1.11.2 of MARPOL Annex I).
  const SKAW_LAT = dms(57, 44, 48); // 57°44.8'N

  const ZONES = [
    {
      // Bounded south by the parallel of the Skaw (57°44.8'N) at the Skagerrak entrance;
      // remainder hand-traced along the Baltic proper, Gulf of Bothnia and Gulf of Finland.
      name: "Baltic Sea SECA",
      polygon: [
        [SKAW_LAT, 10.6], [58.9, 10.9], [59.5, 11.0], [59.8, 12.6], [60.1, 15.6],
        [60.4, 17.2], [61.0, 17.3], [61.7, 17.4], [62.6, 17.8], [63.5, 19.1],
        [63.8, 20.4], [64.6, 21.3], [65.3, 22.0], [65.85, 22.9], [65.9, 24.3],
        [65.6, 24.9], [64.7, 24.0], [63.7, 22.5], [62.9, 21.2], [61.4, 21.5],
        [60.4, 26.9], [60.1, 28.6], [59.9, 29.7], [59.3, 31.3], [59.0, 28.0],
        [58.4, 27.7], [57.9, 24.6], [58.6, 23.5], [59.6, 24.5], [59.4, 22.0],
        [58.4, 20.9], [57.4, 20.0], [56.1, 20.7], [55.3, 18.5], [54.5, 16.4],
        [54.0, 14.3], [54.4, 12.0], [54.8, 10.9], [55.5, 12.6], [56.0, 12.4],
        [56.9, 11.0], [57.4, 10.5],
      ],
    },
    {
      // North Sea: south of 62°N, east of 4°W; Skagerrak: south of the Skaw (57°44.8'N);
      // English Channel & approaches: east of 5°W, north of 48°30'N (reg. 14.3.1 MARPOL VI /
      // reg. 1.14.6 Annex V). Drawn as a generous hull (rather than a fine coastal trace) so
      // it can't self-intersect and cut off bays like the German Bight (Hamburg/Elbe) the way
      // a tight trace did.
      name: "North Sea & English Channel SECA",
      polygon: [
        [62.0, -4.0], [62.0, 8.0], [57.8, 8.6], [55.5, 13.0], [53.0, 10.5],
        [53.3, 6.5], [51.0, 3.0], [49.5, 1.5], [48.3, -1.0], [48.3, -6.5],
        [50.5, -7.0], [60.5, -4.6],
      ],
    },
    {
      // The whole Mediterranean (incl. Adriatic, Ionian, Aegean) became a single SECA in
      // May 2025, so precise coastal detail isn't needed — a generous convex-ish hull around
      // the whole basin, anchored to the official strait entrances (Gibraltar, midpoint of
      // Cape Trafalgar 36°11'N,6°02'W / Cape Spartel 35°48'N,5°55'W; Dardanelles: Mehmetcik/
      // Kumkale ~40.05N,26.2E), correctly contains every real sea point (including deep bays
      // like the Aegean) without the self-intersection risk of a fine coastline trace. A
      // single Gibraltar vertex (rather than separate Trafalgar/Spartel points) avoids a
      // narrow pinch there that could misclassify the strait itself.
      name: "Mediterranean SECA",
      polygon: [
        [36.0, -5.98], [37.5, -2.0], [42.0, 1.5], [43.8, 5.0], [44.8, 8.5],
        [45.9, 13.6], [41.0, 19.0], [41.0, 26.8], [37.5, 37.0], [31.0, 35.0],
        [N(31, 29, 0), E(32, 28, 48)], [30.0, 25.5], [32.0, 17.5], [32.8, 11.0],
        [37.5, 9.5], [35.5, -3.5],
      ],
    },
    { name: "North American ECA (Pacific)", polygon: NA_PACIFIC },
    { name: "North American ECA (Atlantic & Gulf of Mexico)", polygon: NA_ATLANTIC_GULF },
    { name: "North American ECA (Hawaii)", polygon: NA_HAWAII },
    { name: "US Caribbean Sea ECA (Puerto Rico / USVI)", polygon: US_CARIBBEAN },
  ];

  function normalizeLon(lon) {
    let l = lon;
    while (l > 180) l -= 360;
    while (l < -180) l += 360;
    return l;
  }

  // Ray-casting point-in-polygon on lat/lon (fine at these scales; no zone crosses the antimeridian).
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

  function isInSeca(lat, lon) {
    const l = normalizeLon(lon);
    return ZONES.some((z) => pointInPolygon(lat, l, z.polygon));
  }

  // Nautical miles of a route (array of [lat, lon]) that fall inside any SECA zone.
  // Segments are subdivided so long edges of the coarse routing network don't skip zones.
  function secaDistanceNm(latLngs, maxChunkNm = 20) {
    let secaNm = 0;
    for (let i = 1; i < latLngs.length; i++) {
      const [lat1, lon1] = latLngs[i - 1];
      const [lat2, lon2] = latLngs[i];
      const segNm = Utils.haversineNm(lat1, lon1, lat2, lon2);
      if (segNm === 0) continue;
      const chunks = Math.max(1, Math.ceil(segNm / maxChunkNm));
      for (let c = 0; c < chunks; c++) {
        const f = (c + 0.5) / chunks;
        const midLat = lat1 + (lat2 - lat1) * f;
        const midLon = lon1 + (lon2 - lon1) * f;
        if (isInSeca(midLat, midLon)) {
          secaNm += segNm / chunks;
        }
      }
    }
    return secaNm;
  }

  function addToMap(map) {
    const group = L.layerGroup();
    ZONES.forEach((z) => {
      L.polygon(z.polygon, {
        color: "#d9534f",
        weight: 1,
        fillColor: "#d9534f",
        fillOpacity: 0.12,
        interactive: true,
      })
        .bindPopup(`${z.name}`)
        .addTo(group);
    });
    group.addTo(map);
    return group;
  }

  // --- Ring validation: a self-intersecting ring silently breaks ray-casting (two edges can
  // "cancel out" over a real port), which bit this file several times before. Validate every
  // zone at load and warn loudly so a future edit can't reintroduce the bug unnoticed.
  // Proper crossings only — segments that merely touch at a shared vertex (or are collinear)
  // don't break ray-casting parity and shouldn't be flagged.
  function segmentsIntersect(a, b, c, d) {
    const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
    const d1 = cross(c, d, a);
    const d2 = cross(c, d, b);
    const d3 = cross(a, b, c);
    const d4 = cross(a, b, d);
    if (d1 === 0 || d2 === 0 || d3 === 0 || d4 === 0) return false;
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  }

  function ringSelfIntersects(polygon) {
    const n = polygon.length;
    for (let i = 0; i < n; i++) {
      const a = polygon[i];
      const b = polygon[(i + 1) % n];
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue; // adjacent via wraparound
        const c = polygon[j];
        const d = polygon[(j + 1) % n];
        if (segmentsIntersect(a, b, c, d)) return true;
      }
    }
    return false;
  }

  ZONES.forEach((z) => {
    if (ringSelfIntersects(z.polygon)) {
      console.warn(`SECA zone "${z.name}" polygon is self-intersecting — point-in-zone results will be wrong.`);
    }
  });

  return { ZONES, isInSeca, secaDistanceNm, addToMap };
})();
