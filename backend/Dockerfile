# @file Dockerfile
# @brief Image Docker pour le service backend AMICI
# @details Conteneur Python slim avec FastAPI pour analyser les sentiments
# @author AMICI Team
# @version 1.0.0

FROM python:3.9-slim

WORKDIR /app


COPY requirements.txt .

RUN pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 80


CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "80"]
