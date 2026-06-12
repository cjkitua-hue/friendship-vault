// Remove the 'let supabase;' line entirely. 
// We will attach it directly to the browser's global window object.

const SUPABASE_URL = 'https://sqwsfvrpddltmnkktqlm.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNxd3NmdnJwZGRsdG1ua2t0cWxtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkyNjk1MzgsImV4cCI6MjA5NDg0NTUzOH0.lycpEoDZlRcmrGF1h4EF3vpFNZiK6ReZ0TgAzQVPmHI';

if (!window.supabaseClient) {
  try {
    // We attach it to window so it is available everywhere, 
    // but only if it doesn't already exist.
    window.supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  } catch (err) {
    console.error("Supabase failed:", err);
  }
}

// Now, instead of using 'supabase' in your code, use 'window.supabaseClient'
// e.g., in your functions: await window.supabaseClient.from('memories')...

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
// ... rest of your code continues below ...
// ---------- IndexedDB helper (Blobs + JSON) ----------
const DB_NAME = "friendship_vault_db";
const DB_VERSION = 1;

function openDB(){
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if(!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if(!db.objectStoreNames.contains("media")) db.createObjectStore("media");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function kvSet(key, value){
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function kvGet(key){
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readonly");
    const req = tx.objectStore("kv").get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// ---------- Media store (Blob only, so memory modal keeps working) ----------
async function mediaPut(blob){
  const id = crypto.randomUUID();
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction("media", "readwrite");
    tx.objectStore("media").put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return id;
}
// ---------- Media Import / Export Helpers ----------
async function mediaPutWithId(blob, id){
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("media", "readwrite");
    tx.objectStore("media").put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
function dataURItoBlob(dataURI) {
  const byteString = atob(dataURI.split(',')[1]);
  const mimeString = dataURI.split(',')[0].split(':')[1].split(';')[0];
  const ab = new ArrayBuffer(byteString.length);
  const ia = new Uint8Array(ab);
  for (let i = 0; i < byteString.length; i++) {
    ia[i] = byteString.charCodeAt(i);
  }
  return new Blob([ab], { type: mimeString });
}
// ---------- Missing Database Helpers (Restored & Cleaned) ----------
async function mediaGet(id){
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("media", "readonly");
    const req = tx.objectStore("media").get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function mediaGetAllKeys(){
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("media", "readonly");
    const store = tx.objectStore("media");
    const req = store.getAllKeys();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(tx.error);
  });
}
// ---------- Media metadata (consistent key usage) ----------
const MEDIA_META_PREFIX = "fv_media_meta_v1:";
function mediaMetaKey(id){ return MEDIA_META_PREFIX + id; }

function kindFromMime(mime){
  if(!mime) return "file";
  const m = mime.toLowerCase();
  if(m.startsWith("image/")) return "image";
  if(m.startsWith("video/")) return "video";
  if(m.startsWith("audio/")) return "audio";
  return "file";
}

async function mediaMetaSet(id, meta){
  await kvSet(mediaMetaKey(id), meta);
}

async function mediaMetaGet(id){
  return await kvGet(mediaMetaKey(id));
}

// ---------- Memories storage ----------
const STORAGE_KEY_MEMS = "fv_memories_v1";
async function getAllMemories(){
  // 1. Guard against uninitialized Supabase using the global client object
  if (!window.supabaseClient) {
    console.warn("Supabase is offline: Falling back to local data.");
    return Array.isArray(MEMORIES) ? [...MEMORIES] : [];
  }
  try {
    // 2. Fetch using window.supabaseClient instead of the old variable
    const { data, error } = await window.supabaseClient
      .from('memories')
      .select('*')
      .order('date', { ascending: false });
      
    // 3. If Supabase returns a table error, log it and return local data safely
    if (error || !data || !Array.isArray(data)) {
      console.error("Supabase data fetch failed or table layout missing:", error);
      return Array.isArray(MEMORIES) ? [...MEMORIES] : [];
    }
    // 4. Process the rows safely with individual try/catches inside the loop
    const cloudMemories = [];
    for (const m of data) {
      try {
        let parsedTags = [];
        let parsedMedia = [];

        // Safely parse tags if they exist and are strings
        if (m.tags) {
          parsedTags = typeof m.tags === 'string' ? JSON.parse(m.tags) : m.tags;
        }
        // Safely parse media if they exist and are strings
        if (m.media) {
          parsedMedia = typeof m.media === 'string' ? JSON.parse(m.media) : m.media;
        }
        cloudMemories.push({
          ...m,
          tags: Array.isArray(parsedTags) ? parsedTags : [],
          media: Array.isArray(parsedMedia) ? parsedMedia : []
        });
      } catch (rowError) {
        console.warn("Skipping a malformed memory row from cloud:", rowError, m);
      }
    }
    // 5. Combine cloud memories and local fallback data safely
    const fallback = Array.isArray(MEMORIES) ? MEMORIES : [];
    return [...cloudMemories, ...fallback];
  } catch (err) {
    console.error("Unexpected critical error in getAllMemories:", err);
    return Array.isArray(MEMORIES) ? [...MEMORIES] : [];
  }
}
// ---------- Backup Save Helper ----------
async function saveMemories(memoriesArray) {
  // Save the imported memories to your local browser database
  await kvSet(STORAGE_KEY_MEMS, memoriesArray);
  
  // Attempt to sync the imported memories to the cloud
  if (window.supabaseClient) {
    console.log("Syncing imported memories to Supabase...");
    for (const mem of memoriesArray) {
      // Using upsert prevents duplicates if the memory already exists
      await window.supabaseClient.from('memories').upsert([mem]);
    }
  }
}
// ---------- UI helpers ----------
function initThemeToggle() {
  const btn = document.getElementById('themeToggle');
  if (!btn) return;

  // Check if they previously saved a preference
  const savedTheme = localStorage.getItem('fv_theme');
  if (savedTheme === 'dark') {
    document.body.classList.add('dark-theme');
    btn.textContent = '☀️ Light Mode';
  }

  // Listen for the click
  btn.addEventListener('click', () => {
    document.body.classList.toggle('dark-theme');
    const isDark = document.body.classList.contains('dark-theme');

    if (isDark) {
      localStorage.setItem('fv_theme', 'dark');
      btn.textContent = '☀️ Light Mode';
    } else {
      localStorage.setItem('fv_theme', 'light');
      btn.textContent = '🌙 Dark Mode';
    }
  });
}
function setActiveSection(id){
  $$(".section").forEach(s => s.classList.remove("active"));
  $$(".nav-btn").forEach(b => b.classList.remove("active"));
  $("#" + id)?.classList.add("active");
  $(`.nav-btn[data-section="${id}"]`)?.classList.add("active");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function escapeHtml(str){
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function uniqueTags(memories){
  const set = new Set();
  for(const m of memories){
    (m.tags || []).forEach(t => set.add(t));
  }
  return Array.from(set).sort((a,b) => a.localeCompare(b));
}

async function renderTagOptions(){
  const sel = $("#tagSelect");
  if(!sel) return;

  // reset, keep "All tags"
  sel.innerHTML = `<option value="">All tags</option>`;

  const all = await getAllMemories();
  const tags = uniqueTags(all);

  for(const t of tags){
    const opt = document.createElement("option");
    opt.value = t;
    opt.textContent = t;
    sel.appendChild(opt);
  }
}

function sortMemories(memories, dir){
  return [...memories].sort((a,b) => {
    const da = new Date(a.date);
    const db = new Date(b.date);
    return dir === "asc" ? da - db : db - da;
  });
}

// ---------- Memories rendering ----------
async function filterMemories(){
  const q = ($("#searchInput")?.value || "").trim().toLowerCase();
  const tag = $("#tagSelect")?.value || "";
  const dir = $("#sortSelect")?.value || "desc";

  let list = await getAllMemories();
  // ADD THESE LINES to hide future memories
  const today = new Date().toISOString().slice(0, 10);
  list = list.filter(m => {
    // If there is no unlock date, or the unlock date is today or earlier, show it!
    if (!m.unlockDate) return true;
    return m.unlockDate <= today;
  });

  if(tag){
    list = list.filter(m => (m.tags || []).includes(tag));
  }
  if(q){
    list = list.filter(m => {
      const blob = `${m.title} ${m.story} ${(m.tags||[]).join(" ")}`.toLowerCase();
      return blob.includes(q);
    });
  }

  list = sortMemories(list, dir);
  renderMemories(list);
}

function renderMemories(memories){
  const wrap = $("#memoriesList");
  if(!wrap) return;

  wrap.innerHTML = "";

  if(memories.length === 0){
    wrap.innerHTML = `<div class="card"><div class="muted">No matches. Try a different search/tag.</div></div>`;
    return;
  }

  for(const m of memories){
    const el = document.createElement("article");
    el.className = "card mem-card";
    el.innerHTML = `
      <div class="top">
        <div>
          <h3 class="mem-title">${escapeHtml(m.title)}</h3>
          <div class="muted small">${escapeHtml(m.story)}</div>
        </div>
        <div class="mem-date">${escapeHtml(m.date)}</div>
      </div>
      <div class="tags">
        ${(m.tags||[]).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join("")}
      </div>
    `;
    el.style.cursor = "pointer";
    el.addEventListener("click", () => openMemoryModal(m));
    wrap.appendChild(el);
  }
}

// ---------- Modal (supports image + video) ----------
function openModal({ kind, src, caption }){
  const img = $("#modalImg");
  const vid = $("#modalVideo");
  const cap = $("#modalCaption");

  if(img){ img.style.display = "none"; img.src = ""; }
  if(vid){ vid.style.display = "none"; vid.pause?.(); vid.src = ""; }
  if(cap) cap.textContent = caption || "";

  if(kind === "video"){
    if(vid){
      vid.src = src;
      vid.style.display = "block";
    }
  } else {
    if(img){
      img.src = src;
      img.alt = caption || "Media";
      img.style.display = "block";
    }
  }

  $("#modal").classList.add("show");
  $("#modal").setAttribute("aria-hidden", "false");
}

function closeModal(){
  $("#modal").classList.remove("show");
  $("#modal").setAttribute("aria-hidden", "true");

  const img = $("#modalImg");
  const vid = $("#modalVideo");

  if(img){ img.src = ""; img.style.display = "none"; }
  if(vid){ vid.pause?.(); vid.src = ""; vid.style.display = "none"; }

  $("#modalCaption").textContent = "";
}

// ---------- Memory modal (media buttons) ----------
async function openMemoryModal(m){
  // Start with no image shown until user picks media
  const modalImg = $("#modalImg");
  if(modalImg){
    modalImg.src = "";
    modalImg.style.display = "none";
  }
  const modalVid = $("#modalVideo");
  if(modalVid){
    modalVid.pause?.();
    modalVid.src = "";
    modalVid.style.display = "none";
  }

  const tagsHtml = (m.tags || []).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join("");

  const mediaButtons = (m.media || []).map((x, i) => {
    const label =
      x.type?.startsWith("image/") ? `Photo ${i+1}` :
      x.type?.startsWith("video/") ? `Video ${i+1}` :
      x.type?.startsWith("audio/") ? `Audio ${i+1}` :
      `Media ${i+1}`;

    return `<button class="media-btn" data-media-id="${escapeHtml(x.id)}" data-media-type="${escapeHtml(x.type)}">
      ${label}
    </button>`;
  }).join("");

  $("#modalCaption").innerHTML = `
    <div class="mem-modal-title">${escapeHtml(m.title)}</div>
    <div class="mem-modal-date">${escapeHtml(m.date)}</div>
    <div class="mem-modal-story">${escapeHtml(m.story)}</div>
    <div class="mem-modal-tags">${tagsHtml}</div>
    ${mediaButtons ? `<div class="mem-modal-media">${mediaButtons}</div>` : `<div class="muted small" style="margin-top:12px;">No media attached.</div>`}
    <div id="memMediaSlot" style="margin-top:14px;"></div>
  `;

  $("#modal").classList.add("show");
  $("#modal").setAttribute("aria-hidden", "false");

  $$("#modalCaption [data-media-id]").forEach(btn => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();

      const id = btn.getAttribute("data-media-id");
      const type = btn.getAttribute("data-media-type") || "";
      const blob = await mediaGet(id);
      if(!blob) return;

      const url = URL.createObjectURL(blob);
      const slot = $("#memMediaSlot");

      // Clear previous
      if(slot) slot.innerHTML = "";
      if(modalImg){ modalImg.style.display = "none"; modalImg.src = ""; }
      if(modalVid){ modalVid.pause?.(); modalVid.style.display = "none"; modalVid.src = ""; }

      if(type.startsWith("image/")){
        if(modalImg){
          modalImg.src = url;
          modalImg.style.display = "block";
        }
      } else if(type.startsWith("video/")){
        // Prefer modalVideo if present
        if(modalVid){
          modalVid.src = url;
          modalVid.style.display = "block";
        } else if(slot){
          slot.innerHTML = `<video src="${url}" controls style="width:100%; border-radius:14px; max-height:60vh;"></video>`;
        }
      } else if(type.startsWith("audio/")){
        if(slot){
          slot.innerHTML = `<audio src="${url}" controls style="width:100%;"></audio>`;
        }
      } else {
        if(slot){
          slot.innerHTML = `<a href="${url}" target="_blank" rel="noopener">Open file</a>`;
        }
      }
    });
  });
}

// ---------- Quotes ----------
function initQuotes(){
  if(!Array.isArray(QUOTES) || !QUOTES.length) return;
  const q = QUOTES[Math.floor(Math.random() * QUOTES.length)];
  $("#quoteText").textContent = q;
}

// ---------- Gallery (IndexedDB-backed) ----------
function initGalleryUI(){
  const addBtn = $("#galleryAddBtn");
  const fileInput = $("#galleryFileInput");
  const status = $("#galleryStatus");

  if(!addBtn || !fileInput) return;

  function setStatus(msg){
    if(!status) return;
    status.textContent = msg;
    setTimeout(()=> status.textContent = "", 1800);
  }

  addBtn.addEventListener("click", () => fileInput.click());

  fileInput.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if(files.length === 0) return;

    let added = 0;

    for(const f of files){
      const kind = kindFromMime(f.type);
      if(kind !== "image" && kind !== "video") continue;

      const id = await mediaPut(f);

      await mediaMetaSet(id, {
        id,
        kind,
        mime: f.type,
        title: f.name,
        createdAt: Date.now(),
        tags: [],
        source: "standalone"
      });

      added++;
    }

    fileInput.value = "";
    setStatus(added ? `Added ${added} file(s).` : "No valid image/video selected.");
    renderGallery();
  });

  $("#gallerySearchInput")?.addEventListener("input", () => renderGallery());
  $("#galleryFilterSelect")?.addEventListener("change", () => renderGallery());
}

async function renderGallery(){
  const grid = $("#galleryGrid");
  if(!grid) return;
  grid.innerHTML = "";

  const q = ($("#gallerySearchInput")?.value || "").trim().toLowerCase();
  const filter = ($("#galleryFilterSelect")?.value || "all");

  const keys = await mediaGetAllKeys();

  const items = [];
  for(const id of keys){
    const meta = await mediaMetaGet(id);
    if(!meta) continue;

    const kind = meta.kind || kindFromMime(meta.mime || "");
    if(kind !== "image" && kind !== "video") continue;

    if(filter === "fromMemories" && meta.source !== "memory") continue;
    if(filter === "standalone" && meta.source !== "standalone") continue;

    if(q){
      const blob = `${meta.title || ""} ${(meta.tags||[]).join(" ")}`.toLowerCase();
      if(!blob.includes(q)) continue;
    }

    items.push({ id, meta, kind });
  }

  items.sort((a,b) => (b.meta.createdAt || 0) - (a.meta.createdAt || 0));

  if(items.length === 0){
    grid.innerHTML = `<div class="card"><div class="muted">
      No gallery media yet. Use <b>+ Add photos/videos</b> or attach media to a memory.
    </div></div>`;
    return;
  }

  for(const it of items){
    const blob = await mediaGet(it.id);
    if(!blob) continue;

    const url = URL.createObjectURL(blob);
    const caption = it.meta.title || "";

    const box = document.createElement("div");
    box.className = "thumb";

    if(it.kind === "video"){
      box.innerHTML = `
        <video src="${url}" preload="metadata" muted></video>
        <div class="cap">${escapeHtml(caption)}</div>
      `;
      box.addEventListener("click", () => openModal({ kind: "video", src: url, caption }));
    } else {
      box.innerHTML = `
        <img src="${url}" alt="${escapeHtml(caption || "Photo")}" loading="lazy" />
        <div class="cap">${escapeHtml(caption)}</div>
      `;
      box.addEventListener("click", () => openModal({ kind: "image", src: url, caption }));
    }

    grid.appendChild(box);
  }
}

// ---------- Audio (IndexedDB-backed) ----------
async function renderAudioList(){
  const list = $("#audioList");
  if(!list) return;

  const q = ($("#audioSearchInput")?.value || "").trim().toLowerCase();

  const keys = await mediaGetAllKeys();

  const items = [];
  for(const id of keys){
    const meta = await mediaMetaGet(id);
    if(!meta) continue;

    const kind = meta.kind || kindFromMime(meta.mime || "");
    if(kind !== "audio") continue;

    if(q){
      const blob = `${meta.title || ""} ${(meta.tags||[]).join(" ")}`.toLowerCase();
      if(!blob.includes(q)) continue;
    }

    items.push({ id, meta });
  }

  items.sort((a,b) => (b.meta.createdAt || 0) - (a.meta.createdAt || 0));

  if(items.length === 0){
    list.innerHTML = `<div class="card"><div class="muted">No audio yet. Use <b>+ Add audio</b>.</div></div>`;
    return;
  }

  list.innerHTML = "";

  for(const it of items){
    const row = document.createElement("div");
    row.className = "card";
    row.style.display = "flex";
    row.style.alignItems = "center";
    row.style.justifyContent = "space-between";
    row.style.gap = "12px";

    row.innerHTML = `
      <div>
        <div style="font-weight:800;">${escapeHtml(it.meta.title || "Audio")}</div>
        <div class="muted small">${new Date(it.meta.createdAt || Date.now()).toISOString().slice(0,10)}</div>
      </div>
      <button class="ghost" type="button" data-play="${escapeHtml(it.id)}">Play</button>
    `;

    row.querySelector("[data-play]").addEventListener("click", async () => {
      const blob = await mediaGet(it.id);
      if(!blob) return;
      const url = URL.createObjectURL(blob);
      const player = $("#audioPlayer");
      player.src = url;
      player.play?.();
    });

    list.appendChild(row);
  }
}

function initAudioUI(){
  const addBtn = $("#audioAddBtn");
  const fileInput = $("#audioFileInput");
  const status = $("#audioStatus");

  if(!addBtn || !fileInput) return;

  function setStatus(msg){
    if(!status) return;
    status.textContent = msg;
    setTimeout(()=> status.textContent = "", 1800);
  }

  addBtn.addEventListener("click", () => fileInput.click());

  fileInput.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if(files.length === 0) return;

    let added = 0;

    for(const f of files){
      const kind = kindFromMime(f.type);
      if(kind !== "audio") continue;

      const id = await mediaPut(f);

      await mediaMetaSet(id, {
        id,
        kind: "audio",
        mime: f.type,
        title: f.name,
        createdAt: Date.now(),
        tags: [],
        source: "standalone"
      });

      added++;
    }

    fileInput.value = "";
    setStatus(added ? `Added ${added} audio file(s).` : "No valid audio selected.");
    renderAudioList();
  });

  $("#audioSearchInput")?.addEventListener("input", () => renderAudioList());
}

