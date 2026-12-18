"""
@file app.py
@brief Service backend unifié pour AMICI (Gateway IA + Moteur d'Itinéraires & GPX)
@details API REST qui gère :
         - Les appels Gemini (Google) et modèles locaux (Ollama)
         - L'analyse de sentiment locale (DistilBERT)
         - La génération d'itinéraires réels (OpenRouteService + fallback OSRM/démo)
         - Le pilotage de carte par l'IA et l'export de fichiers .GPX avec profil D+/D-
@author AMICI Team
@version 3.0.0
"""

import json
import math
import os
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from xml.sax.saxutils import escape as xml_escape

import google.generativeai as genai
import requests
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel

load_dotenv()

# --- INITIALISATION FASTAPI ---
app = FastAPI(
    title="AMICI AI Gateway & Route Engine",
    version="3.0.0",
)

# --- CONFIGURATION CORS ---
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# --- 1. CONFIGURATION GEMINI (GOOGLE) ---
GOOGLE_API_KEY = os.getenv("GOOGLE_API_KEY")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
if GOOGLE_API_KEY:
    genai.configure(api_key=GOOGLE_API_KEY)
else:
    print("WARNING: GOOGLE_API_KEY non trouvée. Gemini nécessitera une clé API.")

# --- 2. CONFIGURATION OPENROUTESERVICE (ROUTAGE RÉEL) ---
ORS_API_KEY = os.getenv("ORS_API_KEY")
if not ORS_API_KEY:
    print("INFO: ORS_API_KEY non définie. Le routage utilisera le fallback OSRM / démo.")

# --- 3. CONFIGURATION OLLAMA (LOCAL DOCKER) ---
OLLAMA_URL = os.getenv("OLLAMA_HOST", "http://localhost:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "mistral")

# --- 4. CHARGEMENT DISTILBERT (ANALYSE SENTIMENT - OPTIONNEL) ---
classifier = None
try:
    from transformers import pipeline

    classifier = pipeline(
        "sentiment-analysis",
        model="distilbert-base-uncased-finetuned-sst-2-english",
    )
    print("Modèle DistilBERT chargé avec succès !")
except Exception as e:
    print(f"Info DistilBERT non chargé : {e}")
    classifier = None


# --- MODÈLES DE DONNÉES (PYDANTIC) ---
class FileData(BaseModel):
    """Structure pour les fichiers/images envoyés."""
    mime_type: str = "application/octet-stream"
    data: str  # Base64
    fileName: Optional[str] = None
    isImage: Optional[bool] = None


class LocationData(BaseModel):
    """Point géographique (départ sur la carte)."""
    lat: float
    lon: float
    label: Optional[str] = None


class RouteGenerateRequest(BaseModel):
    """Requête directe de génération d'itinéraire depuis le panneau Carte."""
    start_lat: float
    start_lon: float
    distance_km: float = 8.0
    terrain: str = "trail"  # "trail" | "route"
    route_type: str = "loop"  # "loop" | "waypoints"
    seed: int = 1
    waypoints: Optional[List[List[float]]] = None  # [[lat, lon], ...]
    name: Optional[str] = None


class GpxExportRequest(BaseModel):
    """Requête d'export GPX à partir d'une liste de points [lon, lat, ele]."""
    name: str = "Parcours AMICI"
    coordinates: List[List[float]]


class ChatRequest(BaseModel):
    """Modèle unifié pour toutes les demandes de chat AMICI."""
    message: str
    model: str = "gemini-text"
    history: List[Any] = []
    file: Optional[FileData] = None
    system_instruction: Optional[str] = None
    location: Optional[LocationData] = None
    waypoints: Optional[List[List[float]]] = None
    current_route: Optional[Dict[str, Any]] = None


# --- UTILITAIRES GÉOMATIQUES, ROUTAGE & GPX ---
def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(d_lon / 2) ** 2
    )
    return 2 * radius * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _offset_lat_lon(lat: float, lon: float, north_km: float, east_km: float) -> Tuple[float, float]:
    new_lat = lat + (north_km / 111.32)
    cos_lat = max(math.cos(math.radians(lat)), 0.1)
    new_lon = lon + (east_km / (111.32 * cos_lat))
    return round(new_lat, 6), round(new_lon, 6)


