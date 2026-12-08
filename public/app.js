// ============================================
// Life Letters — Customer Form Frontend
// ============================================

let LETTER_HINTS = {};
let DEFAULT_CARDS = {};
let WORD_SUGGESTIONS = {};
let LETTER_TIPS = {};
let phonicsVersion = null;
let DEFAULT_IMAGES = {};
let CARD_COLORS = [];

const state = {};
let debounceTimers = {};
let orderNumber = "";
let dataLoaded = false;
let defaultAllAppliedTo = new Set();
let surveySession = null;
let privateAccessBlocked = false;
let initializingSurvey = true;
let restoredLocalChanges = false;
const SUBMIT_LABEL = '<span class="btn-icon">&#128230;</span> Submit My Life Letters Cards';
let submitInFlight = false;
if(typeof window!=='undefined')window.onLifeLettersPhotoSettled=()=>updateSubmitButton();

function confirmCardSubmission() {
  const dialog=document.getElementById('submitConfirmation');
  dialog.returnValue='cancel';
  return new Promise(resolve=>{
    dialog.addEventListener('close',()=>resolve(dialog.returnValue==='submit'),{once:true});
    dialog.showModal();
  });
}

// ---- Init ----

document.addEventListener("DOMContentLoaded", async () => {
  // Parse order number from URL (kept for /?order= deep links from purchase emails)
  const params = new URLSearchParams(window.location.search);
  orderNumber = params.get("order") || "";

  // Load letter data from server
  await loadLetterData();

  // Build UI
  buildCardColors();
  buildHelperSheet();
  buildGrid();
  window.LifeLettersChildPhoto.init({getSession:()=>surveySession,isBlocked:()=>privateAccessBlocked,confirmPermission:confirmPhotoPermission,save:()=>{if(saveTimer)clearTimeout(saveTimer);return saveProgress();},update:updateSubmitButton});

  try {
    surveySession = await window.LifeLettersSurvey.open();
    privateAccessBlocked = !surveySession.active && surveySession.required;
    if (surveySession.active) {
      orderNumber = surveySession.info.orderReference;
      document.getElementById("customerEmail").value = surveySession.info.customerEmail;
      document.getElementById("customerEmail").readOnly = true;
      document.getElementById("surveySetLabel").value = surveySession.info.setLabel;
      document.getElementById("surveyInfo").textContent = `Order ${orderNumber} · ${surveySession.info.setLabel}`;
      document.getElementById("surveyInfo").hidden = false;
      document.querySelector(".photo-help-note").textContent = "Your progress saves online automatically. Reopen your private email link on any device to continue.";
    } else if (privateAccessBlocked) {
      document.getElementById("surveySaveStatus").textContent = "You can try words below. Open your private email link to add photos, save online, and submit your cards.";
    }
  } catch (error) {
    privateAccessBlocked = true;
    document.getElementById("surveySaveStatus").textContent = error.message;
    document.getElementById("surveySaveStatus").classList.add("error");
  }

  // Restore any saved progress from a previous visit (this device).
  restoreProgress(surveySession?.active ? surveySession.info.draft : null);

  if (surveySession?.info?.status === "submitted") {
    privateAccessBlocked = true;
    document.querySelectorAll(".letters-section input, .letters-section button, .order-card input, .order-card button, .photo-privacy-card input, #saveBtn, #defaultAllCheckbox, #validateAllBtn, #restoreStartOver").forEach(el => { el.disabled = true; });
    surveySession.notice("Your Life Letters cards have been submitted. Contact us if you need to request a change.");
  }

  window.LifeLettersChildPhoto.lock();
  // Event listeners
  document.getElementById("validateAllBtn").addEventListener("click", validateAll);
  document.getElementById("submitBtn").addEventListener("click", submitOrder);
  document.getElementById("defaultAllCheckbox").addEventListener("change", handleDefaultAllToggle);
  document.getElementById("saveBtn").addEventListener("click", handleManualSave);
  document.getElementById("previewBtn").addEventListener("click", openPreview);
  document.getElementById("previewClose").addEventListener("click", closePreview);
  document.getElementById("previewKeepEditing").addEventListener("click", closePreview);
  document.getElementById("previewSubmit").addEventListener("click", () => {
    closePreview();
    submitOrder();
  });
  document.getElementById("previewOverlay").addEventListener("click", (e) => {
    if (e.target.id === "previewOverlay") closePreview();
  });
  document.getElementById("restoreStartOver").addEventListener("click", startOver);

  // Keep order fields, submit gating, and autosave in sync.
  document.getElementById("photoPermission").addEventListener("change", onFieldChange);
  document.getElementById("childName").addEventListener("input", onFieldChange);
  document.getElementById("customerName").addEventListener("input", onFieldChange);
  document.getElementById("customerEmail").addEventListener("input", onFieldChange);

  updateSubmitButton();

  // Helper sheet toggle
  document.getElementById("helperToggle").addEventListener("click", () => {
    const content = document.getElementById("helperContent");
    const arrow = document.getElementById("toggleArrow");
    content.classList.toggle("open");
    arrow.classList.toggle("open");
  });
  initializingSurvey = false;
  if (restoredLocalChanges) scheduleSave();
});

function onFieldChange() {
  updateSubmitButton();
  scheduleSave();
}

async function loadLetterData() {
  try {
    const res = await fetch("/api/letter-data");
    if (!res.ok) throw new Error("Failed to load letter data");
    const data = await res.json();
    LETTER_HINTS = data.letterHints;
    DEFAULT_CARDS = data.defaultCards;
    WORD_SUGGESTIONS = data.wordSuggestions;
    LETTER_TIPS = data.letterTips || {};
    phonicsVersion = data.phonicsVersion;
    DEFAULT_IMAGES = data.defaultImages || {};
    CARD_COLORS = data.cardColors || [];
    dataLoaded = true;
  } catch (err) {
    console.error("Failed to load letter data:", err);
    // Fallback hints if server fails
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
    letters.forEach((l) => {
      LETTER_HINTS[l] = `/${l.toLowerCase()}/`;
      DEFAULT_CARDS[l] = l.toLowerCase();
      WORD_SUGGESTIONS[l] = [];
    });
  }
}

function selectedCardColor() {
  return document.querySelector('input[name="cardColor"]:checked')?.value || "";
}

