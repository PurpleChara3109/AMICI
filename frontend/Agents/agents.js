/**
 * @file script.js
 * @brief Script JavaScript principal pour l'application AMICI (Architecture Gateway)
 * @details Connecte le Frontend au Backend Docker via localhost:8080
 * @author AMICI Team
 * @version 2.0.0
 */

// ===== SÉLECTEURS DOM =====
const container = document.querySelector(".container");
const chatsContainer = document.querySelector(".chats-container");
const promptForm = document.querySelector(".prompt-form");
const promptInput = document.querySelector(".prompt-input");
const fileInput = document.querySelector("#file-input");
const fileUploadWrapper = document.querySelector(".file-upload-wrapper");
const themeToggle = document.querySelector("#theme-toggle-btn");

// ===== CONFIGURATION API (GATEWAY) =====
/**
 * @brief URL du Backend Docker (Gateway)
 * @details On ne met plus de clés API ici. Tout passe par le serveur Python.
 */
const API_URL = "http://localhost:8080/chat";

// ===== VARIABLES GLOBALES =====
let typingInterval, controller;
const chatHistory = [];
const userData = { message: "", file: {} };

/** 
 * @brief Modèle IA sélectionné par défaut
 * @values 'gemini-text', 'gemini-vision', 'gemini-code', 'gemini-analytics', 'local-mistral'
 */
let currentModel = "gemini-text"; 

// ===== FONCTIONS UTILITAIRES =====

const createMsgElement = (content, ...classes) => {
  const div = document.createElement("div");
  div.classList.add("message", ...classes);
  div.innerHTML = content;
  return div;
};

const scrollToBottom = () =>
  container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });

const typingEffect = (text, textElement, botMsgDiv) => {
  textElement.textContent = "";
  const words = text.split(" ");
  let wordIndex = 0;

  typingInterval = setInterval(() => {
    if (wordIndex < words.length) {
      textElement.textContent += (wordIndex === 0 ? " " : " ") + words[wordIndex++];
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
 * @brief Génère une réponse via le Backend Gateway
 * @details Envoie le message, le modèle choisi et le fichier au backend Python
 */
const generateResponse = async (botMsgDiv) => {
  const textElement = botMsgDiv.querySelector(".message-text");
  controller = new AbortController();

  // 1. Initialisation de l'historique avec l'instruction de l'Agent (si nouveau chat)
  if (chatHistory.length === 0) {
     // On récupère l'instruction depuis agents.js (si chargé), sinon vide
     const agentInstruction = window.currentAgentInstruction || "Tu es un assistant utile.";
     chatHistory.push({
        role: "user", 
        parts: [{ text: `System Instruction: ${agentInstruction}` }] 
     });
  }

  // 2. Ajout du message utilisateur à l'historique local
  // Note: Le backend Python reconstruira le format exact pour Gemini/Ollama
  chatHistory.push({
    role: "user",
    parts: [{ text: userData.message }]
  });

  try {
    // 3. Construction du Payload pour le Backend Python
    const payload = {
        message: userData.message,
        model: currentModel,       // <--- Envoi du modèle sélectionné
        history: chatHistory,      // Envoi de l'historique
        file: userData.file.data ? userData.file : null // Envoi du fichier si présent
    };

    // 4. Appel au Gateway (localhost:8080)
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Erreur serveur");

    // 5. Affichage de la réponse
    // Le backend Python renvoie toujours un JSON { "response": "..." }
    const responseText = data.response.trim();
    typingEffect(responseText, textElement, botMsgDiv);

    // 6. Mise à jour de l'historique
    chatHistory.push({ role: "model", parts: [{ text: responseText }] });

  } catch (error) {
    textElement.style.color = "#d62939";
    textElement.textContent = error.name === "AbortError" ? "Arrêté." : `Erreur: ${error.message}`;
    botMsgDiv.classList.remove("loading");
    document.body.classList.remove("bot-responding");
  } finally {
    userData.file = {}; // Nettoyage du fichier après envoi
  }
};

/**
 * @brief Gestion de la soumission du formulaire
 */
const handleFormSubmit = (e) => {
  e.preventDefault();
  const userMessage = promptInput.value.trim();

  if (!userMessage && !userData.file.data || document.body.classList.contains("bot-responding"))
    return;

  promptInput.value = "";
  document.body.classList.add("bot-responding", "chats-active");
  fileUploadWrapper.classList.remove("active", "img-attached", "file-attached");

  // HTML du message utilisateur
  const userMsgHTML = `<p class="message-text"></p>
  ${userData.file.data
      ? userData.file.isImage
        ? `<img src="data:${userData.file.mime_type}; base64, ${userData.file.data}"class="img-attachment"/>`
        : `<p class="file-attachment"><span class="material-symbols-rounded">📄</span> ${userData.file.fileName}</p>`
      : ""
    }`;

  const userMsgDiv = createMsgElement(userMsgHTML, "user-message");
  
  // Gestion texte vs fichier seul
  if (userMessage) {
    userMsgDiv.querySelector(".message-text").textContent = userMessage;
    userData.message = userMessage;
  } else {
    // Si fichier seul, on met un texte par défaut pour le prompt
    const defaultMsg = userData.file.isImage ? "Analyse cette image." : `Analyse le fichier ${userData.file.fileName}`;
    userMsgDiv.querySelector(".message-text").textContent = defaultMsg;
    userData.message = defaultMsg;
  }
  
  chatsContainer.appendChild(userMsgDiv);
  scrollToBottom();

  setTimeout(() => {
    const botMsgHTML = `<p class="message-text">Connexion au cerveau (${currentModel})...</p>`;
    const botMsgDiv = createMsgElement(botMsgHTML, "bot-message", "loading");
    chatsContainer.appendChild(botMsgDiv);
    scrollToBottom();
    generateResponse(botMsgDiv);
  }, 600);
};

// ===== GESTION DES ÉVÉNEMENTS =====

// 1. Upload de fichier
fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  if (!file) return;

  const isImage = file.type.startsWith("image/");
  const reader = new FileReader();
  reader.readAsDataURL(file);

  reader.onload = (e) => {
    fileInput.value = "";
    const base64String = e.target.result.split(",")[1];
    fileUploadWrapper.querySelector(".file-preview").src = e.target.result;
    fileUploadWrapper.classList.add("active", isImage ? "img-attached" : "file-attached");

    userData.file = {
      fileName: file.name,
      data: base64String,
      mime_type: file.type,
      isImage,
    };
    
    // Auto-switch vers vision si c'est une image
    if(isImage && currentModel !== 'gemini-vision') {
        // Optionnel : Forcer le mode vision ou laisser l'utilisateur choisir
        // currentModel = 'gemini-vision';
        // console.log("Mode Vision suggéré");
    }
  };
});

// 2. Annulation fichier
document.querySelector("#cancel-file-btn").addEventListener("click", () => {
  userData.file = {};
  fileUploadWrapper.classList.remove("active", "img-attached", "file-attached");
});

// 3. Stop génération
document.querySelector("#stop-response-btn").addEventListener("click", () => {
  userData.file = {};
  controller?.abort();
  clearInterval(typingInterval);
  chatsContainer.querySelector(".bot-message.loading").classList.remove("loading");
  document.body.classList.remove("bot-responding");
});

// 4. Supprimer conversation
document.querySelector("#delete-chats-btn").addEventListener("click", () => {
  chatHistory.length = 0;
  chatsContainer.innerHTML = "";
  document.body.classList.remove("bot-responding", "chats-active");
});

// 5. SÉLECTION DES MODÈLES (Suggestions)
// Au lieu d'écrire du texte, ces boutons changent le "Cerveau" de l'IA
document.querySelectorAll(".suggestions-item").forEach((item) => {
  item.addEventListener("click", () => {
    // Retirer la classe active des autres
    document.querySelectorAll(".suggestions-item").forEach(i => i.classList.remove("active"));
    
    // Activer celui cliqué
    item.classList.add("active");
    
    // Mettre à jour le modèle global
    // Assure-toi que tes <li> dans le HTML ont bien l'attribut data-model="gemini-code" etc.
    if(item.dataset.model) {
        currentModel = item.dataset.model;
        
        // Feedback visuel dans l'input
        const modelName = item.querySelector(".text").textContent;
        promptInput.placeholder = `Mode activé : ${modelName}`;
        console.log(`Modèle changé pour : ${currentModel}`);
    }
  });
});

// 6. UI Mobile
document.addEventListener("click", ({ target }) => {
  const wrapper = document.querySelector(".prompt-wrapper");
  const shouldHide =
    target.classList.contains("prompt-input") ||
    (wrapper.classList.contains("hide-controls") &&
      (target.id === "add-file-btn" || target.id === "stop-response-btn"));
  wrapper.classList.toggle("hide-controls", shouldHide);
});

// 7. Thème
themeToggle.addEventListener("click", () => {
  const isLightTheme = document.body.classList.toggle("light-theme");
  localStorage.setItem("themeColor", isLightTheme ? "light_mode" : "dark_mode");
  themeToggle.textContent = isLightTheme ? "dark_mode" : "light_mode";
});

const isLightThemeStored = localStorage.getItem("themeColor") === "light_mode";
document.body.classList.toggle("light-theme", isLightThemeStored);
themeToggle.textContent = isLightThemeStored ? "dark_mode" : "light_mode";

// 8. Initialisation Formulaire
promptForm.addEventListener("submit", handleFormSubmit);
promptForm.querySelector("#add-file-btn").addEventListener("click", () => fileInput.click());