def _compute_stats_and_profile(coords_lon_lat_ele: List[List[float]]) -> Tuple[Dict[str, Any], List[Dict[str, float]]]:
    """Calcule distance totale, D+, D-, min/max altitude et profil altimétrique échantillonné."""
    if len(coords_lon_lat_ele) < 2:
        return (
            {
                "distance_km": 0.0,
                "elevation_gain_m": 0,
                "elevation_loss_m": 0,
                "elevation_min_m": 0,
                "elevation_max_m": 0,
                "points_count": len(coords_lon_lat_ele),
            },
            [],
        )

    cum_dist = 0.0
    d_plus = 0.0
    d_minus = 0.0
    raw_profile: List[Dict[str, float]] = []
    elevations: List[float] = []

    first_ele = float(coords_lon_lat_ele[0][2]) if len(coords_lon_lat_ele[0]) > 2 else 0.0
    elevations.append(first_ele)
    raw_profile.append({"dist_km": 0.0, "ele_m": round(first_ele, 1)})
    last_sig_ele = first_ele
    threshold = 1.5 if len(coords_lon_lat_ele) > 25 else 0.0

    for i in range(1, len(coords_lon_lat_ele)):
        prev = coords_lon_lat_ele[i - 1]
        curr = coords_lon_lat_ele[i]
        cum_dist += _haversine_km(prev[1], prev[0], curr[1], curr[0])
        ele = float(curr[2]) if len(curr) > 2 else last_sig_ele
        elevations.append(ele)

        diff = ele - last_sig_ele
        if abs(diff) >= threshold:
            if diff > 0:
                d_plus += diff
            else:
                d_minus += abs(diff)
            last_sig_ele = ele

        raw_profile.append({"dist_km": round(cum_dist, 3), "ele_m": round(ele, 1)})

    # Sous-échantillonnage propre (~90 points max) pour un graphique SVG fluide
    max_pts = 90
    if len(raw_profile) > max_pts:
        step = (len(raw_profile) - 1) / (max_pts - 1)
        sampled = [raw_profile[round(i * step)] for i in range(max_pts)]
    else:
        sampled = raw_profile

    stats = {
        "distance_km": round(cum_dist, 2),
        "elevation_gain_m": round(d_plus),
        "elevation_loss_m": round(d_minus),
        "elevation_min_m": round(min(elevations)),
        "elevation_max_m": round(max(elevations)),
        "points_count": len(coords_lon_lat_ele),
    }
    return stats, sampled


def build_gpx_xml(name: str, coords_lon_lat_ele: List[List[float]]) -> str:
    """Génère un fichier GPX 1.1 valide (compatible Garmin, Strava, Coros, Suunto, Komoot)."""
    safe_name = xml_escape(name or "Parcours AMICI")
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<gpx version="1.1" creator="AMICI Route Engine" '
        'xmlns="http://www.topografix.com/GPX/1/1">',
        "  <metadata>",
        f"    <name>{safe_name}</name>",
        f"    <time>{now_iso}</time>",
        "  </metadata>",
        "  <trk>",
        f"    <name>{safe_name}</name>",
        "    <trkseg>",
    ]

    for pt in coords_lon_lat_ele:
        lon, lat = pt[0], pt[1]
        ele = pt[2] if len(pt) > 2 else 0.0
        lines.append(
            f'      <trkpt lat="{lat:.6f}" lon="{lon:.6f}"><ele>{ele:.1f}</ele></trkpt>'
        )

    lines.extend([
        "    </trkseg>",
        "  </trk>",
        "</gpx>",
    ])
    return "\n".join(lines)


def _fetch_open_meteo_elevations(coords_lon_lat: List[List[float]]) -> Optional[List[float]]:
    """Enrichit une liste de points [lon, lat] avec des altitudes réelles via Open-Meteo (gratuit, sans clé)."""
    if not coords_lon_lat:
        return None
    # Open-Meteo accepte jusqu'à 100 points par requête -> échantillonnage puis interpolation linéaire
    total = len(coords_lon_lat)
    sample_count = min(total, 80)
    indices = [round(i * (total - 1) / max(sample_count - 1, 1)) for i in range(sample_count)]
    lats = ",".join(f"{coords_lon_lat[idx][1]:.5f}" for idx in indices)
    lons = ",".join(f"{coords_lon_lat[idx][0]:.5f}" for idx in indices)

    try:
        res = requests.get(
            "https://api.open-meteo.com/v1/elevation",
            params={"latitude": lats, "longitude": lons},
            timeout=6,
        )
        if res.status_code != 200:
            return None
        sampled_eles = res.json().get("elevation")
        if not isinstance(sampled_eles, list) or len(sampled_eles) != len(indices):
            return None

        # Interpolation linéaire pour tous les points
        full_eles = [0.0] * total
        for seg_i in range(len(indices) - 1):
            i0, i1 = indices[seg_i], indices[seg_i + 1]
            e0, e1 = float(sampled_eles[seg_i]), float(sampled_eles[seg_i + 1])
            span = max(i1 - i0, 1)
            for k in range(i0, i1 + 1):
                t = (k - i0) / span
                full_eles[k] = round(e0 + (e1 - e0) * t, 1)
        full_eles[-1] = round(float(sampled_eles[-1]), 1)
        return full_eles
    except Exception:
        return None


def _route_via_ors(
    start_lat: float,
    start_lon: float,
    distance_km: float,
    terrain: str,
    seed: int,
    waypoints: Optional[List[List[float]]],
    route_type: str,
) -> Optional[Tuple[List[List[float]], str]]:
    """Appelle OpenRouteService (routage réel + boucles round_trip + élévation 3D)."""
    if not ORS_API_KEY:
        return None

    profile = "foot-hiking" if terrain in ("trail", "foret", "nature", "montagne") else "foot-walking"
    url = f"https://api.openrouteservice.org/v2/directions/{profile}/geojson"
    headers = {
        "Authorization": ORS_API_KEY,
        "Content-Type": "application/json",
    }

    if waypoints and len(waypoints) >= 1:
        # Format ORS : [lon, lat]
        ors_coords = [[start_lon, start_lat]] + [[wp[1], wp[0]] for wp in waypoints]
        if route_type == "loop" and (
            abs(ors_coords[-1][0] - start_lon) > 1e-4 or abs(ors_coords[-1][1] - start_lat) > 1e-4
        ):
            ors_coords.append([start_lon, start_lat])
        body: Dict[str, Any] = {
            "coordinates": ors_coords,
            "elevation": True,
        }
    else:
        body = {
            "coordinates": [[start_lon, start_lat]],
            "elevation": True,
            "options": {
                "round_trip": {
                    "length": int(max(1.0, min(distance_km, 60.0)) * 1000),
                    "points": 4 if distance_km >= 6 else 3,
                    "seed": max(1, seed),
                }
            },
        }

    try:
        res = requests.post(url, headers=headers, json=body, timeout=15)
        if res.status_code != 200:
            print(f"[ORS] HTTP {res.status_code}: {res.text[:200]}")
            return None
        data = res.json()
        features = data.get("features") or []
        if not features:
            return None
        coords = features[0].get("geometry", {}).get("coordinates") or []
        if len(coords) < 2:
            return None
        return coords, "openrouteservice"
    except Exception as e:
        print(f"[ORS] Erreur: {e}")
        return None


