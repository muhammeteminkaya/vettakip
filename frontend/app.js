"use strict";

/* ============================================================================
   VetTakip - Frontend Uygulama Mantığı (Vanilla JS + Fetch API)
   API_BASE_URL sabiti config.js dosyasından gelir.
   ============================================================================ */

const API_STORAGE_KEY = "vettakip_api_url";
const RAW_CONFIG_API_URL =
  typeof API_BASE_URL !== "undefined" ? String(API_BASE_URL).trim() : "";
const DEFAULT_API_BASE_URL = RAW_CONFIG_API_URL
  ? normalizeApiUrl(RAW_CONFIG_API_URL)
  : window.location.protocol === "file:"
  ? "http://localhost:3000"
  : "";

let currentApiBaseUrl = DEFAULT_API_BASE_URL;

function normalizeApiUrl(raw) {
  if (!raw) return "";
  let text = String(raw).trim();
  if (!text) return "";

  // Metin icinde tam URL geciyorsa dogrudan onu cikar (ornegin terminal log satiri yapistirilmissa)
  const urlMatch = text.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch) {
    text = urlMatch[0];
  } else {
    if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(text)) {
      text = `http://${text}`;
    } else if (!/^https?:\/\//i.test(text)) {
      text = `https://${text}`;
    }
  }

  try {
    const parsed = new URL(text);
    const cleanedPath = parsed.pathname.replace(/\/+$/, "").replace(/\/api$/i, "");
    return `${parsed.origin}${cleanedPath}`;
  } catch (_err) {
    return text.replace(/\/+$/, "");
  }
}

function resolveInitialApiUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const apiFromQuery = params.get("api");
    if (apiFromQuery) {
      const normalized = normalizeApiUrl(apiFromQuery);
      if (normalized) {
        localStorage.setItem(API_STORAGE_KEY, normalized);
        params.delete("api");
        const remaining = params.toString();
        const cleanUrl = `${window.location.pathname}${remaining ? `?${remaining}` : ""}${
          window.location.hash || ""
        }`;
        window.history.replaceState({}, document.title, cleanUrl);
        return normalized;
      }
    }

    const saved = localStorage.getItem(API_STORAGE_KEY);
    if (saved) {
      const normalized = normalizeApiUrl(saved);
      if (normalized) return normalized;
    }
  } catch (_err) {
    // localStorage veya URLSearchParams kisitliysa varsayilana dus
  }
  return DEFAULT_API_BASE_URL;
}

function getDisplayApiUrl() {
  return currentApiBaseUrl || window.location.origin;
}

function updateApiUrlDisplay() {
  const sidebarEl = $("sidebarApiUrl");
  if (sidebarEl) {
    const shown = getDisplayApiUrl();
    sidebarEl.textContent = `API: ${shown}`;
    sidebarEl.title = shown;
  }
}

const SECTION_META = {
  dashboard: {
    title: "Özet Paneli",
    subtitle: "Klinik genel durumu, son muayeneler ve yaklaşan aşı takvimi",
  },
  sahipler: {
    title: "Sahipler (Müşteriler)",
    subtitle: "Hasta sahiplerini görüntüleyin, arayın, ekleyin veya güncelleyin",
  },
  hayvanlar: {
    title: "Hayvanlar",
    subtitle: "Sahipleriyle birleştirilmiş (INNER JOIN) tüm hasta hayvan kayıtları",
  },
  muayeneler: {
    title: "Muayeneler",
    subtitle: "Veteriner muayene kayıtları, teşhisler, tedaviler ve ücret takibi",
  },
  asilar: {
    title: "Aşı Takvimi",
    subtitle: "Uygulanan aşılar, doz bilgileri ve planlanan sonraki aşı tarihleri",
  },
  veterinerler: {
    title: "Veteriner Hekimler",
    subtitle: "Klinikte görevli veteriner hekim kadrosu ve uzmanlık alanları",
  },
};

const state = {
  activeSection: "dashboard",
  sahipler: [],
  hayvanlar: [],
  muayeneler: [],
  asilar: [],
  veterinerler: [],
  pendingDelete: null,
};

const modals = {};

/* ============================================================================
   YARDIMCI FONKSİYONLAR
   ============================================================================ */
function $(id) {
  return document.getElementById(id);
}

function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function textOrDash(value) {
  const str = value === null || value === undefined ? "" : String(value).trim();
  return str ? escapeHtml(str) : '<span class="text-muted">—</span>';
}

function toInputDate(isoValue) {
  if (!isoValue) return "";
  return String(isoValue).slice(0, 10);
}

function toInputDateTime(isoValue) {
  if (!isoValue) return "";
  return String(isoValue).slice(0, 16);
}

function formatDateTR(isoValue) {
  const datePart = toInputDate(isoValue);
  if (!datePart || datePart.length < 10) return "—";
  const [y, m, d] = datePart.split("-");
  return `${d}.${m}.${y}`;
}

function formatDateTimeTR(isoValue) {
  if (!isoValue) return "—";
  const raw = String(isoValue);
  const datePart = formatDateTR(raw);
  const timePart = raw.length >= 16 ? raw.slice(11, 16) : "";
  return timePart ? `${datePart} ${timePart}` : datePart;
}

function formatCurrencyTR(amount) {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: "TRY",
    minimumFractionDigits: 2,
  }).format(num);
}

function getTodayDateStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function diffDaysFromToday(isoDateStr) {
  const clean = toInputDate(isoDateStr);
  if (!clean) return null;
  const [ty, tm, td] = getTodayDateStr().split("-").map(Number);
  const [y, m, d] = clean.split("-").map(Number);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  const targetUtc = Date.UTC(y, m - 1, d);
  return Math.round((targetUtc - todayUtc) / 86400000);
}

function renderAsiStatusBadge(sonrakiTarih) {
  const clean = toInputDate(sonrakiTarih);
  if (!clean) {
    return '<span class="badge rounded-pill badge-soft-slate">Tekrar Yok</span>';
  }
  const diff = diffDaysFromToday(clean);
  if (diff < 0) {
    return `<span class="badge rounded-pill badge-soft-rose">${formatDateTR(clean)} (${Math.abs(
      diff
    )} gün geçti)</span>`;
  }
  if (diff === 0) {
    return `<span class="badge rounded-pill badge-soft-amber">${formatDateTR(clean)} (Bugün)</span>`;
  }
  if (diff <= 30) {
    return `<span class="badge rounded-pill badge-soft-amber">${formatDateTR(clean)} (${diff} gün)</span>`;
  }
  return `<span class="badge rounded-pill badge-soft-emerald">${formatDateTR(clean)} (${diff} gün)</span>`;
}

