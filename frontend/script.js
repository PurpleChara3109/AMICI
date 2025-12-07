/**
 * @file script.js
 * @brief Script JavaScript principal pour l'application AMICI
 * @details Gère l'interaction utilisateur, l'API, les messages, le thème et les fichiers
 * @author AMICI Team
 * @version 1.0.0
 * @date 2025-11-13
 */

// ===== SÉLECTEURS DOM =====
// @brief Références aux éléments DOM principaux
const container = document.querySelector(".container");
const chatsContainer = document.querySelector(".chats-container");
const promptForm = document.querySelector(".prompt-form");
const promptInput = document.querySelector(".prompt-input");
const fileInput = document.querySelector("#file-input");
const fileUploadWrapper = document.querySelector(".file-upload-wrapper");
const themeToggle = document.querySelector("#theme-toggle-btn");

// ===== CONFIGURATION API =====
/**
 * @brief Configuration de l'API Gemini
 * @details Clé API et URL de base pour les appels API
 * @warning La clé API est sensible - à remplacer en production
 */
const API_KEY = "AIzaSyDpjE1HaBo_RjrhOkURQWJXEj0pGCAONCk";
const API_URL = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${API_KEY}`;

/**
 * @brief URL de l'API locale pour l'analyse de sentiment
 * @details Endpoint du backend FastAPI pour analyser le sentiment des textes
 */
const SENTIMENT_API_URL = "http://localhost:8080/analyse";

// ===== VARIABLES GLOBALES =====
/** @brief ID d'intervalle pour l'effet de frappe */
let typingInterval, controller;
/** @brief Historique des messages de la conversation */
const chatHistory = [];
/** @brief Données utilisateur (message et fichier) */
const userData = { message: "", file: {} };

// ===== FONCTIONS UTILITAIRES =====

/**
 * @brief Crée un élément DOM pour un message
 * @param content Contenu HTML du message
 * @param classes Classes CSS à ajouter
 * @return Élément div avec les classes spécifiées
 */
const createMsgElement = (content, ...classes) => {
  const div = document.createElement("div");
  div.classList.add("message", ...classes);
  div.innerHTML = content;
  return div;
};

/**
 * @brief Scroll automatique vers le bas du conteneur
 * @details Animation smooth pour suivre la conversation
 */
const scrollToBottom = () =>
  container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });

/**
 * @brief Effet de frappe pour les réponses du bot
 * @param text Texte à afficher
 * @param textElement Élément DOM où afficher le texte
 * @param botMsgDiv Conteneur du message du bot
 * @details Affiche le texte mot par mot avec un délai
 */
const typingEffect = (text, textElement, botMsgDiv) => {
  textElement.textContent = "";
  const words = text.split(" ");
  let wordIndex = 0;

  // @brief Affichage progressif des mots
  typingInterval = setInterval(() => {
    if (wordIndex < words.length) {
      textElement.textContent +=
        (wordIndex === 0 ? " " : " ") + words[wordIndex++];
      scrollToBottom();
    } else {
      clearInterval(typingInterval);
      botMsgDiv.classList.remove("loading");
      document.body.classList.remove("bot-responding");
    }
  }, 40);
};

// ===== FONCTIONS PRINCIPALES =====

/**
 * @brief Analyse le sentiment d'un texte via le backend
 * @param text Le texte à analyser
 * @param botMsgDiv Conteneur du message du bot
 * @details Envoie le texte au backend DistilBERT pour analyse de sentiment
 * @async
 */
const analyzeSentiment = async (text, botMsgDiv) => {
  const textElement = botMsgDiv.querySelector(".message-text");

  try {
    const response = await fetch(SENTIMENT_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: text }),
    });

    const data = await response.json();

    if (!response.ok) throw new Error(data.error || "Erreur lors de l'analyse");

    // @brief Traitement du résultat de sentiment
    const label = data.label || "INCONNU";
    const score = (data.score * 100).toFixed(2);

    const responseText = `📊 **Analyse de Sentiment**\n\nSentiment: ${label}\nConfiance: ${score}%\n\n${text.substring(0, 100)}...`;

    typingEffect(responseText, textElement, botMsgDiv);
  } catch (error) {
    textElement.style.color = "#d62939";
    textElement.textContent = `Erreur d'analyse: ${error.message}`;
    botMsgDiv.classList.remove("loading");
    document.body.classList.remove("bot-responding");
  }
};

