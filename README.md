# AMICI - Assistant Intelligent

## @file README.md
## @brief Documentation complète du projet AMICI
## @details Guide d'installation, configuration et utilisation de l'application
## @author AMICI Team
## @version 1.0.0
## @date 2025-11-13

---

## Architecture du Projet

### Vue d'ensemble de l'architecture microservices

| Composant | Service IA (Backend) | Service UI (Frontend) |
|-----------|------------------|------------------|
| **@brief Rôle** | Analyser le texte (le cerveau) | Afficher l'interface (le visage) |
| **@brief Dockerfile** | Dockerfile | Dockerfile |
| **@brief Image de base** | python:3.9-slim | nginx:alpine |
| **@brief Contenu** | app.py, transformers, torch... | index.html, style.css, script.js |
| **@brief Port Local** | 8080 | 80 |

---

## Structure des Dossiers

```
AMICI/
├── backend/
│   ├── app.py              # Service d'analyse de sentiments
│   ├── requirements.txt    # Dépendances Python
│   └── Dockerfile          # Image Docker du backend
├── frontend/
│   ├── index.html          # Interface utilisateur
│   ├── style.css           # Styles (palette chaude)
│   ├── script.js           # Logique JavaScript
│   └── Dockerfile          # Image Docker du frontend
├── docker-compose.yml      # Orchestration des services
└── README.md               # Documentation du projet
```

---

## Installation et Démarrage

### Prérequis
- Docker et Docker Compose installés
- Node.js (optionnel, pour le développement)
- Python 3.9+ (optionnel, pour le développement)

### Démarrage avec Docker Compose
```bash
# @details Lance tous les services
docker-compose up --build
```

### Accès à l'application
- **Frontend**: http://localhost (port 80)
- **Backend API**: http://localhost:8080 (port 8080)
- **Ollama LLM**: http://localhost:11434 (port 11434)
<<>>
---

## Documentation des Services

### Service Backend (FastAPI)
- **Endpoint**: POST `/analyse`
- **Description**: Analyse le sentiment d'un texte
- **Format**: `{"text": "votre texte"}`

### Frontend (Nginx + React-like)
- **Interface moderne** avec thème chaud (orange/or/ambre)
- **Support du thème** clair/sombre
- **Upload de fichiers** image et documents
- **Chat interactif** en temps réel

### Service LLM (Ollama)
- **Modèles locaux** sans API externe
- **Configuration CORS** pour intégration frontend
- **Port**: 11434

---

## Commentaires Doxygen

### Format de Documentation
Tous les fichiers du projet incluent des commentaires Doxygen:
- **@file**: Identification du fichier
- **@brief**: Description courte
- **@details**: Description détaillée
- **@param**: Paramètres des fonctions
- **@return**: Valeurs de retour
- **@author**: Auteur du code
- **@version**: Version du code
- **@date**: Date de modification

---

## Palette de Couleurs (Warm Theme)

- **Primary Orange**: #ff6b35
- **Gold**: #f7931e
- **Amber**: #ffa500
- **Warm Light**: #ff8c42

---

## Développement

### Stack Technologies
- **Backend**: Python, FastAPI, Transformers
- **Frontend**: HTML5, CSS3, Vanilla JavaScript
- **Infrastructure**: Docker, Docker Compose
- **LLM**: Ollama /phi-3 / bert

### Points d'Entrée
- Backend: `/Users/baffourlouis/Desktop/Projet/AMICI/backend/app.py`
- Frontend: `/Users/baffourlouis/Desktop/Projet/AMICI/frontend/index.html`

---

## License

AMICI © 2025 - Tous droits réservés