// ---------- Notes (your existing code kept as-is) ----------
function initNotes(){
  const PAGES_KEY = "fv_notes_pages_v1";
  const CURRENT_KEY = "fv_notes_current_page_v1";

  const box = $("#notesBox");
  const saveBtn = $("#saveNotesBtn");
  const clearBtn = $("#clearNotesBtn");
  const editBtn = $("#editNotesBtn");

  const pageSelect = $("#notesPageSelect");
  const newBtn = $("#notesNewBtn");
  const renameBtn = $("#notesRenameBtn");
  const deleteBtn = $("#notesDeleteBtn");
  const indexBtn = $("#notesIndexBtn");
  const searchInput = $("#notesSearch");
  const tagInput = $("#notesTagInput");
  const tagList = $("#notesTagList");
  const indexPanel = $("#notesIndexPanel");

  if(!box || !pageSelect) return;

  const nowISO = () => new Date().toISOString();

  function loadPages(){
    try{ return JSON.parse(localStorage.getItem(PAGES_KEY) || "[]"); }
    catch{ return []; }
  }

  function savePages(pages){
    localStorage.setItem(PAGES_KEY, JSON.stringify(pages));
  }

  function getCurrentId(){
    return localStorage.getItem(CURRENT_KEY) || "";
  }

  function setCurrentId(id){
    localStorage.setItem(CURRENT_KEY, id);
  }

  function makePage(){
    const id = crypto.randomUUID();
    const d = new Date();
    const title = `Untitled — ${d.toISOString().slice(0,10)}`;
    return { id, title, createdAt: nowISO(), updatedAt: nowISO(), tags: [], content: "", savedOnce: false };
  }

  function ensureStarterPage(pages){
    if(pages.length) return pages;
    const p = makePage();
    pages.push(p);
    savePages(pages);
    setCurrentId(p.id);
    return pages;
  }

  function currentPage(pages){
    const id = getCurrentId();
    return pages.find(p => p.id === id) || pages[0];
  }

  function setReadOnly(isReadOnly){
    box.contentEditable = isReadOnly ? "false" : "true";
    if(editBtn) editBtn.textContent = isReadOnly ? "Edit" : "Lock";
    if(saveBtn) saveBtn.disabled = isReadOnly;
    if(clearBtn) clearBtn.disabled = isReadOnly;
    if(tagInput) tagInput.disabled = isReadOnly;
  }

  function updateEditVisibility(p){
    if(!editBtn) return;
    editBtn.style.display = p.savedOnce ? "inline-block" : "none";
  }

  function renderSelect(pages){
    const cur = currentPage(pages);
    pageSelect.innerHTML = pages
      .map(p => `<option value="${p.id}">${escapeHtml(p.title)}</option>`)
      .join("");
    pageSelect.value = cur.id;
  }

  function renderTags(p){
    tagList.innerHTML = (p.tags || []).map(t => `
      <span class="notes-tag">
        ${escapeHtml(t)}
        <button type="button" data-tag="${escapeHtml(t)}" aria-label="Remove tag">×</button>
      </span>
    `).join("");

    $$("#notesTagList [data-tag]").forEach(btn => {
      btn.addEventListener("click", () => {
        if(box.contentEditable === "false") return;

        const tag = btn.getAttribute("data-tag");
        const pages = loadPages();
        const cur = currentPage(pages);

        cur.tags = (cur.tags || []).filter(x => x !== tag);
        cur.updatedAt = nowISO();
        savePages(pages);

        renderTags(cur);
      });
    });
  }

  function openPage(p, { forceReadOnly } = {}){
    box.innerHTML = p.content || "";
    renderTags(p);
    updateEditVisibility(p);

    if(forceReadOnly === true){
      setReadOnly(true);
    } else if(forceReadOnly === false){
      setReadOnly(false);
    } else {
      setReadOnly(p.savedOnce ? true : false);
    }
  }

  function saveNow({ markSavedOnce } = {}){
    const pages = loadPages();
    const p = currentPage(pages);

    p.content = box.innerHTML;
    p.updatedAt = nowISO();

    if(markSavedOnce) p.savedOnce = true;

    savePages(pages);
    updateEditVisibility(p);
  }

  function showIndex(pages, query=""){
    const q = (query || "").trim().toLowerCase();

    const filtered = pages.filter(p => {
      if(!q) return true;
      const inTitle = (p.title || "").toLowerCase().includes(q);
      const inTags  = (p.tags || []).some(t => (t || "").toLowerCase().includes(q));
      const inBody  = (p.content || "").toLowerCase().includes(q);
      return inTitle || inTags || inBody;
    });

    indexPanel.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
        <div style="font-weight:800; color:rgba(0,0,0,.72);">Index</div>
        <button type="button" class="ghost" id="closeIndexBtn">Close</button>
      </div>

      <div style="margin-top:12px;">
        ${filtered.map(p => `
          <div class="index-row" data-open-page="${p.id}">
            <div class="index-row-title">${escapeHtml(p.title)}</div>
            <div class="index-row-date">${escapeHtml((p.updatedAt || p.createdAt || "").slice(0,10))}</div>
          </div>
        `).join("") || `<div class="muted small">No pages found.</div>`}
      </div>
    `;

    indexPanel.style.display = "block";

    $("#closeIndexBtn")?.addEventListener("click", () => {
      indexPanel.style.display = "none";
    });

    $$("#notesIndexPanel [data-open-page]").forEach(row => {
      row.addEventListener("click", () => {
        const id = row.getAttribute("data-open-page");
        setCurrentId(id);

        indexPanel.style.display = "none";

        const latest = ensureStarterPage(loadPages());
        renderSelect(latest);
        const p = currentPage(latest);

        openPage(p, { forceReadOnly: p.savedOnce ? true : false });
      });
    });
  }

  // ----- init state -----
  let pages = ensureStarterPage(loadPages());
  const cur = currentPage(pages);
  setCurrentId(cur.id);
  renderSelect(pages);
  openPage(cur);

  // ----- events -----
  pageSelect.addEventListener("change", () => {
    if(box.contentEditable !== "false"){
      saveNow();
    }
    setCurrentId(pageSelect.value);
    pages = ensureStarterPage(loadPages());
    const p = currentPage(pages);
    openPage(p, { forceReadOnly: p.savedOnce ? true : false });
  });

  let debounce = null;
  box.addEventListener("input", () => {
    if(box.contentEditable === "false") return;
    clearTimeout(debounce);
    debounce = setTimeout(() => saveNow(), 350);
  });

  saveBtn?.addEventListener("click", () => {
    const pages = loadPages();
    const p = currentPage(pages);
    saveNow({ markSavedOnce: true });
    updateEditVisibility(p);
  });

  clearBtn?.addEventListener("click", () => {
    if(box.contentEditable === "false") return;

    const pages = loadPages();
    const p = currentPage(pages);
    p.content = "";
    p.updatedAt = nowISO();
    savePages(pages);

    box.innerHTML = "";
  });

  newBtn.addEventListener("click", () => {
    const pages = loadPages();
    const p = makePage();

    pages.unshift(p);
    savePages(pages);
    setCurrentId(p.id);

    renderSelect(pages);
    openPage(p, { forceReadOnly: false });

    box.focus();
  });

  renameBtn.addEventListener("click", () => {
    const pages = loadPages();
    const p = currentPage(pages);

    const name = prompt("Rename this page:", p.title);
    if(!name) return;

    p.title = name.trim();
    p.updatedAt = nowISO();
    savePages(pages);

    renderSelect(pages);
  });

  deleteBtn.addEventListener("click", () => {
    const pages = loadPages();
    const p = currentPage(pages);

    const ok = confirm(`Delete "${p.title}"? This cannot be undone.`);
    if(!ok) return;

    const left = pages.filter(x => x.id !== p.id);
    const ensured = ensureStarterPage(left);

    savePages(ensured);
    setCurrentId(ensured[0].id);

    renderSelect(ensured);
    openPage(ensured[0]);
  });

  editBtn?.addEventListener("click", () => {
    const isCurrentlyLocked = box.contentEditable === "false";
    setReadOnly(!isCurrentlyLocked);
    if(isCurrentlyLocked) box.focus();
  });

  tagInput.addEventListener("keydown", (e) => {
    if(e.key !== "Enter") return;
    e.preventDefault();
    if(box.contentEditable === "false") return;

    const t = tagInput.value.trim();
    if(!t) return;

    const pages = loadPages();
    const p = currentPage(pages);

    p.tags = Array.from(new Set([...(p.tags || []), t]));
    p.updatedAt = nowISO();
    savePages(pages);

    tagInput.value = "";
    renderTags(p);
  });

  searchInput.addEventListener("input", () => {
    const pages = ensureStarterPage(loadPages());
    showIndex(pages, searchInput.value);
  });

  indexBtn.addEventListener("click", () => {
    const pages = ensureStarterPage(loadPages());
    showIndex(pages, searchInput.value);
  });
}

// ---------- Add memory (stores blobs + meta so gallery/audio can list) ----------
// ---------- Add memory (stores blobs + meta so gallery/audio can list) ----------
async function initAddMemory(){
  const status = $("#addStatus");
  const btn = $("#addMemoryBtn");
  if(!btn) return;

  function setStatus(msg){
    if(!status) return;
    status.textContent = msg;
    setTimeout(() => (status.textContent = ""), 1600);
  }

  btn.addEventListener("click", async () => {
    const date = ($("#newDate").value || "").trim() || new Date().toISOString().slice(0,10);
    const title = ($("#newTitle").value || "").trim();
    const story = ($("#newStory").value || "").trim();
    const tags = ($("#newTags").value || "")
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);

    // Grab the unlock date from the form
    const unlockDate = $("#newUnlockDate")?.value || null;

    if(!title || !story){
      setStatus("Title and story are required.");
      return;
    }
    
    // --- FIXED SAFETY CHECK ---
    if (!window.supabaseClient) {
      console.error("Supabase offline: Cannot save memory to cloud.");
      setStatus("Error: Database disconnected.");
      return;
    }

    const files = $("#newMedia")?.files;
    const media = [];

    if(files && files.length){
      for(const f of files){
        const id = await mediaPut(f);
        media.push({ id, type: f.type, name: f.name });

        // IMPORTANT: write meta so Gallery/Audio can list this attachment
        const kind = kindFromMime(f.type);
        await mediaMetaSet(id, {
          id,
          kind,
          mime: f.type,
          title: f.name,
          createdAt: Date.now(),
          tags: [],
          source: "memory"
        });
      }
    }

    // Convert arrays to text strings so they fit in our database columns
    const tagsText = JSON.stringify(tags);
    const mediaText = JSON.stringify(media);

    const newMem = { 
      date, 
      title, 
      story, 
      tags: tagsText, 
      media: mediaText, 
      "unlockDate": unlockDate 
    };

    // Send it to the cloud via global client!
    const { error } = await window.supabaseClient
      .from('memories')
      .insert([newMem]);

    if (error) {
      console.error("Failed to save to cloud:", error);
      setStatus("Error saving to cloud.");
      return;
    }

    $("#newTitle").value = "";
    $("#newStory").value = "";
    $("#newTags").value = "";
    if($("#newMedia")) $("#newMedia").value = "";

    setStatus("Added.");
    await renderTagOptions();
    await filterMemories();

    // refresh Gallery/Audio because memory attachments should appear there
    renderGallery();
    renderAudioList();
  });
}
 // ---------- Backup ----------
async function initBackup() {
  // 1. GUARD: Prevent crashes if Supabase is offline/not initialized using global client
  if (!window.supabaseClient) {
    console.warn("Supabase is offline: Backup sync features are disabled.");
    return;
  }
  const exportBtn = $("#exportBtn");
  const importBtn = $("#importBtn");
  const importFile = $("#importFile");
  exportBtn?.addEventListener("click", async () => {
    exportBtn.textContent = "Exporting... (Please wait)";
    exportBtn.disabled = true;
    try {
      // 1. Get Memories
      const memories = (await kvGet(STORAGE_KEY_MEMS)) || [];
      // 2. Get Notes (from localStorage)
      const notes = JSON.parse(localStorage.getItem("fv_notes_pages_v1") || "[]");
      // 3. Get Media Metadata & Blobs
      const mediaKeys = await mediaGetAllKeys();
      const mediaMeta = [];
      const mediaData = {};

      for (const id of mediaKeys) {
        const meta = await mediaMetaGet(id);
        if (meta) mediaMeta.push(meta);

        const blob = await mediaGet(id);
        if (blob) {
          mediaData[id] = await blobToBase64(blob);
        }
      }
      // Assemble everything into a single V2 Backup Object
      const backup = {
        version: 2,
        memories,
        notes,
        mediaMeta,
        mediaData
      };
      const outBlob = new Blob([JSON.stringify(backup)], { type: "application/json" });
      const url = URL.createObjectURL(outBlob);

      const a = document.createElement("a");
      a.href = url;
      a.download = `my-vault-backup-${new Date().toISOString().slice(0,10)}.json`;
      a.click();

      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Export failed", err);
      alert("Export failed. See console for details.");
    } finally {
      exportBtn.textContent = "Export backup (JSON)";
      exportBtn.disabled = false;
    }
  });

  importBtn?.addEventListener("click", async () => {
    const file = importFile?.files?.[0];
    
    if(!file) {
      alert("Please select a .json backup file first.");
      return;
    }
    
    importBtn.textContent = "Importing...";
    importBtn.disabled = true;

    try {
      const text = await file.text();
      const data = JSON.parse(text);

      if (Array.isArray(data)) {
        // Fallback for old V1 backups (Memories only)
        await saveMemories(data);
        alert("Imported old V1 backup (memories only).");
      } else if (data.version === 2) {
        // V2 Import: Restore Everything
        if (data.memories) await saveMemories(data.memories);
        if (data.notes) localStorage.setItem("fv_notes_pages_v1", JSON.stringify(data.notes));

        // Restore Media Metadata
        if (data.mediaMeta) {
          for (const meta of data.mediaMeta) {
            await mediaMetaSet(meta.id, meta);
          }
        }

        // Restore Media Blobs
        if (data.mediaData) {
          for (const [id, b64] of Object.entries(data.mediaData)) {
            const blob = dataURItoBlob(b64);
            await mediaPutWithId(blob, id); 
          }
        }
      } else {
        throw new Error("Unknown backup format.");
      }

      // Refresh UI components
      await renderTagOptions();
      await filterMemories();
      renderGallery();
      renderAudioList();
      
      if(confirm("Import complete! Press OK to refresh the page and apply all notes and media.")) {
        location.reload();
      }

    } catch (err) {
      console.error("Import failed", err);
      alert("Import failed: " + err.message);
    } finally {
      importBtn.textContent = "Import backup";
      importBtn.disabled = false;
      importFile.value = "";
    }
  });
}
// ---------- Nav / Filters / Modal ----------
function initNav(){
  $$(".nav-btn").forEach(btn => {
    btn.addEventListener("click", () => setActiveSection(btn.dataset.section));
  });

  $("#scrollToMemoriesBtn")?.addEventListener("click", () => setActiveSection("memories"));

  $("#randomMemoryBtn")?.addEventListener("click", async () => {
    const all = await getAllMemories();
    if(!all.length) return;
    const m = all[Math.floor(Math.random() * all.length)];
    setActiveSection("memories");
    $("#searchInput").value = m.title;
    filterMemories();
  });
}

function initAddMemoryToggle(){
  const body = $("#addMemoryBody");
  const btn = $("#toggleAddMemory");
  if(!body || !btn) return;

  body.classList.add("collapsed");

  btn.addEventListener("click", () => {
    body.classList.toggle("collapsed");
    btn.querySelector(".small").textContent = body.classList.contains("collapsed")
      ? "tap to expand"
      : "tap to collapse";
  });
}

function initFilters(){
  $("#searchInput")?.addEventListener("input", filterMemories);
  $("#tagSelect")?.addEventListener("change", filterMemories);
  $("#sortSelect")?.addEventListener("change", filterMemories);
}
function initModal(){
  $("#closeModal")?.addEventListener("click", closeModal);
  $("#modal")?.addEventListener("click", (e) => {
    if(e.target.id === "modal") closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if(e.key === "Escape") closeModal();
  });
}
async function initVaultRemembers() {
  const container = $("#vaultRememberContent");
  const btn = $("#btnAnotherRemembered");
  if (!container || !btn) return;

  async function showRandomMemory() {
    const allMemories = await getAllMemories();
    
    // THE SECURITY FILTER: Hide time capsules!
    const today = new Date().toISOString().slice(0, 10);
    const validMemories = allMemories.filter(m => {
      if (!m.unlockDate) return true;
      return m.unlockDate <= today;
    });

    // Fallback if the user has no memories added yet
    if (validMemories.length === 0) {
      container.innerHTML = `
        <p class="memory-quote">“A memory will appear here once your vault grows.”</p>
        <p class="memory-meta">— waiting for your story</p>
      `;
      return;
    }
    
    // Pick a random index
    const randomIndex = Math.floor(Math.random() * validMemories.length);
    const m = validMemories[randomIndex];

    // Build the memory preview snippet safely
    container.innerHTML = `
      <p class="memory-quote" style="font-style: italic; font-weight: 600; color: #ffffff;">
        “${escapeHtml(m.title)}”
      </p>
      <p class="muted small" style="margin-top: 6px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">
        ${escapeHtml(m.story)}
      </p>
      <p class="memory-meta" style="color: var(--olive); font-size: 12px; margin-top: 8px; font-weight: 700;">
        — ${escapeHtml(m.date)}
      </p>
    `;
  }

  // Run once immediately when home loads
  await showRandomMemory();

  // Wire up the button click
  btn.addEventListener("click", async (e) => {
    e.preventDefault();
    await showRandomMemory();
  });
}
// ---------- Home Page Shortcuts ----------
function initHomeShortcuts() {
  const btnNew = $("#btnAddMemory");
  const btnLetter = $("#btnFutureLetter");
  const btnCapsule = $("#btnTimeCapsule");

  const setupMemoriesForm = (titleText, isFutureItem) => {
    // 1. Switch to the Memories tab
    setActiveSection("memories");

    // 2. Uncollapse the form
    const formBody = $("#addMemoryBody");
    if (formBody) {
      formBody.classList.remove("collapsed");
      const toggleBtnText = $("#toggleAddMemory .small");
      if (toggleBtnText) toggleBtnText.textContent = "tap to collapse";
    }

    // 3. Set the Title automatically
    const titleInput = $("#newTitle");
    if (titleInput) titleInput.value = titleText;

    // 4. Show/Hide Unlock Date logic
    const unlockWrapper = $("#unlockDateWrapper");
    if (unlockWrapper) {
      unlockWrapper.style.display = isFutureItem ? "block" : "none";
      if (!isFutureItem && $("#newUnlockDate")) $("#newUnlockDate").value = "";
    }

    // 5. Scroll to form smoothly
    formBody?.scrollIntoView({ behavior: 'smooth' });
  };

  // Add click listeners
  btnNew?.addEventListener("click", () => setupMemoriesForm("", false));
  btnLetter?.addEventListener("click", () => setupMemoriesForm("Letter to Future Self", true));
  btnCapsule?.addEventListener("click", () => setupMemoriesForm("Time Capsule", true));
}

// ---------- Supabase Authentication Controller ----------
let isSignUpMode = false;

function initAuth() {
  const authSection = $("#auth-section");
  const mainNav = $(".nav");
  const authForm = $("#auth-form");
  const toggleBtn = $("#auth-toggle-btn");
  const statusDiv = $("#auth-status");

  if (!authForm) return;

  // Toggle between Sign In and Sign Up configurations
  toggleBtn?.addEventListener("click", () => {
    isSignUpMode = !isSignUpMode;
    $("#auth-title").textContent = isSignUpMode ? "Create Your Vault Account" : "Welcome to The Vault";
    $("#auth-primary-btn").textContent = isSignUpMode ? "Register Account" : "Sign In";
    toggleBtn.textContent = isSignUpMode ? "Already have an account? Sign In" : "Don't have an account? Sign Up";
  });

  // Handle Form Submission
  authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!window.supabaseClient) {
      statusDiv.textContent = "Database client offline.";
      return;
    }

    const email = $("#auth-email").value.trim();
    const password = $("#auth-password").value;
    statusDiv.textContent = "Processing... Please wait.";

    if (isSignUpMode) {
      // 1. Sign Up a brand new user account
      const { data, error } = await window.supabaseClient.auth.signUp({ email, password });
      if (error) {
        statusDiv.textContent = `Sign Up Failed: ${error.message}`;
      } else {
        statusDiv.textContent = "Registration successful! Check your email inbox for a verification link.";
      }
    } else {
      // 2. Sign In an existing user account
      const { data, error } = await window.supabaseClient.auth.signInWithPassword({ email, password });
      if (error) {
        statusDiv.textContent = `Login Failed: ${error.message}`;
      } else {
        statusDiv.textContent = "Logged in successfully!";
        checkUserSession(); // Update UI display visibility
      }
    }
  });
  // Check state on app startup
  checkUserSession();
}
// ---------- Updated Supabase Session Gatekeeper ----------
async function checkUserSession() {
  if (!window.supabaseClient) return false;
  
  const { data: { session } } = await window.supabaseClient.auth.getSession();
  const authSection = $("#auth-section");
  const navigationMenu = $("#main-nav") || $(".nav");

  if (session) {
    // USER IS LOGGED IN: Hide auth form, reveal navigation menu
    if (authSection) authSection.style.display = "none";
    if (navigationMenu) navigationMenu.style.display = "flex";
    
    // Refresh user-specific data buckets securely
    await filterMemories();
    renderGallery();
    renderAudioList();
    return true; // Session verified successfully
  } else {
    // USER IS LOGGED OUT: Force login card visibility, completely hide navigation dashboard
    if (authSection) authSection.style.display = "block";
    if (navigationMenu) navigationMenu.style.display = "none";
    
    // Hide all internal content sections so they don't leak into view
    $$(".section").forEach(sec => {
      if (sec.id !== "auth-section") {
        sec.classList.remove("active");
        sec.style.display = "none";
      }
    });
    return false; // No session active
  }
}

// Utility function to cleanly handle switching between panels
function showSection(sectionId) {
  const sections = document.querySelectorAll(".section");
  sections.forEach(sec => {
    if (sec.id === `${sectionId}-section` || sec.id === sectionId) {
      sec.style.display = "block";
      sec.classList.add("active");
    } else {
      sec.style.display = "none";
      sec.classList.remove("active");
    }
  });

  const mainNav = document.getElementById("main-nav");
  if (mainNav) {
    // Hide navigation options when looking at the login panel
    mainNav.style.display = (sectionId === "auth-section" || sectionId === "auth") ? "none" : "flex";
  }
}

// ---------- Secure Application Boot Sequence ----------
(async function boot(){
  try {
    // 1. Initialize core non-authenticated layouts
    initAuth();
    initNav();
    initThemeToggle(); 
    initModal();
    initQuotes(); 

    // 2. RUN THE GATEKEEPER CHECK FIRST
    const userIsAuthenticated = await checkUserSession();
    if (!userIsAuthenticated) {
      console.log("🔒 Access Denied: Standing by at authentication gate.");
      showSection("auth-section");
      return; 
    }

    // 3. User is verified! Safe to initialize personal cloud profiles
    console.log("🔓 Access Granted: Initializing cloud data sync.");
    
    // Wrapped in separate blocks so an error in one module doesn't freeze the app
    try { initVaultRemembers(); } catch(e) { console.error("Vault Remembers error:", e); }
    try { initHomeShortcuts(); } catch(e) { console.error("Home shortcuts error:", e); }
    try { initFilters(); } catch(e) { console.error("Filters error:", e); }
    try { await renderTagOptions(); } catch(e) { console.error("Tag mapping error:", e); }
    try { await filterMemories(); } catch(e) { console.error("Memory filtering error:", e); }
    try { initGalleryUI(); } catch(e) { console.error("Gallery UI error:", e); }
    try { await renderGallery(); } catch(e) { console.error("Gallery render error:", e); }
    try { initAudioUI(); } catch(e) { console.error("Audio UI error:", e); }
    try { await renderAudioList(); } catch(e) { console.error("Audio render error:", e); }
    try { await initNotes(); } catch(e) { console.error("Notes synchronization error:", e); }
    try { await initAddMemory(); } catch(e) { console.error("Add Memory framework error:", e); }
    try { await initBackup(); } catch(e) { console.error("Backup system error:", e); }
    try { initAddMemoryToggle(); } catch(e) { console.error("Toggle UI error:", e); }

    // 4. Safely reveal the environment
    console.log("🏡 Revealing Home Space.");
    showSection("home");

  } catch (globalError) {
    console.error("Critical error during app boot sequence:", globalError);
    showSection("auth-section");
  }
})();