/**
 * @brief Génère une réponse du bot via l'API
 * @param botMsgDiv Conteneur du message du bot
 * @details Fait un appel API et affiche la réponse avec effet de frappe
 */
const generateResponse = async (botMsgDiv) => {
  if (chatHistory.length === 0) {
    chatHistory.push({
      role: "user",
      // On lit la variable globale définie par agents.js
      parts: [{ text: `System Instruction: ${window.currentAgentInstruction}` }]
    });

    const textElement = botMsgDiv.querySelector(".message-text");
    controller = new AbortController();

    // @brief Vérifier si c'est une analyse de sentiment (.txt)
    if (userData.file.data && !userData.file.isImage) {
      // @brief Décoder et analyser le fichier texte
      const fileContent = atob(userData.file.data);
      await analyzeSentiment(fileContent, botMsgDiv);
      userData.file = {};
      return;
    }

    // @brief Ajout du message utilisateur à l'historique
    chatHistory.push({
      role: "user",
      parts: [
        { text: userData.message },
        ...(userData.file.data
          ? [
            {
              inline_data: (({ fileName, isImage, ...rest }) => rest)(
                userData.file
              ),
            },
          ]
          : []),
      ],
    });

    try {
      // @brief Appel API Gemini
      const response = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: chatHistory }),
        signal: controller.signal,
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error.message);

      // @brief Traitement du texte de réponse
      const responseText = data.candidates[0].content.parts[0].text
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .trim();
      typingEffect(responseText, textElement, botMsgDiv);

      // @brief Ajout de la réponse à l'historique
      chatHistory.push({ role: "model", parts: [{ text: responseText }] });
    } catch (error) {
      textElement.style.color = "#d62939";
      textElement.textContent =
        error.name === "AbortError"
          ? "Génération arrêtée."
          : error.message;
      botMsgDiv.classList.remove("loading");
      document.body.classList.remove("bot-responding");
    } finally {
      userData.file = {};
    }
  }
};

/**
 * @brief Traite la soumission du formulaire de prompt
 * @param e Événement de soumission du formulaire
 * @details Crée le message utilisateur, l'affiche et demande une réponse au bot
 *          Si un fichier .txt est attaché, déclenche l'analyse de sentiment
 */
const handleFormSubmit = (e) => {
  e.preventDefault();
  const userMessage = promptInput.value.trim();

  // @brief Validation du message et vérification si le bot est déjà en réponse
  if (!userMessage && !userData.file.data || document.body.classList.contains("bot-responding"))
    return;

  // @brief Réinitialisation du formulaire
  promptInput.value = "";
  document.body.classList.add("bot-responding", "chats-active");
  fileUploadWrapper.classList.remove("active", "img-attached", "file-attached");

  // @brief Génération du HTML du message utilisateur avec fichier optionnel
  const userMsgHTML = `<p class="message-text"></p>
  ${userData.file.data
      ? userData.file.isImage
        ? `<img src="data:${userData.file.mime_type}; base64, ${userData.file.data}"class="img-attachment"/>`
        : `<p class="file-attachment"><span class="material-symbols-rounded">📄</span> ${userData.file.fileName}</p>`
      : ""
    }`;

  // @brief Création et affichage du message utilisateur
  const userMsgDiv = createMsgElement(userMsgHTML, "user-message");
  if (userMessage) {
    userMsgDiv.querySelector(".message-text").textContent = userMessage;
    userData.message = userMessage;
  } else {
    userMsgDiv.querySelector(".message-text").textContent = `Analyse du fichier: ${userData.file.fileName}`;
  }
  chatsContainer.appendChild(userMsgDiv);
  scrollToBottom();

  // @brief Création du message de réponse du bot après délai
  setTimeout(() => {
    const botMsgHTML = `<p class="message-text">Un instant...</p>`;
    const botMsgDiv = createMsgElement(botMsgHTML, "bot-message", "loading");
    chatsContainer.appendChild(botMsgDiv);
    scrollToBottom();
    generateResponse(botMsgDiv);
  }, 600);
};

