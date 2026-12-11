/**
 * @file map.js
 * @brief Panneau Carte interactive Leaflet (OpenTopoMap / OSM / IGN),
 *        géolocalisation, choix du point de départ, profil D+/D- SVG et export .GPX.
 * @author AMICI Team
 * @version 3.0.0
 */

(() => {
  const ROUTE_API_URL = "http://localhost:8080/route/generate";

  // Position par défaut (Lyon / Parc de la Tête d'Or — modifiable au clic ou via géolocalisation)
  const DEFAULT_START = { lat: 45.7772, lon: 4.855, label: "Point de départ" };

  let map = null;
  let initialized = false;
  let tileLayers = {};
  let activeLayerKey = "opentopomap";

  let startLatLng = { ...DEFAULT_START };
  let startMarker = null;
  let waypointMode = false;
  let waypoints = []; // [{ lat, lon, marker }]

  let routeLayerGroup = null;
  let currentRoute = null;
  let currentSeed = 1;

  // Sélecteurs DOM du panneau carte
  const mapPanel = document.getElementById("map-panel");
  const toggleMapBtn = document.getElementById("toggle-map-btn");
  const closeMapBtn = document.getElementById("close-map-btn");
  const locateBtn = document.getElementById("map-locate-btn");
  const waypointModeBtn = document.getElementById("map-waypoint-mode-btn");
  const clearWaypointsBtn = document.getElementById("map-clear-waypoints-btn");
  const layerSelect = document.getElementById("map-layer-select");
  const distanceSlider = document.getElementById("map-distance-slider");
  const distanceValue = document.getElementById("map-distance-value");
  const terrainSelect = document.getElementById("map-terrain-select");
  const generateBtn = document.getElementById("map-generate-btn");
  const variantBtn = document.getElementById("map-variant-btn");
  const downloadGpxBtn = document.getElementById("map-download-gpx-btn");
  const coordsDisplay = document.getElementById("map-coords-display");
  const mapStatusBadge = document.getElementById("map-route-badge");

  const routeInfoBox = document.getElementById("map-route-info");
  const routeTitleEl = document.getElementById("map-route-title");
  const routeSourceEl = document.getElementById("map-route-source");
  const statDistEl = document.getElementById("stat-distance");
  const statDPlusEl = document.getElementById("stat-dplus");
  const statDMinusEl = document.getElementById("stat-dminus");
  const statAltEl = document.getElementById("stat-altitude");
  const elevationChartEl = document.getElementById("map-elevation-chart");

  const escapeXml = (str = "") =>
    String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  // ===== GRAPHIQUE SVG PROFIL ALTIMÉTRIQUE =====
  function buildElevationSvg(profile = [], stats = {}, compact = false) {
    if (!Array.isArray(profile) || profile.length < 2) {
      return '<div class="elevation-empty">Profil altimétrique indisponible</div>';
    }

    const width = compact ? 340 : 440;
    const height = compact ? 74 : 112;
    const padL = compact ? 6 : 36;
    const padR = 8;
    const padT = 10;
    const padB = compact ? 8 : 22;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const maxDist = Math.max(profile[profile.length - 1].dist_km || 1, 0.1);
    const eles = profile.map((p) => Number(p.ele_m) || 0);
    const minEle = Math.min(...eles);
    const maxEle = Math.max(...eles);
    const eleRange = Math.max(maxEle - minEle, 10);

    const coords = profile.map((p) => {
      const x = padL + ((Number(p.dist_km) || 0) / maxDist) * plotW;
      const y = padT + plotH - (((Number(p.ele_m) || 0) - minEle) / eleRange) * plotH;
      return [Number(x.toFixed(1)), Number(y.toFixed(1))];
    });

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? "M" : "L"}${c[0]},${c[1]}`)
      .join(" ");
    const areaPath = `${linePath} L${coords[coords.length - 1][0]},${padT + plotH} L${coords[0][0]},${padT + plotH} Z`;

    const gradId = `elevGrad_${Math.random().toString(36).slice(2, 8)}`;

    const axisLabels = compact
      ? ""
      : `
        <line x1="${padL}" y1="${padT}" x2="${width - padR}" y2="${padT}" class="elev-grid" />
        <line x1="${padL}" y1="${padT + plotH / 2}" x2="${width - padR}" y2="${padT + plotH / 2}" class="elev-grid" />
        <line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" class="elev-grid" />
        <text x="${padL - 5}" y="${padT + 4}" text-anchor="end" class="elev-label">${Math.round(maxEle)}m</text>
        <text x="${padL - 5}" y="${padT + plotH + 3}" text-anchor="end" class="elev-label">${Math.round(minEle)}m</text>
        <text x="${padL}" y="${height - 4}" text-anchor="start" class="elev-label">0 km</text>
        <text x="${padL + plotW / 2}" y="${height - 4}" text-anchor="middle" class="elev-label">${(maxDist / 2).toFixed(1)} km</text>
        <text x="${width - padR}" y="${height - 4}" text-anchor="end" class="elev-label">${maxDist.toFixed(1)} km</text>
      `;

    return `
      <svg class="elevation-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img"
        aria-label="Profil altimétrique : distance ${stats.distance_km || maxDist.toFixed(1)} km, dénivelé positif ${stats.elevation_gain_m || 0} m">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#ff6b35" stop-opacity="0.48" />
            <stop offset="100%" stop-color="#ff6b35" stop-opacity="0.03" />
          </linearGradient>
        </defs>
        ${axisLabels}
        <path d="${areaPath}" fill="url(#${gradId})" />
        <path d="${linePath}" fill="none" stroke="#ff6b35" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />
      </svg>
    `;
  }

  // ===== TÉLÉCHARGEMENT .GPX =====
  function downloadGpx(routeData = currentRoute) {
    if (!routeData || !routeData.gpx_xml) return;
    const blob = new Blob([routeData.gpx_xml], { type: "application/gpx+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName =
      (routeData.name || "parcours_amici")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "") || "parcours_amici";
    a.href = url;
    a.download = `${safeName}.gpx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ===== INITIALISATION LEAFLET =====
  function createStartIcon() {
    return L.divIcon({
      className: "amici-start-marker",
      html: '<div class="marker-pin start-pin"><span class="material-symbols-outlined">flag</span></div>',
      iconSize: [34, 34],
      iconAnchor: [17, 17],
    });
  }

  function createWaypointIcon(index) {
    return L.divIcon({
      className: "amici-wp-marker",
      html: `<div class="marker-pin wp-pin">${index + 1}</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });
  }

  function updateCoordsDisplay() {
    if (!coordsDisplay) return;
    coordsDisplay.textContent = `Départ : ${startLatLng.lat.toFixed(4)}, ${startLatLng.lon.toFixed(4)}${
      waypoints.length ? ` · ${waypoints.length} étape(s)` : ""
    }`;
  }

  function setStartPoint(lat, lon, label = "Point de départ", recenter = false) {
    startLatLng = { lat: Number(lat), lon: Number(lon), label };
    if (startMarker) {
      startMarker.setLatLng([startLatLng.lat, startLatLng.lon]);
    } else if (map) {
      startMarker = L.marker([startLatLng.lat, startLatLng.lon], {
        icon: createStartIcon(),
        draggable: true,
      })
        .addTo(map)
        .bindTooltip("Départ (glisser pour déplacer)", { direction: "top" });

      startMarker.on("dragend", (ev) => {
        const pos = ev.target.getLatLng();
        startLatLng = { lat: pos.lat, lon: pos.lng, label: "Point de départ déplacé" };
        updateCoordsDisplay();
      });
    }
    if (recenter && map) {
      map.setView([startLatLng.lat, startLatLng.lon], Math.max(map.getZoom(), 13));
    }
    updateCoordsDisplay();
  }

  function refreshWaypointMarkers() {
    waypoints.forEach((wp, idx) => {
      wp.marker.setIcon(createWaypointIcon(idx));
    });
    if (clearWaypointsBtn) clearWaypointsBtn.hidden = waypoints.length === 0;
    updateCoordsDisplay();
  }

  function addWaypoint(lat, lon) {
    if (!map) return;
    const marker = L.marker([lat, lon], {
      icon: createWaypointIcon(waypoints.length),
      draggable: true,
    })
      .addTo(map)
      .bindTooltip("Étape (cliquer pour supprimer)", { direction: "top" });

    const wpObj = { lat, lon, marker };
    marker.on("dragend", (ev) => {
      const pos = ev.target.getLatLng();
      wpObj.lat = pos.lat;
      wpObj.lon = pos.lng;
    });
    marker.on("click", (ev) => {
      L.DomEvent.stopPropagation(ev);
      map.removeLayer(marker);
      waypoints = waypoints.filter((w) => w !== wpObj);
      refreshWaypointMarkers();
    });

    waypoints.push(wpObj);
    refreshWaypointMarkers();
  }

  function clearWaypoints() {
    waypoints.forEach((wp) => map && map.removeLayer(wp.marker));
    waypoints = [];
    refreshWaypointMarkers();
  }

  function initMap() {
    if (initialized || typeof L === "undefined") return;
    const mapContainer = document.getElementById("leaflet-map");
    if (!mapContainer) return;

    tileLayers = {
      opentopomap: L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
        maxZoom: 17,
        attribution: "&copy; OpenStreetMap, SRTM | &copy; OpenTopoMap",
      }),
      osm: L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap contributors",
      }),
      ign: L.tileLayer(
        "https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}",
        {
          maxZoom: 18,
          attribution: "&copy; IGN Géoplateforme",
        }
      ),
    };

    map = L.map(mapContainer, {
      center: [startLatLng.lat, startLatLng.lon],
      zoom: 13,
      layers: [tileLayers[activeLayerKey]],
      zoomControl: true,
    });

    routeLayerGroup = L.layerGroup().addTo(map);
    setStartPoint(startLatLng.lat, startLatLng.lon, startLatLng.label, false);

    map.on("click", (ev) => {
      if (waypointMode) {
        addWaypoint(ev.latlng.lat, ev.latlng.lng);
      } else {
        setStartPoint(ev.latlng.lat, ev.latlng.lng, "Point choisi sur la carte", false);
      }
    });

    initialized = true;
  }

  // ===== AFFICHAGE D'UN ITINÉRAIRE SUR LA CARTE =====
  function displayRoute(routeData, autoOpen = true) {
    if (!routeData || !routeData.geojson) return;
    currentRoute = routeData;
    currentSeed = routeData.seed || currentSeed;

    if (autoOpen) openPanel();
    if (!initialized) initMap();

    if (routeData.start && typeof routeData.start.lat === "number") {
      setStartPoint(routeData.start.lat, routeData.start.lon, "Départ du parcours", false);
    }

    if (map && routeLayerGroup) {
      routeLayerGroup.clearLayers();
      const feature = routeData.geojson.features?.[0];
      const coords = feature?.geometry?.coordinates || [];
      if (coords.length >= 2) {
        const latLngs = coords.map((c) => [c[1], c[0]]);
        // Halo externe + tracé principal
        L.polyline(latLngs, {
          color: "#ff6b35",
          weight: 9,
          opacity: 0.25,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(routeLayerGroup);

        const mainLine = L.polyline(latLngs, {
          color: routeData.terrain === "trail" ? "#10b981" : "#ff6b35",
          weight: 4.5,
          opacity: 0.95,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(routeLayerGroup);

        setTimeout(() => {
          map.invalidateSize();
          map.fitBounds(mainLine.getBounds(), { padding: [32, 32] });
        }, 120);
      }
    }

    // Mise à jour télémétrie + profil D+/D-
    const st = routeData.stats || {};
    if (routeInfoBox) routeInfoBox.hidden = false;
    if (routeTitleEl) routeTitleEl.textContent = routeData.name || "Parcours généré";
    if (routeSourceEl) {
      routeSourceEl.textContent = routeData.source_label || routeData.source || "";
      routeSourceEl.dataset.source = routeData.source || "";
    }
    if (statDistEl) statDistEl.textContent = `${st.distance_km ?? 0} km`;
    if (statDPlusEl) statDPlusEl.textContent = `+${st.elevation_gain_m ?? 0} m`;
    if (statDMinusEl) statDMinusEl.textContent = `-${st.elevation_loss_m ?? 0} m`;
    if (statAltEl) statAltEl.textContent = `${st.elevation_min_m ?? 0}–${st.elevation_max_m ?? 0} m`;
    if (elevationChartEl) {
      elevationChartEl.innerHTML = buildElevationSvg(routeData.elevation_profile, st, false);
    }
    if (downloadGpxBtn) downloadGpxBtn.disabled = !routeData.gpx_xml;
    if (mapStatusBadge) {
      mapStatusBadge.textContent = `${st.distance_km ?? 0} km`;
      mapStatusBadge.hidden = false;
    }
  }

  // ===== GÉNÉRATION DIRECTE DEPUIS LE PANNEAU CARTE =====
  async function requestRouteFromMap(incrementSeed = false) {
    if (incrementSeed) currentSeed += 1;
    const distanceKm = Number(distanceSlider?.value || 8);
    const terrain = terrainSelect?.value || "trail";
    const wpCoords = waypoints.map((w) => [w.lat, w.lon]);

    const originalText = generateBtn?.textContent;
    if (generateBtn) {
      generateBtn.disabled = true;
      generateBtn.textContent = "Calcul...";
    }
    if (variantBtn) variantBtn.disabled = true;

    try {
      const res = await fetch(ROUTE_API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          start_lat: startLatLng.lat,
          start_lon: startLatLng.lon,
          distance_km: distanceKm,
          terrain,
          route_type: wpCoords.length > 0 ? "waypoints" : "loop",
          seed: currentSeed,
          waypoints: wpCoords.length > 0 ? wpCoords : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Impossible de générer le parcours.");
      displayRoute(data, true);
    } catch (err) {
      if (coordsDisplay) {
        coordsDisplay.textContent = `Erreur routage : ${err.message}`;
      }
    } finally {
      if (generateBtn) {
        generateBtn.disabled = false;
        generateBtn.textContent = originalText || "Générer la boucle";
      }
      if (variantBtn) variantBtn.disabled = false;
    }
  }

  // ===== GÉOLOCALISATION NAVIGATEUR =====
  function locateUser() {
    if (!navigator.geolocation) {
      if (coordsDisplay) coordsDisplay.textContent = "Géolocalisation non supportée par ce navigateur.";
      return;
    }
    if (locateBtn) locateBtn.classList.add("locating");
    if (coordsDisplay) coordsDisplay.textContent = "Localisation en cours...";

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (locateBtn) locateBtn.classList.remove("locating");
        setStartPoint(pos.coords.latitude, pos.coords.longitude, "Ma position actuelle", true);
      },
      (err) => {
        if (locateBtn) locateBtn.classList.remove("locating");
        if (coordsDisplay) {
          coordsDisplay.textContent = `Géolocalisation refusée ou indisponible (${err.message}). Cliquez sur la carte.`;
        }
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  // ===== OUVERTURE / FERMETURE DU PANNEAU =====
  function openPanel() {
    if (!mapPanel) return;
    document.body.classList.add("map-open");
    mapPanel.setAttribute("aria-hidden", "false");
    if (!initialized) initMap();
    setTimeout(() => map && map.invalidateSize(), 260);
  }

  function closePanel() {
    if (!mapPanel) return;
    document.body.classList.remove("map-open");
    mapPanel.setAttribute("aria-hidden", "true");
  }

  function togglePanel() {
    if (document.body.classList.contains("map-open")) {
      closePanel();
    } else {
      openPanel();
    }
  }

  // ===== ÉVÉNEMENTS UI PANNEAU CARTE =====
  if (toggleMapBtn) toggleMapBtn.addEventListener("click", togglePanel);
  if (closeMapBtn) closeMapBtn.addEventListener("click", closePanel);
  if (locateBtn) locateBtn.addEventListener("click", locateUser);

  if (waypointModeBtn) {
    waypointModeBtn.addEventListener("click", () => {
      waypointMode = !waypointMode;
      waypointModeBtn.classList.toggle("active", waypointMode);
      waypointModeBtn.title = waypointMode
        ? "Mode étapes actif : cliquez sur la carte pour ajouter des points de passage"
        : "Passer en mode ajout d'étapes";
    });
  }

  if (clearWaypointsBtn) clearWaypointsBtn.addEventListener("click", clearWaypoints);

  if (layerSelect) {
    layerSelect.addEventListener("change", () => {
      const nextKey = layerSelect.value;
      if (!map || !tileLayers[nextKey] || nextKey === activeLayerKey) return;
      map.removeLayer(tileLayers[activeLayerKey]);
      tileLayers[nextKey].addTo(map);
      activeLayerKey = nextKey;
    });
  }

  if (distanceSlider && distanceValue) {
    distanceSlider.addEventListener("input", () => {
      distanceValue.textContent = `${distanceSlider.value} km`;
    });
  }

  if (generateBtn) generateBtn.addEventListener("click", () => requestRouteFromMap(false));
  if (variantBtn) variantBtn.addEventListener("click", () => requestRouteFromMap(true));
  if (downloadGpxBtn) downloadGpxBtn.addEventListener("click", () => downloadGpx(currentRoute));

  window.addEventListener("resize", () => {
    if (initialized && map && document.body.classList.contains("map-open")) {
      map.invalidateSize();
    }
  });

  // Expose l'API pour script.js
  window.AmiciMap = {
    open: openPanel,
    close: closePanel,
    toggle: togglePanel,
    locateUser,
    displayRoute,
    downloadGpx,
    buildElevationSvg,
    getStartLocation: () => ({ ...startLatLng }),
    getWaypoints: () => waypoints.map((w) => [w.lat, w.lon]),
    getCurrentRoute: () => currentRoute,
    escapeXml,
  };
})();
