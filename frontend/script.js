/**
 * @file script.js
 * @brief Script JavaScript principal pour AMICI (Gateway IA + Pilotage Carte & GPX)
 * @details Connecte le Frontend au Backend FastAPI (http://localhost:8080/chat),
 *          transmet la position carte/étapes à l'IA, affiche les cartes itinéraires
 *          avec profil D+ et bouton Télécharger .gpx.
 * @author AMICI Team
 * @version 3.0.0
 */

// ===== SÉLECTEURS DOM =====
const container = document.querySelector(".container");
const chatsContainer = document.querySelector(".chats-container");
const promptForm = document.querySelector(".prompt-form");
const promptInput = document.querySelector(".prompt-input");
const fileInput = document.querySelector("#file-input");
const fileUploadWrapper = document.querySelector(".file-upload-wrapper");
const themeToggle = document.querySelector("#theme-toggle-btn");

// ===== CONFIGURATION API (BACKEND GATEWAY) =====
const CHAT_API_URL = "http://localhost:8080/chat";
const SENTIMENT_API_URL = "http://localhost:8080/analyse";

// ===== VARIABLES GLOBALES =====
let typingInterval = null;
let controller = null;
let currentModel = "amici-parcours";
const chatHistory = [];
const userData = { message: "", file: {} };

// ===== UTILITAIRES =====
const escapeHtml = (unsafe = "") =>
  String(unsafe)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const renderMarkdown = (rawText = "") => {
  const safe = escapeHtml(rawText);
  const lines = safe.split(/\r?\n/);
  const parts = [];
  let inUl = false;

  const closeList = () => {
    if (inUl) {
      parts.push("</ul>");
      inUl = false;
    }
  };

  const formatInline = (str) =>
    str
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      continue;
    }
    const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      closeList();
      parts.push(`<h4 class="md-heading">${formatInline(hMatch[2])}</h4>`);
      continue;
    }
    const liMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (liMatch) {
      if (!inUl) {
        parts.push('<ul class="md-list">');
        inUl = true;
      }
      parts.push(`<li>${formatInline(liMatch[1])}</li>`);
      continue;
    }
    closeList();
    parts.push(`<p>${formatInline(trimmed)}</p>`);
  }
  closeList();
  return parts.join("");
};

const createMsgElement = (content, ...classes) => {
  const div = document.createElement("div");
  div.classList.add("message", ...classes);
  div.innerHTML = content;
  return div;
};

const scrollToBottom = () =>
  container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });

const buildInlineRouteCard = (routeData) => {
  if (!routeData) return null;
  const st = routeData.stats || {};
  const miniSvg = window.AmiciMap
    ? window.AmiciMap.buildElevationSvg(routeData.elevation_profile, st, true)
    : "";

  const card = document.createElement("div");
  card.className = "chat-route-card";
  card.innerHTML = `
    <div class="chat-route-header">
      <div>
        <div class="chat-route-title">🗺️ ${escapeHtml(routeData.name || "Parcours généré")}</div>
        <div class="chat-route-source">${escapeHtml(routeData.source_label || "")}</div>
      </div>
      <div class="chat-route-actions">
        <button type="button" class="chat-route-btn view-map-btn">
          <span class="material-symbols-outlined">map</span>
          <span>Voir carte</span>
        </button>
        <button type="button" class="chat-route-btn primary download-gpx-btn">
          <span class="material-symbols-outlined">download</span>
          <span>.GPX</span>
        </button>
      </div>
    </div>
    <div class="chat-route-stats">
      <span>📏 <strong>${st.distance_km ?? 0} km</strong></span>
      <span>⬆️ <strong>+${st.elevation_gain_m ?? 0} m</strong> D+</span>
      <span>⬇️ <strong>-${st.elevation_loss_m ?? 0} m</strong> D-</span>
      <span>⛰️ ${st.elevation_min_m ?? 0}–${st.elevation_max_m ?? 0} m</span>
    </div>
    <div class="chat-route-elevation">${miniSvg}</div>
  `;

  card.querySelector(".view-map-btn").addEventListener("click", () => {
    window.AmiciMap?.displayRoute(routeData, true);
  });
  card.querySelector(".download-gpx-btn").addEventListener("click", () => {
    window.AmiciMap?.downloadGpx(routeData);
  });

  return card;
};

const typingEffect = (text, textElement, botMsgDiv, routeData = null) => {
  const words = text.split(" ");
  let wordIndex = 0;
  let built = "";

  typingInterval = setInterval(() => {
    const step = Math.max(1, Math.ceil(words.length / 65));
    if (wordIndex < words.length) {
      built += (built ? " " : "") + words.slice(wordIndex, wordIndex + step).join(" ");
      wordIndex += step;
      textElement.innerHTML = renderMarkdown(built);
      scrollToBottom();
    } else {
      clearInterval(typingInterval);
      typingInterval = null;
      textElement.innerHTML = renderMarkdown(text);

      if (routeData) {
        const card = buildInlineRouteCard(routeData);
        if (card) textElement.appendChild(card);
      }

      botMsgDiv.classList.remove("loading");
      document.body.classList.remove("bot-responding");
      scrollToBottom();
    }
  }, 24);
};