function updateCardColorSelection() {
  const color = CARD_COLORS.find(option => option.id === selectedCardColor());
  document.getElementById("cardColorSelection").textContent = color ? `${color.name} selected for this set.` : "Choose a color above.";
}

function buildCardColors() {
  document.getElementById("cardColorOptions").innerHTML = CARD_COLORS.map(color => `
    <label class="card-color-option">
      <input type="radio" name="cardColor" value="${escapeSurveyText(color.id)}" required>
      <span class="card-color-choice">
        <span class="card-color-swatch" style="--card-swatch:${escapeSurveyText(color.hex)}" aria-hidden="true"><span class="color-check">✓</span></span>
        <span>${escapeSurveyText(color.name)}</span>
      </span>
    </label>`).join("");
  document.querySelectorAll('input[name="cardColor"]').forEach(input => input.addEventListener("change", () => {
    updateCardColorSelection();
    onFieldChange();
  }));
}

function displayLetter(letter) {
  return letter === "Q" ? "qu" : letter.toLowerCase();
}

// ---- Brainstorming Helper Sheet ----

function buildHelperSheet() {
  const grid = document.getElementById("helperGrid");
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

  letters.forEach((letter) => {
    const suggestions = WORD_SUGGESTIONS[letter] || [];
    const row = document.createElement("div");
    row.className = "helper-row";
    row.innerHTML = `
      <span class="helper-letter">${displayLetter(letter)}</span>
      <span class="helper-words">${suggestions.join(", ")}</span>
    `;
    grid.appendChild(row);
  });
}

// ---- Default preview (image if available, else lettered placeholder) ----

function defaultPlaceholderSvg(letter, defaultWord) {
  return `
    <svg viewBox="0 0 60 60" xmlns="http://www.w3.org/2000/svg">
      <rect width="60" height="60" rx="8" fill="var(--accent-light)"/>
      <text x="30" y="28" text-anchor="middle" font-family="Comic Neue, cursive" font-size="18" font-weight="700" fill="var(--text)">${displayLetter(letter)}</text>
      <text x="30" y="48" text-anchor="middle" font-family="Comic Neue, cursive" font-size="11" fill="var(--text-light)">${defaultWord}</text>
    </svg>`;
}

function defaultPreviewMarkup(letter, defaultWord) {
  const imgUrl = DEFAULT_IMAGES[letter];
  const svg = defaultPlaceholderSvg(letter, defaultWord);
  if (imgUrl) {
    // Show the real default image; if it fails to load, reveal the SVG fallback.
    return `
      <img class="default-preview-photo" src="${imgUrl}" loading="lazy" decoding="async" alt="Default for ${displayLetter(letter)}: ${defaultWord}"
        onerror="this.style.display='none';this.nextElementSibling.style.display='block';">
      <span class="default-preview-fallback" style="display:none;">${svg}</span>`;
  }
  return svg;
}

// ---- Letter Grid ----

function buildGrid() {
  const grid = document.getElementById("lettersGrid");
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

  letters.forEach((letter) => {
    state[letter] = {
      word: "",
      status: "empty",
      feedback: "",
      photo: null,
      photoUrl: null,
      storagePath: null,
      isDefault: false,
    };

    const suggestions = WORD_SUGGESTIONS[letter] || [];
    const tip = LETTER_TIPS[letter];
    const defaultWord = DEFAULT_CARDS[letter] || "";

    const card = document.createElement("div");
    card.className = "letter-card";
    card.id = `card-${letter}`;
    card.innerHTML = `
      <div class="letter-badge">${displayLetter(letter)}</div>
      <div class="letter-body">
        <div class="letter-hint">${LETTER_HINTS[letter] || ""}</div>
        <div class="letter-sound-control">
          <button type="button" class="letter-sound-btn" id="sound-btn-${letter}" data-letter="${letter}"
            aria-label="Click here to listen to the sound for ${displayLetter(letter)}" aria-busy="false"
            aria-describedby="sound-status-${letter}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true" focusable="false">
              <path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15 8a6 6 0 0 1 0 8M18 5a10 10 0 0 1 0 14"/>
            </svg>
            <span>Click here to listen to the sound</span>
          </button>
          <span class="letter-sound-status" id="sound-status-${letter}" role="status" aria-live="polite"></span>
        </div>
        <div class="word-field" id="word-field-${letter}">
          <input
            type="text"
            class="letter-input"
            id="input-${letter}"
            placeholder="Enter a word for ${displayLetter(letter)}..."
            aria-label="Word for ${displayLetter(letter)}"
            data-letter="${letter}"
            autocomplete="off"
          >
          <button type="button" class="clear-word-btn" id="clear-word-${letter}" data-letter="${letter}"
            aria-label="Clear word for ${displayLetter(letter)}" title="Clear word" hidden>Clear</button>
        </div>
        <div class="letter-feedback" id="feedback-${letter}"></div>
        <p class="letter-completion" id="completion-${letter}" role="status"></p>
        ${
          suggestions.length > 0
            ? `<div class="suggestion-chips" id="suggestions-${letter}">
                ${suggestions.map((w) => `<button class="suggestion-chip" data-letter="${letter}" data-word="${w}">${w}</button>`).join("")}
              </div>`
            : ""
        }
        ${
          tip
            ? `<details class="letter-tip"><summary>Tips for this sound</summary><p>${tip}</p></details>`
            : ""
        }
      </div>
      <div class="letter-actions">
        <div class="letter-photo" id="photo-area-${letter}" data-letter="${letter}">
          <input type="file" class="photo-file-input" id="file-${letter}" data-letter="${letter}" accept="image/*">
          <div class="photo-dropzone" id="dropzone-${letter}" data-letter="${letter}">
            <div class="photo-placeholder" id="placeholder-${letter}">
              <span class="photo-icon">&#128247;</span>
              <span class="photo-label">Add photo</span>
            </div>
            <div class="photo-preview-wrap" id="preview-wrap-${letter}" style="display:none;">
              <img class="photo-preview" id="preview-${letter}" alt="Photo for ${displayLetter(letter)}">
              <button class="photo-remove" id="remove-${letter}" data-letter="${letter}" title="Remove photo">&times;</button>
            </div>
          </div>
          <div class="photo-status" id="photo-status-${letter}"></div>
        </div>
        <button class="default-btn" id="default-btn-${letter}" data-letter="${letter}" title="Use default: ${defaultWord}">
          <div class="default-preview-img">
            ${defaultPreviewMarkup(letter, defaultWord)}
          </div>
          <span class="default-btn-label">Use Default</span>
        </button>
      </div>
    `;
    grid.appendChild(card);
  });

  // Event listeners
  grid.addEventListener("input", handleInput);
  grid.addEventListener("focusout", handleBlur);
  grid.addEventListener("click", handleGridClick);
  grid.addEventListener("change", handleFileSelect);

  // Drag and drop + remove buttons
  letters.forEach((letter) => {
    const dropzone = document.getElementById(`dropzone-${letter}`);
    dropzone.addEventListener("dragover", handleDragOver);
    dropzone.addEventListener("dragleave", handleDragLeave);
    dropzone.addEventListener("drop", handleDrop);

    document.getElementById(`remove-${letter}`).addEventListener("click", (e) => {
      e.stopPropagation();
      removePhoto(letter);
    });
  });
}