function renderEmptyRow(colspan, iconClass, message) {
  return `
    <tr>
      <td colspan="${colspan}">
        <div class="empty-state">
          <i class="bi ${iconClass}"></i>
          <div class="fw-semibold">${escapeHtml(message)}</div>
        </div>
      </td>
    </tr>
  `;
}

/* ============================================================================
   TOAST BİLDİRİMLERİ VE API DURUMU
   ============================================================================ */
function showToast(message, type = "success") {
  const container = $("toastContainer");
  const isError = type === "error";
  const bgClass = isError ? "text-bg-danger" : "text-bg-success";
  const icon = isError ? "bi-exclamation-octagon-fill" : "bi-check-circle-fill";

  const toastEl = document.createElement("div");
  toastEl.className = `toast align-items-center ${bgClass} border-0 shadow-lg`;
  toastEl.setAttribute("role", "alert");
  toastEl.setAttribute("aria-live", "assertive");
  toastEl.setAttribute("aria-atomic", "true");

  toastEl.innerHTML = `
    <div class="d-flex">
      <div class="toast-body d-flex align-items-center gap-2 fw-medium">
        <i class="bi ${icon} fs-5"></i>
        <span>${escapeHtml(message)}</span>
      </div>
      <button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="Kapat"></button>
    </div>
  `;

  container.appendChild(toastEl);
  const instance = new bootstrap.Toast(toastEl, { delay: isError ? 5000 : 3200 });
  toastEl.addEventListener("hidden.bs.toast", () => toastEl.remove());
  instance.show();
}

function setApiStatus(status, label) {
  const pill = $("apiStatusBadge");
  const text = $("apiStatusText");
  pill.classList.remove("is-online", "is-offline", "is-loading");
  pill.classList.add(status);
  text.textContent = label;
}

/* ============================================================================
   FETCH API İSTEMCİSİ
   ============================================================================ */
async function apiFetch(endpoint, options = {}) {
  const config = {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  };

  let response;
  try {
    response = await fetch(`${currentApiBaseUrl}${endpoint}`, config);
  } catch (_networkErr) {
    throw new Error(
      `Backend sunucusuna ulaşılamadı (${getDisplayApiUrl()}). Sunucunun çalıştığından veya "API Adresi" ayarının doğru olduğundan emin olun.`
    );
  }

  let data = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    data = await response.json();
  }

  if (!response.ok) {
    const errMsg = data?.hata || data?.message || `Sunucu hatası (HTTP ${response.status})`;
    throw new Error(errMsg);
  }

  return data;
}

async function withSubmitting(buttonId, asyncFn) {
  const btn = $(buttonId);
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>İşleniyor...';
  try {
    await asyncFn();
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalHtml;
  }
}

/* ============================================================================
   VERİ YÜKLEME VE SENKRONİZASYON
   ============================================================================ */
async function loadAllData(showSuccessToast = false) {
  const refreshIcon = $("refreshIcon");
  refreshIcon.classList.add("spin-icon");
  setApiStatus("is-loading", "Güncelleniyor...");

  try {
    const [sahipler, hayvanlar, muayeneler, asilar, veterinerler] = await Promise.all([
      apiFetch("/api/sahipler"),
      apiFetch("/api/hayvanlar"),
      apiFetch("/api/muayeneler"),
      apiFetch("/api/asilar"),
      apiFetch("/api/veterinerler"),
    ]);

    state.sahipler = Array.isArray(sahipler) ? sahipler : [];
    state.hayvanlar = Array.isArray(hayvanlar) ? hayvanlar : [];
    state.muayeneler = Array.isArray(muayeneler) ? muayeneler : [];
    state.asilar = Array.isArray(asilar) ? asilar : [];
    state.veterinerler = Array.isArray(veterinerler) ? veterinerler : [];

    setApiStatus("is-online", "API Bağlı");
    renderAll();

    if (showSuccessToast) {
      showToast("Tüm klinik verileri güncellendi.");
    }
  } catch (err) {
    setApiStatus("is-offline", "Bağlantı Hatası");
    showToast(err.message, "error");
  } finally {
    refreshIcon.classList.remove("spin-icon");
  }
}

function renderAll() {
  renderDashboard();
  renderSahiplerTable();
  renderHayvanlarTable();
  renderMuayenelerTable();
  renderAsilarTable();
  renderVeterinerlerTable();
  populateFormDropdowns();
}

/* ============================================================================
   1. ÖZET PANELİ (DASHBOARD)
   ============================================================================ */