def _route_via_osrm_fallback(
    start_lat: float,
    start_lon: float,
    distance_km: float,
    seed: int,
    waypoints: Optional[List[List[float]]],
    route_type: str,
) -> Optional[Tuple[List[List[float]], str]]:
    """
    Fallback gratuit sans clé API : utilise OSRM public (vraies rues/chemins OpenStreetMap)
    + Open-Meteo Elevation pour un vrai profil altimétrique.
    """
    if waypoints and len(waypoints) >= 1:
        pts_lat_lon = [[start_lat, start_lon]] + [[wp[0], wp[1]] for wp in waypoints]
        if route_type == "loop":
            pts_lat_lon.append([start_lat, start_lon])
    else:
        # Génère 3 points cardinaux autour du départ pour former une vraie boucle d'environ distance_km
        radius_km = max(0.3, distance_km / 7.2)
        base_angle = (seed * 67) % 360
        pts_lat_lon = [[start_lat, start_lon]]
        for idx, offset_deg in enumerate([0, 115, 235]):
            rad = math.radians(base_angle + offset_deg)
            r = radius_km * (1.05 if idx == 1 else 0.92)
            p_lat, p_lon = _offset_lat_lon(start_lat, start_lon, r * math.cos(rad), r * math.sin(rad))
            pts_lat_lon.append([p_lat, p_lon])
        pts_lat_lon.append([start_lat, start_lon])

    coord_str = ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in pts_lat_lon)
    url = f"https://router.project-osrm.org/route/v1/foot/{coord_str}"
    try:
        res = requests.get(
            url,
            params={"overview": "full", "geometries": "geojson"},
            timeout=10,
        )
        if res.status_code != 200:
            return None
        routes = res.json().get("routes") or []
        if not routes:
            return None
        coords_2d = routes[0].get("geometry", {}).get("coordinates") or []
        if len(coords_2d) < 2:
            return None

        eles = _fetch_open_meteo_elevations(coords_2d)
        if eles:
            coords_3d = [[pt[0], pt[1], eles[i]] for i, pt in enumerate(coords_2d)]
        else:
            coords_3d = [
                [pt[0], pt[1], round(120.0 + 25.0 * math.sin(i / max(len(coords_2d) / 6, 1)), 1)]
                for i, pt in enumerate(coords_2d)
            ]
        return coords_3d, "osrm-fallback"
    except Exception as e:
        print(f"[OSRM Fallback] Erreur: {e}")
        return None


def _route_via_offline_demo(
    start_lat: float,
    start_lon: float,
    distance_km: float,
    terrain: str,
    seed: int,
    waypoints: Optional[List[List[float]]],
    route_type: str,
) -> Tuple[List[List[float]], str]:
    """
    Fallback hors-ligne garanti (mode démo) : génère une boucle organique ou un tracé
    entre étapes avec un profil altimétrique réaliste, sans dépendance réseau.
    """
    coords_3d: List[List[float]] = []
    base_ele = 180.0 if terrain == "trail" else 65.0
    amp_ele = (45.0 + distance_km * 4.0) if terrain == "trail" else (10.0 + distance_km * 0.8)

    if waypoints and len(waypoints) >= 1:
        anchors = [[start_lat, start_lon]] + [[wp[0], wp[1]] for wp in waypoints]
        if route_type == "loop":
            anchors.append([start_lat, start_lon])

        total_steps_per_seg = 12
        idx_global = 0
        total_pts = (len(anchors) - 1) * total_steps_per_seg + 1
        for s in range(len(anchors) - 1):
            a_lat, a_lon = anchors[s]
            b_lat, b_lon = anchors[s + 1]
            for k in range(total_steps_per_seg):
                t = k / total_steps_per_seg
                lat = a_lat + (b_lat - a_lat) * t
                lon = a_lon + (b_lon - a_lon) * t
                ele = base_ele + amp_ele * math.sin(math.pi * idx_global / max(total_pts - 1, 1))
                coords_3d.append([round(lon, 6), round(lat, 6), round(ele, 1)])
                idx_global += 1
        end_lat, end_lon = anchors[-1]
        coords_3d.append([round(end_lon, 6), round(end_lat, 6), round(base_ele, 1)])
        return coords_3d, "demo-offline"

    # Boucle organique fermée de circonférence ≈ distance_km
    num_pts = 48
    radius_km = max(0.25, distance_km / (2 * math.pi))
    phase = (seed * 1.17) % (2 * math.pi)

    # Le cercle est décalé pour que le point (start_lat, start_lon) soit sur le bord de la boucle
    center_lat, center_lon = _offset_lat_lon(
        start_lat, start_lon, radius_km * math.cos(phase), radius_km * math.sin(phase)
    )

    for i in range(num_pts + 1):
        theta = phase + math.pi + (2 * math.pi * i / num_pts)
        # Légère ondulation organique nulle aux extrémités (pour refermer exactement au départ)
        envelope = math.sin(math.pi * i / num_pts)
        wobble = 1.0 + 0.14 * envelope * math.sin(3 * theta + seed)
        r = radius_km * wobble
        lat, lon = _offset_lat_lon(center_lat, center_lon, r * math.cos(theta), r * math.sin(theta))
        if i in (0, num_pts):
            lat, lon = start_lat, start_lon
        ele = (
            base_ele
            + amp_ele * math.sin(math.pi * i / num_pts)
            + (amp_ele * 0.25) * math.sin(3 * math.pi * i / num_pts + seed)
        )
        coords_3d.append([round(lon, 6), round(lat, 6), round(max(ele, 0.0), 1)])

    return coords_3d, "demo-offline"