// ---- Grid Click Handler (suggestions, defaults, photo) ----

function handleGridClick(e) {
  const clearButton = e.target.closest(".clear-word-btn");
  if (clearButton) {
    clearLetterWord(clearButton.dataset.letter);
    return;
  }

  // Suggestion chip click
  const chip = e.target.closest(".suggestion-chip");
  if (chip) {
    const letter = chip.dataset.letter;
    const word = chip.dataset.word;
    document.getElementById(`input-${letter}`).value = word;
    state[letter].word = word;
    state[letter].isDefault = false;
    updateCardDefault(letter, false);
    validateSingle(letter, word);
    return;
  }

  // Default button click
  const defaultBtn = e.target.closest(".default-btn");
  if (defaultBtn) {
    const letter = defaultBtn.dataset.letter;
    toggleDefault(letter);
    return;
  }

  // Photo dropzone click
  const dropzone = e.target.closest(".photo-dropzone");
  if (dropzone && !e.target.closest(".photo-remove")) {
    const letter = dropzone.dataset.letter;
    if (!state[letter].isDefault) {
      document.getElementById(`file-${letter}`).click();
    }
    return;
  }
}

// ---- Default Toggle ----

function toggleDefault(letter) {
  if(window.LifeLettersPhotoSaves?.busy(letter)){showToast('Please wait for this photo to finish saving.');return;}
  window.LifeLettersPhotoSaves?.clear(letter);
  const isDefault = !state[letter].isDefault;
  state[letter].isDefault = isDefault;

  if (isDefault) {
    const defaultWord = DEFAULT_CARDS[letter] || letter.toLowerCase();
    state[letter].word = defaultWord;
    document.getElementById(`input-${letter}`).value = defaultWord;
    document.getElementById(`input-${letter}`).disabled = true;
    updateCard(letter, "valid", `&#9989; Using default: ${defaultWord}`);
    state[letter].status = "valid";
    state[letter].feedback = `Using default: ${defaultWord}`;
    // Remove any custom photo
    removePhoto(letter);
  } else {
    state[letter].word = "";
    document.getElementById(`input-${letter}`).value = "";
    document.getElementById(`input-${letter}`).disabled = false;
    updateCard(letter, "empty", "");
    state[letter].status = "empty";
    state[letter].feedback = "";
  }

  updateCardDefault(letter, isDefault);
  updateSubmitButton();
}

function handleDefaultAllToggle(e) {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  if (e.target.checked) {
    defaultAllAppliedTo = new Set();
    for (const l of letters) {
      const s = state[l];
      const hasCustomInput = !s.isDefault && (s.word || s.photoUrl || s.photo || s.storagePath);
      if (!s.isDefault && !hasCustomInput) {
        toggleDefault(l);
        defaultAllAppliedTo.add(l);
      }
    }
  } else {
    for (const l of defaultAllAppliedTo) {
      if (state[l].isDefault) toggleDefault(l);
    }
    defaultAllAppliedTo.clear();
  }
}

function updateCardDefault(letter, isDefault) {
  const card = document.getElementById(`card-${letter}`);
  const defaultBtn = document.getElementById(`default-btn-${letter}`);
  const photoArea = document.getElementById(`photo-area-${letter}`);

  if (isDefault) {
    card.classList.add("is-default");
    defaultBtn.classList.add("active");
    defaultBtn.querySelector(".default-btn-label").textContent = "Cancel Default";
    photoArea.style.opacity = "0.4";
    photoArea.style.pointerEvents = "none";
  } else {
    card.classList.remove("is-default");
    defaultBtn.classList.remove("active");
    defaultBtn.querySelector(".default-btn-label").textContent = "Use Default";
    photoArea.style.opacity = "1";
    photoArea.style.pointerEvents = "auto";
  }
}

// ---- Text Input Handlers ----

function updateWordField(letter) {
  const input = document.getElementById(`input-${letter}`);
  const hasWord = input.value.length > 0;
  document.getElementById(`word-field-${letter}`).classList.toggle("has-word", hasWord);
  document.getElementById(`clear-word-${letter}`).hidden = !hasWord;
}

function clearLetterWord(letter) {
  clearTimeout(debounceTimers[letter]);
  const input = document.getElementById(`input-${letter}`);
  state[letter].word = "";
  state[letter].status = "empty";
  state[letter].feedback = "";
  state[letter].isDefault = false;
  input.value = "";
  input.disabled = false;
  updateCardDefault(letter, false);
  updateCard(letter, "empty", "");
  defaultAllAppliedTo.delete(letter);
  document.getElementById("defaultAllCheckbox").checked = false;
  updateSubmitButton();
  input.focus();
}

function handleInput(e) {
  if (!e.target.classList.contains("letter-input")) return;
  const letter = e.target.dataset.letter;
  const word = e.target.value.trim();
  state[letter].word = word;
  state[letter].isDefault = false;
  updateCardDefault(letter, false);

  if (debounceTimers[letter]) clearTimeout(debounceTimers[letter]);

  if (!word) {
    state[letter].status = "empty";
    state[letter].feedback = "";
    updateCard(letter, "empty", "");
    updateSubmitButton();
    scheduleSave();
    return;
  }

  // Word changed but not yet checked — mark pending so it can't slip through
  // submission on a stale "valid" status from a previous word.
  state[letter].status = "pending";
  updateCard(letter, "empty", "");
  updateSubmitButton();
  scheduleSave();

  debounceTimers[letter] = setTimeout(() => {
    validateSingle(letter, word);
  }, 800);
}