// ===== GESTION DES ÉVÉNEMENTS =====

/**
 * @brief Gère le changement de fichier à télécharger
 * @details Lit le fichier en base64 et affiche l'aperçu
 * @event change sur #file-input
 */
fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  if (!file) return;

  // @brief Détermination du type de fichier (image ou autre)
  const isImage = file.type.startsWith("image/");
  const reader = new FileReader();
  reader.readAsDataURL(file);

  // @brief Traitement du fichier une fois lu
  reader.onload = (e) => {
    fileInput.value = "";
    const base64String = e.target.result.split(",")[1];
    fileUploadWrapper.querySelector(".file-preview").src = e.target.result;
    fileUploadWrapper.classList.add(
      "active",
      isImage ? "img-attached" : "file-attached"
    );

    // @brief Stockage des données du fichier
    userData.file = {
      fileName: file.name,
      data: base64String,
      mime_type: file.type,
      isImage,
    };
  };
});

/**
 * @brief Annule le téléchargement du fichier
 * @details Réinitialise les données du fichier et masque l'aperçu
 * @event click sur #cancel-file-btn
 */
document.querySelector("#cancel-file-btn").addEventListener("click", () => {
  userData.file = {};
  fileUploadWrapper.classList.remove("active", "img-attached", "file-attached");
});

/**
 * @brief Arrête la génération de la réponse en cours
 * @details Arrête l'API et l'animation de frappe
 * @event click sur #stop-response-btn
 */
document.querySelector("#stop-response-btn").addEventListener("click", () => {
  userData.file = {};
  controller?.abort();
  clearInterval(typingInterval);
  chatsContainer
    .querySelector(".bot-message.loading")
    .classList.remove("loading");
  document.body.classList.remove("bot-responding");
});

/**
 * @brief Supprime tous les messages de la conversation
 * @details Réinitialise l'historique et le DOM
 * @event click sur #delete-chats-btn
 */
document.querySelector("#delete-chats-btn").addEventListener("click", () => {
  chatHistory.length = 0;
  chatsContainer.innerHTML = "";
  document.body.classList.remove("bot-responding", "chats-active");
});

/**
 * @brief Gère les clics sur les suggestions
 * @details Remplit le formulaire et soumet automatiquement
 * @event click sur .suggestions-item
 */
document.querySelectorAll(".suggestions-item").forEach((item) => {
  item.addEventListener("click", () => {
    promptInput.value = item.querySelector(".text").textContent;
    promptForm.dispatchEvent(new Event("submit"));
  });
});

/**
 * @brief Gère l'affichage/masquage des contrôles sur mobile
 * @details Masque les boutons lors du focus du formulaire
 * @event click global
 */
document.addEventListener("click", ({ target }) => {
  const wrapper = document.querySelector(".prompt-wrapper");
  const shouldHide =
    target.classList.contains("prompt-input") ||
    (wrapper.classList.contains("hide-controls") &&
      (target.id === "add-file-btn" || target.id === "stop-response-btn"));
  wrapper.classList.toggle("hide-controls", shouldHide);
});

/**
 * @brief Bascule du thème clair/sombre
 * @details Sauvegarde la préférence dans le localStorage
 * @event click sur #theme-toggle-btn
 */
themeToggle.addEventListener("click", () => {
  const isLightTheme = document.body.classList.toggle("light-theme");
  localStorage.setItem("themeColor", isLightTheme ? "light_mode" : "dark_mode");
  themeToggle.textContent = isLightTheme ? "dark_mode" : "light_mode";
});

/**
 * @brief Initialisation du thème sauvegardé
 * @details Restaure le thème à partir du localStorage
 */
const isLightThemeStored = localStorage.getItem("themeColor") === "light_mode";
document.body.classList.toggle("light-theme", isLightThemeStored);
themeToggle.textContent = isLightThemeStored ? "dark_mode" : "light_mode";

/**
 * @brief Événements du formulaire de prompt
 * @details Soumission et upload de fichier
 * @event submit et click
 */
promptForm.addEventListener("submit", handleFormSubmit);
promptForm
  .querySelector("#add-file-btn")
  .addEventListener("click", () => fileInput.click());