def generate_route_data(
    start_lat: float,
    start_lon: float,
    distance_km: float = 8.0,
    terrain: str = "trail",
    route_type: str = "loop",
    seed: int = 1,
    waypoints: Optional[List[List[float]]] = None,
    name: Optional[str] = None,
) -> Dict[str, Any]:
    """Pipeline complet : ORS -> Fallback OSRM (OSM réel) -> Fallback démo hors-ligne + stats + GPX."""
    distance_km = max(1.0, min(float(distance_km), 60.0))
    terrain_norm = "trail" if str(terrain).lower() in ("trail", "foret", "forêt", "nature", "montagne") else "route"
    route_type_norm = "waypoints" if (waypoints and route_type == "waypoints") else "loop"

    result = _route_via_ors(start_lat, start_lon, distance_km, terrain_norm, seed, waypoints, route_type_norm)
    if result is None:
        result = _route_via_osrm_fallback(start_lat, start_lon, distance_km, seed, waypoints, route_type_norm)
    if result is None:
        result = _route_via_offline_demo(start_lat, start_lon, distance_km, terrain_norm, seed, waypoints, route_type_norm)

    coords_3d, source = result
    stats, elevation_profile = _compute_stats_and_profile(coords_3d)

    terrain_label = "Trail / Nature" if terrain_norm == "trail" else "Route / Urbain"
    route_name = name or f"Parcours {terrain_label} {stats['distance_km']} km"
    gpx_xml = build_gpx_xml(route_name, coords_3d)

    geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "name": route_name,
                    "terrain": terrain_norm,
                    "source": source,
                    **stats,
                },
                "geometry": {
                    "type": "LineString",
                    "coordinates": coords_3d,
                },
            }
        ],
    }

    source_labels = {
        "openrouteservice": "OpenRouteService (sentiers & D+ réels)",
        "osrm-fallback": "Fallback OSM / OSRM (sans clé ORS)",
        "demo-offline": "Mode démo hors-ligne (ajoutez ORS_API_KEY pour le routage réel)",
    }

    return {
        "name": route_name,
        "source": source,
        "source_label": source_labels.get(source, source),
        "terrain": terrain_norm,
        "route_type": route_type_norm,
        "seed": seed,
        "start": {"lat": start_lat, "lon": start_lon},
        "waypoints": waypoints or [],
        "stats": stats,
        "elevation_profile": elevation_profile,
        "geojson": geojson,
        "gpx_xml": gpx_xml,
    }


