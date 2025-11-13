# @file Dockerfile
# @brief Image Docker pour le service frontend AMICI
# @details Conteneur Nginx Alpine pour servir l'interface web statique
# @author AMICI Team
# @version 1.0.0

# @brief Image de base Nginx légère
FROM nginx:alpine

# @brief Copie des fichiers HTML statiques
# @details Copie index.html, style.css et script.js vers le répertoire web nginx
COPY index.html /usr/share/nginx/html/
COPY style.css /usr/share/nginx/html/
COPY script.js /usr/share/nginx/html/