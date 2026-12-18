/**
 * @file map.js
 * @brief Panneau Carte interactive Leaflet :
 *        - Onglet "Parcours existants" (catalogue .gpx cliquable sur la carte + filtres + import .gpx)
 *        - Onglet "Créer / IA" (géolocalisation, choix du départ au clic, étapes, ORS/fallback)
 *        - Profil altimétrique D+/D- SVG, bouton "Conseil IA" et export .GPX.
 * @author AMICI Team
 * @version 3.1.0
 */

(() => {
  const API_BASE = "http://localhost:8080";
  const ROUTE_API_URL = `${API_BASE}/route/generate`;
  const CATALOG_API_URL = `${API_BASE}/routes`;
  const PARSE_GPX_URL = `${API_BASE}/routes/parse-gpx`;

  const DEFAULT_START = { lat: 45.7772, lon: 4.855, label: "Point de départ" };

  const DIFFICULTY_META = {
    facile: { label: "Facile", color: "#10b981" },
    intermediaire: { label: "Intermédiaire", color: "#f7931e" },
    difficile: { label: "Difficile", color: "#ef4444" },
  };

  let map = null;
  let initialized = false;
  let tileLayers = {};
  let activeLayerKey = "opentopomap";

  let activeTab = "catalog"; // "catalog" | "create"
  let activeFilter = "all";
  let catalogRoutes = [];
  let catalogLayerGroup = null;
  let catalogVisuals = new Map(); // id -> { polyline, marker, route }
  let selectedRouteId = null;

  let startLatLng = { ...DEFAULT_START };
  let startMarker = null;
  let waypointMode = false;
  let waypoints = [];

  let routeLayerGroup = null;
  let currentRoute = null;
  let currentSeed = 1;

  // Sélecteurs DOM
  const mapPanel = document.getElementById("map-panel");
  const toggleMapBtn = document.getElementById("toggle-map-btn");
  const closeMapBtn = document.getElementById("close-map-btn");
  const locateBtn = document.getElementById("map-locate-btn");
  const importGpxBtn = document.getElementById("map-import-gpx-btn");
  const importGpxInput = document.getElementById("map-gpx-file-input");
  const waypointModeBtn = document.getElementById("map-waypoint-mode-btn");
  const clearWaypointsBtn = document.getElementById("map-clear-waypoints-btn");
  const layerSelect = document.getElementById("map-layer-select");
  const distanceSlider = document.getElementById("map-distance-slider");
  const distanceValue = document.getElementById("map-distance-value");
  const terrainSelect = document.getElementById("map-terrain-select");
  const generateBtn = document.getElementById("map-generate-btn");
  const variantBtn = document.getElementById("map-variant-btn");
  const downloadGpxBtn = document.getElementById("map-download-gpx-btn");
  const askAiBtn = document.getElementById("map-ask-ai-btn");
  const coordsDisplay = document.getElementById("map-coords-display");
  const mapHintPill = document.getElementById("map-hint-pill");
  const mapStatusBadge = document.getElementById("map-route-badge");

  const catalogCountEl = document.getElementById("catalog-count");
  const catalogFiltersEl = document.getElementById("catalog-filters");
  const catalogPanelEl = document.getElementById("catalog-panel");
  const catalogListEl = document.getElementById("catalog-routes-list");
  const createPanelEl = document.getElementById("create-panel");

  const routeInfoBox = document.getElementById("map-route-info");
  const routeTitleEl = document.getElementById("map-route-title");
  const routeSourceEl = document.getElementById("map-route-source");
  const statDistEl = document.getElementById("stat-distance");
  const statDPlusEl = document.getElementById("stat-dplus");
  const statDMinusEl = document.getElementById("stat-dminus");
  const statAltEl = document.getElementById("stat-altitude");
  const elevationChartEl = document.getElementById("map-elevation-chart");

  const escapeHtml = (str = "") =>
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
    const height = compact ? 70 : 104;
    const padL = compact ? 6 : 36;
    const padR = 8;
    const padT = 10;
    const padB = compact ? 8 : 20;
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

    const linePath = coords.map((c, idx) => `${idx === 0 ? "M" : "L"}${c[0]},${c[1]}`).join(" ");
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
        aria-label="Profil altimétrique : ${stats.distance_km || maxDist.toFixed(1)} km, D+ ${stats.elevation_gain_m || 0} m">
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

  // ===== ICÔNES LEAFLET =====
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

  function createCatalogPinIcon(index, difficulty, isSelected) {
    const color = DIFFICULTY_META[difficulty]?.color || "#ff6b35";
    return L.divIcon({
      className: "amici-catalog-marker",
      html: `<div class="marker-pin catalog-pin${isSelected ? " selected" : ""}" style="background:${color}">${index + 1}</div>`,
      iconSize: isSelected ? [34, 34] : [28, 28],
      iconAnchor: isSelected ? [17, 17] : [14, 14],
    });
  }

  // ===== GESTION DU DÉPART & ÉTAPES (ONGLET CRÉER / IA) =====
  function updateCoordsDisplay() {
    if (!coordsDisplay) return;
    if (activeTab === "catalog") {
      coordsDisplay.textContent = currentRoute
        ? `Sélectionné : ${currentRoute.name}`
        : `${catalogRoutes.length} parcours existants cliquables sur la carte`;
    } else {
      coordsDisplay.textContent = `Départ : ${startLatLng.lat.toFixed(4)}, ${startLatLng.lon.toFixed(4)}${
        waypoints.length ? ` · ${waypoints.length} étape(s)` : ""
      }`;
    }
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
        .bindTooltip("Départ création (glisser pour déplacer)", { direction: "top" });

      startMarker.on("dragend", (ev) => {
        const pos = ev.target.getLatLng();
        startLatLng = { lat: pos.lat, lon: pos.lng, label: "Point de départ déplacé" };
        updateCoordsDisplay();
      });

      if (activeTab === "create") startMarker.addTo(map);
    }
    if (recenter && map) {
      map.setView([startLatLng.lat, startLatLng.lon], Math.max(map.getZoom(), 13));
    }
    updateCoordsDisplay();
  }

  function refreshWaypointMarkers() {
    waypoints.forEach((wp, idx) => wp.marker.setIcon(createWaypointIcon(idx)));
    if (clearWaypointsBtn) clearWaypointsBtn.hidden = waypoints.length === 0 || activeTab !== "create";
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

  // ===== INITIALISATION LEAFLET =====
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
      zoom: 12,
      layers: [tileLayers[activeLayerKey]],
      zoomControl: true,
    });

    catalogLayerGroup = L.layerGroup().addTo(map);
    routeLayerGroup = L.layerGroup().addTo(map);
    setStartPoint(startLatLng.lat, startLatLng.lon, startLatLng.label, false);

    map.on("click", (ev) => {
      if (activeTab !== "create") return;
      if (waypointMode) {
        addWaypoint(ev.latlng.lat, ev.latlng.lng);
      } else {
        setStartPoint(ev.latlng.lat, ev.latlng.lng, "Point choisi sur la carte", false);
      }
    });

    initialized = true;
  }

  // ===== AFFICHAGE DU PANNEAU TÉLÉMÉTRIE D'UN PARCOURS =====
  function updateRouteTelemetryUI(routeData) {
    const st = routeData.stats || {};
    if (routeInfoBox) routeInfoBox.hidden = false;
    if (routeTitleEl) routeTitleEl.textContent = routeData.name || "Parcours sélectionné";
    if (routeSourceEl) {
      const diffLabel = routeData.difficulty ? ` · ${DIFFICULTY_META[routeData.difficulty]?.label || routeData.difficulty}` : "";
      routeSourceEl.textContent = `${routeData.source_label || ""}${diffLabel}`;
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

  // ===== CATALOGUE DE PARCOURS EXISTANTS SUR LA CARTE =====
  function getFilteredCatalogRoutes() {
    if (activeFilter === "all") return catalogRoutes;
    return catalogRoutes.filter(
      (r) => r.terrain === activeFilter || r.difficulty === activeFilter
    );
  }

  function highlightCatalogRoute(routeId, hovered = false) {
    catalogVisuals.forEach((vis, id) => {
      const isSelected = id === selectedRouteId;
      const isTarget = id === routeId;
      const color = DIFFICULTY_META[vis.route.difficulty]?.color || "#ff6b35";
      if (isSelected) {
        vis.polyline.setStyle({ color, weight: 5.5, opacity: 0.96, dashArray: null });
        vis.polyline.bringToFront();
      } else if (hovered && isTarget) {
        vis.polyline.setStyle({ color, weight: 4.5, opacity: 0.78, dashArray: null });
        vis.polyline.bringToFront();
      } else {
        vis.polyline.setStyle({ color, weight: 3, opacity: 0.32, dashArray: "5 5" });
      }
    });
  }

  function selectCatalogRoute(routeObj, zoomToFit = true) {
    if (!routeObj) return;
    selectedRouteId = routeObj.id;
    currentRoute = routeObj;

    // Synchronise aussi le point de départ pour d'éventuelles demandes IA
    if (routeObj.start) {
      startLatLng = { lat: routeObj.start.lat, lon: routeObj.start.lon, label: routeObj.name };
    }

    if (routeLayerGroup) routeLayerGroup.clearLayers();
    updateRouteTelemetryUI(routeObj);
    updateCoordsDisplay();

    // Met à jour l'état visuel des cartes de la liste
    document.querySelectorAll(".catalog-card").forEach((card) => {
      card.classList.toggle("selected", card.dataset.routeId === routeObj.id);
    });

    // Met à jour les icônes & tracés sur la carte
    const filtered = getFilteredCatalogRoutes();
    filtered.forEach((r, idx) => {
      const vis = catalogVisuals.get(r.id);
      if (vis) {
        vis.marker.setIcon(createCatalogPinIcon(idx, r.difficulty, r.id === selectedRouteId));
      }
    });
    highlightCatalogRoute(selectedRouteId, false);

    if (zoomToFit && map) {
      const vis = catalogVisuals.get(routeObj.id);
      if (vis) {
        setTimeout(() => {
          map.invalidateSize();
          map.fitBounds(vis.polyline.getBounds(), { padding: [36, 36] });
        }, 80);
      }
    }
  }

  function renderCatalogOnMapAndList(fitAll = false) {
    if (!initialized) initMap();
    const filtered = getFilteredCatalogRoutes();

    if (catalogCountEl) catalogCountEl.textContent = String(catalogRoutes.length);

    // 1. Carte Leaflet
    if (catalogLayerGroup) catalogLayerGroup.clearLayers();
    catalogVisuals.clear();

    const allBounds = [];
    if (map && catalogLayerGroup && activeTab === "catalog") {
      filtered.forEach((route, idx) => {
        const coords = route.geojson?.features?.[0]?.geometry?.coordinates || [];
        if (coords.length < 2) return;
        const latLngs = coords.map((c) => [c[1], c[0]]);
        const isSelected = route.id === selectedRouteId;
        const color = DIFFICULTY_META[route.difficulty]?.color || "#ff6b35";

        const polyline = L.polyline(latLngs, {
          color,
          weight: isSelected ? 5.5 : 3,
          opacity: isSelected ? 0.96 : 0.34,
          dashArray: isSelected ? null : "5 5",
          lineCap: "round",
          lineJoin: "round",
        }).addTo(catalogLayerGroup);

        const start = route.start || { lat: latLngs[0][0], lon: latLngs[0][1] };
        const marker = L.marker([start.lat, start.lon], {
          icon: createCatalogPinIcon(idx, route.difficulty, isSelected),
        })
          .addTo(catalogLayerGroup)
          .bindTooltip(
            `<strong>${escapeHtml(route.name)}</strong><br>${route.stats.distance_km} km · +${route.stats.elevation_gain_m} m D+`,
            { direction: "top" }
          );

        polyline.on("click", () => selectCatalogRoute(route, true));
        polyline.on("mouseover", () => highlightCatalogRoute(route.id, true));
        polyline.on("mouseout", () => highlightCatalogRoute(selectedRouteId, false));

        marker.on("click", () => selectCatalogRoute(route, true));
        marker.on("mouseover", () => highlightCatalogRoute(route.id, true));
        marker.on("mouseout", () => highlightCatalogRoute(selectedRouteId, false));

        catalogVisuals.set(route.id, { polyline, marker, route });
        allBounds.push(polyline.getBounds());
      });

      if (fitAll && allBounds.length > 0) {
        const combined = allBounds.reduce((acc, b) => acc.extend(b), L.latLngBounds(allBounds[0]));
        setTimeout(() => {
          map.invalidateSize();
          map.fitBounds(combined, { padding: [30, 30] });
        }, 120);
      }
    }

    // 2. Liste interactive de cartes cliquables
    if (!catalogListEl) return;
    if (filtered.length === 0) {
      catalogListEl.innerHTML =
        '<div class="catalog-loading">Aucun parcours pour ce filtre. Essayez « Tous » ou importez un `.gpx`.</div>';
      return;
    }

    catalogListEl.innerHTML = "";
    filtered.forEach((route, idx) => {
      const diff = DIFFICULTY_META[route.difficulty] || { label: route.difficulty, color: "#ff6b35" };
      const card = document.createElement("button");
      card.type = "button";
      card.className = `catalog-card${route.id === selectedRouteId ? " selected" : ""}`;
      card.dataset.routeId = route.id;
      card.innerHTML = `
        <span class="catalog-num" style="background:${diff.color}">${idx + 1}</span>
        <div class="catalog-card-body">
          <div class="catalog-card-top">
            <span class="catalog-card-title">${escapeHtml(route.name)}</span>
            <span class="catalog-diff-pill" style="color:${diff.color};border-color:${diff.color}40">${diff.label}</span>
          </div>
          <div class="catalog-card-meta">
            <span>📏 ${route.stats.distance_km} km</span>
            <span>⬆️ +${route.stats.elevation_gain_m} m</span>
            <span>${route.terrain === "trail" ? "🌲 Trail" : "🏃 Route"}</span>
          </div>
        </div>
      `;

      card.addEventListener("click", () => selectCatalogRoute(route, true));
      card.addEventListener("mouseenter", () => highlightCatalogRoute(route.id, true));
      card.addEventListener("mouseleave", () => highlightCatalogRoute(selectedRouteId, false));
      catalogListEl.appendChild(card);
    });
  }

  async function loadCatalogRoutes() {
    try {
      const res = await fetch(CATALOG_API_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      catalogRoutes = Array.isArray(data.routes) ? data.routes : [];
      renderCatalogOnMapAndList(true);
      updateCoordsDisplay();
    } catch (err) {
      if (catalogListEl) {
        catalogListEl.innerHTML = `<div class="catalog-loading">Impossible de charger les parcours (${escapeHtml(err.message)}). Vérifiez que le backend tourne sur le port 8080.</div>`;
      }
    }
  }

  // ===== AFFICHAGE D'UN PARCOURS GÉNÉRÉ PAR L'IA OU LE PANNEAU CRÉER =====
  function displayRoute(routeData, autoOpen = true) {
    if (!routeData || !routeData.geojson) return;
    currentRoute = routeData;
    currentSeed = routeData.seed || currentSeed;

    if (autoOpen) openPanel();
    if (!initialized) initMap();

    // Si c'est un parcours généré (hors catalogue), on bascule sur l'onglet Créer / IA
    if (routeData.source !== "catalog-gpx") {
      switchTab("create", false);
    }

    if (routeData.start && typeof routeData.start.lat === "number") {
      setStartPoint(routeData.start.lat, routeData.start.lon, "Départ du parcours", false);
    }

    if (map && routeLayerGroup) {
      routeLayerGroup.clearLayers();
      const coords = routeData.geojson.features?.[0]?.geometry?.coordinates || [];
      if (coords.length >= 2) {
        const latLngs = coords.map((c) => [c[1], c[0]]);
        L.polyline(latLngs, {
          color: "#ff6b35",
          weight: 9,
          opacity: 0.24,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(routeLayerGroup);

        const mainLine = L.polyline(latLngs, {
          color: routeData.terrain === "trail" ? "#10b981" : "#ff6b35",
          weight: 4.5,
          opacity: 0.96,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(routeLayerGroup);

        setTimeout(() => {
          map.invalidateSize();
          map.fitBounds(mainLine.getBounds(), { padding: [32, 32] });
        }, 120);
      }
    }

    updateRouteTelemetryUI(routeData);
    updateCoordsDisplay();
  }

  // ===== CHANGEMENT D'ONGLET (PARCOURS EXISTANTS vs CRÉER / IA) =====
  function switchTab(nextTab, fitCatalog = true) {
    activeTab = nextTab;
    document.querySelectorAll(".map-tab").forEach((btn) => {
      const isActive = btn.dataset.tab === nextTab;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
    });

    const isCatalog = nextTab === "catalog";
    if (catalogFiltersEl) catalogFiltersEl.hidden = !isCatalog;
    if (catalogPanelEl) catalogPanelEl.hidden = !isCatalog;
    if (createPanelEl) createPanelEl.hidden = isCatalog;
    if (waypointModeBtn) waypointModeBtn.hidden = isCatalog;
    if (clearWaypointsBtn) clearWaypointsBtn.hidden = isCatalog || waypoints.length === 0;

    if (mapHintPill) {
      mapHintPill.textContent = isCatalog
        ? "Cliquez un marqueur ou tracé pour sélectionner un parcours"
        : "Clic carte : placer le départ · Bouton Étapes pour tracer un passage";
    }

    if (map) {
      if (isCatalog) {
        if (startMarker) map.removeLayer(startMarker);
        waypoints.forEach((w) => map.removeLayer(w.marker));
        if (routeLayerGroup) routeLayerGroup.clearLayers();
        renderCatalogOnMapAndList(fitCatalog);
      } else {
        if (catalogLayerGroup) catalogLayerGroup.clearLayers();
        if (startMarker) startMarker.addTo(map);
        waypoints.forEach((w) => w.marker.addTo(map));
      }
      setTimeout(() => map.invalidateSize(), 80);
    }

    updateCoordsDisplay();
  }

  // ===== GÉNÉRATION DIRECTE (ONGLET CRÉER / IA) =====
  async function requestRouteFromMap(incrementSeed = false) {
    if (incrementSeed) currentSeed += 1;
    const distanceKm = Number(distanceSlider?.value || 8);
    const terrain = terrainSelect?.value || "trail";
    const wpCoords = waypoints.map((w) => [w.lat, w.lon]);

    const originalHTML = generateBtn?.innerHTML;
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
      if (coordsDisplay) coordsDisplay.textContent = `Erreur routage : ${err.message}`;
    } finally {
      if (generateBtn) {
        generateBtn.disabled = false;
        generateBtn.innerHTML = originalHTML;
      }
      if (variantBtn) variantBtn.disabled = false;
    }
  }

  // ===== IMPORT D'UN FICHIER .GPX LOCAL SUR LA CARTE =====
  async function handleGpxImport(file) {
    if (!file) return;
    try {
      const xmlText = await file.text();
      const res = await fetch(PARSE_GPX_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gpx_xml: xmlText, filename: file.name }),
      });
      const routeObj = await res.json();
      if (!res.ok) throw new Error(routeObj.detail || "GPX invalide");

      // Ajoute en tête du catalogue local et sélectionne immédiatement
      catalogRoutes = [routeObj, ...catalogRoutes.filter((r) => r.id !== routeObj.id)];
      activeFilter = "all";
      document.querySelectorAll(".filter-chip").forEach((c) => {
        c.classList.toggle("active", c.dataset.filter === "all");
      });
      switchTab("catalog", false);
      renderCatalogOnMapAndList(false);
      selectCatalogRoute(routeObj, true);
    } catch (err) {
      if (coordsDisplay) coordsDisplay.textContent = `Import GPX échoué : ${err.message}`;
    }
  }

  // ===== GÉOLOCALISATION =====
  function locateUser() {
    if (!navigator.geolocation) {
      if (coordsDisplay) coordsDisplay.textContent = "Géolocalisation non supportée.";
      return;
    }
    if (coordsDisplay) coordsDisplay.textContent = "Localisation en cours...";
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setStartPoint(pos.coords.latitude, pos.coords.longitude, "Ma position actuelle", true);
      },
      (err) => {
        if (coordsDisplay) coordsDisplay.textContent = `Géolocalisation indisponible (${err.message}).`;
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  // ===== OUVERTURE / FERMETURE =====
  function openPanel() {
    if (!mapPanel) return;
    document.body.classList.add("map-open");
    mapPanel.setAttribute("aria-hidden", "false");
    if (!initialized) {
      initMap();
      loadCatalogRoutes();
    }
    setTimeout(() => map && map.invalidateSize(), 260);
  }

  function closePanel() {
    if (!mapPanel) return;
    document.body.classList.remove("map-open");
    mapPanel.setAttribute("aria-hidden", "true");
  }

  function togglePanel() {
    if (document.body.classList.contains("map-open")) closePanel();
    else openPanel();
  }

  // ===== ÉVÉNEMENTS UI =====
  if (toggleMapBtn) toggleMapBtn.addEventListener("click", togglePanel);
  if (closeMapBtn) closeMapBtn.addEventListener("click", closePanel);
  if (locateBtn) locateBtn.addEventListener("click", locateUser);

  if (importGpxBtn && importGpxInput) {
    importGpxBtn.addEventListener("click", () => importGpxInput.click());
    importGpxInput.addEventListener("change", () => {
      const f = importGpxInput.files[0];
      importGpxInput.value = "";
      if (f) handleGpxImport(f);
    });
  }

  document.querySelectorAll(".map-tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => switchTab(tabBtn.dataset.tab, true));
  });

  document.querySelectorAll(".filter-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      activeFilter = chip.dataset.filter || "all";
      document.querySelectorAll(".filter-chip").forEach((c) => {
        c.classList.toggle("active", c === chip);
      });
      renderCatalogOnMapAndList(true);
    });
  });

  if (waypointModeBtn) {
    waypointModeBtn.addEventListener("click", () => {
      waypointMode = !waypointMode;
      waypointModeBtn.classList.toggle("active", waypointMode);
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

  if (askAiBtn) {
    askAiBtn.addEventListener("click", () => {
      if (!currentRoute) return;
      window.dispatchEvent(new CustomEvent("amici:ask-route", { detail: currentRoute }));
    });
  }

  window.addEventListener("resize", () => {
    if (initialized && map && document.body.classList.contains("map-open")) {
      map.invalidateSize();
    }
  });

  // Ouvre automatiquement la carte interactive par défaut sur ordinateur !
  window.addEventListener("DOMContentLoaded", () => {
    if (window.innerWidth > 960) {
      openPanel();
    } else {
      loadCatalogRoutes();
    }
  });

  window.AmiciMap = {
    open: openPanel,
    close: closePanel,
    toggle: togglePanel,
    switchTab,
    locateUser,
    displayRoute,
    downloadGpx,
    buildElevationSvg,
    getStartLocation: () => ({ ...startLatLng }),
    getWaypoints: () => waypoints.map((w) => [w.lat, w.lon]),
    getCurrentRoute: () => currentRoute,
  };
})();