function renderDashboard() {
  $("statSahipler").textContent = state.sahipler.length;
  $("statHayvanlar").textContent = state.hayvanlar.length;
  $("statMuayeneler").textContent = state.muayeneler.length;

  // Tür özeti
  const kediSayisi = state.hayvanlar.filter((h) => (h.tur || "").toLowerCase() === "kedi").length;
  const kopekSayisi = state.hayvanlar.filter((h) => (h.tur || "").toLowerCase() === "köpek").length;
  $("statHayvanTurleri").textContent = `${kediSayisi} Kedi · ${kopekSayisi} Köpek · ${
    state.hayvanlar.length - kediSayisi - kopekSayisi
  } Diğer`;

  // Toplam muayene geliri
  const toplamGelir = state.muayeneler.reduce((acc, item) => acc + (Number(item.ucret) || 0), 0);
  $("statToplamGelir").textContent = `Toplam gelir: ${formatCurrencyTR(toplamGelir)}`;

  // Yaklaşan aşılar (bugün ve sonrası planlanmış aşılar)
  const yaklasanAsilar = state.asilar
    .filter((a) => {
      const diff = diffDaysFromToday(a.sonraki_asi_tarihi);
      return diff !== null && diff >= 0;
    })
    .sort((a, b) => toInputDate(a.sonraki_asi_tarihi).localeCompare(toInputDate(b.sonraki_asi_tarihi)));

  const gecikenSayisi = state.asilar.filter((a) => {
    const diff = diffDaysFromToday(a.sonraki_asi_tarihi);
    return diff !== null && diff < 0;
  }).length;

  $("statYaklasanAsilar").textContent = yaklasanAsilar.length;
  $("statAsilarMeta").textContent =
    gecikenSayisi > 0 ? `${gecikenSayisi} gecikmiş aşı mevcut` : "Planlı aşı takvimi güncel";

  // Son 5 muayene
  const sonMuayeneler = state.muayeneler.slice(0, 5);
  const muayeneBody = $("dashboardMuayenelerBody");
  if (sonMuayeneler.length === 0) {
    muayeneBody.innerHTML = renderEmptyRow(5, "bi-clipboard2-pulse", "Henüz muayene kaydı bulunmuyor.");
  } else {
    muayeneBody.innerHTML = sonMuayeneler
      .map(
        (m) => `
        <tr>
          <td class="text-nowrap small text-muted">${formatDateTimeTR(m.muayene_tarihi)}</td>
          <td>
            <div class="fw-semibold">${escapeHtml(m.hayvan_ad)}</div>
            <div class="small text-muted">${escapeHtml(m.sahip_ad_soyad)}</div>
          </td>
          <td class="small">${escapeHtml(m.veteriner_ad_soyad)}</td>
          <td class="small">${textOrDash(m.teshis || m.sikayet)}</td>
          <td class="text-end fw-semibold text-nowrap">${formatCurrencyTR(m.ucret)}</td>
        </tr>
      `
      )
      .join("");
  }

  // Yaklaşan Aşı Takvimi (ilk 5)
  const asiContainer = $("dashboardAsilarBody");
  const takvimListesi = state.asilar
    .filter((a) => toInputDate(a.sonraki_asi_tarihi))
    .sort((a, b) => toInputDate(a.sonraki_asi_tarihi).localeCompare(toInputDate(b.sonraki_asi_tarihi)))
    .slice(0, 5);

  if (takvimListesi.length === 0) {
    asiContainer.innerHTML = `
      <div class="empty-state py-4">
        <i class="bi bi-calendar2-check"></i>
        <div class="fw-semibold">Planlanmış sonraki aşı kaydı yok.</div>
      </div>
    `;
  } else {
    asiContainer.innerHTML = `
      <div class="list-group list-group-flush">
        ${takvimListesi
          .map(
            (a) => `
          <div class="list-group-item px-1 py-2 d-flex align-items-center justify-content-between gap-2 border-light-subtle">
            <div>
              <div class="fw-semibold">${escapeHtml(a.hayvan_ad)} <span class="text-muted fw-normal small">(${escapeHtml(
              a.sahip_ad_soyad
            )})</span></div>
              <div class="small text-muted">${escapeHtml(a.asi_adi)} · ${escapeHtml(a.veteriner_ad_soyad)}</div>
            </div>
            <div class="text-end flex-shrink-0">
              ${renderAsiStatusBadge(a.sonraki_asi_tarihi)}
            </div>
          </div>
        `
          )
          .join("")}
      </div>
    `;
  }
}

/* ============================================================================
   2. SAHİPLER TABLOSU VE FORM İŞLEMLERİ
   ============================================================================ */
function renderSahiplerTable() {
  const query = ($("searchSahipler").value || "").trim().toLowerCase();
  const filtered = state.sahipler.filter((s) => {
    if (!query) return true;
    const haystack = `${s.ad_soyad} ${s.telefon} ${s.eposta || ""} ${s.adres || ""}`.toLowerCase();
    return haystack.includes(query);
  });

  const tbody = $("tableSahiplerBody");
  if (filtered.length === 0) {
    tbody.innerHTML = renderEmptyRow(7, "bi-people", "Kayıtlı sahip bulunamadı.");
    return;
  }

  tbody.innerHTML = filtered
    .map((s) => {
      const petCount = state.hayvanlar.filter((h) => h.sahip_id === s.sahip_id).length;
      return `
        <tr>
          <td class="text-muted fw-semibold">#${s.sahip_id}</td>
          <td class="fw-semibold">${escapeHtml(s.ad_soyad)}</td>
          <td class="text-nowrap">${escapeHtml(s.telefon)}</td>
          <td>${textOrDash(s.eposta)}</td>
          <td>${textOrDash(s.adres)}</td>
          <td>
            <span class="badge rounded-pill badge-soft-teal">${petCount} Hayvan</span>
          </td>
          <td class="text-end text-nowrap">
            <button
              type="button"
              class="btn btn-sm btn-outline-primary action-btn me-1"
              data-action="edit-sahip"
              data-id="${s.sahip_id}"
              title="Düzenle"
            >
              <i class="bi bi-pencil-square"></i>
            </button>
            <button
              type="button"
              class="btn btn-sm btn-outline-danger action-btn"
              data-action="delete-sahip"
              data-id="${s.sahip_id}"
              title="Sil"
            >
              <i class="bi bi-trash3"></i>
            </button>
          </td>
        </tr>
      `;
    })
    .join("");
}

function openSahipModal(sahip = null) {
  $("formSahip").reset();
  if (sahip) {
    $("modalSahipTitle").textContent = "Sahip Bilgilerini Düzenle";
    $("sahipId").value = sahip.sahip_id;
    $("sahipAd").value = sahip.ad || "";
    $("sahipSoyad").value = sahip.soyad || "";
    $("sahipTelefon").value = sahip.telefon || "";
    $("sahipEposta").value = sahip.eposta || "";
    $("sahipAdres").value = sahip.adres || "";
  } else {
    $("modalSahipTitle").textContent = "Yeni Sahip Ekle";
    $("sahipId").value = "";
  }
  modals.sahip.show();
}

async function handleSahipSubmit(event) {
  event.preventDefault();
  const id = $("sahipId").value;
  const payload = {
    ad: $("sahipAd").value.trim(),
    soyad: $("sahipSoyad").value.trim(),
    telefon: $("sahipTelefon").value.trim(),
    eposta: $("sahipEposta").value.trim() || null,
    adres: $("sahipAdres").value.trim() || null,
  };

  await withSubmitting("btnSaveSahip", async () => {
    if (id) {
      await apiFetch(`/api/sahipler/${id}`, { method: "PUT", body: JSON.stringify(payload) });
      showToast("Sahip bilgileri güncellendi.");
    } else {
      await apiFetch("/api/sahipler", { method: "POST", body: JSON.stringify(payload) });
      showToast("Yeni sahip başarıyla eklendi.");
    }
    modals.sahip.hide();
    await loadAllData();
  }).catch((err) => showToast(err.message, "error"));
}

/* ============================================================================
   3. HAYVANLAR TABLOSU (JOIN'Lİ) VE FORM İŞLEMLERİ
   ============================================================================ */