function handleBlur(e) {
  if (!e.target.classList.contains("letter-input")) return;
  const letter = e.target.dataset.letter;
  const word = e.target.value.trim();

  if (debounceTimers[letter]) clearTimeout(debounceTimers[letter]);

  if (word && state[letter].status !== "valid") {
    validateSingle(letter, word);
  }
}

// ---- Photo Handlers ----

function handleFileSelect(e) {
  if (!e.target.classList.contains("photo-file-input")) return;
  const letter = e.target.dataset.letter;
  const file = e.target.files[0];
  if (file) processPhoto(letter, file);
}

function handleDragOver(e) {
  e.preventDefault();
  e.stopPropagation();
  e.currentTarget.classList.add("drag-over");
}

function handleDragLeave(e) {
  e.preventDefault();
  e.stopPropagation();
  e.currentTarget.classList.remove("drag-over");
}

function handleDrop(e) {
  e.preventDefault();
  e.stopPropagation();
  e.currentTarget.classList.remove("drag-over");
  const letter = e.currentTarget.dataset.letter;
  const file = e.dataTransfer.files[0];
  if (file && file.type.startsWith("image/")) {
    processPhoto(letter, file);
  }
}

function confirmPhotoPermission() {
  if (document.getElementById("photoPermission").checked) return true;
  showToast("Please confirm the photo privacy checkbox before uploading or submitting.");
  document.getElementById("photoPermission").focus();
  return false;
}

function processPhoto(letter, file) {
  if(window.LifeLettersPhotoSaves?.busy(letter)){showToast('Please wait for this photo to finish saving.');return;}
  if(privateAccessBlocked){setPhotoStatus(letter,'error','Open your private personalization form link to add photos.');return;}
  if (!confirmPhotoPermission()) return;
  if (file.size > 10 * 1024 * 1024) {
    window.LifeLettersPhotoSaves.fail(letter);
    setPhotoStatus(letter, "error", "File too large (max 10 MB)");
    return;
  }

  const previewUrl=URL.createObjectURL(file);
  showPhotoPreview(letter,previewUrl);
  window.LifeLettersPhotoSaves.run(letter,()=>uploadPhoto(letter,file)).finally(()=>URL.revokeObjectURL(previewUrl));
}

function showPhotoPreview(letter, dataUrl) {
  document.getElementById(`placeholder-${letter}`).style.display = "none";
  const previewWrap = document.getElementById(`preview-wrap-${letter}`);
  document.getElementById(`preview-${letter}`).src = dataUrl;
  previewWrap.style.display = "flex";
}

function removePhoto(letter) {
  if(window.LifeLettersPhotoSaves?.busy(letter)){showToast('Please wait for this photo to finish saving.');return;}
  window.LifeLettersPhotoSaves?.clear(letter);
  document.getElementById(`placeholder-${letter}`).style.display = "flex";
  document.getElementById(`preview-wrap-${letter}`).style.display = "none";
  document.getElementById(`file-${letter}`).value = "";
  state[letter].photo = null;
  state[letter].photoUrl = null;
  state[letter].storagePath = null;
  state[letter].photoWarning = '';
  setPhotoStatus(letter, "", "");
  updateSubmitButton();
}

async function uploadPhoto(letter, file) {
  if (privateAccessBlocked) { setPhotoStatus(letter, "error", "Open your private personalization form link to add photos."); return; }
  if (!confirmPhotoPermission()) return;
  setPhotoStatus(letter, "uploading", "Uploading...");

  const formData = new FormData();
  formData.append("photo", file);

  try {
    if (surveySession?.active) {
      if (saveTimer) clearTimeout(saveTimer);
      saveProgress();
      await surveySession.flush();
    }
    const endpoint = surveySession?.active ? `${surveySession.path}/photos/${letter}` : `/api/upload/${letter}?order=${encodeURIComponent(orderNumber || "unassigned")}`;
    const res = await fetch(endpoint, {
      method: "POST",
      body: formData,
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "Upload failed");
    }

    const result = await res.json();
    if(!result.storagePath || !result.url)throw Error('This photo could not be stored. Please keep this tab open and try again.');
    state[letter].photo = true;
    state[letter].photoUrl = result.url;
    state[letter].storagePath = result.storagePath;
    state[letter].photoWarning=result.warning||'';
    showPhotoPreview(letter,result.url);

    const sizeMB = (result.size / (1024 * 1024)).toFixed(1);
    setPhotoStatus(letter,'uploading','Saving photo…');
    try{
      await saveProgress();
      setPhotoStatus(letter,result.warning?'warning':'success',result.warning||`Saved online (${sizeMB} MB)`);
    }catch{setPhotoStatus(letter,'error','Photo uploaded. Save again before leaving this page.');}
    return true;
  } catch (err) {
    console.error("Upload error:", err);
    // A local thumbnail is not evidence that the file was uploaded.
    if(state[letter].photoUrl)showPhotoPreview(letter,state[letter].photoUrl);
    else {document.getElementById(`placeholder-${letter}`).style.display='flex';document.getElementById(`preview-wrap-${letter}`).style.display='none';}
    setPhotoStatus(letter, "error", err.message || "Upload failed");
    return false;
  }finally{
    updateSubmitButton();
  }
}

function setPhotoStatus(letter, type, message) {
  const el = document.getElementById(`photo-status-${letter}`);
  el.className = `photo-status ${type}`;
  el.textContent = message;
}

// ---- Validation ----

async function validateSingle(letter, word) {
  if (!word) return;

  updateCard(letter, "validating", '<span class="spinner"></span> Checking...');

  try {
    const res = await fetch("/api/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ letter, word }),
    });

    if (!res.ok) throw new Error("Validation failed");

    const result = await res.json();
    if (state[letter].isDefault || state[letter].word !== word) return;

    if (result.valid) {
      const msg = `${result.emoji || "\u2705"} ${escapeSurveyText(result.message)}`;
      updateCard(letter, "valid", msg);
      state[letter].status = "valid";
      state[letter].feedback = result.message;
    } else {
      let msg = `${result.emoji || "\u274C"} ${escapeSurveyText(result.message)}`;
      if (result.suggestion) {
        msg += ` Try: ${escapeSurveyText(result.suggestion.replace(/^try\b[:\s]*/i, ""))}`;
      }
      updateCard(letter, "invalid", msg);
      state[letter].status = "invalid";
      state[letter].feedback = result.message;
    }
  } catch (err) {
    if (state[letter].isDefault || state[letter].word !== word) return;
    console.error("Validation error:", err);
    updateCard(letter, "invalid", "\u26A0\uFE0F Could not validate. Please try again.");
    state[letter].status = "error";
  }

  updateSubmitButton();
}

