# 🎯 Comment AMICI Fonctionne - Explication Complète

## @file HOW_IT_WORKS.md
## @brief Guide technique complet du fonctionnement d'AMICI
## @details Explication détaillée de chaque composant et du flux de données
## @author AMICI Team
## @version 1.0.0
## @date 2025-11-13

---

## 🏗️ Architecture Globale

```
┌─────────────────────────────────────────────────────────────┐
│                    UTILISATEUR (Browser)                     │
│                        Port 80                               │
└────────────────────────┬────────────────────────────────────┘
                         │
        ┌────────────────┼────────────────┐
        │                │                │
        ▼                ▼                ▼
   ┌─────────┐    ┌─────────┐      ┌──────────┐
   │ HTML    │    │   CSS   │      │   JS     │
   │ index   │    │ style   │      │ script   │
   └─────────┘    └─────────┘      └────┬─────┘
                                         │
                  ┌──────────────────────┼──────────────────────┐
                  │                      │                      │
                  ▼                      ▼                      ▼
           ┌────────────────┐    ┌────────────────┐    ┌──────────────┐
           │  GEMINI API    │    │  BACKEND       │    │  OLLAMA      │
           │  (Chatbot)     │    │  FastAPI       │    │  (Futur)     │
           │  Port: API     │    │  Port: 8080    │    │  Port: 11434 │
           └────────────────┘    └────────────────┘    └──────────────┘
                  │                      │
                  │                      │
          (Conversation)        (Sentiment Analysis)
```

---

## 🔄 Flux de Données - Cas 1: CHATBOT (Texte)

### Étape 1️⃣: Utilisateur écrit un message
```
Utilisateur: "Bonjour, comment ça va?"
```

### Étape 2️⃣: JavaScript (`handleFormSubmit`)
```javascript
// frontend/script.js ligne ~170
const handleFormSubmit = (e) => {
  const userMessage = promptInput.value.trim(); // "Bonjour..."
  userData.message = userMessage;
  
  // Affiche le message dans le chat
  const userMsgDiv = createMsgElement(userMsgHTML, "user-message");
  chatsContainer.appendChild(userMsgDiv); // Visible dans l'interface
};
```

### Étape 3️⃣: Appel API Gemini
```javascript
// frontend/script.js ligne ~90-120
const generateResponse = async (botMsgDiv) => {
  // Ajoute le message à l'historique
  chatHistory.push({
    role: "user",
    parts: [{ text: "Bonjour..." }]
  });
  
  // Envoie à Gemini API
  const response = await fetch(API_URL, {
    method: "POST",
    body: JSON.stringify({ contents: chatHistory })
  });
};
```

### Étape 4️⃣: Réponse Gemini
```json
{
  "candidates": [{
    "content": {
      "parts": [{
        "text": "Bonjour! Je vais bien, merci de demander. Comment puis-je vous aider?"
      }]
    }
  }]
}
```

### Étape 5️⃣: Affichage avec effet de frappe
```javascript
// frontend/script.js ligne ~60-80
const typingEffect = (text, textElement, botMsgDiv) => {
  const words = text.split(" ");
  let wordIndex = 0;
  
  typingInterval = setInterval(() => {
    if (wordIndex < words.length) {
      textElement.textContent += " " + words[wordIndex++];
      // "Bonjour! Je"
      // "Bonjour! Je vais"
      // "Bonjour! Je vais bien..."
    }
  }, 40); // Un mot toutes les 40ms
};
```

### Résultat: Message du bot affiché progressivement ✅

---

## 📊 Flux de Données - Cas 2: ANALYSE DE SENTIMENT (.txt)

### Étape 1️⃣: Utilisateur télécharge un fichier .txt
```
Utilisateur: [Clique sur 📎] → Sélectionne "feedback.txt"
Contenu du fichier: "Ce produit est fantastique!"
```

### Étape 2️⃣: JavaScript détecte le fichier
```javascript
// frontend/script.js ligne ~200
fileInput.addEventListener("change", () => {
  const file = fileInput.files[0]; // feedback.txt
  const isImage = file.type.startsWith("image/"); // false
  const reader = new FileReader();
  reader.readAsDataURL(file); // Convertit en base64
  
  reader.onload = (e) => {
    userData.file = {
      fileName: "feedback.txt",
      data: "Q2UgcHJvZHVpdCBlc3QgZmFudGFz...", // base64
      mime_type: "text/plain",
      isImage: false
    };
  };
});
```