def _detect_route_intent(
    user_msg: str,
    model_type: str,
    current_route: Optional[Dict[str, Any]] = None,
) -> Optional[Dict[str, Any]]:
    """
    Détermine si la demande utilisateur implique la création ou modification d'un parcours sur la carte.
    Utilise Gemini (si dispo) pour extraire finement les paramètres, avec fallback heuristique robuste.
    """
    msg_lower = user_msg.lower()
    route_keywords = (
        "parcours", "itinéraire", "itineraire", "boucle", "tracé", "trace", "gpx",
        "circuit", "sortie", "courir", "trail", "course", "variante", "raccourci",
        "allonge", "rallonge", "carte", "map", "km", "kilomètre", "kilometre",
    )
    has_keyword = any(kw in msg_lower for kw in route_keywords)
    if model_type != "amici-parcours" and not has_keyword:
        return None

    # Valeurs par défaut basées sur la route existante si présente
    prev_dist = float((current_route or {}).get("stats", {}).get("distance_km") or 8.0)
    prev_terrain = (current_route or {}).get("terrain") or "trail"
    prev_seed = int((current_route or {}).get("seed") or 1)

    # 1. Extraction fine via Gemini si clé API disponible
    if GOOGLE_API_KEY:
        try:
            extractor = genai.GenerativeModel(model_name=GEMINI_MODEL)
            extract_prompt = (
                "Analyse la demande utilisateur pour un assistant de création de parcours de course/trail.\n"
                f"Parcours actuel sur la carte : distance={prev_dist} km, terrain={prev_terrain}, seed={prev_seed}.\n"
                f"Message utilisateur : {user_msg}\n\n"
                "Réponds UNIQUEMENT par un JSON valide (sans markdown) avec les champs :\n"
                '{"should_generate": true/false, "distance_km": nombre, "terrain": "trail" ou "route", '
                '"seed": entier >= 1, "name": "titre court du parcours"}\n'
                "Règles :\n"
                "- should_generate = true si l'utilisateur demande de créer, tracer, générer, modifier, raccourcir, allonger ou proposer une variante d'itinéraire/parcours/boucle/GPX.\n"
                "- Si l'utilisateur demande 'plus court de 2 km', soustrais à la distance actuelle ; 'autre variante', incrémente seed.\n"
                "- Si l'utilisateur pose seulement une question générale sans demander de parcours, mets should_generate = false."
            )
            res = extractor.generate_content(extract_prompt)
            raw = (res.text or "").strip()
            match = re.search(r"\{.*\}", raw, re.DOTALL)
            if match:
                parsed = json.loads(match.group(0))
                if parsed.get("should_generate"):
                    return {
                        "distance_km": float(parsed.get("distance_km") or prev_dist),
                        "terrain": "trail" if parsed.get("terrain") == "trail" else "route",
                        "seed": max(1, int(parsed.get("seed") or prev_seed)),
                        "name": parsed.get("name") or None,
                    }
                return None
        except Exception as e:
            print(f"[Route Intent Gemini] Fallback heuristique: {e}")

    # 2. Fallback heuristique (fonctionne aussi avec Ollama ou sans clé Gemini)
    action_words = (
        "crée", "cree", "génère", "genere", "trace", "fais", "propose", "boucle",
        "parcours", "itinéraire", "itineraire", "gpx", "variante", "raccourci", "allonge", "rallonge",
    )
    if model_type != "amici-parcours" and not any(w in msg_lower for w in action_words):
        return None

    distance_km = prev_dist
    dist_match = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:km|kilom)", msg_lower)
    if dist_match:
        val = float(dist_match.group(1).replace(",", "."))
        if any(w in msg_lower for w in ("plus court", "raccourci", "moins de", "retire")):
            distance_km = max(2.0, prev_dist - val)
        elif any(w in msg_lower for w in ("plus long", "allonge", "rallonge", "ajoute")):
            distance_km = min(50.0, prev_dist + val)
        else:
            distance_km = val
    elif any(w in msg_lower for w in ("plus court", "raccourci")):
        distance_km = max(2.0, prev_dist - 2.0)
    elif any(w in msg_lower for w in ("plus long", "allonge", "rallonge")):
        distance_km = min(50.0, prev_dist + 2.0)

    if any(w in msg_lower for w in ("route", "bitume", "ville", "urbain", "asphalte", "marathon")):
        terrain = "route"
    elif any(w in msg_lower for w in ("trail", "forêt", "foret", "nature", "montagne", "sentier", "bois")):
        terrain = "trail"
    else:
        terrain = prev_terrain

    seed = prev_seed + 1 if any(w in msg_lower for w in ("variante", "autre", "différent", "different", "nouveau")) else prev_seed
    return {"distance_km": distance_km, "terrain": terrain, "seed": seed, "name": None}


def _extract_history_messages(history: List[Any]) -> List[Dict[str, str]]:
    normalized: List[Dict[str, str]] = []
    for item in history or []:
        if not isinstance(item, dict):
            continue
        role = item.get("role", "user")
        if role not in ("user", "model", "assistant"):
            continue
        text = ""
        if isinstance(item.get("text"), str):
            text = item["text"]
        elif isinstance(item.get("parts"), list):
            texts = [
                p.get("text", "")
                for p in item["parts"]
                if isinstance(p, dict) and isinstance(p.get("text"), str)
            ]
            text = "\n".join(t for t in texts if t)
        text = text.strip()
        if not text or text.startswith("System Instruction:"):
            continue
        normalized.append({"role": "model" if role in ("model", "assistant") else "user", "text": text})
    return normalized


# --- CATALOGUE DE PARCOURS EXISTANTS (.GPX) ---
ROUTES_DIR = Path(__file__).resolve().parent / "routes"


def _strip_xml_ns(tag: str) -> str:
    return tag.split("}", 1)[-1] if "}" in tag else tag


