"""
@file app.py
@brief Service backend d'analyse de sentiments basé sur FastAPI
@details Ce service fournit une API REST pour analyser le sentiment du texte
         en utilisant le modèle DistilBERT pré-entraîné.
@author AMICI Team
@version 1.0.0
@date 2025-11-13
"""

from fastapi import FastAPI
from pydantic import BaseModel
from transformers import pipeline
from fastapi.middleware.cors import CORSMiddleware

# @brief Initialisation de l'application FastAPI
# @details Configuration de l'application principale avec support CORS
app = FastAPI()

# --- CONFIGURATION CORS ---
# @brief Configuration du middleware CORS
# @details Autorise les requêtes cross-origin pour permettre la communication
#          entre le frontend et le backend
origins = [
    "*"  # En développement, '*' autorise tout le monde
         # En production, mettez l'adresse de votre site
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],  # Autorise toutes les méthodes (GET, POST, etc.)
    allow_headers=["*"],  # Autorise tous les en-têtes
)
# --- FIN CONFIGURATION CORS ---


# @brief Initialisation du modèle de classification des sentiments
# @details Charge le modèle DistilBERT pré-entraîné pour l'analyse des sentiments
# @warning Cette opération peut prendre du temps à la première exécution
try:
    classifier = pipeline("sentiment-analysis", model="distilbert-base-uncased-finetuned-sst-2-english")
    print("Modèle chargé avec succès !")
except Exception as e:
    print(f"Erreur lors du chargement du modèle : {e}")
    classifier = None

# @brief Modèle de données pour les requêtes d'analyse de sentiment
# @details Définit la structure de la requête POST contenant le texte à analyser
class SentimentRequest(BaseModel):
    """
    @brief Requête d'analyse de sentiment
    @param text: Le texte à analyser (chaîne de caractères)
    """
    text: str

# @brief Endpoint POST pour analyser le sentiment d'un texte
# @param request: Objet SentimentRequest contenant le texte
# @return JSON contenant le label du sentiment et le score de confiance
# @warning Le modèle doit être chargé pour que l'endpoint fonctionne
@app.post("/analyse")
def analyze_sentiment(request: SentimentRequest):
    """
    @brief Analyse le sentiment du texte fourni
    @details Utilise le pipeline de classification pré-entraîné pour analyser
             le sentiment positif ou négatif du texte.
    @param request: Requête contenant le texte à analyser
    @return Résultat de l'analyse avec le sentiment et le score
    """
    if classifier is None:
        return {"error": "Le modèle n'est pas disponible."}
    
    result = classifier(request.text)
    return result[0]

# @brief Endpoint GET pour vérifier le statut du service
# @return JSON avec le statut du service
@app.get("/")
def read_root():
    """
    @brief Endpoint de vérification du statut
    @details Retourne un simple message de statut pour vérifier que le service est actif
    @return Dictionnaire JSON avec le statut du service
    """
    return {"status": "Service d'analyse de sentiment est en ligne"}