### Étape 3️⃣: handleFormSubmit détecte le .txt
```javascript
// frontend/script.js ligne ~170
// Utilisateur clique sur "Envoyer" SANS message texte
// Juste le fichier .txt attaché

const handleFormSubmit = (e) => {
  // userData.file.data existe (fichier .txt)
  // userMessage est vide ❌
  
  // Affiche: "Analyse du fichier: feedback.txt"
  const userMsgDiv = createMsgElement(userMsgHTML, "user-message");
  chatsContainer.appendChild(userMsgDiv);
};
```

### Étape 4️⃣: generateResponse détecte que c'est un .txt
```javascript
// frontend/script.js ligne ~95-100
const generateResponse = async (botMsgDiv) => {
  // Vérifie: fichier non-image?
  if (userData.file.data && !userData.file.isImage) {
    // ✅ C'est un .txt!
    const fileContent = atob(userData.file.data); // Décode base64
    // "Ce produit est fantastique!"
    
    await analyzeSentiment(fileContent, botMsgDiv);
    return; // Ne pas appeler Gemini
  }
  
  // (Si c'était une image, on appellerait Gemini)
};
```

### Étape 5️⃣: analyzeSentiment() envoie au backend
```javascript
// frontend/script.js ligne ~40-60
const analyzeSentiment = async (text, botMsgDiv) => {
  const response = await fetch(SENTIMENT_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ 
      text: "Ce produit est fantastique!" 
    })
  });
  // Envoi à: http://localhost:8080/analyse
};
```

### Étape 6️⃣: Backend FastAPI traite le texte
```python
# backend/app.py ligne ~35-45
@app.post("/analyse")
def analyze_sentiment(request: SentimentRequest):
  """
  Reçoit le texte du frontend
  Utilise le modèle DistilBERT
  """
  if classifier is None:
    return {"error": "Le modèle n'est pas disponible."}
  
  result = classifier(request.text)
  # DistilBERT analyse le sentiment
  return result[0]
```

### Étape 7️⃣: DistilBERT analyse
```python
# Le modèle (distilbert-base-uncased-finetuned-sst-2-english):
# - Tokenise le texte: ["Ce", "produit", "est", "fantastique", "!"]
# - Passe par le réseau de neurones
# - Retourne:
#   {
#     "label": "POSITIVE",
#     "score": 0.9987
#   }
```

### Étape 8️⃣: Réponse retournée au frontend
```json
{
  "label": "POSITIVE",
  "score": 0.9987
}
```

### Étape 9️⃣: Frontend affiche le résultat
```javascript
// frontend/script.js ligne ~50-55
const responseText = `📊 **Analyse de Sentiment**

Sentiment: POSITIVE
Confiance: 99.87%

Ce produit est fantastique!...`;

typingEffect(responseText, textElement, botMsgDiv);
// Affiche avec effet de frappe 🎬
```

### Résultat: Sentiment affiché avec score ✅

---

## 🐳 Docker Compose - Comment Les Services Se Connectent

### Service 1️⃣: Backend (FastAPI)
```yaml
backend-ai:
  build:
    context: ./backend
    dockerfile: Dockerfile
  ports:
    - "8080:8080"  # Port 8080 en local
  volumes:
    - ./backend:/app  # Code source monté
  environment:
    - MODEL_NAME=distilbert-base-uncased-finetuned-sst-2-english
```

**Qu'est-ce qu'il fait:**
- Lance Python 3.9
- Installe les dépendances (requirements.txt)
- Charge le modèle DistilBERT
- Lance le serveur Uvicorn sur le port 8080
- Attend les requêtes POST sur `/analyse`

### Service 2️⃣: Frontend (Nginx)
```yaml
frontend-ui:
  build:
    context: ./frontend
    dockerfile: Dockerfile
  ports:
    - "80:80"  # Port 80 en local (HTTP)
  depends_on:
    - backend-ai  # Attend que backend soit prêt
    - chatbot-llm  # Attend que LLM soit prêt
```

**Qu'est-ce qu'il fait:**
- Lance Nginx (serveur web)
- Sert les fichiers statiques (index.html, style.css, script.js)
- Écoute sur le port 80
- Le JavaScript en télécharge accède aux APIs

### Service 3️⃣: LLM (Ollama - Futur)
```yaml
chatbot-llm:
  image: ollama/ollama:latest
  ports:
    - "11434:11434"
  environment:
    - OLLAMA_ORIGINS=*  # CORS pour tous
  volumes:
    - ollama_data:/root/.ollama  # Modèles persistants
```