function renderHayvanlarTable() {
  const query = ($("searchHayvanlar").value || "").trim().toLowerCase();
  const turFilter = $("filterHayvanTur").value;

  const filtered = state.hayvanlar.filter((h) => {
    const turMatch =
      !turFilter ||
      (turFilter === "Diğer"
        ? !["kedi", "köpek", "kuş"].includes((h.tur || "").toLowerCase())
        : (h.tur || "").toLowerCase() === turFilter.toLowerCase());

    if (!turMatch) return false;
    if (!query) return true;

    const haystack = `${h.ad} ${h.tur} ${h.irk || ""} ${h.mikrocip_no || ""} ${h.sahip_ad_soyad} ${
      h.sahip_telefon || ""
    }`.toLowerCase();
    return haystack.includes(query);
  });

  const tbody = $("tableHayvanlarBody");
  if (filtered.length === 0) {
    tbody.innerHTML = renderEmptyRow(8, "bi-heart", "Eşleşen hayvan kaydı bulunamadı.");
    return;
  }

  tbody.innerHTML = filtered
    .map((h) => {
      const genderBadge =
        h.cinsiyet === "Dişi"
          ? "badge-soft-rose"
          : h.cinsiyet === "Erkek"
          ? "badge-soft-teal"
          : "badge-soft-slate";

      const kiloStr = h.kilo !== null && h.kilo !== undefined ? `${Number(h.kilo)} kg` : "—";

      return `
        <tr>
          <td class="text-muted fw-semibold">#${h.hayvan_id}</td>
          <td>
            <div class="fw-bold">${escapeHtml(h.ad)}</div>
          </td>
          <td>
            <span class="badge rounded-pill badge-soft-emerald me-1">${escapeHtml(h.tur)}</span>
            <span class="small text-muted">${escapeHtml(h.irk || "")}</span>
          </td>
          <td>
            <span class="badge rounded-pill ${genderBadge}">${escapeHtml(h.cinsiyet)}</span>
          </td>
          <td>
            <div class="small">${formatDateTR(h.dogum_tarihi)}</div>
            <div class="small text-muted">${escapeHtml(kiloStr)}</div>
          </td>
          <td class="small font-monospace">${textOrDash(h.mikrocip_no)}</td>
          <td>
            <div class="fw-semibold">${escapeHtml(h.sahip_ad_soyad)}</div>
            <div class="small text-muted">${escapeHtml(h.sahip_telefon || "")}</div>
          </td>
          <td class="text-end text-nowrap">
            <button
              type="button"
              class="btn btn-sm btn-outline-primary action-btn me-1"
              data-action="edit-hayvan"
              data-id="${h.hayvan_id}"
              title="Düzenle"
            >
              <i class="bi bi-pencil-square"></i>
            </button>
            <button
              type="button"
              class="btn btn-sm btn-outline-danger action-btn"
              data-action="delete-hayvan"
              data-id="${h.hayvan_id}"
              title="Sil"
            >
              <i class="bi bi-trash3"></i>
            </button>
          </td>
        </tr>
      `;
    })
    .join("");
}

function openHayvanModal(hayvan = null) {
  if (state.sahipler.length === 0) {
    showToast("Hayvan eklemeden önce en az bir sahip kaydı oluşturmalısınız.", "error");
    return;
  }

  $("formHayvan").reset();
  populateFormDropdowns();

  if (hayvan) {
    $("modalHayvanTitle").textContent = "Hayvan Bilgilerini Düzenle";
    $("hayvanId").value = hayvan.hayvan_id;
    $("hayvanSahipId").value = String(hayvan.sahip_id);
    $("hayvanAd").value = hayvan.ad || "";
    $("hayvanTur").value = hayvan.tur || "";
    $("hayvanIrk").value = hayvan.irk || "";
    $("hayvanCinsiyet").value = hayvan.cinsiyet || "Bilinmiyor";
    $("hayvanDogum").value = toInputDate(hayvan.dogum_tarihi);
    $("hayvanKilo").value = hayvan.kilo !== null && hayvan.kilo !== undefined ? hayvan.kilo : "";
    $("hayvanMikrocip").value = hayvan.mikrocip_no || "";
  } else {
    $("modalHayvanTitle").textContent = "Yeni Hayvan Ekle";
    $("hayvanId").value = "";
    $("hayvanCinsiyet").value = "Dişi";
  }
  modals.hayvan.show();
}

async function handleHayvanSubmit(event) {
  event.preventDefault();
  const id = $("hayvanId").value;
  const kiloRaw = $("hayvanKilo").value;

  const payload = {
    sahip_id: Number($("hayvanSahipId").value),
    ad: $("hayvanAd").value.trim(),
    tur: $("hayvanTur").value.trim(),
    irk: $("hayvanIrk").value.trim() || null,
    cinsiyet: $("hayvanCinsiyet").value,
    dogum_tarihi: $("hayvanDogum").value || null,
    kilo: kiloRaw !== "" ? Number(kiloRaw) : null,
    mikrocip_no: $("hayvanMikrocip").value.trim() || null,
  };

  await withSubmitting("btnSaveHayvan", async () => {
    if (id) {
      await apiFetch(`/api/hayvanlar/${id}`, { method: "PUT", body: JSON.stringify(payload) });
      showToast("Hayvan bilgileri güncellendi.");
    } else {
      await apiFetch("/api/hayvanlar", { method: "POST", body: JSON.stringify(payload) });
      showToast("Yeni hayvan başarıyla eklendi.");
    }
    modals.hayvan.hide();
    await loadAllData();
  }).catch((err) => showToast(err.message, "error"));
}

/* ============================================================================
   4. MUAYENELER TABLOSU VE FORM İŞLEMLERİ
   ============================================================================ */