function updateCard(letter, status, feedbackHtml) {
  const card = document.getElementById(`card-${letter}`);
  const feedback = document.getElementById(`feedback-${letter}`);

  card.classList.remove("valid", "invalid", "validating");

  if (status === "valid") {
    if(state[letter].isDefault || state[letter].storagePath)card.classList.add("valid");
    feedback.className = "letter-feedback success";
  } else if (status === "invalid" || status === "error") {
    card.classList.add("invalid");
    feedback.className = "letter-feedback error";
  } else if (status === "validating") {
    card.classList.add("validating");
    feedback.className = "letter-feedback loading";
  } else {
    feedback.className = "letter-feedback";
  }

  feedback.innerHTML = feedbackHtml;
}

// ---- Validate All ----

async function validateAll() {
  const btn = document.getElementById("validateAllBtn");
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Validating...';

  const entries = [];
  for (const letter of Object.keys(state)) {
    if (state[letter].isDefault) continue; // skip defaults
    const word = state[letter].word || document.getElementById(`input-${letter}`).value.trim();
    state[letter].word = word;
    if (word) {
      entries.push({ letter, word });
      updateCard(letter, "validating", '<span class="spinner"></span> Checking...');
    }
  }

  if (entries.length === 0) {
    btn.disabled = false;
    btn.innerHTML = '<span class="btn-icon">\u26A1</span> Validate All Words';
    return;
  }

  try {
    const res = await fetch("/api/validate-batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries }),
    });

    if (!res.ok) throw new Error("Batch validation failed");

    const { results } = await res.json();

    for (const { letter, word } of entries) {
      if (state[letter].isDefault || state[letter].word !== word) continue;
      const result = results[letter];
      if (!result) {
        updateCard(letter, "invalid", "\u26A0\uFE0F No result returned. Try validating individually.");
        state[letter].status = "error";
        continue;
      }

      if (result.valid) {
        updateCard(letter, "valid", `${result.emoji || "\u2705"} ${escapeSurveyText(result.message)}`);
        state[letter].status = "valid";
        state[letter].feedback = result.message;
      } else {
        let msg = `${result.emoji || "\u274C"} ${escapeSurveyText(result.message)}`;
        if (result.suggestion) msg += ` Try: ${escapeSurveyText(result.suggestion.replace(/^try\b[:\s]*/i, ""))}`;
        updateCard(letter, "invalid", msg);
        state[letter].status = "invalid";
        state[letter].feedback = result.message;
      }
    }
  } catch (err) {
    console.error("Batch validation error:", err);
    for (const { letter } of entries) {
      if (state[letter].status === "validating" || !state[letter].status) {
        updateCard(letter, "invalid", "\u26A0\uFE0F Validation failed. Try again.");
        state[letter].status = "error";
      }
    }
  }

  btn.disabled = false;
  btn.innerHTML = '<span class="btn-icon">\u26A1</span> Validate All Words';
  updateSubmitButton();
}

// ---- Submit ----

function getCompletionStatus() {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  const empty = [];
  const invalid = [];
  const validating = [];
  const pending = [];

  for (const l of letters) {
    const s = state[l];
    if (!s) continue;
    if (s.isDefault) continue;
    if (!s.word) {
      empty.push(l);
    } else if (s.status === "invalid" || s.status === "error") {
      invalid.push(l);
    } else if (s.status === "validating") {
      validating.push(l);
    } else if (s.status !== "valid") {
      pending.push(l);
    }
  }

  const name = document.getElementById("customerName").value.trim();
  const email = document.getElementById("customerEmail").value.trim();

  return { empty, invalid, validating, pending, name, email };
}

function abbreviate(list, max = 8) {
  if (list.length <= max) return list.join(", ");
  return `${list.slice(0, max).join(", ")} +${list.length - max} more`;
}

function updateSubmitButton() {
  for (const letter of Object.keys(state)) { updateWordField(letter); refreshLetterCompletion(letter); }
  const { empty, invalid, validating, pending, name, email } =
    getCompletionStatus();

  // Submission is blocked while any letter still has an unresolved error, is
  // mid-check, or has no word/default — and until name + email are filled in.
  // Pending (typed-but-unverified) words are allowed through the button; they
  // get auto-validated on submit, so an error there still stops the order.
  const blocked =
    privateAccessBlocked ||
    window.LifeLettersPhotoSaves?.busy() ||
    (surveySession?.active && Object.values(state).some(s => !s.isDefault && !s.storagePath)) ||
    invalid.length > 0 ||
    validating.length > 0 ||
    empty.length > 0 ||
    !name ||
    !email ||
    !document.getElementById("childName").value.trim() ||
    !selectedCardColor() ||
    !window.LifeLettersChildPhoto.ready() ||
    !document.getElementById("photoPermission").checked;

  document.getElementById("submitBtn").disabled = blocked;
  const previewSubmit = document.getElementById("previewSubmit");
  if (previewSubmit) previewSubmit.disabled = blocked;

  const hint = document.getElementById("submitHint");
  if (!hint) return;

  if (privateAccessBlocked) {
    hint.textContent = surveySession?.info?.status === "submitted" ? "These cards have been submitted." : "Open your private email link to submit your cards.";
  } else if (surveySession?.active && Object.values(state).some(s => !s.isDefault && s.word && !s.storagePath)) {
    hint.textContent = "Add a matching photo for each custom word, or choose Use Default.";
  } else if (invalid.length > 0) {
    hint.className = "submit-hint error";
    hint.textContent = `⚠️ Fix ${invalid.length} letter${invalid.length > 1 ? "s" : ""} with an error before submitting: ${abbreviate(invalid)}`;
  } else if (validating.length > 0) {
    hint.className = "submit-hint loading";
    hint.textContent = `Checking ${abbreviate(validating)}…`;
  } else if (empty.length > 0) {
    hint.className = "submit-hint";
    hint.textContent = `${empty.length} letter${empty.length > 1 ? "s" : ""} still need a word or "Use Default": ${abbreviate(empty)}`;
  } else if (!name || !email) {
    hint.className = "submit-hint";
    hint.textContent = "Add your name and email above to submit.";
  } else if (!document.getElementById("childName").value.trim() || !selectedCardColor()) {
    hint.className = "submit-hint";
    hint.textContent = "Add your child’s name and choose a card color above to submit.";
  } else if (!document.getElementById("photoPermission").checked) {
    hint.className = "submit-hint";
    hint.textContent = "Confirm the photo privacy checkbox above to submit.";
  } else if (!window.LifeLettersChildPhoto.ready()) {
    hint.className = "submit-hint";
    hint.textContent = "Upload your child's photo for the title card above, and wait for it to finish saving.";
  } else if (pending.length > 0) {
    hint.className = "submit-hint";
    hint.textContent = `Ready — we'll double-check ${pending.length} unverified word${pending.length > 1 ? "s" : ""} when you submit.`;
  } else {
    hint.className = "submit-hint ok";
    hint.textContent = "All set! ✅";
  }

  // Persist progress on every meaningful state change.
  scheduleSave();
}