def parse_gpx_to_route_obj(gpx_xml: str, route_id: str, fallback_name: str = "Parcours GPX") -> Dict[str, Any]:
    """Convertit un texte GPX 1.1 en objet parcours complet (GeoJSON, stats, profil D+, difficulté)."""
    root = ET.fromstring(gpx_xml.encode("utf-8"))
    name = fallback_name
    desc = ""
    terrain_hint = ""
    coords_3d: List[List[float]] = []

    for elem in root.iter():
        tag = _strip_xml_ns(elem.tag)
        if tag == "name" and elem.text and name == fallback_name:
            name = elem.text.strip()
        elif tag == "desc" and elem.text and not desc:
            desc = elem.text.strip()
        elif tag == "type" and elem.text and not terrain_hint:
            terrain_hint = elem.text.strip().lower()
        elif tag in ("trkpt", "rtept"):
            lat = elem.attrib.get("lat")
            lon = elem.attrib.get("lon")
            if lat is None or lon is None:
                continue
            ele_val = 0.0
            for child in elem:
                if _strip_xml_ns(child.tag) == "ele" and child.text:
                    try:
                        ele_val = float(child.text.strip())
                    except ValueError:
                        ele_val = 0.0
            coords_3d.append([round(float(lon), 6), round(float(lat), 6), round(ele_val, 1)])

    if len(coords_3d) < 2:
        raise ValueError("Le fichier GPX doit contenir au moins 2 points.")

    stats, elevation_profile = _compute_stats_and_profile(coords_3d)
    d_plus = stats["elevation_gain_m"]
    dist_km = stats["distance_km"]

    terrain = "trail" if ("trail" in terrain_hint or d_plus >= 250) else "route"
    if d_plus >= 500 or dist_km >= 18:
        difficulty = "difficile"
    elif d_plus >= 150 or dist_km >= 9.5:
        difficulty = "intermediaire"
    else:
        difficulty = "facile"

    start_pt = {"lat": coords_3d[0][1], "lon": coords_3d[0][0]}
    geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "id": route_id,
                    "name": name,
                    "terrain": terrain,
                    "difficulty": difficulty,
                    "source": "catalog-gpx",
                    **stats,
                },
                "geometry": {
                    "type": "LineString",
                    "coordinates": coords_3d,
                },
            }
        ],
    }

    return {
        "id": route_id,
        "name": name,
        "description": desc or f"Parcours {terrain} de {dist_km} km (+{d_plus} m D+).",
        "terrain": terrain,
        "difficulty": difficulty,
        "source": "catalog-gpx",
        "source_label": "Catalogue GPX existant",
        "start": start_pt,
        "stats": stats,
        "elevation_profile": elevation_profile,
        "geojson": geojson,
        "gpx_xml": gpx_xml,
    }


def load_catalog_routes() -> List[Dict[str, Any]]:
    """Charge automatiquement tous les fichiers .gpx présents dans backend/routes/."""
    routes: List[Dict[str, Any]] = []
    if not ROUTES_DIR.exists():
        return routes

    for gpx_file in sorted(ROUTES_DIR.glob("*.gpx")):
        try:
            xml_text = gpx_file.read_text(encoding="utf-8")
            route_id = gpx_file.stem
            route_obj = parse_gpx_to_route_obj(xml_text, route_id, fallback_name=route_id.replace("_", " ").title())
            routes.append(route_obj)
        except Exception as e:
            print(f"[Catalog GPX] Erreur lecture {gpx_file.name}: {e}")
    return routes


class GpxImportRequest(BaseModel):
    """Import d'un fichier GPX local pour l'afficher sur la carte interactive."""
    gpx_xml: str
    filename: Optional[str] = "parcours_importe.gpx"


# --- ENDPOINTS ROUTAGE & GPX ---
@app.get("/routes")
async def list_catalog_routes():
    """Retourne tous les parcours existants (.gpx) à afficher et sélectionner sur la carte."""
    routes = load_catalog_routes()
    return {"count": len(routes), "routes": routes}


@app.post("/routes/parse-gpx")
async def parse_uploaded_gpx(request: GpxImportRequest):
    """Parse un fichier .gpx importé par l'utilisateur pour l'afficher sur la carte."""
    try:
        stem = Path(request.filename or "import").stem
        return parse_gpx_to_route_obj(request.gpx_xml, f"import-{stem}", fallback_name=stem)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Fichier GPX invalide : {str(e)}")


