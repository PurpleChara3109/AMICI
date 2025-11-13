# 📋 Fonctionnalités d'AMICI

## @file FEATURES.md
## @brief Documentation des fonctionnalités principales d'AMICI
## @details Guide complet des capacités et des modes de fonctionnement
## @author AMICI Team
## @version 1.0.0
## @date 2025-11-13

---

## 🤖 Mode Chatbot (Suggestion 1 - ACTIVE)

### @brief Conversation interactive avec l'IA Gemini
- **Modèle**: Google Gemini 2.5 Flash
- **Fonctionnalité**: Répondre à des questions générales et analyser des données
- **Format**: Texte libre
- **Historique**: Maintient le contexte de la conversation

### Exemple d'utilisation:
```
Utilisateur: "Analyser ces données de ventes..."
Bot: Fournit une analyse détaillée avec insights
```

---

## 📊 Analyse de Sentiment (Fichiers .txt)

### @brief Analyse du sentiment avec DistilBERT
- **Modèle**: DistilBERT (distilbert-base-uncased-finetuned-sst-2-english)
- **Backend**: FastAPI (port 8080)
- **Type de fichier**: `.txt`
- **Résultat**: Label (POSITIVE/NEGATIVE) + Score de confiance (0-100%)

### Flux de traitement:
1. Utilisateur télécharge un fichier `.txt`
2. Le contenu est lu en base64
3. Envoi au endpoint `/analyse` du backend
4. DistilBERT analyse le sentiment
5. Résultat affiché avec score de confiance

### Exemple:
```
Fichier: feedback.txt
Contenu: "Ce produit est excellent! J'adore!"
Résultat: 
  📊 **Analyse de Sentiment**
  Sentiment: POSITIVE
  Confiance: 99.87%
```

---

## 🖼️ Traitement d'Images

### @brief Analyse d'images avec Gemini Vision
- **Formats**: JPG, PNG, GIF, WebP
- **Limite**: Taille raisonnable (< 20MB)
- **Fonctionnalité**: Description, analyse visuelle, OCR

### Exemple:
```
Utilisateur: Télécharge une capture d'écran
Bot: Analyse et transcrit le contenu
```

---

## 📝 Fonctionnalités Supplémentaires (Commentées)

### @brief Options futures (à décommenter):

#### Suggestion 2 - Création de contenu
```javascript
// "Créer du contenu personnalisé et de qualité professionnelle."
// Génère des textes, articles, posts pour différentes plateformes
```

#### Suggestion 3 - Résolution de problèmes
```javascript
// "Résoudre des problèmes techniques et logiques."
// Aide au debugging, explications algorithmiques, etc.
```

#### Suggestion 4 - Conseils d'experts
```javascript
// "Obtenir des conseils d'experts dans différents domaines."
// Recommandations professionnelles, meilleures pratiques, etc.
```

---

## 🎨 Interface Utilisateur

### Palette de Couleurs (Warm Theme)
- **Orange Vif**: #ff6b35 (accent principal)
- **Or**: #f7931e (hover)
- **Ambre**: #ffa500 (icônes)
- **Chaleureux Clair**: #ff8c42 (accents)

### Thème
- **Mode Sombre** (par défaut): Fond marron foncé (#1a1410)
- **Mode Clair**: Fond beige clair (#fef6f2)
- **Toggle**: Bouton dans la barre d'outils

---

## 🔧 Configuration Technique

### Backend (/analyse)
```python
# @brief Endpoint d'analyse de sentiment
POST /analyse
Content-Type: application/json

{
  "text": "votre texte à analyser"
}

Response:
{
  "label": "POSITIVE",
  "score": 0.9987
}
```

### Frontend (script.js)
```javascript
// @brief Deux pipelines d'IA
const API_URL = "...gemini...";           // ChatBot
const SENTIMENT_API_URL = "...backend..."; // Analyse sentiment
```

---

## 📱 Responsive Design

### Breakpoints
- **Desktop** (1200px+): Optimisé
- **Laptop** (992-1199px): Adapté
- **Tablette** (768-991px): Compact
- **Mobile** (<768px): Minimal

---

## 🚀 Déploiement

### Docker Compose
```bash
docker-compose up --build
```

### Services
- **Backend**: http://localhost:8080
- **Frontend**: http://localhost:80
- **LLM (Ollama)**: http://localhost:11434

---

## 📦 Dépendances Clés

### Backend
- FastAPI: Serveur API
- Transformers: Modèles NLP
- Torch: Inference DistilBERT
- Pydantic: Validation données

### Frontend
- HTML5/CSS3: Interface
- Vanilla JavaScript: Logique
- Material Symbols: Icônes
- Gemini API: Chat

---

## 🔐 Sécurité

### À Remplacer en Production
- API_KEY Gemini (actuellement exposée)
- CORS '*' (utiliser domaines spécifiques)
- Validation côté serveur renforcée

### Recommandations
- Utiliser variables d'environnement
- Implémenter rate limiting
- Ajouter authentification
- HTTPS obligatoire

---

## 📝 Commentaires Doxygen

Tous les fichiers incluent des commentaires Doxygen:
- `@file`: Identification
- `@brief`: Description courte
- `@details`: Détails
- `@param`: Paramètres
- `@return`: Retours
- `@author`: Auteur
- `@version`: Version
- `@date`: Date

---

## 🐛 Debugging

### Logs Utiles
- Console du navigateur (DevTools F12)
- Logs Docker: `docker-compose logs -f`
- Backend FastAPI: Logs serveur Uvicorn

### Erreurs Communes
1. **CORS Error**: Vérifier CORS sur backend
2. **File too large**: Limiter taille fichiers
3. **API not responding**: Vérifier services Docker

---

**Pour toute question, consultez les en-têtes Doxygen des fichiers source.**