async function submitOrder() {
  if(submitInFlight)return;
  submitInFlight=true;
  try { await submitOrderOnce(); } finally { submitInFlight=false; }
}

async function submitOrderOnce() {
  if(window.LifeLettersPhotoSaves?.busy()){showToast('Please wait for your photos to finish saving.');return;}
  if (privateAccessBlocked || !confirmPhotoPermission()) return;
  if(!window.LifeLettersChildPhoto.ready()){showToast("Please upload your child's title-card photo first.");document.getElementById("chooseChildPhoto").focus();return;}
  const customerName = document.getElementById("customerName").value.trim();
  const customerEmail = document.getElementById("customerEmail").value.trim();
  const letterStyle = "lower";
  const childName = document.getElementById("childName").value;
  const cardColor = selectedCardColor();
  if (!childName.trim() || !cardColor) {
    alert("Please enter your child’s name and choose a card color.");
    document.getElementById(!childName.trim() ? "childName" : "cardColorOptions").scrollIntoView({ behavior: "smooth", block: "center" });
    if (!childName.trim()) document.getElementById("childName").focus();
    return;
  }

  // Validation
  if (!customerEmail) {
    alert("Please enter your email address.");
    document.getElementById("customerEmail").focus();
    return;
  }
  if (!customerName) {
    alert("Please enter your name.");
    document.getElementById("customerName").focus();
    return;
  }

  // Safety net: validate any words that were typed but never checked, so an
  // unverified-but-wrong word can't slip through. Errors here block the order.
  const ok = await validatePendingBeforeSubmit();
  if (!ok) return;

  // Check all letters are accounted for (either custom word or default)
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  const incompleteLetters = letters.filter((l) => {
    const s = state[l];
    return !s.isDefault && (!s.word || s.status === "invalid" || s.status === "error");
  });

  if (incompleteLetters.length > 0) {
    const emptyLetters = letters.filter((l) => !state[l].isDefault && !state[l].word);
    const invalidLetters = letters.filter(
      (l) => !state[l].isDefault && state[l].word && (state[l].status === "invalid" || state[l].status === "error")
    );

    let msg = "Please complete all letters before submitting:\n";
    if (emptyLetters.length > 0) {
      msg += `\nMissing words: ${emptyLetters.join(", ")}`;
    }
    if (invalidLetters.length > 0) {
      msg += `\nInvalid words: ${invalidLetters.join(", ")}`;
    }
    msg += "\n\nTip: Click 'Use Default' for any letters you don't have a custom word for.";
    alert(msg);
    return;
  }

  if(!await confirmCardSubmission())return;

  // Build entries
  const entries = letters.map((letter) => ({
    letter,
    word: state[letter].word || DEFAULT_CARDS[letter],
    isDefault: state[letter].isDefault,
    photoUrl: state[letter].photoUrl || null,
    photoStoragePath: state[letter].storagePath || null,
    validationStatus: state[letter].isDefault
      ? "skipped"
      : state[letter].status === "valid"
        ? "valid"
        : "pending",
  }));

  const submitBtn = document.getElementById("submitBtn");
  submitBtn.disabled = true;
  submitBtn.innerHTML = '<span class="spinner"></span> Submitting...';

  try {
    if (surveySession?.active) {
      if (saveTimer) clearTimeout(saveTimer);
      saveProgress();
      await surveySession.flush();
      await surveySession.submit();
    } else {
    const res = await fetch("/api/submit-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderNumber,
        customerEmail,
        customerName,
        letterStyle,
        childName,
        cardColor,
        entries,
      }),
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "Submission failed");
    }

    await res.json();
    }

    // Order is in — clear the locally saved draft.
    clearProgress();

    // Show confirmation
    document.getElementById("confirmationSection").style.display = "block";

    // Hide the form sections
    document.querySelector(".photo-privacy-card").style.display = "none";
    document.querySelector(".order-card").style.display = "none";
    document.querySelector(".photo-help-card").style.display = "none";
    document.querySelector(".letters-section").style.display = "none";
    document.querySelector(".actions").style.display = "none";
    document.querySelector(".helper-card").style.display = "none";

    // Scroll to confirmation
    document.getElementById("confirmationSection").scrollIntoView({ behavior: "smooth" });
  } catch (err) {
    console.error("Submit error:", err);
    alert(`Submission failed: ${err.message}\n\nPlease try again.`);
    submitBtn.disabled = false;
    submitBtn.innerHTML = SUBMIT_LABEL;
  }
}

// ---- Validate pending words right before submit ----

