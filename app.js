/* ============================================================
   Hemekonomi — app logic
   Allt körs i webbläsaren. Ingen data skickas till någon server:
   transaktioner/kvitton/kategorier sparas i localStorage, och
   eventuella bifogade kvittofiler i webbläsarens IndexedDB.
   ============================================================ */

(function () {
  "use strict";

  /* ---------------- Storage keys & defaults ---------------- */

  const LS_KEY = "hemekonomi_state_v1";
  const DB_NAME = "hemekonomi_files";
  const DB_STORE = "files";

  const DEFAULT_CATEGORIES = [
    { id: "income-salary", name: "Lön", type: "income", color: "#2a78d6", keywords: ["LÖN", "LOEN", "SALARY"] },
    { id: "income-other", name: "Övrig inkomst", type: "income", color: "#1baf7a", keywords: ["FÖRSÄKRINGSKASSAN", "CSN", "BARNBIDRAG", "ÅTERBÄRING", "SKATTEÅTERBÄRING"] },
    { id: "groceries", name: "Mat & livsmedel", type: "expense", color: "#eb6834", keywords: ["ICA", "COOP", "HEMKÖP", "WILLYS", "LIDL", "CITY GROSS", "TEMPO", "NETTO"] },
    { id: "restaurant", name: "Restaurang & café", type: "expense", color: "#eda100", keywords: ["RESTAURANG", "CAFÉ", "CAFE", "MCDONALD", " MAX ", "BURGER", "PRESSBYRÅN", "7-ELEVEN", "ESPRESSO HOUSE", "STARBUCKS", "SUSHI", "PIZZ"] },
    { id: "housing", name: "Boende", type: "expense", color: "#4a3aa7", keywords: ["HYRA", "BRF", "BOSTADSRÄTT", "BOLÅN", "AMORTERING"] },
    { id: "utilities", name: "El & uppvärmning", type: "expense", color: "#008300", keywords: ["VATTENFALL", "EON", "FORTUM", "ELLEVIO", "TIBBER", "FJÄRRVÄRME", "ELNÄT"] },
    { id: "transport", name: "Transport", type: "expense", color: "#e87ba4", keywords: ["SL ", "SJ ", "SKÅNETRAFIKEN", "VÄSTTRAFIK", "SHELL", "PREEM", "OKQ8", "CIRCLE K", "ST1", "PARKERING", "TAXI", "UBER", "TRÄNGSELSKATT"] },
    { id: "subscriptions", name: "Abonnemang & media", type: "expense", color: "#e34948", keywords: ["TELIA", "TELENOR", "HALEBOP", "COMVIQ", "NETFLIX", "SPOTIFY", "HBO", "VIAPLAY", "KIVRA", "APPLE.COM", "GOOGLE "] },
    { id: "insurance", name: "Försäkring", type: "expense", color: "#1baf7a", keywords: ["FOLKSAM", "TRYGG-HANSA", "LÄNSFÖRSÄKRINGAR", "MODERNA FÖRSÄKRINGAR", "IF FÖRSÄKRING"] },
    { id: "health", name: "Hälsa", type: "expense", color: "#eb6834", keywords: ["APOTEK", "VÅRDCENTRAL", "TANDLÄKARE", "1177"] },
    { id: "clothes", name: "Kläder", type: "expense", color: "#e87ba4", keywords: ["H&M", "H & M", "ZALANDO", "LINDEX", "KAPPAHL", "STADIUM"] },
    { id: "leisure", name: "Nöje & fritid", type: "expense", color: "#eda100", keywords: ["SF BIO", "FILMSTADEN", "SATS", "FRISKIS", "STEAM", "PLAYSTATION"] },
    { id: "children", name: "Barn", type: "expense", color: "#4a3aa7", keywords: ["FÖRSKOLA", "BARNOMSORG"] },
    { id: "savings", name: "Sparande", type: "expense", color: "#2a78d6", keywords: ["SPARKONTO", "FONDKONTO"] },
    { id: "expense-other", name: "Övrigt", type: "expense", color: "#898781", keywords: [] },
  ];

  const DEFAULT_STATE = () => ({
    transactions: [],
    receipts: [],
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c, keywords: [...c.keywords] })),
    settings: {
      dashboardMonth: currentYearMonth(),
      dashboardAll: false,
      importAccount: "Swedbank",
    },
  });

  let state = loadState();
  const objectUrls = []; // created object URLs, revoked on next receipts render

  /* ---------------- Small utilities ---------------- */

  function uid() {
    return "id_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function currentYearMonth() {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  }

  function todayISO() {
    return new Date().toISOString().slice(0, 10);
  }

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function money(n) {
    const v = Number(n) || 0;
    return v.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " kr";
  }

  function signedMoney(n) {
    const v = Number(n) || 0;
    return (v > 0 ? "+" : "") + money(v);
  }

  function downloadBlob(content, filename, type) {
    const blob = content instanceof Blob ? content : new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  let toastTimer = null;
  function toast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 3600);
  }

  /* ---------------- Parsing: numbers & dates ---------------- */

  function parseAmount(raw) {
    if (raw === null || raw === undefined) return NaN;
    let s = String(raw).trim().replace(/ /g, " ");
    if (!s) return NaN;
    s = s.replace(/(kr|SEK)/gi, "").trim();
    let neg = false;
    if (/^-/.test(s)) { neg = true; s = s.slice(1); }
    if (/-\s*$/.test(s)) { neg = true; s = s.replace(/-\s*$/, ""); }
    s = s.replace(/\s+/g, "");
    if (!s) return NaN;
    if (s.includes(",") && s.includes(".")) {
      // Assume '.' is a thousands separator when both appear, ',' is decimal.
      s = s.replace(/\./g, "").replace(",", ".");
    } else if (s.includes(",")) {
      s = s.replace(",", ".");
    }
    const n = parseFloat(s);
    if (isNaN(n)) return NaN;
    return neg ? -Math.abs(n) : n;
  }

  const SV_MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, maj: 5, jun: 6, jul: 7, aug: 8, sep: 9, okt: 10, nov: 11, dec: 12 };

  function isoDate(y, mo, d) {
    y = +y; mo = +mo; d = +d;
    if (!y || !mo || !d || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }

  function parseDate(raw, fallbackYear) {
    if (!raw) return null;
    const s = String(raw).trim().replace(/ /g, " ");
    let m;
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return isoDate(m[1], m[2], m[3]);
    if ((m = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})$/))) return isoDate(m[3], m[2], m[1]);
    if ((m = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{2})$/))) return isoDate("20" + m[3], m[2], m[1]);
    if ((m = s.match(/^(\d{1,2})[\/.](\d{1,2})$/))) return isoDate(fallbackYear || new Date().getFullYear(), m[2], m[1]);
    if ((m = s.toLowerCase().match(/^(\d{1,2})\s+([a-zåäö]{3,})\s*(\d{4})?$/))) {
      const mo = SV_MONTHS[m[2].slice(0, 3)];
      if (mo) return isoDate(m[3] || fallbackYear || new Date().getFullYear(), mo, m[1]);
    }
    return null;
  }

  /* ---------------- State persistence ---------------- */

  function loadState() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return DEFAULT_STATE();
      const parsed = JSON.parse(raw);
      const fresh = DEFAULT_STATE();
      return {
        transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
        receipts: Array.isArray(parsed.receipts) ? parsed.receipts : [],
        categories: Array.isArray(parsed.categories) && parsed.categories.length ? parsed.categories : fresh.categories,
        settings: { ...fresh.settings, ...(parsed.settings || {}) },
      };
    } catch (e) {
      console.error("Kunde inte läsa sparad data, startar tomt.", e);
      return DEFAULT_STATE();
    }
  }

  function saveState() {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
  }

  function getCategory(id) {
    const found = state.categories.find((c) => c.id === id);
    if (found) return found;
    return { id: id || "uncategorized", name: "Okategoriserat", type: "expense", color: "#898781", keywords: [] };
  }

  function autoCategorize(description, amount) {
    const desc = (description || "").toUpperCase();
    for (const cat of state.categories) {
      if (!cat.keywords || !cat.keywords.length) continue;
      for (const kw of cat.keywords) {
        if (kw && desc.includes(String(kw).toUpperCase().trim())) return cat.id;
      }
    }
    return amount >= 0 ? "income-other" : "expense-other";
  }

  function categoryOptionsHtml(selectedId) {
    const income = state.categories.filter((c) => c.type === "income");
    const expense = state.categories.filter((c) => c.type === "expense");
    const opt = (c) => `<option value="${escapeHtml(c.id)}" ${c.id === selectedId ? "selected" : ""}>${escapeHtml(c.name)}</option>`;
    return `<optgroup label="Inkomst">${income.map(opt).join("")}</optgroup><optgroup label="Utgift">${expense.map(opt).join("")}</optgroup>`;
  }

  /* ---------------- IndexedDB (receipt files) ---------------- */

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function fileSave(id, blob) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).put(blob, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  async function fileGet(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readonly");
      const req = tx.objectStore(DB_STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }
  async function fileDelete(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
  }
  function dataURLToBlob(dataUrl) {
    const [meta, b64] = dataUrl.split(",");
    const mime = (meta.match(/data:(.*?);base64/) || [, "application/octet-stream"])[1];
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  /* ============================================================
     Navigation
     ============================================================ */

  function initNav() {
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => showView(btn.dataset.view));
    });
  }

  function showView(view) {
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + view));
    if (view === "dashboard") renderDashboard();
    if (view === "transactions") renderTransactions();
    if (view === "receipts") renderReceipts();
    if (view === "categories") renderCategories();
    if (view === "data") renderData();
  }

  /* ============================================================
     Dashboard
     ============================================================ */

  function computeStats(monthFilter) {
    const rows = monthFilter ? state.transactions.filter((t) => t.date.startsWith(monthFilter)) : state.transactions.slice();
    let income = 0, expense = 0;
    const byCat = new Map();
    for (const t of rows) {
      if (t.amount >= 0) income += t.amount;
      else {
        expense += -t.amount;
        const cat = getCategory(t.category);
        byCat.set(cat.id, (byCat.get(cat.id) || 0) + -t.amount);
      }
    }
    const categoryBreakdown = [...byCat.entries()]
      .map(([id, value]) => ({ ...getCategory(id), value }))
      .sort((a, b) => b.value - a.value);
    const topExpenses = rows
      .filter((t) => t.amount < 0)
      .slice()
      .sort((a, b) => a.amount - b.amount)
      .slice(0, 5);
    return { rows, income, expense, net: income - expense, categoryBreakdown, topExpenses };
  }

  function last12Months() {
    const out = [];
    const d = new Date();
    d.setDate(1);
    for (let i = 11; i >= 0; i--) {
      const dd = new Date(d.getFullYear(), d.getMonth() - i, 1);
      const ym = dd.getFullYear() + "-" + String(dd.getMonth() + 1).padStart(2, "0");
      out.push({ ym, label: dd.toLocaleDateString("sv-SE", { month: "short", year: "2-digit" }) });
    }
    return out;
  }

  function renderDonut(segments) {
    const total = segments.reduce((s, x) => s + x.value, 0);
    const size = 176, stroke = 26, r = (size - stroke) / 2, c = 2 * Math.PI * r;
    let offset = 0;
    let svg = `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="Utgifter per kategori">`;
    if (total <= 0) {
      svg += `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" style="stroke:var(--border)" stroke-width="${stroke}" />`;
    } else {
      for (const seg of segments) {
        const frac = seg.value / total;
        const dash = frac * c;
        svg += `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" style="stroke:${seg.color}" stroke-width="${stroke}" stroke-dasharray="${dash.toFixed(2)} ${(c - dash).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${size / 2} ${size / 2})"><title>${escapeHtml(seg.name)}: ${money(seg.value)}</title></circle>`;
        offset += dash;
      }
    }
    svg += `<text x="${size / 2}" y="${size / 2 - 6}" text-anchor="middle" font-size="12" style="fill:var(--text-3)">Utgifter</text>`;
    svg += `<text x="${size / 2}" y="${size / 2 + 15}" text-anchor="middle" font-size="15" font-weight="600" style="fill:var(--text)">${money(total)}</text>`;
    svg += `</svg>`;
    return svg;
  }

  function renderTrendChart(months) {
    const w = 640, h = 220, padL = 8, padB = 26, padT = 10, padR = 8;
    const innerW = w - padL - padR, innerH = h - padT - padB;
    const max = Math.max(1, ...months.map((m) => Math.max(m.income, m.expense)));
    const groupW = innerW / months.length;
    const barW = Math.max(4, Math.min(14, groupW / 3));
    let svg = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="Inkomster och utgifter per månad" preserveAspectRatio="xMidYMid meet">`;
    for (let i = 0; i <= 3; i++) {
      const y = padT + innerH - (innerH * i) / 3;
      svg += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" style="stroke:var(--border)" stroke-width="1"/>`;
    }
    months.forEach((m, i) => {
      const gx = padL + i * groupW + groupW / 2;
      const incH = (m.income / max) * innerH;
      const expH = (m.expense / max) * innerH;
      const y0 = padT + innerH;
      svg += `<rect x="${(gx - barW - 2).toFixed(1)}" y="${(y0 - incH).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(incH, 0).toFixed(1)}" rx="3" style="fill:var(--s1)"><title>${m.label} · Inkomst: ${money(m.income)}</title></rect>`;
      svg += `<rect x="${(gx + 2).toFixed(1)}" y="${(y0 - expH).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(expH, 0).toFixed(1)}" rx="3" style="fill:var(--s8)"><title>${m.label} · Utgift: ${money(m.expense)}</title></rect>`;
      svg += `<text x="${gx.toFixed(1)}" y="${h - 6}" text-anchor="middle" font-size="10" style="fill:var(--text-3)">${escapeHtml(m.label)}</text>`;
    });
    svg += `</svg>`;
    return svg;
  }

  function renderDashboard() {
    const view = document.getElementById("view-dashboard");
    const monthInput = view.querySelector("#dash-month");
    const allBox = view.querySelector("#dash-all");
    if (monthInput && !monthInput.value) monthInput.value = state.settings.dashboardMonth;
    if (allBox) allBox.checked = state.settings.dashboardAll;

    const stats = computeStats(state.settings.dashboardAll ? null : state.settings.dashboardMonth);
    const savingsRate = stats.income > 0 ? (stats.net / stats.income) * 100 : 0;

    const monthLabel = state.settings.dashboardAll
      ? "hela perioden"
      : new Date(state.settings.dashboardMonth + "-01").toLocaleDateString("sv-SE", { month: "long", year: "numeric" });

    document.getElementById("kpi-income").textContent = money(stats.income);
    document.getElementById("kpi-expense").textContent = money(stats.expense);
    const netEl = document.getElementById("kpi-net");
    netEl.textContent = signedMoney(stats.net);
    netEl.className = "kpi-value " + (stats.net >= 0 ? "good" : "critical");
    document.getElementById("kpi-rate").textContent = stats.income > 0 ? savingsRate.toFixed(0) + " %" : "–";
    document.getElementById("kpi-period").textContent = monthLabel;

    const donutHost = document.getElementById("donut-chart");
    donutHost.innerHTML = renderDonut(stats.categoryBreakdown);

    const legendHost = document.getElementById("category-legend");
    if (!stats.categoryBreakdown.length) {
      legendHost.innerHTML = `<p class="empty-state">Inga utgifter registrerade för ${escapeHtml(monthLabel)} än.</p>`;
    } else {
      const total = stats.categoryBreakdown.reduce((s, x) => s + x.value, 0);
      legendHost.innerHTML =
        `<ul class="legend">` +
        stats.categoryBreakdown
          .map(
            (c) =>
              `<li><span class="dot" style="background:${c.color}"></span><span class="lbl">${escapeHtml(c.name)}</span><span class="val">${money(c.value)}</span><span class="pct">${total ? Math.round((c.value / total) * 100) : 0}%</span></li>`
          )
          .join("") +
        `</ul>`;
    }

    const trendHost = document.getElementById("trend-chart");
    const months = last12Months().map((m) => {
      const s = computeStats(m.ym);
      return { ...m, income: s.income, expense: s.expense };
    });
    trendHost.innerHTML = renderTrendChart(months);

    const topHost = document.getElementById("top-expenses");
    if (!stats.topExpenses.length) {
      topHost.innerHTML = `<p class="empty-state">Inga utgifter att visa.</p>`;
    } else {
      topHost.innerHTML =
        `<table><thead><tr><th>Datum</th><th>Beskrivning</th><th>Kategori</th><th class="num">Belopp</th></tr></thead><tbody>` +
        stats.topExpenses
          .map((t) => {
            const c = getCategory(t.category);
            return `<tr><td>${t.date}</td><td>${escapeHtml(t.description)}</td><td><span class="pill"><span class="dot" style="background:${c.color}"></span>${escapeHtml(c.name)}</span></td><td class="num amount-neg">${money(t.amount)}</td></tr>`;
          })
          .join("") +
        `</tbody></table>`;
    }
  }

  function initDashboard() {
    const view = document.getElementById("view-dashboard");
    view.querySelector("#dash-month").addEventListener("change", (e) => {
      state.settings.dashboardMonth = e.target.value || currentYearMonth();
      state.settings.dashboardAll = false;
      saveState();
      renderDashboard();
    });
    view.querySelector("#dash-all").addEventListener("change", (e) => {
      state.settings.dashboardAll = e.target.checked;
      saveState();
      renderDashboard();
    });
  }

  /* ============================================================
     Transaktioner: klistra in, tolka, importera, lista
     ============================================================ */

  let lastParsedRows = null; // array of arrays (raw cells) from the latest "Tolka" click

  function splitPastedText(text) {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.replace(/ /g, " ").trim())
      .filter((l) => l.length > 0);
    if (!lines.length) return [];
    const candidates = [/\t/, /;/, /\s{2,}/];
    let best = null;
    for (const re of candidates) {
      const counts = lines.map((l) => l.split(re).length);
      const max = Math.max(...counts);
      if (max < 2) continue;
      const consistent = counts.filter((c) => c === max).length / counts.length;
      if (!best || consistent > best.consistent || (consistent === best.consistent && max > best.max)) {
        best = { re, max, consistent };
      }
    }
    if (best && best.consistent >= 0.5) {
      return lines.map((l) => l.split(best.re).map((c) => c.trim()));
    }
    return lines.map((l) => [l]);
  }

  function guessColumnMapping(rows) {
    const numCols = Math.max(...rows.map((r) => r.length));
    const mapping = new Array(numCols).fill("ignore");
    const sample = rows.slice(0, Math.min(20, rows.length));
    let dateDone = false, amountDone = false, balanceDone = false;
    for (let c = 0; c < numCols; c++) {
      let dateHits = 0, amountHits = 0, total = 0;
      for (const r of sample) {
        const v = (r[c] || "").trim();
        if (!v) continue;
        total++;
        if (parseDate(v)) dateHits++;
        else if (/\d/.test(v) && /^-?[\d\s.,]+-?\s*(kr)?$/i.test(v)) amountHits++;
      }
      if (!total) continue;
      if (!dateDone && dateHits / total > 0.6) {
        mapping[c] = "date";
        dateDone = true;
      } else if (amountHits / total > 0.6) {
        if (!amountDone) { mapping[c] = "amount"; amountDone = true; }
        else if (!balanceDone) { mapping[c] = "balance"; balanceDone = true; }
      }
    }
    for (let c = 0; c < numCols; c++) {
      if (mapping[c] === "ignore") {
        const hasContent = sample.some((r) => (r[c] || "").trim().length > 0);
        if (hasContent) mapping[c] = "description";
      }
    }
    return mapping;
  }

  function renderImportPreview() {
    const host = document.getElementById("import-preview");
    if (!lastParsedRows || !lastParsedRows.length) {
      host.innerHTML = "";
      document.getElementById("import-confirm-btn").disabled = true;
      return;
    }
    const numCols = Math.max(...lastParsedRows.map((r) => r.length));
    const mapping = guessColumnMapping(lastParsedRows);
    const roleLabel = { date: "Datum", description: "Beskrivning", amount: "Belopp", balance: "Saldo", ignore: "Ignorera" };
    let html = `<p class="hint">Kontrollera att kolumnerna tolkats rätt innan du importerar (${lastParsedRows.length} rader hittade).</p>`;
    html += `<div class="mapping-row">`;
    for (let c = 0; c < numCols; c++) {
      html += `<div class="mapping-col">
        <select data-col="${c}" class="map-select">
          ${Object.entries(roleLabel).map(([v, l]) => `<option value="${v}" ${mapping[c] === v ? "selected" : ""}>${l}</option>`).join("")}
        </select>
        <div class="mapping-sample">${lastParsedRows.slice(0, 4).map((r) => `<div>${escapeHtml(r[c] ?? "")}</div>`).join("")}</div>
      </div>`;
    }
    html += `</div>`;
    host.innerHTML = html;
    document.getElementById("import-confirm-btn").disabled = false;
  }

  function currentMapping() {
    const selects = document.querySelectorAll("#import-preview .map-select");
    const mapping = [];
    selects.forEach((s) => (mapping[+s.dataset.col] = s.value));
    return mapping;
  }

  function runImport() {
    if (!lastParsedRows || !lastParsedRows.length) return;
    const mapping = currentMapping();
    const account = document.getElementById("import-account").value.trim() || "Swedbank";
    const year = new Date().getFullYear();
    const existingHashes = new Set(state.transactions.map((t) => t.hash).filter(Boolean));
    let imported = 0, duplicates = 0, skipped = 0;
    const newTx = [];

    for (const row of lastParsedRows) {
      let date = null, amount = NaN, balance = null;
      const descParts = [];
      mapping.forEach((role, c) => {
        const v = (row[c] || "").trim();
        if (!v) return;
        if (role === "date") date = parseDate(v, year);
        else if (role === "amount") amount = parseAmount(v);
        else if (role === "balance") balance = parseAmount(v);
        else if (role === "description") descParts.push(v);
      });
      const description = descParts.join(" ").trim();
      if (!date || isNaN(amount) || !description) { skipped++; continue; }
      const hash = date + "|" + description + "|" + amount.toFixed(2);
      if (existingHashes.has(hash)) { duplicates++; continue; }
      existingHashes.add(hash);
      newTx.push({
        id: uid(),
        date,
        description,
        amount,
        balance,
        category: autoCategorize(description, amount),
        account,
        source: "import",
        hash,
      });
      imported++;
    }

    state.transactions.push(...newTx);
    state.transactions.sort((a, b) => b.date.localeCompare(a.date));
    saveState();

    let msg = `${imported} transaktion${imported === 1 ? "" : "er"} importerade.`;
    if (duplicates) msg += ` ${duplicates} dubblett${duplicates === 1 ? "" : "er"} hoppades över.`;
    if (skipped) msg += ` ${skipped} rad${skipped === 1 ? "" : "er"} kunde inte tolkas.`;
    toast(msg);

    document.getElementById("import-textarea").value = "";
    lastParsedRows = null;
    renderImportPreview();
    renderTransactions();
  }

  function txFilterState() {
    return (window.__txFilters ||= { search: "", month: "", category: "", account: "" });
  }

  function renderTransactions() {
    const filters = txFilterState();
    const accountSelect = document.getElementById("tx-filter-account");
    const accounts = [...new Set(state.transactions.map((t) => t.account).filter(Boolean))].sort();
    accountSelect.innerHTML =
      `<option value="">Alla konton</option>` + accounts.map((a) => `<option value="${escapeHtml(a)}" ${filters.account === a ? "selected" : ""}>${escapeHtml(a)}</option>`).join("");

    const catSelect = document.getElementById("tx-filter-category");
    catSelect.innerHTML = `<option value="">Alla kategorier</option>` + categoryOptionsHtml(filters.category);

    const addCatSelect = document.getElementById("tx-add-category");
    if (addCatSelect) addCatSelect.innerHTML = categoryOptionsHtml(addCatSelect.value || "expense-other");

    let rows = state.transactions.slice();
    if (filters.search) {
      const q = filters.search.toLowerCase();
      rows = rows.filter((t) => t.description.toLowerCase().includes(q));
    }
    if (filters.month) rows = rows.filter((t) => t.date.startsWith(filters.month));
    if (filters.category) rows = rows.filter((t) => t.category === filters.category);
    if (filters.account) rows = rows.filter((t) => t.account === filters.account);
    rows.sort((a, b) => b.date.localeCompare(a.date));

    const host = document.getElementById("tx-table");
    if (!rows.length) {
      host.innerHTML = `<p class="empty-state">Inga transaktioner matchar filtret. Klistra in kontoutdrag ovan för att komma igång.</p>`;
    } else {
      let income = 0, expense = 0;
      const body = rows
        .map((t) => {
          if (t.amount >= 0) income += t.amount; else expense += -t.amount;
          return `<tr data-id="${t.id}">
            <td>${t.date}</td>
            <td>${escapeHtml(t.description)}</td>
            <td>${escapeHtml(t.account || "")}</td>
            <td><select class="tx-cat-select" data-id="${t.id}">${categoryOptionsHtml(t.category)}</select></td>
            <td class="num ${t.amount < 0 ? "amount-neg" : "amount-pos"}">${signedMoney(t.amount)}</td>
            <td><button class="btn secondary small tx-del" data-id="${t.id}">Ta bort</button></td>
          </tr>`;
        })
        .join("");
      host.innerHTML = `<div class="table-wrap"><table>
        <thead><tr><th>Datum</th><th>Beskrivning</th><th>Konto</th><th>Kategori</th><th class="num">Belopp</th><th></th></tr></thead>
        <tbody>${body}</tbody>
        <tfoot><tr><td colspan="4"><strong>Summa (${rows.length} rader)</strong></td>
          <td class="num"><strong>${signedMoney(income - expense)}</strong></td><td></td></tr></tfoot>
        </table></div>`;

      host.querySelectorAll(".tx-cat-select").forEach((sel) => {
        sel.addEventListener("change", () => {
          const t = state.transactions.find((x) => x.id === sel.dataset.id);
          if (t) { t.category = sel.value; saveState(); renderDashboard(); }
        });
      });
      host.querySelectorAll(".tx-del").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (!confirm("Ta bort transaktionen?")) return;
          state.transactions = state.transactions.filter((x) => x.id !== btn.dataset.id);
          saveState();
          renderTransactions();
          renderDashboard();
        });
      });
    }
  }

  function initTransactions() {
    document.getElementById("import-parse-btn").addEventListener("click", () => {
      const text = document.getElementById("import-textarea").value;
      lastParsedRows = splitPastedText(text);
      renderImportPreview();
    });
    document.getElementById("import-confirm-btn").addEventListener("click", runImport);
    document.getElementById("import-clear-btn").addEventListener("click", () => {
      document.getElementById("import-textarea").value = "";
      lastParsedRows = null;
      renderImportPreview();
    });

    document.getElementById("tx-add-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target;
      const date = f.date.value || todayISO();
      const description = f.description.value.trim();
      const amount = parseAmount(f.amount.value);
      if (!description || isNaN(amount)) { toast("Fyll i beskrivning och belopp."); return; }
      state.transactions.push({
        id: uid(),
        date,
        description,
        amount,
        category: f.category.value || autoCategorize(description, amount),
        account: f.account.value.trim() || "Manuellt",
        source: "manual",
        hash: date + "|" + description + "|" + amount.toFixed(2) + "|" + uid(),
      });
      state.transactions.sort((a, b) => b.date.localeCompare(a.date));
      saveState();
      f.reset();
      toast("Transaktion tillagd.");
      renderTransactions();
      renderDashboard();
    });
    document.getElementById("tx-add-category").innerHTML = categoryOptionsHtml("expense-other");

    document.getElementById("tx-filter-search").addEventListener("input", (e) => { txFilterState().search = e.target.value; renderTransactions(); });
    document.getElementById("tx-filter-month").addEventListener("change", (e) => { txFilterState().month = e.target.value; renderTransactions(); });
    document.getElementById("tx-filter-category").addEventListener("change", (e) => { txFilterState().category = e.target.value; renderTransactions(); });
    document.getElementById("tx-filter-account").addEventListener("change", (e) => { txFilterState().account = e.target.value; renderTransactions(); });
    document.getElementById("tx-filter-clear").addEventListener("click", () => {
      window.__txFilters = { search: "", month: "", category: "", account: "" };
      document.getElementById("tx-filter-search").value = "";
      document.getElementById("tx-filter-month").value = "";
      renderTransactions();
    });

    document.getElementById("tx-export-csv").addEventListener("click", () => {
      const rows = state.transactions.slice().sort((a, b) => b.date.localeCompare(a.date));
      exportCsv(rows, "transaktioner", ["Datum", "Beskrivning", "Konto", "Kategori", "Belopp"], (t) => [t.date, t.description, t.account || "", getCategory(t.category).name, t.amount.toFixed(2).replace(".", ",")]);
    });
  }

  function csvEscape(v) {
    v = String(v ?? "");
    if (/[;"\n]/.test(v)) v = '"' + v.replace(/"/g, '""') + '"';
    return v;
  }

  function exportCsv(rows, name, headers, mapper) {
    const lines = [headers.join(";")];
    for (const r of rows) lines.push(mapper(r).map(csvEscape).join(";"));
    downloadBlob("﻿" + lines.join("\r\n"), `${name}-${todayISO()}.csv`, "text/csv;charset=utf-8;");
    toast("CSV-fil nedladdad (öppnas direkt i Excel).");
  }

  /* ============================================================
     Kvitton
     ============================================================ */

  function quickParseReceiptText(text) {
    const dateMatch = text.match(/\b(\d{4}-\d{1,2}-\d{1,2})\b/) || text.match(/\b(\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4})\b/);
    const amountMatches = [...text.matchAll(/(-?\d[\d\s ]*[.,]\d{2})\s*(kr|SEK)?/gi)];
    let amount = null;
    if (amountMatches.length) {
      const vals = amountMatches.map((m) => parseAmount(m[1])).filter((v) => !isNaN(v)).map(Math.abs);
      if (vals.length) amount = Math.max(...vals);
    }
    const date = dateMatch ? parseDate(dateMatch[1]) : null;
    const storeLine = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 1 && l.length < 40 && !/\d{4}-\d{2}-\d{2}/.test(l) && !/^\d/.test(l));
    return { date, amount, store: storeLine || "" };
  }

  function renderReceipts() {
    objectUrls.forEach((u) => URL.revokeObjectURL(u));
    objectUrls.length = 0;

    const filters = (window.__receiptFilter ||= { month: "" });
    const monthInput = document.getElementById("receipt-filter-month");
    if (monthInput) monthInput.value = filters.month;

    const addCatSelect = document.getElementById("receipt-add-category");
    if (addCatSelect) addCatSelect.innerHTML = categoryOptionsHtml(addCatSelect.value || "expense-other");

    let rows = state.receipts.slice().sort((a, b) => b.date.localeCompare(a.date));
    if (filters.month) rows = rows.filter((r) => r.date && r.date.startsWith(filters.month));

    const host = document.getElementById("receipt-grid");
    if (!rows.length) {
      host.innerHTML = `<p class="empty-state">Inga kvitton sparade än. Lägg till ett kvitto från Kivra ovan.</p>`;
      return;
    }

    const nearbyTx = (r) =>
      state.transactions
        .filter((t) => t.amount < 0)
        .map((t) => ({ t, score: Math.abs(dateDiffDays(t.date, r.date)) * 2 + Math.abs(Math.abs(t.amount) - (r.amount || 0)) / 10 }))
        .sort((a, b) => a.score - b.score)
        .slice(0, 8);

    host.innerHTML = rows
      .map((r) => {
        const cat = getCategory(r.category);
        const linked = r.linkedTransactionId ? state.transactions.find((t) => t.id === r.linkedTransactionId) : null;
        return `<div class="receipt-card" data-id="${r.id}">
          <div class="receipt-thumb" data-thumb="${r.id}">${r.fileType && r.fileType.startsWith("image/") ? "" : "🧾"}</div>
          <div class="receipt-body">
            <div class="receipt-store">${escapeHtml(r.store || "Okänd butik")}</div>
            <div class="receipt-meta">${r.date || "–"} · <span class="pill"><span class="dot" style="background:${cat.color}"></span>${escapeHtml(cat.name)}</span></div>
            <div class="receipt-amount">${r.amount != null ? money(r.amount) : "–"}</div>
            ${r.note ? `<div class="receipt-meta">${escapeHtml(r.note)}</div>` : ""}
            <select class="receipt-link-select" data-id="${r.id}">
              <option value="">${linked ? "Koppla bort transaktion" : "Länka till transaktion…"}</option>
              ${nearbyTx(r).map(({ t }) => `<option value="${t.id}" ${linked && linked.id === t.id ? "selected" : ""}>${t.date} · ${escapeHtml(t.description).slice(0, 30)} · ${money(t.amount)}</option>`).join("")}
            </select>
            <div class="receipt-actions">
              ${r.fileId ? `<button class="btn secondary small receipt-open" data-id="${r.id}">Öppna fil</button>` : ""}
              <button class="btn danger small receipt-del" data-id="${r.id}">Ta bort</button>
            </div>
          </div>
        </div>`;
      })
      .join("");

    // async thumbnails for images
    rows.forEach(async (r) => {
      if (r.fileId && r.fileType && r.fileType.startsWith("image/")) {
        const blob = await fileGet(r.fileId);
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        objectUrls.push(url);
        const el = host.querySelector(`[data-thumb="${r.id}"]`);
        if (el) el.innerHTML = `<img src="${url}" alt="Kvitto: ${escapeHtml(r.store || "")}">`;
      }
    });

    host.querySelectorAll(".receipt-del").forEach((btn) =>
      btn.addEventListener("click", async () => {
        if (!confirm("Ta bort kvittot?")) return;
        const r = state.receipts.find((x) => x.id === btn.dataset.id);
        state.receipts = state.receipts.filter((x) => x.id !== btn.dataset.id);
        saveState();
        if (r && r.fileId) await fileDelete(r.fileId);
        renderReceipts();
      })
    );
    host.querySelectorAll(".receipt-open").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const r = state.receipts.find((x) => x.id === btn.dataset.id);
        if (!r || !r.fileId) return;
        const blob = await fileGet(r.fileId);
        if (!blob) { toast("Filen kunde inte hittas."); return; }
        const url = URL.createObjectURL(blob);
        window.open(url, "_blank");
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      })
    );
    host.querySelectorAll(".receipt-link-select").forEach((sel) =>
      sel.addEventListener("change", () => {
        const r = state.receipts.find((x) => x.id === sel.dataset.id);
        if (r) { r.linkedTransactionId = sel.value || null; saveState(); }
      })
    );
  }

  function dateDiffDays(a, b) {
    if (!a || !b) return 999;
    return Math.round((new Date(a) - new Date(b)) / 86400000);
  }

  function initReceipts() {
    document.getElementById("receipt-add-category").innerHTML = categoryOptionsHtml("expense-other");

    document.getElementById("receipt-quickparse-btn").addEventListener("click", () => {
      const text = document.getElementById("receipt-quickparse-text").value;
      if (!text.trim()) return;
      const guess = quickParseReceiptText(text);
      const f = document.getElementById("receipt-add-form");
      if (guess.date) f.date.value = guess.date;
      if (guess.amount != null) f.amount.value = guess.amount;
      if (guess.store) f.store.value = guess.store;
      toast("Förslag inlagt i formuläret – kontrollera innan du sparar.");
    });

    document.getElementById("receipt-add-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.target;
      const store = f.store.value.trim();
      const date = f.date.value || todayISO();
      const amount = f.amount.value ? Math.abs(parseAmount(f.amount.value)) : null;
      const file = f.file.files[0];
      const receipt = {
        id: uid(),
        date,
        store,
        amount,
        category: f.category.value || "expense-other",
        note: f.note.value.trim(),
        linkedTransactionId: null,
        fileId: null,
        fileName: null,
        fileType: null,
      };
      if (file) {
        receipt.fileId = uid();
        receipt.fileName = file.name;
        receipt.fileType = file.type;
        await fileSave(receipt.fileId, file);
      }
      state.receipts.push(receipt);
      saveState();
      f.reset();
      document.getElementById("receipt-quickparse-text").value = "";
      toast("Kvitto sparat.");
      renderReceipts();
    });

    document.getElementById("receipt-filter-month").addEventListener("change", (e) => {
      (window.__receiptFilter ||= {}).month = e.target.value;
      renderReceipts();
    });

    document.getElementById("receipt-export-csv").addEventListener("click", () => {
      const rows = state.receipts.slice().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
      exportCsv(rows, "kvitton", ["Datum", "Butik", "Belopp", "Kategori", "Anteckning"], (r) => [r.date || "", r.store || "", r.amount != null ? r.amount.toFixed(2).replace(".", ",") : "", getCategory(r.category).name, r.note || ""]);
    });
  }

  /* ============================================================
     Kategorier
     ============================================================ */

  function renderCategories() {
    const host = document.getElementById("category-table");
    const rows = state.categories
      .map(
        (c) => `<tr data-id="${c.id}">
          <td><input type="text" class="cat-name" value="${escapeHtml(c.name)}" data-id="${c.id}"></td>
          <td><select class="cat-type" data-id="${c.id}">
            <option value="expense" ${c.type === "expense" ? "selected" : ""}>Utgift</option>
            <option value="income" ${c.type === "income" ? "selected" : ""}>Inkomst</option>
          </select></td>
          <td><input type="color" class="cat-color" value="${c.color}" data-id="${c.id}"></td>
          <td><input type="text" class="cat-keywords" value="${escapeHtml((c.keywords || []).join(", "))}" data-id="${c.id}" placeholder="t.ex. ICA, COOP"></td>
          <td><button class="btn secondary small cat-del" data-id="${c.id}">Ta bort</button></td>
        </tr>`
      )
      .join("");
    host.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Namn</th><th>Typ</th><th>Färg</th><th>Nyckelord (för autokategorisering)</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;

    host.querySelectorAll(".cat-name").forEach((el) => el.addEventListener("change", () => { getCategory(el.dataset.id).name = el.value.trim() || "Okänd"; saveState(); renderTransactions(); renderDashboard(); }));
    host.querySelectorAll(".cat-type").forEach((el) => el.addEventListener("change", () => { getCategory(el.dataset.id).type = el.value; saveState(); }));
    host.querySelectorAll(".cat-color").forEach((el) => el.addEventListener("change", () => { getCategory(el.dataset.id).color = el.value; saveState(); renderDashboard(); }));
    host.querySelectorAll(".cat-keywords").forEach((el) =>
      el.addEventListener("change", () => {
        getCategory(el.dataset.id).keywords = el.value.split(",").map((s) => s.trim()).filter(Boolean);
        saveState();
      })
    );
    host.querySelectorAll(".cat-del").forEach((el) =>
      el.addEventListener("click", () => {
        if (!confirm("Ta bort kategorin? Transaktioner med denna kategori blir Okategoriserade.")) return;
        state.categories = state.categories.filter((c) => c.id !== el.dataset.id);
        saveState();
        renderCategories();
        renderTransactions();
        renderDashboard();
      })
    );
  }

  function initCategories() {
    document.getElementById("category-add-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target;
      const name = f.name.value.trim();
      if (!name) return;
      const palette = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#4a3aa7", "#e34948"];
      state.categories.push({
        id: uid(),
        name,
        type: f.type.value,
        color: palette[state.categories.length % palette.length],
        keywords: f.keywords.value.split(",").map((s) => s.trim()).filter(Boolean),
      });
      saveState();
      f.reset();
      toast("Kategori tillagd.");
      renderCategories();
    });
  }

  /* ============================================================
     Data & export / backup
     ============================================================ */

  async function exportBackup() {
    const receiptsWithFiles = await Promise.all(
      state.receipts.map(async (r) => {
        if (!r.fileId) return r;
        const blob = await fileGet(r.fileId);
        if (!blob) return r;
        const fileData = await blobToBase64(blob);
        return { ...r, fileData };
      })
    );
    const payload = {
      app: "hemekonomi",
      version: 1,
      exportedAt: new Date().toISOString(),
      transactions: state.transactions,
      receipts: receiptsWithFiles,
      categories: state.categories,
    };
    downloadBlob(JSON.stringify(payload, null, 2), `hemekonomi-backup-${todayISO()}.json`, "application/json");
    toast("Säkerhetskopia nedladdad.");
  }

  async function importBackup(file) {
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch (e) {
      toast("Kunde inte läsa filen – är det en giltig säkerhetskopia?");
      return;
    }
    if (!confirm("Detta ersätter all nuvarande data i verktyget med innehållet i filen. Fortsätta?")) return;

    const newReceipts = [];
    for (const r of data.receipts || []) {
      if (r.fileData) {
        const { fileData, ...rest } = r;
        try {
          await fileSave(rest.fileId, dataURLToBlob(fileData));
        } catch (e) { /* skip file if it fails, keep metadata */ }
        newReceipts.push(rest);
      } else {
        newReceipts.push(r);
      }
    }
    state.transactions = Array.isArray(data.transactions) ? data.transactions : [];
    state.receipts = newReceipts;
    state.categories = Array.isArray(data.categories) && data.categories.length ? data.categories : DEFAULT_STATE().categories;
    saveState();
    toast("Säkerhetskopia importerad.");
    renderAll();
  }

  function renderData() {
    document.getElementById("data-counts").textContent =
      `${state.transactions.length} transaktioner, ${state.receipts.length} kvitton, ${state.categories.length} kategorier sparade lokalt i den här webbläsaren.`;
  }

  function initData() {
    document.getElementById("backup-export-btn").addEventListener("click", exportBackup);
    document.getElementById("backup-import-input").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (file) importBackup(file);
      e.target.value = "";
    });
    document.getElementById("export-all-tx-btn").addEventListener("click", () => {
      const rows = state.transactions.slice().sort((a, b) => b.date.localeCompare(a.date));
      exportCsv(rows, "transaktioner", ["Datum", "Beskrivning", "Konto", "Kategori", "Belopp"], (t) => [t.date, t.description, t.account || "", getCategory(t.category).name, t.amount.toFixed(2).replace(".", ",")]);
    });
    document.getElementById("export-all-receipts-btn").addEventListener("click", () => {
      const rows = state.receipts.slice().sort((a, b) => (b.date || "").localeCompare(a.date || ""));
      exportCsv(rows, "kvitton", ["Datum", "Butik", "Belopp", "Kategori", "Anteckning"], (r) => [r.date || "", r.store || "", r.amount != null ? r.amount.toFixed(2).replace(".", ",") : "", getCategory(r.category).name, r.note || ""]);
    });
    document.getElementById("wipe-data-btn").addEventListener("click", async () => {
      if (!confirm("Detta raderar ALLA transaktioner, kvitton och kategorier permanent. Fortsätta?")) return;
      if (!confirm("Är du helt säker? Detta går inte att ångra.")) return;
      localStorage.removeItem(LS_KEY);
      try { indexedDB.deleteDatabase(DB_NAME); } catch (e) {}
      location.reload();
    });
  }

  /* ============================================================
     Init
     ============================================================ */

  function renderAll() {
    renderDashboard();
    renderTransactions();
    renderReceipts();
    renderCategories();
    renderData();
  }

  document.addEventListener("DOMContentLoaded", () => {
    initNav();
    initDashboard();
    initTransactions();
    initReceipts();
    initCategories();
    initData();
    renderDashboard();
  });
})();