**Qu'est-ce qu'il fait:**
- Lance Ollama (serveur LLM local)
- Écoute sur le port 11434
- Peut servir des modèles locaux (Llama 2, Mistral, etc.)
- Pas encore utilisé (on utilise Gemini API pour l'instant)

---

## 🔄 Flux Complet en Une Image

```
┌──────────────────┐
│  UTILISATEUR     │
│  Port 80         │
└────────┬─────────┘
         │
         │ Tape "Bonjour"
         ▼
    ┌─────────┐
    │ JS      │ handleFormSubmit()
    │ script  │
    └────┬────┘
         │
         ├─ Message = "Bonjour" ✅
         ├─ Fichier = null ❌
         │
         ▼
    ┌──────────────┐
    │ Gemini API   │  generateResponse()
    │              │
    └──────┬───────┘
           │
           ▼
    "Bonjour! Je vais bien"
           │
           ▼
    ┌──────────────┐
    │ Affichage    │  typingEffect()
    │ avec frappe  │  "Bonjour! Je"
    │              │  "Bonjour! Je vais"
    │              │  "Bonjour! Je vais bien"
    └──────────────┘
```

---

## 📂 Fichiers Clés et Leurs Rôles

### 1. `frontend/index.html`
- **Rôle**: Structure de l'interface
- **Contient**: Suggestions, formulaire, zone de chat
- **Port**: 80

### 2. `frontend/style.css`
- **Rôle**: Apparence (couleurs chaudes, responsive)
- **Contient**: Variables CSS, layouts, animations

### 3. `frontend/script.js` ⭐ LE CŒUR
- **Rôle**: Logique de l'application
- **Contient**:
  - Sélecteurs DOM
  - Gestion des événements
  - Appels API (Gemini + Backend)
  - Traitement des fichiers
  - Gestion du thème

### 4. `backend/app.py`
- **Rôle**: API d'analyse de sentiment
- **Endpoints**:
  - `GET /`: Vérifie le statut
  - `POST /analyse`: Analyse sentiment (DistilBERT)
- **Port**: 8080

### 5. `backend/requirements.txt`
- **Rôle**: Dépendances Python
- **Contient**: FastAPI, Transformers, Torch, etc.

### 6. `docker-compose.yml`
- **Rôle**: Orchestre les services
- **Lance**: Backend, Frontend, LLM (Ollama)

---

## 🚦 Cas d'Usage Pratiques

### Cas A: Chat Normal
```
Vous: "Explique la physique quantique"
↓
[Gemini API]
↓
Bot: "La physique quantique est..." (avec frappe)
```

### Cas B: Analyse d'un avis client
```
Vous: [Uploads avis.txt]
Avis: "Produit décevant, ne fonctionne pas"
↓
[Backend DistilBERT]
↓
Résultat: NEGATIVE, 98.5% confiance
```

### Cas C: Analyse d'une image
```
Vous: [Uploads screenshot.png]
↓
[Gemini Vision API]
↓
Bot: "Je vois une fenêtre d'erreur..." (avec frappe)
```

---

## ⚡ Performance & Optimisation

### Optimisations actuelles:
- ✅ Effet de frappe (40ms/mot) = UX sympa
- ✅ Scroll auto vers le bas
- ✅ Thème clair/sombre (localStorage)
- ✅ Fichiers non bloquants (base64)
- ✅ Validation côté client

### À améliorer:
- ❌ Cache des réponses
- ❌ Pagination du chat
- ❌ Compression des images
- ❌ Web Workers pour DistilBERT

---

## 🔐 Sécurité - Points d'Attention

### 1. API Key Gemini
```javascript
// ⚠️ VISIBLE dans le code!
const API_KEY = "AIzaSyDpjE1HaBo_RjrhOkURQWJXEj0pGCAONCk";
```
**À faire**: Variables d'environnement, proxy backend

### 2. CORS
```yaml
environment:
  - OLLAMA_ORIGINS=*  # Permet toutes les origines!
```
**À faire**: Whitelist spécifique (http://localhost)

### 3. Upload de fichiers
```javascript
accept="image/*, .pdf, .txt, .csv"
```
**À faire**: Validation du contenu, limite de taille

---

## 🎓 Résumé Simplifié

| Scénario | Flux | Résultat |
|----------|------|---------|
| Message texte | User → JS → Gemini → Response | Chat normal |
| Fichier .txt | User → JS → Backend → DistilBERT | Sentiment + score |
| Image | User → JS → Gemini Vision → Description | Analyse visuelle |

---

## 🚀 Comment Démarrer

```bash
# 1. Aller au répertoire du projet
cd /Users/baffourlouis/Desktop/Projet/AMICI

# 2. Lancer tous les services
docker-compose up --build

# 3. Accéder à l'interface
# - Frontend: http://localhost
# - Backend: http://localhost:8080
# - LLM: http://localhost:11434

# 4. Tester
# - Tapez un message → Gemini répond
# - Uploadez un .txt → DistilBERT analyse
```

---

**Voilà! C'est comme ça qu'AMICI fonctionne! 🎉**