function renderMuayenelerTable() {
  const query = ($("searchMuayeneler").value || "").trim().toLowerCase();
  const filtered = state.muayeneler.filter((m) => {
    if (!query) return true;
    const haystack = `${m.hayvan_ad} ${m.sahip_ad_soyad} ${m.veteriner_ad_soyad} ${m.sikayet || ""} ${
      m.teshis || ""
    } ${m.tedavi || ""}`.toLowerCase();
    return haystack.includes(query);
  });

  const tbody = $("tableMuayenelerBody");
  if (filtered.length === 0) {
    tbody.innerHTML = renderEmptyRow(7, "bi-clipboard2-pulse", "Muayene kaydı bulunamadı.");
    return;
  }

  tbody.innerHTML = filtered
    .map(
      (m) => `
      <tr>
        <td class="text-nowrap small text-muted">${formatDateTimeTR(m.muayene_tarihi)}</td>
        <td>
          <div class="fw-semibold">${escapeHtml(m.hayvan_ad)} <span class="badge rounded-pill badge-soft-teal ms-1">${escapeHtml(
        m.hayvan_tur
      )}</span></div>
          <div class="small text-muted">${escapeHtml(m.sahip_ad_soyad)}</div>
        </td>
        <td>
          <div class="fw-semibold">${escapeHtml(m.veteriner_ad_soyad)}</div>
          <div class="small text-muted">${escapeHtml(m.veteriner_uzmanlik || "")}</div>
        </td>
        <td class="small">${escapeHtml(m.sikayet)}</td>
        <td>
          <div class="fw-semibold small">${textOrDash(m.teshis)}</div>
          <div class="small text-muted">${textOrDash(m.tedavi)}</div>
        </td>
        <td class="text-end fw-bold text-nowrap text-success">${formatCurrencyTR(m.ucret)}</td>
        <td class="text-end text-nowrap">
          <button
            type="button"
            class="btn btn-sm btn-outline-primary action-btn me-1"
            data-action="edit-muayene"
            data-id="${m.muayene_id}"
            title="Düzenle"
          >
            <i class="bi bi-pencil-square"></i>
          </button>
          <button
            type="button"
            class="btn btn-sm btn-outline-danger action-btn"
            data-action="delete-muayene"
            data-id="${m.muayene_id}"
            title="Sil"
          >
            <i class="bi bi-trash3"></i>
          </button>
        </td>
      </tr>
    `
    )
    .join("");
}

function openMuayeneModal(muayene = null) {
  if (state.hayvanlar.length === 0 || state.veterinerler.length === 0) {
    showToast("Muayene eklemek için en az bir hayvan ve bir veteriner kaydı gereklidir.", "error");
    return;
  }

  $("formMuayene").reset();
  populateFormDropdowns();

  if (muayene) {
    $("modalMuayeneTitle").textContent = "Muayene Kaydını Düzenle";
    $("muayeneId").value = muayene.muayene_id;
    $("muayeneHayvanId").value = String(muayene.hayvan_id);
    $("muayeneVeterinerId").value = String(muayene.veteriner_id);
    $("muayeneTarihi").value = toInputDateTime(muayene.muayene_tarihi);
    $("muayeneUcret").value = muayene.ucret ?? 0;
    $("muayeneSikayet").value = muayene.sikayet || "";
    $("muayeneTeshis").value = muayene.teshis || "";
    $("muayeneTedavi").value = muayene.tedavi || "";
  } else {
    $("modalMuayeneTitle").textContent = "Yeni Muayene Ekle";
    $("muayeneId").value = "";
    const now = new Date();
    const localIso = `${getTodayDateStr()}T${String(now.getHours()).padStart(2, "0")}:${String(
      now.getMinutes()
    ).padStart(2, "0")}`;
    $("muayeneTarihi").value = localIso;
    $("muayeneUcret").value = "0";
  }
  modals.muayene.show();
}

async function handleMuayeneSubmit(event) {
  event.preventDefault();
  const id = $("muayeneId").value;
  const tarihVal = $("muayeneTarihi").value;

  const payload = {
    hayvan_id: Number($("muayeneHayvanId").value),
    veteriner_id: Number($("muayeneVeterinerId").value),
    muayene_tarihi: tarihVal ? tarihVal.replace("T", " ") + ":00" : null,
    sikayet: $("muayeneSikayet").value.trim(),
    teshis: $("muayeneTeshis").value.trim() || null,
    tedavi: $("muayeneTedavi").value.trim() || null,
    ucret: Number($("muayeneUcret").value || 0),
  };

  await withSubmitting("btnSaveMuayene", async () => {
    if (id) {
      await apiFetch(`/api/muayeneler/${id}`, { method: "PUT", body: JSON.stringify(payload) });
      showToast("Muayene kaydı güncellendi.");
    } else {
      await apiFetch("/api/muayeneler", { method: "POST", body: JSON.stringify(payload) });
      showToast("Yeni muayene kaydı oluşturuldu.");
    }
    modals.muayene.hide();
    await loadAllData();
  }).catch((err) => showToast(err.message, "error"));
}

/* ============================================================================
   5. AŞI TAKVİMİ TABLOSU VE FORM İŞLEMLERİ
   ============================================================================ */
function renderAsilarTable() {
  const query = ($("searchAsilar").value || "").trim().toLowerCase();
  const durum = $("filterAsiDurum").value;

  const filtered = state.asilar.filter((a) => {
    const diff = diffDaysFromToday(a.sonraki_asi_tarihi);
    if (durum === "planli" && (diff === null || diff < 0)) return false;
    if (durum === "gecikti" && (diff === null || diff >= 0)) return false;
    if (durum === "tekrarsiz" && diff !== null) return false;

    if (!query) return true;
    const haystack = `${a.hayvan_ad} ${a.sahip_ad_soyad} ${a.asi_adi} ${a.veteriner_ad_soyad} ${
      a.notlar || ""
    }`.toLowerCase();
    return haystack.includes(query);
  });

  const tbody = $("tableAsilarBody");
  if (filtered.length === 0) {
    tbody.innerHTML = renderEmptyRow(7, "bi-shield-plus", "Aşı kaydı bulunamadı.");
    return;
  }

  tbody.innerHTML = filtered
    .map(
      (a) => `
      <tr>
        <td>
          <div class="fw-semibold">${escapeHtml(a.hayvan_ad)} <span class="badge rounded-pill badge-soft-teal ms-1">${escapeHtml(
        a.hayvan_tur
      )}</span></div>
          <div class="small text-muted">${escapeHtml(a.sahip_ad_soyad)}</div>
        </td>
        <td>
          <div class="fw-semibold">${escapeHtml(a.asi_adi)}</div>
          <div class="small text-muted">Doz: ${textOrDash(a.doz)}</div>
        </td>
        <td class="small">${escapeHtml(a.veteriner_ad_soyad)}</td>
        <td class="text-nowrap small">${formatDateTR(a.uygulama_tarihi)}</td>
        <td class="text-nowrap">${renderAsiStatusBadge(a.sonraki_asi_tarihi)}</td>
        <td class="small">${textOrDash(a.notlar)}</td>
        <td class="text-end text-nowrap">
          <button
            type="button"
            class="btn btn-sm btn-outline-primary action-btn me-1"
            data-action="edit-asi"
            data-id="${a.asi_id}"
            title="Düzenle"
          >
            <i class="bi bi-pencil-square"></i>
          </button>
          <button
            type="button"
            class="btn btn-sm btn-outline-danger action-btn"
            data-action="delete-asi"
            data-id="${a.asi_id}"
            title="Sil"
          >
            <i class="bi bi-trash3"></i>
          </button>
        </td>
      </tr>
    `
    )
    .join("");
}