async function validatePendingBeforeSubmit() {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  const pending = letters.filter((l) => {
    const s = state[l];
    return !s.isDefault && s.word && s.status !== "valid";
  });

  if (pending.length === 0) return true;

  const submitBtn = document.getElementById("submitBtn");
  const original = submitBtn.innerHTML;
  submitBtn.disabled = true;
  submitBtn.innerHTML = '<span class="spinner"></span> Checking words...';

  const entries = pending.map((letter) => {
    updateCard(letter, "validating", '<span class="spinner"></span> Checking...');
    state[letter].status = "validating";
    return { letter, word: state[letter].word };
  });

  try {
    const res = await fetch("/api/validate-batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries }),
    });
    if (!res.ok) throw new Error("Validation failed");
    const { results } = await res.json();

    for (const { letter, word } of entries) {
      if (state[letter].isDefault || state[letter].word !== word) continue;
      const result = results[letter];
      if (!result) {
        updateCard(letter, "invalid", "⚠️ Could not check this word. Please review it.");
        state[letter].status = "error";
        continue;
      }
      if (result.valid) {
        updateCard(letter, "valid", `${result.emoji || "✅"} ${result.message}`);
        state[letter].status = "valid";
        state[letter].feedback = result.message;
      } else {
        let msg = `${result.emoji || "❌"} ${result.message}`;
        if (result.suggestion) msg += ` Try: ${result.suggestion.replace(/^try\b[:\s]*/i, "")}`;
        updateCard(letter, "invalid", msg);
        state[letter].status = "invalid";
        state[letter].feedback = result.message;
      }
    }
  } catch (err) {
    console.error("Pre-submit validation error:", err);
    // Don't hard-block on a network hiccup — mark unchecked words so the
    // completeness check below can decide, and let the user retry.
    for (const { letter } of entries) {
      if (state[letter].status === "validating") state[letter].status = "error";
    }
  }

  submitBtn.innerHTML = original;
  updateSubmitButton();

  const stillBad = pending.filter(
    (l) => state[l].status === "invalid" || state[l].status === "error"
  );
  if (stillBad.length > 0) {
    const firstCard = document.getElementById(`card-${stillBad[0]}`);
    if (firstCard) firstCard.scrollIntoView({ behavior: "smooth", block: "center" });
    alert(
      `Some words need attention before we can submit:\n\n${stillBad.join(", ")}\n\nPlease fix them (or click "Use Default") and try again.`
    );
    return false;
  }
  return true;
}

// ============================================
// Save & resume (localStorage, per device)
// ============================================

const STORAGE_KEY = "lifeLetters:progress:v1";
function progressKey() { return surveySession?.active ? `lifeLetters:survey:${surveySession.id}` : STORAGE_KEY; }
let saveTimer = null;
let restoring = false;

function scheduleSave() {
  if (initializingSurvey || restoring || !dataLoaded || surveySession?.info?.status === "submitted") return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveProgress, 500);
}

function saveProgress() {
  try {
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
    const data = {
      savedAt: new Date().toISOString(),
      orderNumber,
      photoPermissionAccepted: document.getElementById("photoPermission").checked,
      photoPermissionVersion: document.getElementById("photoPermission").dataset.permissionVersion,
      childName: document.getElementById("childName").value,
      childPhoto: window.LifeLettersChildPhoto.value(),
      cardColor: selectedCardColor(),
      customerName: document.getElementById("customerName").value,
      customerEmail: document.getElementById("customerEmail").value,
      letterStyle: "lower",
      phonicsVersion,
      letters: {},
      setLabel: document.getElementById("surveySetLabel")?.value || "",
      serverRevision: surveySession?.revision,
    };
    let hasContent = false;
    for (const l of letters) {
      const s = state[l];
      if (!s) continue;
      if (s.word || s.isDefault || s.photoUrl) hasContent = true;
      data.letters[l] = {
        word: s.word || "",
        status: s.status,
        isDefault: !!s.isDefault,
        photoUrl: s.photoUrl || null,
        storagePath: s.storagePath || null,
        photoWarning:s.photoWarning||'',
        feedback: s.feedback || "",
      };
    }
    if (!hasContent && !data.customerName && !data.customerEmail && !data.childName && !data.cardColor) {
      localStorage.removeItem(progressKey());
      if (!surveySession?.active) return;
    }
    try { localStorage.setItem(progressKey(), JSON.stringify(data)); } catch { /* Online saving still works when browser storage is full. */ }
    if (surveySession?.active) {
      const saved=surveySession.save(data);
      saved.catch(()=>{}); // Autosave errors are shown by the session notice.
      return saved;
    }
  } catch (err) {
    console.warn("Could not save progress:", err);
    surveySession?.notice('Could not finish saving. Keep this tab open and try again.',true);
    const failure=Promise.reject(err);failure.catch(()=>{});return failure;
  }
}

function clearProgress() {
  try {
    localStorage.removeItem(progressKey());
  } catch {
    /* ignore */
  }
}

function restoreProgress(cloudData = null) {
  let data = cloudData;
  try {
    const raw = localStorage.getItem(progressKey());
    const local = raw ? JSON.parse(raw) : null;
    if (!cloudData) data = local;
    else if (local && local.serverRevision === surveySession.revision && surveySession.info.status !== "submitted") { data = local; restoredLocalChanges = true; }
  } catch {
    if (!data) return;
  }
  if (!data || !data.letters) return;

  restoring = true;

  document.getElementById("photoPermission").checked = data.photoPermissionAccepted === true && data.photoPermissionVersion === document.getElementById("photoPermission").dataset.permissionVersion;
  document.getElementById("childName").value = data.childName || "";
  window.LifeLettersChildPhoto.restore(data.childPhoto);
  document.querySelectorAll('input[name="cardColor"]').forEach(input => { input.checked = input.value === data.cardColor; });
  updateCardColorSelection();
  if (data.customerName) document.getElementById("customerName").value = data.customerName;
  if (data.customerEmail) document.getElementById("customerEmail").value = data.customerEmail;
  if (data.orderNumber) orderNumber = data.orderNumber;
  if (surveySession?.active) {
    document.getElementById("customerEmail").value = surveySession.info.customerEmail;
    document.getElementById("surveySetLabel").value = data.setLabel || surveySession.info.setLabel;
  }

  for (const [letter, saved] of Object.entries(data.letters)) {
    if (!state[letter]) continue;
    if (saved.isDefault) {
      // Re-apply the default exactly as the user left it.
      toggleDefault(letter);
      continue;
    }
    if (!saved.word && !saved.photoUrl) continue;

    state[letter].word = saved.word || "";
    // Preserve words and photos, but recheck verdicts from older phonics rules.
    const currentRules = data.phonicsVersion === phonicsVersion;
    state[letter].status = currentRules ? saved.status || "pending" : saved.word ? "pending" : "empty";
    state[letter].feedback = currentRules ? saved.feedback || "" : "";
    const input = document.getElementById(`input-${letter}`);
    if (input) input.value = saved.word || "";

    // Re-render the saved validation result on the card.
    if (state[letter].status === "valid") {
      updateCard(letter, "valid", `✅ ${escapeSurveyText(saved.feedback || "Looks good")}`);
    } else if (state[letter].status === "invalid" || state[letter].status === "error") {
      updateCard(letter, "invalid", `❌ ${escapeSurveyText(saved.feedback || "Please review this word")}`);
    } else {
      updateCard(letter, "empty", "");
    }

    // Restore the uploaded photo preview (the file lives in storage already).
    if (saved.photoUrl) {
      state[letter].photo = true;
      state[letter].photoUrl = saved.photoUrl;
      state[letter].storagePath = saved.storagePath || null;
      showPhotoPreview(letter, saved.photoUrl);
      state[letter].photoWarning=saved.photoWarning||'';
      setPhotoStatus(letter,saved.photoWarning?'warning':'success',saved.photoWarning||'Saved photo');
    }
  }

  restoring = false;

  // Show the resume banner.
  const banner = document.getElementById("restoreBanner");
  const text = document.getElementById("restoreText");
  if (banner && text && Object.values(data.letters).some(entry => entry.word || entry.isDefault || entry.photoUrl)) {
    let when = "";
    if (data.savedAt) {
      try {
        when = ` from ${new Date(data.savedAt).toLocaleString()}`;
      } catch {
        /* ignore */
      }
    }
    text.textContent = `Welcome back! We restored your saved progress${when}.`;
    banner.style.display = "flex";
  }

  updateSubmitButton();
}