@app.post("/route/generate")
async def generate_route_endpoint(request: RouteGenerateRequest):
    """Génère un parcours réel (ORS ou fallback) + profil altimétrique + GPX."""
    try:
        return generate_route_data(
            start_lat=request.start_lat,
            start_lon=request.start_lon,
            distance_km=request.distance_km,
            terrain=request.terrain,
            route_type=request.route_type,
            seed=request.seed,
            waypoints=request.waypoints,
            name=request.name,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Erreur lors de la génération du parcours : {str(e)}")


@app.post("/route/gpx")
async def export_gpx_endpoint(request: GpxExportRequest):
    """Exporte une liste de coordonnées [lon, lat, ele] en fichier .gpx téléchargeable."""
    if len(request.coordinates) < 2:
        raise HTTPException(status_code=400, detail="Au moins 2 points GPS sont requis.")
    gpx_xml = build_gpx_xml(request.name, request.coordinates)
    safe_filename = re.sub(r"[^a-zA-Z0-9_-]+", "_", request.name).strip("_") or "parcours_amici"
    return Response(
        content=gpx_xml,
        media_type="application/gpx+xml",
        headers={"Content-Disposition": f'attachment; filename="{safe_filename}.gpx"'},
    )


# --- ENDPOINT PRINCIPAL CHAT GATEWAY ---
@app.post("/chat")
async def chat_gateway(request: ChatRequest):
    """
    Point d'entrée principal (Gateway AMICI).
    Route vers Gemini, Ollama ou DistilBERT, et pilote la carte + génération GPX si pertinent.
    """
    model_type = request.model or "gemini-text"
    user_msg = (request.message or "").strip()

    print(f"[AMICI] Incoming -> Model: {model_type} | Msg: {user_msg[:60]}...")

    # 1. Pilotage IA de la carte : analyse d'un parcours déjà sélectionné OU génération d'un nouveau parcours
    generated_route: Optional[Dict[str, Any]] = None
    msg_lower = user_msg.lower()
    analyzing_selected = bool(
        request.current_route
        and any(
            kw in msg_lower
            for kw in (
                "ce parcours", "parcours sélectionné", "parcours selectionne",
                "matériel pour", "materiel pour", "analyse ce", "conseille-moi pour",
            )
        )
        and not any(kw in msg_lower for kw in ("crée", "cree", "génère", "genere", "nouvelle boucle", "autre variante", "raccourci", "allonge"))
    )

    if not analyzing_selected:
        route_intent = _detect_route_intent(user_msg, model_type, request.current_route)
        if route_intent:
            start_lat = request.location.lat if request.location else 45.7772
            start_lon = request.location.lon if request.location else 4.855
            route_type = "waypoints" if (request.waypoints and len(request.waypoints) > 0) else "loop"
            generated_route = generate_route_data(
                start_lat=start_lat,
                start_lon=start_lon,
                distance_km=route_intent["distance_km"],
                terrain=route_intent["terrain"],
                route_type=route_type,
                seed=route_intent["seed"],
                waypoints=request.waypoints,
                name=route_intent.get("name"),
            )

    active_route_for_context = generated_route or (request.current_route if analyzing_selected else None)
    route_context_block = ""
    if active_route_for_context:
        st = active_route_for_context.get("stats", {})
        header_tag = (
            "[PARCOURS GÉNÉRÉ ET AFFICHÉ SUR LA CARTE INTERACTIVE]"
            if generated_route
            else "[PARCOURS EXISTANT SÉLECTIONNÉ SUR LA CARTE INTERACTIVE]"
        )
        route_context_block = (
            f"\n\n{header_tag}\n"
            f"- Nom : {active_route_for_context.get('name', 'Parcours')}\n"
            f"- Terrain : {active_route_for_context.get('terrain', 'trail')}\n"
            f"- Distance : {st.get('distance_km', 0)} km\n"
            f"- Dénivelé positif (D+) : +{st.get('elevation_gain_m', 0)} m\n"
            f"- Dénivelé négatif (D-) : -{st.get('elevation_loss_m', 0)} m\n"
            f"- Altitude min / max : {st.get('elevation_min_m', 0)} m / {st.get('elevation_max_m', 0)} m\n"
            "Consigne : appuie-toi sur ces chiffres exacts pour recommander l'allure/gestion d'effort "
            "et le matériel adapté (chaussures, textile, hydratation, sécurité)."
        )

    enriched_user_msg = f"{user_msg}{route_context_block}".strip()
    history_items = _extract_history_messages(request.history)
    if history_items and history_items[-1]["role"] == "user" and history_items[-1]["text"] == user_msg:
        history_items = history_items[:-1]

    # --- CAS 1 : ANALYSEUR DE SENTIMENT (DistilBERT) ---
    if model_type == "sentiment-analyzer":
        if classifier:
            res = classifier(user_msg)
            label = res[0]["label"]
            score = round(res[0]["score"] * 100, 2)
            return {"response": f"Analyse Sentiment : {label} (Confiance : {score}%)"}
        return {"response": "Modèle de sentiment non chargé."}

    # --- CAS 2 : OLLAMA (Local Docker) ---
    if "local" in model_type or "mistral" in model_type or "ollama" in model_type:
        system_prompt = (
            "Tu es AMICI, un assistant IA polyvalent et expert en création de parcours de course/trail et conseil matériel. "
            "Réponds en français de manière structurée et concise."
        )
        if request.system_instruction:
            system_prompt += f"\n\nConsignes supplémentaires : {request.system_instruction}"
        try:
            messages = [{"role": "system", "content": system_prompt}]
            for h in history_items[-10:]:
                messages.append({
                    "role": "assistant" if h["role"] == "model" else "user",
                    "content": h["text"],
                })
            messages.append({"role": "user", "content": enriched_user_msg})

            res = requests.post(
                f"{OLLAMA_URL}/api/chat",
                json={"model": OLLAMA_MODEL, "messages": messages, "stream": False},
                timeout=120,
            )
            if res.status_code == 200:
                data = res.json()
                reply = data.get("message", {}).get("content") or data.get("response", "")
                return {"response": reply.strip(), "route": generated_route}
            return {
                "response": f"Erreur Ollama (HTTP {res.status_code})."
                + (
                    f"\n\nLe parcours **{generated_route['name']}** ({generated_route['stats']['distance_km']} km, +{generated_route['stats']['elevation_gain_m']} m D+) a tout de même été tracé sur la carte !"
                    if generated_route
                    else ""
                ),
                "route": generated_route,
            }
        except Exception as e:
            if generated_route:
                st = generated_route["stats"]
                return {
                    "response": (
                        f"J'ai tracé votre parcours **{generated_route['name']}** sur la carte interactive "
                        f"(**{st['distance_km']} km**, **+{st['elevation_gain_m']} m D+**, **-{st['elevation_loss_m']} m D-**).\n\n"
                        f"*(Service Ollama indisponible : {str(e)} — vous pouvez tout de même explorer la carte et télécharger le fichier `.gpx` !)*"
                    ),
                    "route": generated_route,
                }
            return {"response": f"Erreur de connexion au service local Ollama : {str(e)}"}

    # --- CAS 3 : GEMINI (Google) ---
    if not GOOGLE_API_KEY:
        if active_route_for_context:
            st = active_route_for_context.get("stats", {})
            terrain_r = active_route_for_context.get("terrain", "route")
            dist_r = float(st.get("distance_km", 0) or 0)
            dplus_r = int(st.get("elevation_gain_m", 0) or 0)
            shoes_tip = (
                "Chaussures **trail** à crampons polyvalents (3,5–5 mm) et bon maintien cheville"
                if terrain_r == "trail" or dplus_r >= 250
                else "Chaussures **route** confortables avec amorti adapté à la distance"
            )
            hydro_tip = (
                "Gilet d'hydratation (2 × 500 ml + coupe-vent léger + ravitaillement énergétique)"
                if dist_r >= 12 or dplus_r >= 350
                else "Flasque 250–500 ml ou ceinture légère selon la température"
            )
            return {
                "response": (
                    f"### {active_route_for_context.get('name', 'Parcours sélectionné')}\n\n"
                    f"- **Distance** : {dist_r} km\n"
                    f"- **Dénivelé** : +{dplus_r} m D+ / -{st.get('elevation_loss_m', 0)} m D-\n"
                    f"- **Altitude** : {st.get('elevation_min_m', 0)} m à {st.get('elevation_max_m', 0)} m\n\n"
                    f"### Matériel recommandé\n"
                    f"- **Chaussures** : {shoes_tip}\n"
                    f"- **Hydratation & portage** : {hydro_tip}\n"
                    f"- **Sécurité** : téléphone chargé avec la trace `.gpx`, veste adaptée à la météo.\n\n"
                    f"*(Ajoutez `GOOGLE_API_KEY` dans `.env` pour activer les conseils complets personnalisés par Gemini.)*"
                ),
                "route": generated_route,
            }
        raise HTTPException(
            status_code=500,
            detail="Clé API Google (GOOGLE_API_KEY) manquante dans l'environnement.",
        )

    try:
        system_instruction = "Tu es AMICI, un assistant intelligent, clair et structuré en français."
        if model_type == "gemini-code":
            system_instruction = "Tu es un expert en programmation. Tu réponds avec du code propre, optimisé et commenté."
        elif model_type == "gemini-analytics":
            system_instruction = "Tu es un Data Analyst expert. Tu cherches des tendances, des anomalies et tu structures tes réponses avec des listes claires."
        elif model_type == "gemini-vision":
            system_instruction = "Décris précisément ce que tu vois ou analyse cette image."
        elif model_type == "amici-parcours" or generated_route is not None:
            system_instruction = (
                "Tu es AMICI Parcours, un coach expert en course à pied, trail, itinéraires et matériel. "
                "Appuie-toi sur les données réelles du parcours affiché sur la carte (distance, D+, D-, terrain) "
                "pour conseiller l'allure, les points de vigilance et le matériel adapté (chaussures, textile, hydratation). "
                "Structure tes réponses en Markdown clair et concis."
            )

        if request.system_instruction:
            system_instruction = f"{system_instruction}\n\nConsignes personnalisées : {request.system_instruction}"

        model = genai.GenerativeModel(
            model_name=GEMINI_MODEL,
            system_instruction=system_instruction,
        )

        contents: List[Dict[str, Any]] = []
        for h in history_items[-14:]:
            contents.append({"role": h["role"], "parts": [h["text"]]})

        current_parts: List[Any] = []
        if request.file and request.file.data and (request.file.isImage or request.file.mime_type.startswith("image/")):
            current_parts.append({
                "mime_type": request.file.mime_type,
                "data": request.file.data,
            })
        current_parts.append(enriched_user_msg)
        contents.append({"role": "user", "parts": current_parts})

        response = model.generate_content(contents)
        return {
            "response": (response.text or "").strip(),
            "route": generated_route,
        }

    except Exception as e:
        print(f"[AMICI] Erreur Gemini: {e}")
        if generated_route:
            st = generated_route["stats"]
            return {
                "response": (
                    f"Le parcours **{generated_route['name']}** (**{st['distance_km']} km**, **+{st['elevation_gain_m']} m D+**) "
                    f"a été généré sur la carte et le fichier `.gpx` est prêt.\n\n"
                    f"*(Erreur Gemini lors du commentaire : {str(e)})*"
                ),
                "route": generated_route,
            }
        raise HTTPException(status_code=500, detail=str(e))


# --- ENDPOINT LEGACY SENTIMENT ---
@app.post("/analyse")
def analyze_sentiment_legacy(request: Dict[str, Any]):
    if classifier is None:
        return {"error": "Le modèle DistilBERT n'est pas disponible."}
    text = request.get("text") or request.get("message") or ""
    if not text:
        raise HTTPException(status_code=400, detail="Texte manquant.")
    result = classifier(text)
    return result[0]


@app.get("/")
def read_root():
    return {
        "status": "AMICI AI Gateway & Route Engine en ligne 🚀",
        "version": "3.0.0",
        "gemini_configured": bool(GOOGLE_API_KEY),
        "ors_configured": bool(ORS_API_KEY),
        "routing_engine": "openrouteservice" if ORS_API_KEY else "osrm-fallback / demo",
    }