function openAsiModal(asi = null) {
  if (state.hayvanlar.length === 0 || state.veterinerler.length === 0) {
    showToast("Aşı kaydı eklemek için en az bir hayvan ve bir veteriner kaydı gereklidir.", "error");
    return;
  }

  $("formAsi").reset();
  populateFormDropdowns();

  if (asi) {
    $("modalAsiTitle").textContent = "Aşı Kaydını Düzenle";
    $("asiId").value = asi.asi_id;
    $("asiHayvanId").value = String(asi.hayvan_id);
    $("asiVeterinerId").value = String(asi.veteriner_id);
    $("asiAdi").value = asi.asi_adi || "";
    $("asiDoz").value = asi.doz || "";
    $("asiUygulamaTarihi").value = toInputDate(asi.uygulama_tarihi);
    $("asiSonrakiTarih").value = toInputDate(asi.sonraki_asi_tarihi);
    $("asiNotlar").value = asi.notlar || "";
  } else {
    $("modalAsiTitle").textContent = "Yeni Aşı Kaydı Ekle";
    $("asiId").value = "";
    $("asiUygulamaTarihi").value = getTodayDateStr();
  }
  modals.asi.show();
}

async function handleAsiSubmit(event) {
  event.preventDefault();
  const id = $("asiId").value;

  const payload = {
    hayvan_id: Number($("asiHayvanId").value),
    veteriner_id: Number($("asiVeterinerId").value),
    asi_adi: $("asiAdi").value.trim(),
    doz: $("asiDoz").value.trim() || null,
    uygulama_tarihi: $("asiUygulamaTarihi").value || null,
    sonraki_asi_tarihi: $("asiSonrakiTarih").value || null,
    notlar: $("asiNotlar").value.trim() || null,
  };

  await withSubmitting("btnSaveAsi", async () => {
    if (id) {
      await apiFetch(`/api/asilar/${id}`, { method: "PUT", body: JSON.stringify(payload) });
      showToast("Aşı kaydı güncellendi.");
    } else {
      await apiFetch("/api/asilar", { method: "POST", body: JSON.stringify(payload) });
      showToast("Yeni aşı kaydı eklendi.");
    }
    modals.asi.hide();
    await loadAllData();
  }).catch((err) => showToast(err.message, "error"));
}

/* ============================================================================
   6. VETERİNER HEKİMLER TABLOSU VE FORM İŞLEMLERİ
   ============================================================================ */
function renderVeterinerlerTable() {
  const query = ($("searchVeterinerler").value || "").trim().toLowerCase();
  const filtered = state.veterinerler.filter((v) => {
    if (!query) return true;
    const haystack = `${v.ad_soyad} ${v.uzmanlik} ${v.telefon} ${v.eposta || ""} ${
      v.diploma_no || ""
    }`.toLowerCase();
    return haystack.includes(query);
  });

  const tbody = $("tableVeterinerlerBody");
  if (filtered.length === 0) {
    tbody.innerHTML = renderEmptyRow(8, "bi-person-badge", "Veteriner hekim kaydı bulunamadı.");
    return;
  }

  tbody.innerHTML = filtered
    .map(
      (v) => `
      <tr>
        <td class="text-muted fw-semibold">#${v.veteriner_id}</td>
        <td class="fw-semibold">${escapeHtml(v.ad_soyad)}</td>
        <td><span class="badge rounded-pill badge-soft-emerald">${escapeHtml(v.uzmanlik)}</span></td>
        <td class="text-nowrap">${escapeHtml(v.telefon)}</td>
        <td>${textOrDash(v.eposta)}</td>
        <td class="small font-monospace">${textOrDash(v.diploma_no)}</td>
        <td class="text-nowrap small">${formatDateTR(v.ise_baslama_tarihi)}</td>
        <td class="text-end text-nowrap">
          <button
            type="button"
            class="btn btn-sm btn-outline-primary action-btn me-1"
            data-action="edit-veteriner"
            data-id="${v.veteriner_id}"
            title="Düzenle"
          >
            <i class="bi bi-pencil-square"></i>
          </button>
          <button
            type="button"
            class="btn btn-sm btn-outline-danger action-btn"
            data-action="delete-veteriner"
            data-id="${v.veteriner_id}"
            title="Sil"
          >
            <i class="bi bi-trash3"></i>
          </button>
        </td>
      </tr>
    `
    )
    .join("");
}

function openVeterinerModal(veteriner = null) {
  $("formVeteriner").reset();
  if (veteriner) {
    $("modalVeterinerTitle").textContent = "Veteriner Hekimi Düzenle";
    $("veterinerId").value = veteriner.veteriner_id;
    $("veterinerAd").value = veteriner.ad || "";
    $("veterinerSoyad").value = veteriner.soyad || "";
    $("veterinerUzmanlik").value = veteriner.uzmanlik || "";
    $("veterinerTelefon").value = veteriner.telefon || "";
    $("veterinerEposta").value = veteriner.eposta || "";
    $("veterinerDiplomaNo").value = veteriner.diploma_no || "";
    $("veterinerIseBaslama").value = toInputDate(veteriner.ise_baslama_tarihi);
  } else {
    $("modalVeterinerTitle").textContent = "Yeni Veteriner Hekim Ekle";
    $("veterinerId").value = "";
    $("veterinerIseBaslama").value = getTodayDateStr();
  }
  modals.veteriner.show();
}

async function handleVeterinerSubmit(event) {
  event.preventDefault();
  const id = $("veterinerId").value;

  const payload = {
    ad: $("veterinerAd").value.trim(),
    soyad: $("veterinerSoyad").value.trim(),
    uzmanlik: $("veterinerUzmanlik").value.trim(),
    telefon: $("veterinerTelefon").value.trim(),
    eposta: $("veterinerEposta").value.trim() || null,
    diploma_no: $("veterinerDiplomaNo").value.trim() || null,
    ise_baslama_tarihi: $("veterinerIseBaslama").value || null,
  };

  await withSubmitting("btnSaveVeteriner", async () => {
    if (id) {
      await apiFetch(`/api/veterinerler/${id}`, { method: "PUT", body: JSON.stringify(payload) });
      showToast("Veteriner hekim bilgileri güncellendi.");
    } else {
      await apiFetch("/api/veterinerler", { method: "POST", body: JSON.stringify(payload) });
      showToast("Yeni veteriner hekim eklendi.");
    }
    modals.veteriner.hide();
    await loadAllData();
  }).catch((err) => showToast(err.message, "error"));
}

