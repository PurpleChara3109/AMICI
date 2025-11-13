# @file Dockerfile
# @brief Image Docker pour le service backend AMICI
# @details Conteneur Python slim avec FastAPI pour analyser les sentiments
# @author AMICI Team
# @version 1.0.0

# @brief Image de base Python légère
FROM python:3.9-slim

# @brief Répertoire de travail dans le conteneur
WORKDIR /app

# @brief Copie des dépendances
COPY requirements.txt .

# @brief Installation des dépendances Python
# @details Installe tous les packages requis sans cache pour réduire la taille
RUN pip install --no-cache-dir -r requirements.txt

# @brief Copie du code source de l'application
COPY . .

# @brief Exposition du port 80
# @details Le service est accessible sur le port 80 à l'intérieur du conteneur
EXPOSE 80

# @brief Commande de démarrage du service
# @details Lance le serveur Uvicorn avec FastAPI
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "80"]
