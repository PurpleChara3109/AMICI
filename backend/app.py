"""
@file app.py
@brief Service backend unifié pour AMICI (Gateway IA)
@details API REST qui gère l'analyse de sentiment (local), les appels Gemini (Google)
         et les modèles locaux (Ollama) via un point d'entrée unique.
@author AMICI Team
@version 2.0.0
@date 2025-11-13
"""

import os
import requests
import google.generativeai as genai
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from transformers import pipeline
from fastapi.middleware.cors import CORSMiddleware
from typing import List, Optional, Any

# @brief Initialisation de l'application FastAPI
app = FastAPI()

# --- CONFIGURATION CORS ---
origins = ["*"] # En prod : mettre l'URL du frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# --- 1. CONFIGURATION GEMINI (GOOGLE) ---
# @brief Récupération de la clé API depuis les variables d'environnement (Docker)
GOOGLE_API_KEY = os.getenv("GOOGLE_API_KEY")
if GOOGLE_API_KEY:
    genai.configure(api_key=GOOGLE_API_KEY)
else:
    print("WARNING: GOOGLE_API_KEY non trouvée. Gemini ne fonctionnera pas.")

# --- 2. CONFIGURATION OLLAMA (LOCAL DOCKER) ---
# @brief URL du service Ollama dans le réseau Docker
# @details Si on lance en local sans docker, utiliser localhost. Dans docker-compose : http://ollama-service:11434
OLLAMA_URL = os.getenv("OLLAMA_HOST", "http://localhost:11434")

# --- 3. CHARGEMENT DISTILBERT (ANALYSE SENTIMENT) ---
try:
    classifier = pipeline("sentiment-analysis", model="distilbert-base-uncased-finetuned-sst-2-english")
    print("Modèle DistilBERT chargé avec succès !")
except Exception as e:
    print(f"Erreur DistilBERT : {e}")
    classifier = None


# --- MODÈLES DE DONNÉES (PYDANTIC) ---

class FileData(BaseModel):
    """Structure pour les fichiers/images envoyés"""
    mime_type: str
    data: str  # Base64

class ChatRequest(BaseModel):
    """
    @brief Modèle unifié pour toutes les demandes de chat
    @param message: Le prompt de l'utilisateur
    @param model: L'identifiant du modèle (gemini-text, gemini-code, local-mistral, etc.)
    @param history: Historique de conversation (optionnel)
    @param file: Fichier attaché (optionnel)
    """
    message: str
    model: str = "gemini-text" 
    history: List[Any] = []
    file: Optional[FileData] = None


# --- ENDPOINTS ---

@app.post("/chat")
async def chat_gateway(request: ChatRequest):
    """
    @brief Point d'entrée principal (Gateway)
    @details Route la requête vers le bon service selon request.model
    """
    model_type = request.model
    user_msg = request.message

    print(f"Incoming Request -> Model: {model_type} | Msg: {user_msg[:50]}...")

    # --- CAS 1 : GEMINI (Google) ---
    if "gemini" in model_type:
        if not GOOGLE_API_KEY:
            raise HTTPException(status_code=500, detail="Clé API Google manquante")
        
        try:
            # 1. Configuration du modèle spécifique et du System Prompt
            gemini_model_name = "gemini-1.5-flash" # ou pro
            system_instruction = "Tu es un assistant utile."

            if model_type == "gemini-code":
                system_instruction = "Tu es un expert en programmation. Tu réponds uniquement avec du code propre, optimisé et commenté. N'explique pas sauf si demandé."
            elif model_type == "gemini-analytics":
                system_instruction = "Tu es un Data Analyst expert. Tu cherches des tendances, des anomalies et tu structures tes réponses avec des bullet points."
            elif model_type == "gemini-vision":
                system_instruction = "Décris précisément ce que tu vois ou analyse cette image."

            # 2. Instanciation du modèle GenerativeModel
            model = genai.GenerativeModel(
                model_name=gemini_model_name,
                system_instruction=system_instruction
            )

            # 3. Préparation du contenu (Gestion Image + Texte)
            content_parts = [user_msg]
            
            # Si un fichier image est présent dans la requête
            if request.file and request.file.data:
                image_data = {
                    "mime_type": request.file.mime_type,
                    "data": request.file.data
                }
                content_parts.insert(0, image_data) # Mettre l'image avant le texte

            # 4. Génération
            response = model.generate_content(content_parts)
            return {"response": response.text}

        except Exception as e:
            print(f"Erreur Gemini: {e}")
            raise HTTPException(status_code=500, detail=str(e))

    # --- CAS 2 : OLLAMA (Local Docker) ---
    elif "local" in model_type or "mistral" in model_type:
        try:
            # On mappe "local-model" vers un vrai nom de modèle Ollama (ex: mistral, llama3)
            ollama_model_name = "mistral" 
            
            payload = {
                "model": ollama_model_name,
                "prompt": user_msg,
                "stream": False
            }
            
            # Appel HTTP vers le conteneur Ollama
            res = requests.post(f"{OLLAMA_URL}/api/generate", json=payload)
            
            if res.status_code == 200:
                return {"response": res.json().get("response", "")}
            else:
                return {"response": f"Erreur Ollama: {res.status_code}"}
                
        except Exception as e:
            return {"response": f"Erreur de connexion au service local: {str(e)}"}

    # --- CAS 3 : ROUTAGE VERS L'ANCIEN ANALYSEUR DE SENTIMENT ---
    elif model_type == "sentiment-analyzer":
        # On réutilise la logique DistilBERT interne
        if classifier:
            res = classifier(user_msg)
            label = res[0]['label']
            score = round(res[0]['score'] * 100, 2)
            return {"response": f"Analyse Sentiment : {label} (Confiance: {score}%)"}
        else:
            return {"response": "Modèle de sentiment non chargé."}

    # --- DÉFAUT ---
    else:
        return {"response": f"Modèle '{model_type}' non reconnu par le backend."}


# @brief Endpoint Legacy (Garde la compatibilité avec ton code existant)
@app.post("/analyse")
def analyze_sentiment_legacy(request: ChatRequest): # J'ai changé le type pour simplifier
    if classifier is None:
        return {"error": "Le modèle n'est pas disponible."}
    result = classifier(request.message)
    return result[0]

@app.get("/")
def read_root():
    return {"status": "AMICI AI Gateway est en ligne 🚀"}