// ===== ANALYSE DE SENTIMENT (.TXT LEGACY) =====
const analyzeSentiment = async (text, botMsgDiv) => {
  const textElement = botMsgDiv.querySelector(".message-text");
  try {
    const response = await fetch(SENTIMENT_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Erreur lors de l'analyse");
    const label = data.label || "INCONNU";
    const score = ((data.score || 0) * 100).toFixed(2);
    const responseText = `### 📊 Analyse de Sentiment\n- **Sentiment** : ${label}\n- **Confiance** : ${score}%\n\nExtrait : "${text.substring(0, 120)}..."`;
    typingEffect(responseText, textElement, botMsgDiv);
  } catch (error) {
    textElement.style.color = "#d62939";
    textElement.textContent = `Erreur d'analyse : ${error.message}`;
    botMsgDiv.classList.remove("loading");
    document.body.classList.remove("bot-responding");
  }
};

// ===== APPEL AU GATEWAY BACKEND =====
const generateResponse = async (botMsgDiv) => {
  const textElement = botMsgDiv.querySelector(".message-text");
  controller = new AbortController();

  // Fichier .txt -> endpoint /analyse DistilBERT si demandé seul
  if (
    userData.file.data &&
    !userData.file.isImage &&
    (userData.file.fileName || "").toLowerCase().endsWith(".txt")
  ) {
    const fileContent = atob(userData.file.data);
    await analyzeSentiment(fileContent, botMsgDiv);
    userData.file = {};
    return;
  }

  const location = window.AmiciMap ? window.AmiciMap.getStartLocation() : null;
  const waypoints = window.AmiciMap ? window.AmiciMap.getWaypoints() : [];
  const currentRoute = window.AmiciMap ? window.AmiciMap.getCurrentRoute() : null;

  const payload = {
    message: userData.message,
    model: currentModel,
    history: chatHistory.map((h) => ({ role: h.role, text: h.text })),
    file: userData.file.data ? userData.file : null,
    system_instruction: window.currentAgentInstruction || null,
    location,
    waypoints: waypoints.length > 0 ? waypoints : null,
    current_route: currentRoute
      ? {
          name: currentRoute.name,
          terrain: currentRoute.terrain,
          seed: currentRoute.seed,
          stats: currentRoute.stats,
        }
      : null,
  };

  try {
    const response = await fetch(CHAT_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.detail || data.error || "Erreur du serveur AMICI");
    }

    const responseText = (data.response || "").trim();
    chatHistory.push({ role: "user", text: userData.message });
    chatHistory.push({ role: "model", text: responseText });

    // Si l'IA a généré un parcours, on l'affiche immédiatement sur la carte interactive !
    if (data.route && window.AmiciMap) {
      window.AmiciMap.displayRoute(data.route, true);
    }

    typingEffect(responseText, textElement, botMsgDiv, data.route || null);
  } catch (error) {
    textElement.style.color = "#ff5c6c";
    textElement.textContent =
      error.name === "AbortError"
        ? "Génération arrêtée."
        : `Erreur : ${error.message}`;
    botMsgDiv.classList.remove("loading");
    document.body.classList.remove("bot-responding");
  } finally {
    userData.file = {};
  }
};

// ===== SOUMISSION DU FORMULAIRE =====
const handleFormSubmit = (e) => {
  e.preventDefault();
  const userMessage = promptInput.value.trim();

  if ((!userMessage && !userData.file.data) || document.body.classList.contains("bot-responding")) {
    return;
  }

  promptInput.value = "";
  document.body.classList.add("bot-responding", "chats-active");
  fileUploadWrapper.classList.remove("active", "img-attached", "file-attached");

  const userMsgHTML = `<p class="message-text"></p>
  ${
    userData.file.data
      ? userData.file.isImage
        ? `<img src="data:${userData.file.mime_type};base64,${userData.file.data}" class="img-attachment" alt="Image jointe" />`
        : `<p class="file-attachment"><span class="material-symbols-outlined">description</span> ${escapeHtml(userData.file.fileName)}</p>`
      : ""
  }`;

  const userMsgDiv = createMsgElement(userMsgHTML, "user-message");
  if (userMessage) {
    userMsgDiv.querySelector(".message-text").textContent = userMessage;
    userData.message = userMessage;
  } else {
    const defaultMsg = userData.file.isImage
      ? "Analyse cette image."
      : `Analyse du fichier : ${userData.file.fileName}`;
    userMsgDiv.querySelector(".message-text").textContent = defaultMsg;
    userData.message = defaultMsg;
  }

  chatsContainer.appendChild(userMsgDiv);
  scrollToBottom();

  setTimeout(() => {
    const botMsgHTML = `<div class="message-text">Calcul en cours (${escapeHtml(currentModel)})...</div>`;
    const botMsgDiv = createMsgElement(botMsgHTML, "bot-message", "loading");
    chatsContainer.appendChild(botMsgDiv);
    scrollToBottom();
    generateResponse(botMsgDiv);
  }, 250);
};