/* ============================================================================
   DROPDOWN DOLDURMA VE SİLME ONAY AKIŞI
   ============================================================================ */
function populateFormDropdowns() {
  const sahipOptions = state.sahipler
    .map(
      (s) =>
        `<option value="${s.sahip_id}">${escapeHtml(s.ad_soyad)} (${escapeHtml(s.telefon)})</option>`
    )
    .join("");
  $("hayvanSahipId").innerHTML =
    sahipOptions || '<option value="">Önce sahip kaydı ekleyin</option>';

  const hayvanOptions = state.hayvanlar
    .map(
      (h) =>
        `<option value="${h.hayvan_id}">${escapeHtml(h.ad)} - ${escapeHtml(h.tur)} (${escapeHtml(
          h.sahip_ad_soyad
        )})</option>`
    )
    .join("");
  $("muayeneHayvanId").innerHTML =
    hayvanOptions || '<option value="">Önce hayvan kaydı ekleyin</option>';
  $("asiHayvanId").innerHTML =
    hayvanOptions || '<option value="">Önce hayvan kaydı ekleyin</option>';

  const vetOptions = state.veterinerler
    .map(
      (v) =>
        `<option value="${v.veteriner_id}">${escapeHtml(v.ad_soyad)} (${escapeHtml(
          v.uzmanlik
        )})</option>`
    )
    .join("");
  $("muayeneVeterinerId").innerHTML =
    vetOptions || '<option value="">Önce veteriner kaydı ekleyin</option>';
  $("asiVeterinerId").innerHTML =
    vetOptions || '<option value="">Önce veteriner kaydı ekleyin</option>';
}

function requestDelete({ endpoint, message, cascadeWarning, successMessage }) {
  state.pendingDelete = { endpoint, successMessage };
  $("deleteConfirmMessage").textContent = message;

  const warningBox = $("deleteCascadeWarning");
  if (cascadeWarning) {
    $("deleteCascadeText").textContent = cascadeWarning;
    warningBox.classList.remove("d-none");
  } else {
    warningBox.classList.add("d-none");
  }

  modals.deleteConfirm.show();
}

async function confirmDelete() {
  if (!state.pendingDelete) return;
  const { endpoint, successMessage } = state.pendingDelete;

  await withSubmitting("btnConfirmDelete", async () => {
    await apiFetch(endpoint, { method: "DELETE" });
    modals.deleteConfirm.hide();
    state.pendingDelete = null;
    showToast(successMessage);
    await loadAllData();
  }).catch((err) => showToast(err.message, "error"));
}

/* ============================================================================
   NAVİGASYON VE OLAY DİNLEYİCİLERİ
   ============================================================================ */
function switchSection(sectionKey) {
  if (!SECTION_META[sectionKey]) return;
  state.activeSection = sectionKey;

  document.querySelectorAll(".section-view").forEach((el) => el.classList.add("d-none"));
  $(`section-${sectionKey}`).classList.remove("d-none");

  document.querySelectorAll(".sidebar-link").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.section === sectionKey);
  });

  $("headerTitle").textContent = SECTION_META[sectionKey].title;
  $("headerSubtitle").textContent = SECTION_META[sectionKey].subtitle;

  const offcanvasInstance = bootstrap.Offcanvas.getInstance($("sidebarOffcanvas"));
  if (offcanvasInstance) {
    offcanvasInstance.hide();
  }
}

function handleTableActionClick(event) {
  const btn = event.target.closest("[data-action]");
  if (!btn) return;

  const action = btn.dataset.action;
  const id = Number(btn.dataset.id);

  switch (action) {
    case "edit-sahip": {
      const item = state.sahipler.find((s) => s.sahip_id === id);
      if (item) openSahipModal(item);
      break;
    }
    case "delete-sahip": {
      const item = state.sahipler.find((s) => s.sahip_id === id);
      if (!item) return;
      requestDelete({
        endpoint: `/api/sahipler/${id}`,
        message: `"${item.ad_soyad}" adlı sahibi silmek istediğinize emin misiniz?`,
        cascadeWarning:
          "Bu sahibe ait tüm hayvanlar, muayeneler ve aşı kayıtları da (ON DELETE CASCADE) kalıcı olarak silinecektir.",
        successMessage: "Sahip ve ilişkili kayıtlar silindi.",
      });
      break;
    }
    case "edit-hayvan": {
      const item = state.hayvanlar.find((h) => h.hayvan_id === id);
      if (item) openHayvanModal(item);
      break;
    }
    case "delete-hayvan": {
      const item = state.hayvanlar.find((h) => h.hayvan_id === id);
      if (!item) return;
      requestDelete({
        endpoint: `/api/hayvanlar/${id}`,
        message: `"${item.ad}" adlı hayvan kaydını silmek istediğinize emin misiniz?`,
        cascadeWarning: "Bu hayvana ait tüm muayene ve aşı kayıtları da silinecektir.",
        successMessage: "Hayvan kaydı silindi.",
      });
      break;
    }
    case "edit-muayene": {
      const item = state.muayeneler.find((m) => m.muayene_id === id);
      if (item) openMuayeneModal(item);
      break;
    }
    case "delete-muayene": {
      requestDelete({
        endpoint: `/api/muayeneler/${id}`,
        message: `#${id} numaralı muayene kaydını silmek istediğinize emin misiniz?`,
        successMessage: "Muayene kaydı silindi.",
      });
      break;
    }
    case "edit-asi": {
      const item = state.asilar.find((a) => a.asi_id === id);
      if (item) openAsiModal(item);
      break;
    }
    case "delete-asi": {
      const item = state.asilar.find((a) => a.asi_id === id);
      requestDelete({
        endpoint: `/api/asilar/${id}`,
        message: `"${item ? item.asi_adi : `#${id}`}" aşı kaydını silmek istediğinize emin misiniz?`,
        successMessage: "Aşı kaydı silindi.",
      });
      break;
    }
    case "edit-veteriner": {
      const item = state.veterinerler.find((v) => v.veteriner_id === id);
      if (item) openVeterinerModal(item);
      break;
    }
    case "delete-veteriner": {
      const item = state.veterinerler.find((v) => v.veteriner_id === id);
      if (!item) return;
      requestDelete({
        endpoint: `/api/veterinerler/${id}`,
        message: `"${item.ad_soyad}" adlı veteriner hekimi silmek istediğinize emin misiniz?`,
        cascadeWarning: "Bu hekimin gerçekleştirdiği muayene ve aşı kayıtları da silinecektir.",
        successMessage: "Veteriner hekim kaydı silindi.",
      });
      break;
    }
    default:
      break;
  }
}