function startOver() {
  if (surveySession?.active) {
    if (!confirm("Clear the words and photos in this set?")) return;
    for (const letter of Object.keys(state)) { clearLetterWord(letter); removePhoto(letter); }
    window.LifeLettersChildPhoto.reset();
    saveProgress();
    return;
  }
  if (!confirm("Start over and clear your saved progress on this device? This can't be undone.")) {
    return;
  }
  clearProgress();
  window.location.reload();
}

let manualSaveRunning=false;
async function handleManualSave() {
  if(privateAccessBlocked){showToast('Could not open your saved personalization form. Keep this tab open and reopen your private email link before saving.');return;}
  if(manualSaveRunning)return;
  manualSaveRunning=true;
  const button=document.getElementById('saveBtn'),label=button.innerHTML;
  button.disabled=true;button.textContent='Saving photos & answers…';
  if(saveTimer)clearTimeout(saveTimer);
  try{
    const failed=await window.LifeLettersPhotoSaves.settle();
    await saveProgress();
    if(surveySession?.active){
      await surveySession.flush();
      if(failed.length){const message=`Your words and completed photos are saved. Please retry the photo upload for: ${failed.map(l=>l==='TITLE'?"child’s photo":l.toLowerCase()).join(', ')} before leaving.`;surveySession.notice(message,true);showToast(message);}
      else showToast('All photos and answers are saved online. You can safely close this tab and reopen your private email link.');
    }else showToast('Progress saved on this device — come back anytime to finish.');
  }catch(error){showToast(error.message||'Could not finish saving. Keep this tab open and try again.');}
  finally{button.disabled=false;button.innerHTML=label;manualSaveRunning=false;}
}

// ============================================
// Preview modal
// ============================================

function letterDisplayHtml(letter) {
  return `<span class="pv-letter">${displayLetter(letter)}</span>`;
}

function previewImageHtml(letter) {
  const s = state[letter];
  let url = null;
  if (!s.isDefault) {
    // Prefer the uploaded URL; otherwise reuse the in-form preview thumbnail
    // (a data URL) so the preview works even before the upload finishes.
    if (s.photoUrl) {
      url = s.photoUrl;
    } else {
      const wrap = document.getElementById(`preview-wrap-${letter}`);
      const img = document.getElementById(`preview-${letter}`);
      if (wrap && wrap.style.display !== "none" && img && img.src) url = img.src;
    }
  } else if (DEFAULT_IMAGES[letter]) {
    url = DEFAULT_IMAGES[letter];
  }

  if (url) {
    return `<div class="pv-photo"><img src="${escapeSurveyText(url)}" alt="Photo for ${displayLetter(letter)}"></div>`;
  }
  const label = s.isDefault ? "Default photo" : "No photo yet";
  return `<div class="pv-photo pv-photo-empty">${label}</div>`;
}

async function openPreview() {
  document.getElementById("previewOverlay").style.display = "flex";
  document.body.style.overflow = "hidden";
  document.getElementById('previewClose').focus();
  try{
    const entries=[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(letter=>{
      const s=state[letter];
      let photoUrl=s.isDefault?DEFAULT_IMAGES[letter]:s.photoUrl;
      if(!photoUrl&&!s.isDefault){const preview=document.getElementById(`preview-${letter}`),wrap=document.getElementById(`preview-wrap-${letter}`);if(wrap?.style.display!=='none')photoUrl=preview?.getAttribute('src');}
      return {letter,word:s.isDefault?DEFAULT_CARDS[letter]||'':s.word||'',photoUrl,isDefault:s.isDefault,status:s.status};
    });
    await window.LifeLettersCardPreview.render({color:selectedCardColor(),childName:document.getElementById('childName').value,childPhoto:window.LifeLettersChildPhoto.value(),entries});
  }catch(error){document.getElementById('previewGrid').textContent=error.message||'The card preview could not load. Please try again.';}
}

function escapeSurveyText(value) {
  return String(value).replace(/[&<>"']/g, character => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[character]);
}

function closePreview() {
  window.LifeLettersCardPreview?.cancel();
  document.getElementById("previewOverlay").style.display = "none";
  document.body.style.overflow = "";
  document.getElementById('previewBtn').focus();
}

// ============================================
// Toast
// ============================================

let toastTimer = null;
function showToast(message) {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.style.display = "block";
  toast.classList.add("show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => {
      toast.style.display = "none";
    }, 300);
  }, 3200);
}

function refreshLetterCompletion(letter){
 const s=state[letter],result=window.LifeLettersCompletion.evaluate(s,window.LifeLettersPhotoSaves?.busy(letter));
 const card=document.getElementById(`card-${letter}`),label=document.getElementById(`completion-${letter}`);
 card.classList.toggle('valid',result.complete);card.classList.toggle('needs-photo',result.needsPhoto);
 if(label)label.textContent=result.message;
}