// ===== GESTION DES ÉVÉNEMENTS =====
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
      mime_type: file.type || "application/octet-stream",
      isImage,
    };
  };
});

document.querySelector("#cancel-file-btn").addEventListener("click", () => {
  userData.file = {};
  fileUploadWrapper.classList.remove("active", "img-attached", "file-attached");
});

document.querySelector("#stop-response-btn").addEventListener("click", () => {
  userData.file = {};
  controller?.abort();
  if (typingInterval) {
    clearInterval(typingInterval);
    typingInterval = null;
  }
  const loadingEl = chatsContainer.querySelector(".bot-message.loading");
  if (loadingEl) loadingEl.classList.remove("loading");
  document.body.classList.remove("bot-responding");
});

document.querySelector("#delete-chats-btn").addEventListener("click", () => {
  controller?.abort();
  if (typingInterval) {
    clearInterval(typingInterval);
    typingInterval = null;
  }
  chatHistory.length = 0;
  chatsContainer.innerHTML = "";
  document.body.classList.remove("bot-responding", "chats-active");
});

// Sélection des modes AMICI
document.querySelectorAll(".suggestions-item").forEach((item) => {
  item.addEventListener("click", () => {
    document.querySelectorAll(".suggestions-item").forEach((i) => i.classList.remove("active"));
    item.classList.add("active");
    if (item.dataset.model) {
      currentModel = item.dataset.model;
      const modelName = item.querySelector(".text").textContent;
      promptInput.placeholder =
        currentModel === "amici-parcours"
          ? "Ex : Crée une boucle trail de 10 km autour de moi, ou demande une autre variante..."
          : `Mode activé : ${modelName}`;

      if (currentModel === "amici-parcours" && window.AmiciMap) {
        window.AmiciMap.open();
      }
      promptInput.focus();
    }
  });
});

// Exemples rapides de parcours
document.querySelectorAll(".route-quick-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    currentModel = "amici-parcours";
    document.querySelectorAll(".suggestions-item").forEach((i) => {
      i.classList.toggle("active", i.dataset.model === "amici-parcours");
    });
    promptInput.value = chip.dataset.prompt || "";
    promptForm.dispatchEvent(new Event("submit"));
  });
});

// Contrôles mobile
document.addEventListener("click", ({ target }) => {
  const wrapper = document.querySelector(".prompt-wrapper");
  if (!wrapper) return;
  const shouldHide =
    target.classList.contains("prompt-input") ||
    (wrapper.classList.contains("hide-controls") &&
      (target.id === "add-file-btn" || target.id === "stop-response-btn"));
  wrapper.classList.toggle("hide-controls", shouldHide);
});

// Thème clair/sombre
themeToggle.addEventListener("click", () => {
  const isLightTheme = document.body.classList.toggle("light-theme");
  localStorage.setItem("themeColor", isLightTheme ? "light_mode" : "dark_mode");
  themeToggle.textContent = isLightTheme ? "dark_mode" : "light_mode";
});

const isLightThemeStored = localStorage.getItem("themeColor") === "light_mode";
document.body.classList.toggle("light-theme", isLightThemeStored);
themeToggle.textContent = isLightThemeStored ? "dark_mode" : "light_mode";

// Pont Carte -> Chat : clic sur "Conseil IA" sur un parcours sélectionné
window.addEventListener("amici:ask-route", (ev) => {
  const route = ev.detail;
  if (!route) return;
  currentModel = "amici-parcours";
  document.querySelectorAll(".suggestions-item").forEach((i) => {
    i.classList.toggle("active", i.dataset.model === "amici-parcours");
  });
  const st = route.stats || {};
  promptInput.value = `Analyse ce parcours sélectionné sur la carte (« ${route.name} », ${st.distance_km} km, +${st.elevation_gain_m} m D+) et conseille-moi sur l'allure et le matériel adapté.`;
  promptForm.dispatchEvent(new Event("submit"));
});

// Soumission & pièce jointe
promptForm.addEventListener("submit", handleFormSubmit);
promptForm.querySelector("#add-file-btn").addEventListener("click", () => fileInput.click());