function openApiSettingsModal() {
  let savedValue = null;
  try {
    savedValue = localStorage.getItem(API_STORAGE_KEY);
  } catch (_err) {
    savedValue = null;
  }
  const sourceLabel = savedValue
    ? "(Tarayıcıda kayıtlı özel adres)"
    : "(Otomatik — aynı sunucu)";
  const shown = getDisplayApiUrl();
  $("currentApiUrlInfo").textContent = `${shown} ${sourceLabel}`;
  $("inputApiUrl").value = shown;
  modals.apiSettings.show();
}

async function handlePasteApiUrl() {
  if (!navigator.clipboard || !navigator.clipboard.readText) {
    showToast("Tarayıcı pano okuma izni vermedi. Lütfen kutuya Ctrl+V ile yapıştırın.", "error");
    $("inputApiUrl").focus();
    return;
  }
  try {
    const text = await navigator.clipboard.readText();
    const normalized = normalizeApiUrl(text);
    if (!normalized) {
      showToast("Panoda geçerli bir adres bulunamadı.", "error");
      return;
    }
    $("inputApiUrl").value = normalized;
    showToast("Panodaki adres yapıştırıldı.");
  } catch (_err) {
    showToast("Pano izni reddedildi. Lütfen Ctrl+V ile yapıştırın.", "error");
    $("inputApiUrl").focus();
  }
}

async function handleCopyShareLink() {
  const rawInput = normalizeApiUrl($("inputApiUrl").value);
  const useSameOrigin = !rawInput || rawInput === window.location.origin;
  const shareUrl = useSameOrigin
    ? `${window.location.origin}${window.location.pathname}`
    : `${window.location.origin}${window.location.pathname}?api=${encodeURIComponent(rawInput)}`;
  try {
    await navigator.clipboard.writeText(shareUrl);
    showToast("Bağlantı linki panoya kopyalandı.");
  } catch (_err) {
    showToast(`Bağlantı linki: ${shareUrl}`);
  }
}

async function handleApiSettingsSubmit(event) {
  event.preventDefault();
  const normalized = normalizeApiUrl($("inputApiUrl").value);
  if (!normalized || !/^https?:\/\/.+/i.test(normalized)) {
    showToast("Lütfen geçerli bir http:// veya https:// adresi girin.", "error");
    return;
  }

  currentApiBaseUrl = normalized;
  try {
    localStorage.setItem(API_STORAGE_KEY, currentApiBaseUrl);
  } catch (_err) {
    // Sessizce yoksay
  }

  updateApiUrlDisplay();
  modals.apiSettings.hide();
  await loadAllData(true);
}

async function handleResetApiUrl() {
  try {
    localStorage.removeItem(API_STORAGE_KEY);
  } catch (_err) {
    // Sessizce yoksay
  }
  currentApiBaseUrl = DEFAULT_API_BASE_URL;
  const shown = getDisplayApiUrl();
  $("inputApiUrl").value = shown;
  $("currentApiUrlInfo").textContent = `${shown} (Otomatik — aynı sunucu)`;
  updateApiUrlDisplay();
  modals.apiSettings.hide();
  await loadAllData(true);
}

function initApp() {
  currentApiBaseUrl = resolveInitialApiUrl();
  updateApiUrlDisplay();

  modals.sahip = new bootstrap.Modal($("modalSahip"));
  modals.hayvan = new bootstrap.Modal($("modalHayvan"));
  modals.muayene = new bootstrap.Modal($("modalMuayene"));
  modals.asi = new bootstrap.Modal($("modalAsi"));
  modals.veteriner = new bootstrap.Modal($("modalVeteriner"));
  modals.deleteConfirm = new bootstrap.Modal($("modalDeleteConfirm"));
  modals.apiSettings = new bootstrap.Modal($("modalApiSettings"));

  document.querySelectorAll(".sidebar-link").forEach((btn) => {
    btn.addEventListener("click", () => switchSection(btn.dataset.section));
  });

  document.querySelectorAll("[data-jump-section]").forEach((btn) => {
    btn.addEventListener("click", () => switchSection(btn.dataset.jumpSection));
  });

  $("btnRefreshAll").addEventListener("click", () => loadAllData(true));
  $("btnApiSettings").addEventListener("click", openApiSettingsModal);
  $("apiStatusBadge").addEventListener("click", openApiSettingsModal);
  $("apiStatusBadge").addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openApiSettingsModal();
    }
  });

  $("formApiSettings").addEventListener("submit", handleApiSettingsSubmit);
  $("btnPasteApiUrl").addEventListener("click", handlePasteApiUrl);
  $("btnSetLocalhost").addEventListener("click", () => {
    $("inputApiUrl").value = "http://localhost:3000";
  });
  $("btnResetApiUrl").addEventListener("click", handleResetApiUrl);
  $("btnCopyShareLink").addEventListener("click", handleCopyShareLink);

  $("btnNewSahip").addEventListener("click", () => openSahipModal());
  $("btnNewHayvan").addEventListener("click", () => openHayvanModal());
  $("btnNewMuayene").addEventListener("click", () => openMuayeneModal());
  $("btnNewAsi").addEventListener("click", () => openAsiModal());
  $("btnNewVeteriner").addEventListener("click", () => openVeterinerModal());

  $("formSahip").addEventListener("submit", handleSahipSubmit);
  $("formHayvan").addEventListener("submit", handleHayvanSubmit);
  $("formMuayene").addEventListener("submit", handleMuayeneSubmit);
  $("formAsi").addEventListener("submit", handleAsiSubmit);
  $("formVeteriner").addEventListener("submit", handleVeterinerSubmit);
  $("btnConfirmDelete").addEventListener("click", confirmDelete);

  $("searchSahipler").addEventListener("input", renderSahiplerTable);
  $("searchHayvanlar").addEventListener("input", renderHayvanlarTable);
  $("filterHayvanTur").addEventListener("change", renderHayvanlarTable);
  $("searchMuayeneler").addEventListener("input", renderMuayenelerTable);
  $("searchAsilar").addEventListener("input", renderAsilarTable);
  $("filterAsiDurum").addEventListener("change", renderAsilarTable);
  $("searchVeterinerler").addEventListener("input", renderVeterinerlerTable);

  document.querySelector("main").addEventListener("click", handleTableActionClick);

  loadAllData();
}

document.addEventListener("DOMContentLoaded", initApp);
