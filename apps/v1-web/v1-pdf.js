(() => {
  // src/js/util/ids.js
  var uid = (prefix = "") => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  var deepClone = (value) => JSON.parse(JSON.stringify(value));
  var SESSION_ID = uid("s");

  // src/js/store/browserStore.js
  var DB_NAME = "cecils-report-builder";
  var STORES = ["assessments", "kv", "blobs"];
  var BrowserStore = class {
    constructor() {
      this.db = null;
      this.memory = Object.fromEntries(STORES.map((s) => [s, /* @__PURE__ */ new Map()]));
      this.watchers = {};
      this.objectUrls = /* @__PURE__ */ new Map();
    }
    async open() {
      try {
        this.db = await new Promise((resolve, reject) => {
          const request = indexedDB.open(DB_NAME, 1);
          request.onupgradeneeded = () => {
            request.result.createObjectStore("assessments", { keyPath: "id" });
            request.result.createObjectStore("kv");
            request.result.createObjectStore("blobs");
          };
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      } catch {
        this.db = null;
      }
    }
    transaction(store2, mode, run) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(store2, mode);
        const request = run(tx.objectStore(store2));
        tx.oncomplete = () => resolve(request?.result);
        tx.onerror = () => reject(tx.error);
      });
    }
    async all(store2) {
      if (!this.db) return [...this.memory[store2].values()].map(deepClone);
      return this.transaction(store2, "readonly", (s) => s.getAll());
    }
    async get(store2, key) {
      if (!this.db) return this.memory[store2].get(key);
      return this.transaction(store2, "readonly", (s) => s.get(key));
    }
    async put(store2, value, key) {
      if (!this.db) this.memory[store2].set(key ?? value.id, store2 === "blobs" ? value : deepClone(value));
      else await this.transaction(store2, "readwrite", (s) => key === void 0 ? s.put(value) : s.put(value, key));
      this.notify(store2);
    }
    async delete(store2, key) {
      if (!this.db) this.memory[store2].delete(key);
      else await this.transaction(store2, "readwrite", (s) => s.delete(key));
      this.notify(store2);
    }
    watch(store2, callback) {
      var _a;
      ((_a = this.watchers)[store2] || (_a[store2] = [])).push(callback);
      this.all(store2).then(callback).catch(() => callback([]));
    }
    notify(store2) {
      const callbacks = this.watchers[store2];
      if (callbacks) this.all(store2).then((docs) => callbacks.forEach((cb) => cb(docs)));
    }
  };

  // src/js/store/store.js
  var ASSESSMENTS = "assessments";
  var ArtifactBackend = class {
    constructor(db, assets) {
      Object.assign(this, { db, assets, readonly: !assets });
    }
    watchAssessments(onChange, onError) {
      this.db.collection(ASSESSMENTS).onSnapshot((snap) => onChange(snap.docs.map((d) => d.data())), onError);
    }
    saveAssessment(a) {
      return this.db.doc(`${ASSESSMENTS}/${a.id}`).set(a);
    }
    deleteAssessment(id) {
      return this.db.doc(`${ASSESSMENTS}/${id}`).delete();
    }
    async loadSettings() {
      return this.getDoc("config", "settings");
    }
    saveSettings(settings) {
      return this.putDoc("config", "settings", settings);
    }
    // Database documents arrive frozen; callers get their own copies.
    async getDoc(collection, id) {
      const s = await this.db.doc(`${collection}/${id}`).get();
      return s.exists ? deepClone(s.data()) : null;
    }
    putDoc(collection, id, data) {
      return this.db.doc(`${collection}/${id}`).set(data);
    }
    async listDocs(collection) {
      return (await this.db.collection(collection).get()).docs.map((d) => deepClone(d.data()));
    }
    deleteDoc(collection, id) {
      return this.db.doc(`${collection}/${id}`).delete();
    }
    async putFile(blob, type) {
      if (!this.assets) throw { code: "not_granted", message: "You can view this report builder but not add photos to it." };
      return (await this.assets.upload(blob, { type })).id;
    }
    fileUrlNow(id) {
      return `/_blob/${id}`;
    }
    async getFile(id) {
      const response = await fetch(`/_blob/${id}`);
      if (!response.ok) throw new Error("Photo file not found");
      return response.blob();
    }
    async deleteFile(id) {
      await this.assets?.delete(id);
    }
    async storageUsage() {
      return this.assets ? (await this.assets.list()).usage : null;
    }
  };
  var POLL_MS = 8e3;
  var ServerError = class extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  };
  async function api(method, url, body, headers = {}) {
    const isBinary = body instanceof Blob;
    const response = await fetch(url, {
      method,
      headers: isBinary ? headers : { "content-type": "application/json", ...headers },
      body: body === void 0 ? void 0 : isBinary ? body : JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new ServerError(response.status, data.error || `Website error ${response.status}`);
    return data;
  }
  var ServerBackend = class {
    constructor() {
      this.readonly = false;
      this.version = null;
    }
    /** Polls a version number and refetches the list only when something changed. */
    watchAssessments(onChange, onError) {
      const load = async () => {
        const { version, assessments } = await api("GET", "/api/assessments");
        this.version = version;
        onChange(assessments);
      };
      const poll = async () => {
        if (document.visibilityState === "visible") {
          try {
            const { version } = await api("GET", "/api/assessments/version");
            if (version !== this.version) await load();
          } catch (e) {
            if (e.status === 401) onError(e);
          }
        }
        setTimeout(poll, POLL_MS);
      };
      load().then(() => setTimeout(poll, POLL_MS), onError);
    }
    saveAssessment(a) {
      return api("PUT", `/api/assessments/${a.id}`, a);
    }
    deleteAssessment(id) {
      return api("DELETE", `/api/assessments/${id}`);
    }
    async loadSettings() {
      const s = await api("GET", "/api/settings");
      return Object.keys(s).length ? s : null;
    }
    saveSettings(settings) {
      return api("PUT", "/api/settings", settings);
    }
    async getDoc(collection, id) {
      try {
        return await api("GET", `/api/docs/${collection}/${id}?optional=1`);
      } catch (e) {
        if (e.status === 404) return null;
        throw e;
      }
    }
    putDoc(collection, id, data) {
      return api("PUT", `/api/docs/${collection}/${id}`, data);
    }
    listDocs(collection) {
      return api("GET", `/api/docs/${collection}`);
    }
    async deleteDoc() {
    }
    async putFile(blob, type) {
      return (await api("POST", "/api/files", blob, { "content-type": type })).id;
    }
    fileUrlNow(id) {
      return `/files/${id}`;
    }
    async getFile(id) {
      const response = await fetch(`/files/${id}`);
      if (!response.ok) throw new Error("Photo file not found");
      return response.blob();
    }
    async deleteFile(id) {
      await api("DELETE", `/api/files/${id}`);
    }
    async storageUsage() {
      return null;
    }
  };
  async function detectWebsite() {
    try {
      const response = await fetch("/api/session", { headers: { accept: "application/json" } });
      if (!response.ok) return null;
      const session = await response.json();
      return session.app === "cecils-report-builder" ? session : null;
    } catch {
      return null;
    }
  }
  var BrowserBackend = class {
    constructor(local) {
      this.local = local;
      this.readonly = false;
    }
    watchAssessments(onChange) {
      this.local.watch(ASSESSMENTS, onChange);
    }
    saveAssessment(a) {
      return this.local.put(ASSESSMENTS, a);
    }
    deleteAssessment(id) {
      return this.local.delete(ASSESSMENTS, id);
    }
    loadSettings() {
      return this.local.get("kv", "settings");
    }
    saveSettings(settings) {
      return this.local.put("kv", { ...settings }, "settings");
    }
    // Documents share the key-value store, keyed "collection/id".
    async getDoc(collection, id) {
      return (await this.local.get("kv", `${collection}/${id}`))?.data ?? null;
    }
    putDoc(collection, id, data) {
      return this.local.put("kv", { collection, id, data }, `${collection}/${id}`);
    }
    async listDocs(collection) {
      return (await this.local.all("kv")).filter((e) => e?.collection === collection).map((e) => e.data);
    }
    deleteDoc(collection, id) {
      return this.local.delete("kv", `${collection}/${id}`);
    }
    async putFile(blob) {
      const id = uid("b");
      await this.local.put("blobs", blob, id);
      return id;
    }
    fileUrlNow(id) {
      return this.local.objectUrls.get(id) || null;
    }
    async getFile(id) {
      const blob = await this.local.get("blobs", id);
      if (!blob) throw new Error("Photo file not found");
      return blob;
    }
    async deleteFile(id) {
      await this.local.delete("blobs", id);
    }
    async storageUsage() {
      return null;
    }
  };
  var Store = class {
    constructor() {
      this.mode = "loading";
      this.backend = null;
    }
    get readonly() {
      return Boolean(this.backend?.readonly);
    }
    get isServer() {
      return this.mode === "server";
    }
    async init() {
      if (typeof window.claude?.use === "function") {
        let db = null, assets = null;
        try {
          [db, assets] = await Promise.all([window.claude.use("db"), window.claude.use("assets")]);
        } catch {
          db = null;
        }
        if (db) {
          this.backend = new ArtifactBackend(db, assets);
          this.mode = "cloud";
          return;
        }
      }
      const session = await detectWebsite();
      if (session) {
        this.backend = new ServerBackend();
        this.mode = session.authenticated ? "server" : "login";
        return;
      }
      const local = new BrowserStore();
      await local.open();
      this.backend = new BrowserBackend(local);
      this.mode = "browser";
    }
    watchAssessments(onChange, onError) {
      return this.backend.watchAssessments(onChange, onError);
    }
    saveAssessment(a) {
      return this.backend.saveAssessment(a);
    }
    deleteAssessment(id) {
      return this.backend.deleteAssessment(id);
    }
    loadSettings() {
      return this.backend.loadSettings();
    }
    saveSettings(settings) {
      return this.backend.saveSettings(settings);
    }
    getDoc(collection, id) {
      return this.backend.getDoc(collection, id);
    }
    putDoc(collection, id, data) {
      return this.backend.putDoc(collection, id, data);
    }
    listDocs(collection) {
      return this.backend.listDocs(collection);
    }
    deleteDoc(collection, id) {
      return this.backend.deleteDoc(collection, id).catch(() => {
      });
    }
    putFile(blob, type) {
      return this.backend.putFile(blob, type);
    }
    getFile(id) {
      return this.backend.getFile(id);
    }
    storageUsage() {
      return this.backend.storageUsage().catch(() => null);
    }
    /** A URL usable right now, or null when one must be created first (browser mode). */
    fileUrlNow(id) {
      return this.backend.fileUrlNow(id);
    }
    async fileUrl(id) {
      const ready = this.fileUrlNow(id);
      if (ready) return ready;
      const url = URL.createObjectURL(await this.getFile(id));
      this.backend.local.objectUrls.set(id, url);
      return url;
    }
    /** Permanent. Callers remove every reference to the id first. */
    async deleteFile(id) {
      if (!id) return;
      try {
        await this.backend.deleteFile(id);
      } catch {
      }
    }
  };
  var store = new Store();

  // src/js/config.js
  var LIBRARIES = {
    jspdf: "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
    autotable: "https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js",
    exifr: "https://cdn.jsdelivr.net/npm/exifr@7.1.3/dist/full.umd.js",
    // SheetJS with cell styles (bold header, wrapped text); the community build ignores styles.
    sheetjs: "https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js",
    heic: "https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js"
  };

  // src/js/model/templates.js
  var RATINGS = { G: "Good", F: "Fair", P: "Poor", NA: "N/A" };
  var PRIORITY_SCHEMES = {
    hml: { name: "High / Medium / Low", labels: { H: "High", M: "Medium", L: "Low" } },
    rr: { name: "Required / Recommended", labels: { REQ: "Required", REC: "Recommended" } }
  };
  var PRIORITIES = PRIORITY_SCHEMES.hml.labels;
  var PRIORITY_LABELS = { ...PRIORITY_SCHEMES.hml.labels, ...PRIORITY_SCHEMES.rr.labels };
  var PRIORITY_ORDER = { H: 0, REQ: 0, M: 1, REC: 1, L: 2 };
  var priorityScheme = (a) => PRIORITY_SCHEMES[a?.priorityScheme] ? a.priorityScheme : "hml";
  var priorityOptions = (a) => PRIORITY_SCHEMES[priorityScheme(a)].labels;
  var priorityLabel = (code) => PRIORITY_LABELS[code] || "";
  var topPriority = (a) => Object.keys(priorityOptions(a))[0];
  function sectionSentence(section) {
    switch (sectionRating(section)) {
      case "G":
        return "Observed in good condition, with minor exceptions noted below.";
      case "F":
        return "Observed in fair condition, with exceptions noted below.";
      case "P":
        return "Observed in poor condition. Deficiencies noted below require attention.";
      default:
        return "";
    }
  }
  function standardSentence(item) {
    const hasFindings = item.findings.length > 0;
    switch (item.rating) {
      case "G":
        if (item.noMaterialIssues) return "Observed in good condition. No material issues were noted.";
        return hasFindings ? "Observed in good condition, with minor exceptions noted below." : "Observed in good condition.";
      case "F":
        return item.noMaterialIssues ? "Observed in fair condition, consistent with its age and use. No material issues were noted." : "Observed in fair condition, with exceptions noted below.";
      case "P":
        return "Observed in poor condition. Deficiencies noted below require attention.";
      case "NA":
        return "Not applicable to this property.";
      default:
        return "";
    }
  }
  var RATING_SCORE = { G: 3, F: 2, P: 1 };
  function sectionRating(section) {
    if (section.rating && section.rating !== "auto") return section.rating;
    const scores = section.items.filter((item) => !item.hidden && RATING_SCORE[item.rating]).map((item) => RATING_SCORE[item.rating]);
    if (!scores.length) return "";
    const average = scores.reduce((sum, s) => sum + s, 0) / scores.length;
    if (average >= 2.5) return "G";
    return average >= 1.5 ? "F" : "P";
  }

  // src/js/model/sections.js
  var isNotDiscussed = (item) => !item.rating && !item.notes?.trim() && !item.findings.length;
  var isSectionNotDiscussed = (section) => !section.compliance && !section.summary?.trim() && section.items.every(isNotDiscussed);
  var SECTION_ADJECTIVES = { env: "building envelope", str: "structural", int: "interior", mep: "MEP", site: "site" };
  function noIssuesSentence(section) {
    const words = SECTION_ADJECTIVES[section.key] || section.title.split(/\s+/).map((w) => /^[A-Z0-9&]{2,}$/.test(w) ? w : w.toLowerCase()).join(" ");
    return `No ${words} issues were observed or reported.`;
  }

  // src/js/util/format.js
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var pad2 = (n) => String(n).padStart(2, "0");
  function parseIsoDate(iso) {
    if (!iso) return null;
    const [year, month, day] = iso.split("-").map(Number);
    return year ? new Date(year, month - 1, day) : null;
  }
  function isoDate(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }
  function formatDateLong(iso) {
    const d = parseIsoDate(iso);
    return d ? `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}` : "";
  }
  function formatDateShort(iso) {
    const d = parseIsoDate(iso);
    return d ? `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}/${d.getFullYear()}` : "";
  }
  function formatTime(hhmm) {
    if (!hhmm) return "";
    const [h, m] = hhmm.split(":").map(Number);
    return `${(h + 11) % 12 + 1}:${pad2(m)} ${h < 12 ? "AM" : "PM"}`;
  }
  var plural = (n, word, pluralWord = `${word}s`) => `${n} ${n === 1 ? word : pluralWord}`;

  // src/js/walkthrough/recordings.js
  function recordingsOf(walk) {
    if (walk?.recordings?.length) return walk.recordings;
    if (!walk?.startedAt) return [];
    return [{ index: 1, fileName: walk.fileName || "", startedAt: walk.startedAt, durationMs: walk.durationMs || 0, offsetS: 0 }];
  }

  // src/js/model/assessment.js
  var SCHEMA_VERSION = 7;
  function migrateAssessment(a) {
    var _a, _b, _c;
    if (!a || a.schema >= SCHEMA_VERSION) return a;
    if (!(a.schema >= 2)) upgradeToSchema2(a);
    for (const section of a.sections || []) {
      for (const item of section.items) {
        for (const finding of item.findings) {
          if (!finding.action) continue;
          (_a = finding.action).assignee ?? (_a.assignee = finding.action.owner || "");
          delete finding.action.owner;
        }
        if (item.addedByDraft) item.suggested = true;
        delete item.addedByDraft;
      }
    }
    a.facilityContact ?? (a.facilityContact = "");
    a.priorityScheme ?? (a.priorityScheme = "hml");
    a.actionOrder ?? (a.actionOrder = "priority");
    for (const photo of a.photos || []) photo.alsoIn ?? (photo.alsoIn = []);
    if (a.walkthrough) {
      (_b = a.walkthrough).recordings ?? (_b.recordings = recordingsOf(a.walkthrough));
      (_c = a.walkthrough).notes ?? (_c.notes = "");
    }
    for (const photo of a.photos || []) if (photo.walkId && photo.offsetMs != null) photo.recording ?? (photo.recording = 1);
    a.schema = SCHEMA_VERSION;
    return a;
  }
  function upgradeToSchema2(a) {
    for (const section of a.sections || []) {
      section.summary ?? (section.summary = section.narrative || "");
      delete section.narrative;
      for (const item of section.items) {
        item.findings ?? (item.findings = (item.issues || []).map((f) => ({ ...f, observationOnly: Boolean(f.obsOnly) })));
        item.noMaterialIssues ?? (item.noMaterialIssues = Boolean(item.nmi));
        delete item.issues;
        delete item.nmi;
        item.findings.forEach((f) => delete f.obsOnly);
      }
    }
    for (const photo of a.photos || []) {
      photo.findings ?? (photo.findings = photo.issues || []);
      photo.markup ?? (photo.markup = []);
      delete photo.issues;
    }
  }
  var itemRef = (section, item) => `${section.key}.${item.key}`;
  var visibleItems = (section) => section.items.filter((item) => !item.hidden);
  function itemNumber(sectionIndex, section, item) {
    const position = visibleItems(section).indexOf(item);
    return position < 0 ? `${sectionIndex + 1}.\u2013` : `${sectionIndex + 1}.${position + 1}`;
  }
  function findItem(a, ref) {
    if (!ref) return null;
    const [sectionKey, itemKey] = ref.split(".");
    const sectionIndex = a.sections.findIndex((s) => s.key === sectionKey);
    const section = a.sections[sectionIndex];
    const item = section?.items.find((i) => i.key === itemKey);
    return item ? { section, sectionIndex, item, ref } : null;
  }
  function listFindings(a) {
    const out = [];
    a.sections.forEach((section, sectionIndex) => {
      for (const item of visibleItems(section)) {
        item.findings.forEach((finding, k) => out.push({
          finding,
          item,
          section,
          sectionIndex,
          ref: itemRef(section, item),
          number: `${itemNumber(sectionIndex, section, item)}.${k + 1}`
        }));
      }
    });
    return out;
  }
  var compareDue = (x, y) => (x.finding.action.due || "9999").localeCompare(y.finding.action.due || "9999");
  var comparePriority = (x, y) => (PRIORITY_ORDER[x.finding.action.priority] ?? 3) - (PRIORITY_ORDER[y.finding.action.priority] ?? 3);
  var ORDER_COMPARE = {
    report: (x, y) => x.order - y.order,
    priority: (x, y) => comparePriority(x, y) || compareDue(x, y) || x.order - y.order,
    due: (x, y) => compareDue(x, y) || comparePriority(x, y) || x.order - y.order
    // no due date (TBD) last
  };
  function listActions(a) {
    const actions = listFindings(a).filter((x) => !x.finding.observationOnly).map((x, order) => ({ ...x, order }));
    actions.sort(ORDER_COMPARE[a.actionOrder] || ORDER_COMPARE.priority);
    actions.forEach((x, i) => {
      x.actionNumber = `A${i + 1}`;
    });
    return actions;
  }
  function priorityCounts(a) {
    const counts = { H: 0, M: 0, L: 0, REQ: 0, REC: 0, observations: 0 };
    for (const { finding } of listFindings(a)) {
      if (finding.observationOnly) counts.observations++;
      else if (finding.action.priority in counts) counts[finding.action.priority]++;
    }
    return counts;
  }
  function actionSummary(a) {
    const counts = priorityCounts(a);
    const total = Object.keys(priorityOptions(a)).reduce((n, code) => n + counts[code], 0);
    if (!total) return "No action items";
    const parts = Object.entries(priorityOptions(a)).filter(([code]) => counts[code]).map(([code, label]) => `${counts[code]} ${label}`);
    return `${total} action item${total === 1 ? "" : "s"}: ${parts.join(", ")}`;
  }
  var photoSortKey = (p) => p.order ?? p.takenAt ?? p.addedAt ?? 0;
  var byPhotoOrder = (x, y) => photoSortKey(x) - photoSortKey(y);
  var alsoUsedIn = (photo, place) => Boolean(photo.alsoIn?.includes(place));
  var photosOfItem = (a, ref) => a.photos.filter((p) => p.item === ref && !p.findings.length || alsoUsedIn(p, `item:${ref}`)).sort(byPhotoOrder);
  var photosOfFinding = (a, findingId) => a.photos.filter((p) => p.findings.includes(findingId) || alsoUsedIn(p, `finding:${findingId}`)).sort(byPhotoOrder);
  var overviewPhotos = (a) => a.photos.filter((p) => p.overview && !p.item && p.status !== "excluded").sort(byPhotoOrder);

  // src/js/photos/markup.js
  var TEXT_MAX = 40;
  var HALO = "rgba(0,0,0,0.45)";
  function textGeometry(shape, width, height, measure = (text, size) => text.length * size * 0.56) {
    const fontSize = Math.max(14, Math.min(width, height) * 0.045);
    const text = String(shape.text || "").slice(0, TEXT_MAX);
    const padX = fontSize * 0.45, padY = fontSize * 0.28;
    const w = measure(text, fontSize) + 2 * padX, h = fontSize + 2 * padY;
    const cx = Math.min(Math.max(shape.x1 * width, w / 2), width - w / 2);
    const cy = Math.min(Math.max(shape.y1 * height, h / 2), height - h / 2);
    return { text, fontSize, x: cx - w / 2, y: cy - h / 2, w, h, cx, cy, stroke: strokeWidth(width, height) };
  }
  function areasOf(photo) {
    const areas = [];
    (photo?.markup || []).forEach((shape, index) => {
      if (shape.type === "area") areas.push({ number: areas.length + 1, shape, index });
    });
    return areas;
  }
  var badgeInk = (color) => /^#(FFD11A|FFFFFF)$/i.test(color) ? "#111111" : "#FFFFFF";
  var strokeWidth = (width, height) => Math.max(3, Math.min(width, height) * 0.012);
  function arrowGeometry(shape, width, height) {
    const stroke = strokeWidth(width, height);
    const x1 = shape.x1 * width, y1 = shape.y1 * height, x2 = shape.x2 * width, y2 = shape.y2 * height;
    const length = Math.hypot(x2 - x1, y2 - y1) || 1;
    const ux = (x2 - x1) / length, uy = (y2 - y1) / length;
    const nx = -uy, ny = ux;
    const headLength = Math.min(stroke * 4.5, length * 0.6);
    const headHalfWidth = headLength * 0.58;
    const baseX = x2 - ux * headLength, baseY = y2 - uy * headLength;
    return {
      stroke,
      shaft: [x1, y1, baseX + ux * stroke * 0.5, baseY + uy * stroke * 0.5],
      head: [[x2, y2], [baseX + nx * headHalfWidth, baseY + ny * headHalfWidth], [baseX - nx * headHalfWidth, baseY - ny * headHalfWidth]]
    };
  }
  function ellipseGeometry(shape, width, height) {
    return {
      stroke: strokeWidth(width, height),
      cx: (shape.x1 + shape.x2) / 2 * width,
      cy: (shape.y1 + shape.y2) / 2 * height,
      rx: Math.abs(shape.x2 - shape.x1) / 2 * width,
      ry: Math.abs(shape.y2 - shape.y1) / 2 * height
    };
  }
  function areaGeometry(shape, width, height) {
    const stroke = strokeWidth(width, height);
    const x = Math.min(shape.x1, shape.x2) * width, y = Math.min(shape.y1, shape.y2) * height;
    const w = Math.abs(shape.x2 - shape.x1) * width, h = Math.abs(shape.y2 - shape.y1) * height;
    const radius = Math.max(stroke * 3.4, Math.min(width, height) * 0.03);
    const bx = Math.min(Math.max(x, radius), width - radius), by = Math.min(Math.max(y, radius), height - radius);
    return { stroke, x, y, w, h, radius, bx, by, fontSize: radius * 1.25 };
  }
  function drawMarkup(ctx, shapes, width, height) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    let areaNumber = 0;
    for (const shape of shapes) {
      if (shape.type === "area") {
        drawArea(ctx, shape, width, height, ++areaNumber);
        continue;
      }
      if (shape.type === "text") {
        drawLabel(ctx, shape, width, height);
        continue;
      }
      for (const pass of [{ color: HALO, scale: 1.9 }, { color: shape.color, scale: 1 }]) {
        ctx.strokeStyle = pass.color;
        ctx.fillStyle = pass.color;
        if (shape.type === "arrow") {
          const g = arrowGeometry(shape, width, height);
          ctx.lineWidth = g.stroke * pass.scale;
          ctx.beginPath();
          ctx.moveTo(g.shaft[0], g.shaft[1]);
          ctx.lineTo(g.shaft[2], g.shaft[3]);
          ctx.stroke();
          ctx.beginPath();
          g.head.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
          ctx.closePath();
          ctx.fill();
          if (pass.scale > 1) {
            ctx.lineWidth = g.stroke * 0.9;
            ctx.stroke();
          }
        } else {
          const g = ellipseGeometry(shape, width, height);
          ctx.lineWidth = g.stroke * pass.scale;
          ctx.beginPath();
          ctx.ellipse(g.cx, g.cy, Math.max(g.rx, 1), Math.max(g.ry, 1), 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }
  function drawArea(ctx, shape, width, height, number) {
    const g = areaGeometry(shape, width, height);
    for (const pass of [{ color: HALO, scale: 1.9 }, { color: shape.color, scale: 1 }]) {
      ctx.strokeStyle = pass.color;
      ctx.lineWidth = g.stroke * pass.scale;
      ctx.strokeRect(g.x, g.y, g.w, g.h);
    }
    ctx.beginPath();
    ctx.arc(g.bx, g.by, g.radius, 0, Math.PI * 2);
    ctx.fillStyle = shape.color;
    ctx.fill();
    ctx.lineWidth = g.stroke * 0.6;
    ctx.strokeStyle = HALO;
    ctx.stroke();
    ctx.fillStyle = badgeInk(shape.color);
    ctx.font = `700 ${g.fontSize}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(number), g.bx, g.by + g.fontSize * 0.04);
  }
  function drawLabel(ctx, shape, width, height) {
    if (!shape.text?.trim()) return;
    ctx.save();
    const font = (size) => `700 ${size}px system-ui, sans-serif`;
    const g = textGeometry(shape, width, height, (text, size) => {
      ctx.font = font(size);
      return ctx.measureText(text).width;
    });
    const r = g.h * 0.22;
    ctx.beginPath();
    ctx.moveTo(g.x + r, g.y);
    ctx.arcTo(g.x + g.w, g.y, g.x + g.w, g.y + g.h, r);
    ctx.arcTo(g.x + g.w, g.y + g.h, g.x, g.y + g.h, r);
    ctx.arcTo(g.x, g.y + g.h, g.x, g.y, r);
    ctx.arcTo(g.x, g.y, g.x + g.w, g.y, r);
    ctx.closePath();
    ctx.fillStyle = shape.color;
    ctx.fill();
    ctx.lineWidth = g.stroke * 0.6;
    ctx.strokeStyle = HALO;
    ctx.stroke();
    ctx.fillStyle = badgeInk(shape.color);
    ctx.font = font(g.fontSize);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(g.text, g.cx, g.cy + g.fontSize * 0.04);
    ctx.restore();
  }

  // src/js/util/dom.js
  var loadedScripts = {};
  function loadScript(url) {
    loadedScripts[url] || (loadedScripts[url] = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.onload = resolve;
      script.onerror = () => {
        delete loadedScripts[url];
        reject(new Error(`Could not load ${url}`));
      };
      document.head.appendChild(script);
    }));
    return loadedScripts[url];
  }
  function imageFromBlob(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("unreadable image"));
      };
      img.src = url;
    });
  }
  async function decodeBlob(blob) {
    try {
      return await createImageBitmap(blob, { imageOrientation: "from-image" });
    } catch {
      return imageFromBlob(blob);
    }
  }
  var imageWidth = (img) => img.width || img.naturalWidth;
  var imageHeight = (img) => img.height || img.naturalHeight;

  // src/js/export/pdf.js
  var PAGE = { width: 612, height: 792, margin: 54 };
  var CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin;
  var CONTENT_TOP = PAGE.margin + 18;
  var INK = [24, 33, 43];
  var MUTED = [92, 104, 116];
  var RULE = [214, 221, 227];
  var ROW_TINT = [246, 248, 249];
  var SUBTLE = [158, 167, 176];
  var TODO = { fill: [255, 244, 204], line: [230, 195, 90], ink: [122, 90, 0] };
  var RATING_COLORS = { G: [45, 122, 76], F: [161, 101, 12], P: [178, 57, 45], NA: [122, 135, 148] };
  var PHOTO_MAX_PX = 1100;
  var PHOTO_QUALITY = 0.72;
  var PARALLEL_PHOTO_LOADS = 4;
  function hexToRgb(hex) {
    const match = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    const n = match ? parseInt(match[1], 16) : 2050926;
    return [n >> 16 & 255, n >> 8 & 255, n & 255];
  }
  function pdfText(value) {
    return String(value ?? "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\u2026/g, "...").replace(/[\u2022\u00B7]/g, "-").replace(/\u203A/g, ">").replace(/\u00A0/g, " ").replace(/[^\t\n\r\x20-\x7E\u00A0-\u00FF]/g, "");
  }
  function fillPlaceholders(template, a, settings) {
    return template.replace(/\{CLIENT\}/g, a.clientName || "the client").replace(/\{COMPANY\}/g, settings.company).replace(/\{PROPERTY\}/g, a.propertyName || "the property");
  }
  var inReport = (photos) => photos.filter((p) => p.status === "report");
  function planPhotos(a, includeAppendix) {
    const allOverview = inReport(overviewPhotos(a));
    const overview = [...allOverview.filter((p) => areasOf(p).length), ...allOverview.filter((p) => !areasOf(p).length)];
    const inFindings = [];
    for (const section of a.sections.filter((s) => !s.compliance)) {
      for (const item of visibleItems(section).filter((i) => i.rating !== "NA")) {
        inFindings.push(...inReport(photosOfItem(a, itemRef(section, item))));
        for (const finding of item.findings) inFindings.push(...inReport(photosOfFinding(a, finding.id)));
      }
    }
    const closeups = new Map(overview.map((wide) => [wide.id, [...new Set(areasOf(wide).map(({ shape }) => a.photos.find((p) => p.id === shape.photoId)).filter((p) => p && p.status === "report" && !p.item && !p.overview))]]));
    const overviewInOrder = overview.flatMap((wide) => [wide, ...closeups.get(wide.id)]);
    const placed = /* @__PURE__ */ new Set([...overviewInOrder, ...inFindings]);
    const appendix = includeAppendix ? a.photos.filter((p) => p.status === "appendix" || p.status === "report" && !placed.has(p)) : [];
    const numbers = /* @__PURE__ */ new Map();
    [...overviewInOrder, ...inFindings, ...appendix].forEach((p) => {
      if (!numbers.has(p.id)) numbers.set(p.id, numbers.size + 1);
    });
    return { overview, closeups, appendix, numbers };
  }
  async function loadImage(fileId, { maxPx, jpegQuality, markup, photoSize }) {
    const image = await decodeBlob(await store.getFile(fileId));
    const scale = Math.min(1, maxPx / Math.max(imageWidth(image), imageHeight(image)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(imageWidth(image) * scale);
    canvas.height = Math.round(imageHeight(image) * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (markup?.length) {
      ctx.save();
      ctx.scale(canvas.width / photoSize.w, canvas.height / photoSize.h);
      drawMarkup(ctx, markup, photoSize.w, photoSize.h);
      ctx.restore();
    }
    return { data: canvas.toDataURL(jpegQuality ? "image/jpeg" : "image/png", jpegQuality), width: canvas.width, height: canvas.height };
  }
  async function loadPhotos(photos, onProgress) {
    const images = /* @__PURE__ */ new Map();
    const queue = photos.slice();
    let done = 0;
    const worker = async () => {
      while (queue.length) {
        const photo = queue.shift();
        try {
          images.set(photo.id, await loadImage(photo.asset, { maxPx: PHOTO_MAX_PX, jpegQuality: PHOTO_QUALITY, markup: photo.markup, photoSize: photo }));
        } catch {
        }
        onProgress(++done, photos.length);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_PHOTO_LOADS }, worker));
    return images;
  }
  var Layout = class {
    constructor(doc, accent) {
      this.doc = doc;
      this.accent = accent;
      this.y = PAGE.margin;
    }
    get bottom() {
      return PAGE.height - PAGE.margin;
    }
    newPage() {
      this.doc.addPage();
      this.y = CONTENT_TOP;
    }
    /** Starts a new page unless `height` points still fit. */
    ensureSpace(height) {
      if (this.y + height > this.bottom) this.newPage();
    }
    font(style, size, color = INK) {
      this.doc.setFont("helvetica", style);
      this.doc.setFontSize(size);
      this.doc.setTextColor(...color);
    }
    text(value, x, y, options) {
      this.doc.text(pdfText(value), x, y, options);
    }
    paragraph(value, { size = 10, style = "normal", color = INK, indent = 0, gap = 6, lineHeight = 1.38 } = {}) {
      if (!value || !String(value).trim()) return;
      this.font(style, size, color);
      for (const para of String(value).split("\n")) {
        for (const line of this.doc.splitTextToSize(pdfText(para), CONTENT_WIDTH - indent)) {
          this.ensureSpace(size * lineHeight);
          this.doc.text(line, PAGE.margin + indent, this.y + size);
          this.y += size * lineHeight;
        }
      }
      this.y += gap;
    }
    heading(value, { size = 16, color = INK, gap = 8 } = {}) {
      this.ensureSpace(size + 40);
      this.font("bold", size, color);
      this.text(value, PAGE.margin, this.y + size);
      this.y += size * 1.3 + gap;
    }
    pageTitle(value) {
      this.heading(value, { size: 18, color: this.accent, gap: 2 });
    }
    /** A small filled label, right-aligned at x by default. Returns its width. */
    badge(label, color, x, y) {
      this.font("bold", 7.5, [255, 255, 255]);
      const text = label.toUpperCase();
      const width = this.doc.getTextWidth(text) + 12;
      this.doc.setFillColor(...color);
      this.doc.roundedRect(x - width, y - 9, width, 13, 2, 2, "F");
      this.text(text, x - width + 6, y);
      return width;
    }
    rule() {
      this.doc.setDrawColor(...RULE);
      this.doc.setLineWidth(0.6);
      this.doc.line(PAGE.margin, this.y, PAGE.width - PAGE.margin, this.y);
    }
    table({ head, body, ...options }) {
      this.doc.autoTable({
        startY: this.y,
        margin: { left: PAGE.margin, right: PAGE.margin, top: CONTENT_TOP, bottom: PAGE.margin },
        theme: "grid",
        styles: { font: "helvetica", fontSize: 8.6, cellPadding: 4.5, textColor: INK, lineColor: RULE, lineWidth: 0.5, valign: "top", overflow: "linebreak" },
        headStyles: { fillColor: this.accent, textColor: 255, fontStyle: "bold", fontSize: 8 },
        alternateRowStyles: { fillColor: ROW_TINT },
        head: head.map((row) => row.map(pdfText)),
        body: body.map((row) => row.map((cell) => typeof cell === "string" ? pdfText(cell) : cell)),
        ...options
      });
      this.y = this.doc.lastAutoTable.finalY + 16;
    }
    /**
     * Photos four across, like the earlier reports, each captioned only with its
     * number (and, for a closer photo of a numbered area, which area it is).
     */
    photoGrid(photos, { images, numbers, areaRefs = /* @__PURE__ */ new Map(), columns = 4, maxHeight = 92 }) {
      const gap = 10;
      const cellWidth = (CONTENT_WIDTH - gap * (columns - 1)) / columns;
      for (let i = 0; i < photos.length; i += columns) {
        const row = photos.slice(i, i + columns).map((photo) => {
          const image = images.get(photo.id);
          const scale = image ? Math.min(cellWidth / image.width, maxHeight / image.height) : 0;
          return { photo, image, width: image ? image.width * scale : cellWidth, height: image ? image.height * scale : 60 };
        });
        const rowHeight = Math.max(...row.map((c) => c.height)) + (row.some((c) => areaRefs.has(c.photo.id)) ? 24 : 16);
        this.ensureSpace(rowHeight + 4);
        row.forEach((cell, j) => {
          const x = PAGE.margin + j * (cellWidth + gap);
          if (cell.image) {
            this.doc.addImage(cell.image.data, "JPEG", x, this.y, cell.width, cell.height, `p${cell.photo.id}`, "NONE");
            this.doc.setDrawColor(...RULE);
            this.doc.setLineWidth(0.5);
            this.doc.rect(x, this.y, cell.width, cell.height);
          } else {
            this.doc.setFillColor(240, 242, 244);
            this.doc.rect(x, this.y, cellWidth, cell.height, "F");
            this.font("normal", 7, MUTED);
            this.text("Photo unavailable", x + 6, this.y + 24);
          }
          this.font("normal", 7.5, MUTED);
          this.text(`Photo ${numbers.get(cell.photo.id)}`, x, this.y + cell.height + 10);
          if (areaRefs.has(cell.photo.id)) {
            this.font("bold", 7, MUTED);
            this.text(areaRefs.get(cell.photo.id), x, this.y + cell.height + 18);
          }
        });
        this.y += rowHeight;
      }
    }
    /**
     * A wide shot with numbered areas, printed larger, with a key to the closer
     * photo of each area beside it.
     */
    areaPhoto(photo, { a, images, numbers }) {
      const image = images.get(photo.id);
      const areas = areasOf(photo);
      const imageWidthPt = CONTENT_WIDTH * 0.62;
      const scale = image ? Math.min(imageWidthPt / image.width, 240 / image.height) : 0;
      const width = image ? image.width * scale : imageWidthPt, height = image ? image.height * scale : 120;
      const keyHeight = 16 + areas.length * 26;
      this.ensureSpace(Math.max(height, keyHeight) + 22);
      const { doc } = this;
      const top = this.y;
      if (image) {
        doc.addImage(image.data, "JPEG", PAGE.margin, top, width, height, `p${photo.id}`, "NONE");
        doc.setDrawColor(...RULE);
        doc.setLineWidth(0.5);
        doc.rect(PAGE.margin, top, width, height);
      }
      this.font("normal", 7.5, MUTED);
      this.text(`Photo ${numbers.get(photo.id)}`, PAGE.margin, top + height + 10);
      const keyX = PAGE.margin + width + 16, keyWidth = PAGE.width - PAGE.margin - keyX;
      this.font("bold", 9);
      this.text("Closer photos", keyX, top + 9);
      areas.forEach(({ number, shape }, i) => {
        const y = top + 22 + i * 26;
        const color = hexToRgb(shape.color);
        doc.setFillColor(...color);
        doc.setDrawColor(70, 70, 70);
        doc.setLineWidth(0.6);
        doc.circle(keyX + 7, y + 5, 7, "FD");
        this.font("bold", 8, /^#(FFD11A|FFFFFF)$/i.test(shape.color) ? INK : [255, 255, 255]);
        this.text(String(number), keyX + 7, y + 8, { align: "center" });
        const linked = a.photos.find((p) => p.id === shape.photoId);
        const label = linked && numbers.has(linked.id) ? `Photo ${numbers.get(linked.id)}` : linked ? "Not in the report" : "No closer photo";
        this.font("bold", 9);
        this.text(label, keyX + 20, y + 4);
        const where = linked ? findItem(a, linked.item)?.item.label || (numbers.has(linked.id) ? "Shown below" : "") : "";
        if (where) {
          this.font("normal", 7.5, MUTED);
          this.text(doc.splitTextToSize(pdfText(where), keyWidth - 20)[0], keyX + 20, y + 14);
        }
      });
      this.y = top + Math.max(height + 18, keyHeight) + 6;
    }
    /**
     * The yellow Action Recommendation box under a finding, laid out like the
     * To-do block of the earlier reports: a header line with assignee, priority
     * and due date, a rule, then the recommendation. Kept on one page.
     */
    actionBox(action, { actionNumber, priorityColor }) {
      const pad = 9, x = PAGE.margin + 10, width = CONTENT_WIDTH - 10, inner = width - 2 * pad;
      const { doc } = this;
      const pieces = [
        { text: "Action recommendation", style: "bold", color: TODO.ink },
        { text: `Assignee: ${action.assignee || "TBD"}` },
        { label: "Priority: ", text: priorityLabel(action.priority) || "Not set", style: "bold", color: priorityColor },
        { text: `Due: ${formatDateShort(action.due) || "TBD"}` }
      ];
      const SIZE = 9, SEPARATOR = "  |  ";
      const lines = [[]];
      let lineWidth = 0;
      const numberWidth = actionNumber ? 30 : 0;
      for (const piece of pieces) {
        this.font(piece.style || "normal", SIZE);
        const w = doc.getTextWidth(pdfText(piece.text)) + (piece.label ? (this.font("normal", SIZE), doc.getTextWidth(piece.label)) : 0);
        const sep = lines[lines.length - 1].length ? (this.font("normal", SIZE), doc.getTextWidth(SEPARATOR)) : 0;
        if (lineWidth + sep + w > inner - numberWidth && lines[lines.length - 1].length) {
          lines.push([]);
          lineWidth = 0;
        }
        lines[lines.length - 1].push(piece);
        lineWidth += (lines[lines.length - 1].length > 1 ? sep : 0) + w;
      }
      this.font("normal", 9.5);
      const body = doc.splitTextToSize(pdfText(action.recommendation || action.title || "See the finding above."), inner);
      const headerHeight = pad + lines.length * 12 + 4;
      const height = headerHeight + 8 + body.length * 12.5 + pad;
      this.ensureSpace(height + 8);
      doc.setFillColor(...TODO.fill);
      doc.rect(x, this.y, width, height, "F");
      let y = this.y + pad + 7;
      for (const line of lines) {
        let cx = x + pad;
        line.forEach((piece, i) => {
          if (i) {
            this.font("normal", SIZE, MUTED);
            doc.text(SEPARATOR, cx, y);
            cx += doc.getTextWidth(SEPARATOR);
          }
          if (piece.label) {
            this.font("normal", SIZE);
            doc.text(piece.label, cx, y);
            cx += doc.getTextWidth(piece.label);
          }
          this.font(piece.style || "normal", SIZE, piece.color || INK);
          doc.text(pdfText(piece.text), cx, y);
          cx += doc.getTextWidth(pdfText(piece.text));
        });
        y += 12;
      }
      if (actionNumber) {
        this.font("normal", 7.5, SUBTLE);
        doc.text(actionNumber, x + width - pad, this.y + pad + 7, { align: "right" });
      }
      const ruleY = this.y + headerHeight;
      doc.setDrawColor(...TODO.line);
      doc.setLineWidth(0.8);
      doc.line(x, ruleY, x + width, ruleY);
      y = ruleY + 8 + 9;
      this.font("normal", 9.5, MUTED);
      body.forEach((line) => {
        doc.text(line, x + pad, y);
        y += 12.5;
      });
      this.y += height + 8;
    }
  };
  function drawCover(layout, { a, settings, images, logo, cover }) {
    const { doc } = layout;
    const left = PAGE.margin;
    doc.setFillColor(...layout.accent);
    doc.rect(0, 0, PAGE.width, 132, "F");
    let nameX = left;
    if (logo) {
      const scale = Math.min(150 / logo.width, 54 / logo.height);
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(left - 6, 34, logo.width * scale + 12, logo.height * scale + 12, 3, 3, "F");
      doc.addImage(logo.data, "PNG", left, 40, logo.width * scale, logo.height * scale);
      nameX = left + logo.width * scale + 22;
    }
    layout.font("bold", 13, [255, 255, 255]);
    layout.text(settings.company, nameX, 58);
    layout.font("normal", 8.5, [255, 255, 255]);
    pdfText(settings.contact).split("\n").filter(Boolean).slice(0, 5).forEach((line, i) => doc.text(line, PAGE.width - left, 46 + i * 11.5, { align: "right" }));
    let y = 172;
    layout.font("bold", 9, MUTED);
    doc.setCharSpace(1.2);
    doc.text("PROPERTY CONDITION ASSESSMENT", left, y);
    doc.setCharSpace(0);
    y += 12;
    layout.font("bold", 26);
    for (const line of doc.splitTextToSize(pdfText(a.propertyName || "Property"), CONTENT_WIDTH).slice(0, 2)) {
      y += 30;
      doc.text(line, left, y);
    }
    y += 8;
    layout.font("normal", 10.5, MUTED);
    for (const line of pdfText(a.address).split("\n").filter(Boolean)) {
      y += 14;
      doc.text(line, left, y);
    }
    if (a.lat && a.lng) {
      y += 14;
      layout.font("normal", 9, MUTED);
      doc.text(`GPS ${Number(a.lat).toFixed(5)}, ${Number(a.lng).toFixed(5)}`, left, y);
    }
    y += 20;
    const coverImage = cover && images.get(cover.id);
    if (coverImage) {
      const scale = Math.min(CONTENT_WIDTH / coverImage.width, 250 / coverImage.height);
      const w = coverImage.width * scale, h = coverImage.height * scale;
      doc.addImage(coverImage.data, "JPEG", left + (CONTENT_WIDTH - w) / 2, y, w, h, `p${cover.id}`, "NONE");
      y += h + 22;
    }
    const reportStatus = a.status === "issued" ? `Revision ${a.revision}, issued ${formatDateLong(isoDate(new Date(a.issuedAt)))}` : "Draft, not issued";
    const facts = [
      ["Prepared for", a.clientName],
      ["Prepared by", `${a.preparedBy}, ${settings.company}`],
      ["Date of assessment", formatDateLong(a.date) + (a.time ? ` at ${formatTime(a.time)}` : "")],
      ["Property use", [a.useType, a.operator && `operated by ${a.operator}`].filter(Boolean).join(", ")],
      ["Report", reportStatus],
      ["Personnel present", a.personnel.filter((p) => p.name).map((p) => [p.name, p.title, p.org].filter(Boolean).join(", ")).join("\n")]
    ].filter(([, value]) => value);
    for (const [label, value] of facts) {
      layout.font("bold", 8, MUTED);
      doc.text(label.toUpperCase(), left, y);
      layout.font("normal", 10);
      const lines = value.split("\n").flatMap((v) => doc.splitTextToSize(pdfText(v), CONTENT_WIDTH - 130));
      doc.text(lines, left + 130, y);
      y += lines.length * 13 + 4;
    }
    layout.font("italic", 7.5, MUTED);
    doc.text(doc.splitTextToSize(pdfText(`Confidential. Prepared for the exclusive use of ${a.clientName || "the client"}. Reliance is subject to the Disclaimer and Limitations at the end of this report.`), CONTENT_WIDTH), left, PAGE.height - 40);
  }
  function drawExecutiveSummary(layout, { a, actions, priorityColors }) {
    const counts = priorityCounts(a);
    layout.newPage();
    layout.heading("Executive Summary", { size: 18, color: layout.accent, gap: 6 });
    const labels = priorityOptions(a);
    const actionSentence = actions.length ? `The assessment identified ${actionSummary(a)}${counts.observations ? `, plus ${plural(counts.observations, "observation")} that need no action` : ""}.` : "No corrective actions were identified.";
    layout.paragraph(`${a.propertyName}${a.useType ? ` (${a.useType})` : ""} was assessed on ${formatDateLong(a.date)} by ${a.preparedBy}. ${actionSentence}`, { size: 10.5 });
    layout.ensureSpace(70);
    const tiles = [...Object.entries(labels).map(([code, label]) => [label, counts[code], priorityColors[code]]), ["Observations", counts.observations, MUTED]];
    const tileWidth = (CONTENT_WIDTH - 10 * (tiles.length - 1)) / tiles.length;
    tiles.forEach(([label, value, color], i) => {
      const x = PAGE.margin + i * (tileWidth + 10);
      layout.doc.setDrawColor(...RULE);
      layout.doc.setLineWidth(0.8);
      layout.doc.roundedRect(x, layout.y, tileWidth, 56, 4, 4);
      layout.doc.setFillColor(...color);
      layout.doc.rect(x, layout.y + 4, 3, 48, "F");
      layout.font("bold", 22, color);
      layout.text(String(value), x + 14, layout.y + 30);
      layout.font("bold", 8, MUTED);
      layout.text(label.toUpperCase(), x + 14, layout.y + 46);
    });
    layout.y += 74;
    layout.heading("Overall condition by section", { size: 12, gap: 2 });
    layout.table({
      head: [["Section", "Condition", ...Object.values(labels)]],
      body: a.sections.filter((s) => !s.compliance).map((section) => {
        const rating = sectionRating(section);
        const c = Object.fromEntries(Object.keys(labels).map((code) => [code, 0]));
        actions.filter((x) => x.section.key === section.key).forEach((x) => {
          if (x.finding.action.priority in c) c[x.finding.action.priority]++;
        });
        return [section.title, rating ? RATINGS[rating] : "Not rated", ...Object.values(c).map(String)];
      }),
      columnStyles: { 0: { cellWidth: 200 }, 2: { halign: "center" }, 3: { halign: "center" }, 4: { halign: "center" } },
      didParseCell: (cell) => {
        if (cell.section !== "body" || cell.column.index !== 1) return;
        const key = Object.keys(RATINGS).find((k) => RATINGS[k] === cell.cell.raw);
        if (key) Object.assign(cell.cell.styles, { textColor: RATING_COLORS[key], fontStyle: "bold" });
      }
    });
    const urgent = actions.filter((x) => x.finding.action.priority === topPriority(a));
    if (urgent.length) {
      layout.heading("Items needing immediate attention", { size: 12, gap: 2 });
      for (const x of urgent.slice(0, 8)) {
        layout.ensureSpace(30);
        layout.doc.setFillColor(...priorityColors[topPriority(a)]);
        layout.doc.circle(PAGE.margin + 3, layout.y + 6, 2.2, "F");
        const where = `${x.section.title} > ${x.item.label}${x.finding.location ? `, ${x.finding.location}` : ""}`;
        const due = x.finding.action.due ? `. Due ${formatDateShort(x.finding.action.due)}` : "";
        layout.paragraph(`${x.actionNumber}  ${x.finding.action.title} - ${where}${due}.`, { indent: 12, gap: 3 });
      }
      layout.y += 6;
    }
    const compliance = a.sections.find((s) => s.compliance);
    if (compliance) {
      const items = visibleItems(compliance);
      layout.paragraph(`Regulatory compliance: ${items.filter((i) => i.confirmed).length} of ${items.length} items confirmed by the tenant (not scored). See the Regulatory Compliance checklist.`, { size: 9.5, color: MUTED });
    }
  }
  function drawActions(layout, { a, actions, priorityColors }) {
    layout.newPage();
    layout.pageTitle("Action Items");
    const order = { report: "in report order", priority: "by priority, then due date", due: "by due date, then priority" }[a.actionOrder] || "by priority, then due date";
    layout.paragraph(`Action items listed ${order}. Each finding in the report refers to its action item by number.`, { size: 9.5, color: MUTED });
    if (!actions.length) layout.paragraph("No corrective actions were identified.");
    else {
      layout.table({
        head: [["No.", "Priority", "Location", "Action and recommendation", "Assignee", "Due"]],
        body: actions.map((x) => [
          x.actionNumber,
          priorityLabel(x.finding.action.priority),
          `${x.section.title} > ${x.item.label}
Finding ${x.number}${x.finding.location ? `
${x.finding.location}` : ""}`,
          `${x.finding.action.title}${x.finding.action.recommendation ? `
${x.finding.action.recommendation}` : ""}`,
          x.finding.action.assignee || "TBD",
          formatDateShort(x.finding.action.due) || "TBD"
        ]),
        columnStyles: { 0: { cellWidth: 30, fontStyle: "bold" }, 1: { cellWidth: 48 }, 2: { cellWidth: 120 }, 4: { cellWidth: 80 }, 5: { cellWidth: 56 } },
        didParseCell: (cell) => {
          if (cell.section !== "body" || cell.column.index !== 1) return;
          const key = Object.keys(priorityOptions(a)).find((k) => priorityLabel(k) === cell.cell.raw);
          if (key) Object.assign(cell.cell.styles, { textColor: priorityColors[key], fontStyle: "bold" });
        }
      });
    }
    const observations = listFindings(a).filter((x) => x.finding.observationOnly);
    if (observations.length) {
      layout.heading("Observations (no action required)", { size: 12, gap: 2 });
      layout.table({
        head: [["Finding", "Location", "Observation"]],
        body: observations.map((x) => [x.number, `${x.section.title} > ${x.item.label}${x.finding.location ? `
${x.finding.location}` : ""}`, x.finding.description]),
        columnStyles: { 0: { cellWidth: 50 }, 1: { cellWidth: 150 } }
      });
    }
  }
  function drawOverviewPhotos(layout, { a, overview, closeups, photoArgs }) {
    if (!overview.length) return;
    layout.y += 4;
    layout.heading("Overview Photos", { size: 12, gap: 2 });
    const marked = overview.filter((p) => areasOf(p).length);
    for (const photo of marked) {
      layout.areaPhoto(photo, { a, ...photoArgs });
      if (closeups.get(photo.id)?.length) layout.photoGrid(closeups.get(photo.id), photoArgs);
    }
    layout.photoGrid(overview.filter((p) => !marked.includes(p)), photoArgs);
  }
  function areaReferences(overview, numbers) {
    const refs = /* @__PURE__ */ new Map();
    for (const wide of overview) {
      for (const { number, shape } of areasOf(wide)) {
        if (shape.photoId && !refs.has(shape.photoId)) refs.set(shape.photoId, `Area ${number} on Photo ${numbers.get(wide.id)}`);
      }
    }
    return refs;
  }
  function drawGeneralComments(layout, ctx) {
    const { a } = ctx;
    layout.y += 14;
    layout.ensureSpace(160);
    layout.heading("General Comments", { size: 18, color: layout.accent, gap: 4 });
    if (a.weather) layout.paragraph(`Conditions at the time of the visit: ${a.weather}`, { size: 9.5, color: MUTED, style: "italic" });
    layout.paragraph(a.generalComments || "No general comments.");
    drawOverviewPhotos(layout, ctx);
    if (a.parcels.some((p) => p.pid || p.address)) {
      layout.y += 4;
      layout.heading("Sites Observed", { size: 12, gap: 2 });
      layout.table({ head: [["Tax / parcel ID", "Address", "Description"]], body: a.parcels.map((p) => [p.pid, p.address, p.desc]), columnStyles: { 0: { cellWidth: 140, font: "courier" } } });
    }
  }
  function numberedLabel(layout, number, label, { x, y, size, color = INK, numberSize = size * 0.7 }) {
    layout.font("normal", numberSize, SUBTLE);
    layout.text(number, x, y);
    const nameX = x + layout.doc.getTextWidth(number) + numberSize * 0.6;
    layout.font("bold", size, color);
    layout.text(label, nameX, y);
    return nameX;
  }
  function drawFinding(layout, ctx, finding, findingNumber) {
    const { a, actionNumbers, priorityColors, photoArgs } = ctx;
    layout.ensureSpace(60);
    const action = finding.action;
    const barColor = finding.observationOnly ? MUTED : priorityColors[action.priority] || MUTED;
    layout.doc.setFillColor(...barColor);
    layout.doc.rect(PAGE.margin, layout.y + 1, 3, 13, "F");
    const name = finding.observationOnly ? "Observation" : action.title || "Finding";
    layout.font("bold", 10.5);
    const nameLines = layout.doc.splitTextToSize(pdfText(name), CONTENT_WIDTH - 60);
    nameLines.forEach((line, i) => layout.doc.text(line, PAGE.margin + 10, layout.y + 11 + i * 13));
    layout.font("normal", 7.5, SUBTLE);
    layout.text(findingNumber, PAGE.width - PAGE.margin, layout.y + 10, { align: "right" });
    layout.y += 6 + nameLines.length * 13;
    layout.paragraph(finding.description, { indent: 10, gap: 2 });
    if (finding.location) layout.paragraph(`Location: ${finding.location}`, { size: 9, color: MUTED, indent: 10, gap: 4 });
    const photos = inReport(photosOfFinding(a, finding.id));
    const printedEarlier = photos.filter((p) => p.findings.includes(finding.id) && p.findings[0] !== finding.id);
    if (printedEarlier.length) layout.paragraph(`See ${printedEarlier.map((p) => `Photo ${photoArgs.numbers.get(p.id)}`).join(", ")}.`, { size: 9, color: MUTED, indent: 10, gap: 4 });
    const printedHere = photos.filter((p) => !printedEarlier.includes(p));
    if (printedHere.length) {
      layout.y += 2;
      layout.photoGrid(printedHere, photoArgs);
    }
    if (finding.observationOnly) layout.paragraph("Observation only - no action required.", { size: 9, style: "italic", color: MUTED, indent: 10 });
    else layout.actionBox(action, { actionNumber: actionNumbers[finding.id], priorityColor: priorityColors[action.priority] });
    layout.y += 4;
  }
  function drawSections(layout, ctx) {
    const { a, photoArgs } = ctx;
    let firstSection = true;
    a.sections.forEach((section, si) => {
      if (section.compliance) return;
      if (firstSection) layout.newPage();
      else {
        layout.y += 18;
        layout.ensureSpace(150);
      }
      firstSection = false;
      const rating = sectionRating(section);
      numberedLabel(layout, String(si + 1), section.title, { x: PAGE.margin, y: layout.y + 18, size: 18, color: layout.accent, numberSize: 12 });
      if (rating) layout.badge(RATINGS[rating], RATING_COLORS[rating], PAGE.width - PAGE.margin, layout.y + 14);
      layout.y += 32;
      layout.paragraph(sectionSentence(section), { size: 9.5, style: "italic", color: MUTED, gap: 3 });
      layout.paragraph(isSectionNotDiscussed(section) ? noIssuesSentence(section) : section.summary);
      for (const item of visibleItems(section)) {
        const number = itemNumber(si, section, item);
        const notDiscussed = isNotDiscussed(item);
        layout.ensureSpace(item.rating === "NA" || notDiscussed ? 24 : 60);
        layout.rule();
        layout.y += 8;
        numberedLabel(layout, number, item.label, { x: PAGE.margin, y: layout.y + 11, size: 12, numberSize: 8 });
        if (notDiscussed) {
          layout.y += 20;
          if (ctx.settings.notDiscussedPrint === "text") layout.paragraph(ctx.settings.notDiscussedText, { size: 9.5, style: "italic", color: MUTED, gap: 3 });
          layout.y += 2;
          continue;
        }
        if (item.rating) layout.badge(RATINGS[item.rating], RATING_COLORS[item.rating], PAGE.width - PAGE.margin, layout.y + 10);
        layout.y += 20;
        layout.paragraph(standardSentence(item), { size: 9.5, style: "italic", color: MUTED, gap: 3 });
        if (item.rating === "NA") {
          layout.y += 4;
          continue;
        }
        layout.paragraph(item.notes);
        const ref = itemRef(section, item);
        const itemPhotos = inReport(photosOfItem(a, ref));
        if (itemPhotos.length) layout.photoGrid(itemPhotos, photoArgs);
        item.findings.forEach((finding, k) => drawFinding(layout, ctx, finding, `${number}.${k + 1}`));
        layout.y += 4;
      }
    });
  }
  function drawCompliance(layout, { a }) {
    const compliance = a.sections.find((s) => s.compliance);
    if (!compliance) return;
    layout.y += 18;
    layout.ensureSpace(200);
    layout.pageTitle("Regulatory Compliance");
    layout.paragraph("Items confirmed by the tenant or operator. These are not independently verified and are not part of the condition rating.", { size: 9.5, color: MUTED });
    layout.table({
      head: [["Item", "Tenant confirmed", "Notes"]],
      body: visibleItems(compliance).map((i) => [i.label, i.confirmed ? "Yes" : "No", i.notes || ""]),
      columnStyles: { 0: { cellWidth: 190 }, 1: { cellWidth: 90, halign: "center" } },
      didParseCell: (cell) => {
        if (cell.section === "body" && cell.column.index === 1) {
          Object.assign(cell.cell.styles, { fontStyle: "bold", textColor: cell.cell.raw === "Yes" ? RATING_COLORS.G : RATING_COLORS.F });
        }
      }
    });
  }
  function drawDisclaimer(layout, { a, settings }) {
    layout.ensureSpace(160);
    layout.y += 10;
    layout.heading("Disclaimer and Limitations", { size: 14, color: layout.accent, gap: 2 });
    layout.paragraph(fillPlaceholders(settings.disclaimer, a, settings), { size: 9, lineHeight: 1.45 });
  }
  function drawAppendix(layout, { appendix, photoArgs }) {
    if (!appendix.length) return;
    layout.newPage();
    layout.pageTitle("Additional Photos");
    layout.paragraph("Supporting photos not tied to a specific finding.", { size: 9.5, color: MUTED });
    layout.photoGrid(appendix, photoArgs);
  }
  function drawHeadersAndFooters(layout, { a, settings }) {
    const { doc } = layout;
    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page++) {
      doc.setPage(page);
      layout.font("normal", 7.5, MUTED);
      if (page > 1) {
        layout.text(a.propertyName, PAGE.margin, 34);
        layout.text(`Property Condition Assessment - ${formatDateLong(a.date)}`, PAGE.width - PAGE.margin, 34, { align: "right" });
        doc.setDrawColor(...RULE);
        doc.setLineWidth(0.5);
        doc.line(PAGE.margin, 40, PAGE.width - PAGE.margin, 40);
      }
      layout.text(`${settings.company}${a.status === "issued" ? "" : " - DRAFT"}`, PAGE.margin, PAGE.height - 24);
      layout.text(`Page ${page} of ${pages}`, PAGE.width - PAGE.margin, PAGE.height - 24, { align: "right" });
    }
    return pages;
  }
  async function buildReportPdf(assessment, settings, { includeAppendix, onProgress }) {
    const a = deepClone(assessment);
    onProgress(2, "Loading the PDF tools\u2026");
    await loadScript(LIBRARIES.jspdf);
    await loadScript(LIBRARIES.autotable);
    const { overview, closeups, appendix, numbers } = planPhotos(a, includeAppendix);
    const cover = a.photos.find((p) => p.id === a.coverPhoto) || a.photos.find((p) => numbers.has(p.id));
    const toLoad = a.photos.filter((p) => numbers.has(p.id) || p === cover);
    const images = await loadPhotos(toLoad, (done, total) => onProgress(5 + Math.round(80 * done / total), `Preparing photos ${done} of ${total}\u2026`));
    const logo = settings.logo ? await loadImage(settings.logo, { maxPx: 600 }).catch(() => null) : null;
    onProgress(88, "Laying out pages\u2026");
    const accent = hexToRgb(settings.accent);
    const layout = new Layout(new window.jspdf.jsPDF({ unit: "pt", format: "letter", compress: true }), accent);
    const ctx = {
      a,
      settings,
      images,
      logo,
      cover,
      overview,
      closeups,
      appendix,
      actions: listActions(a),
      actionNumbers: Object.fromEntries(listActions(a).map((x) => [x.finding.id, x.actionNumber])),
      priorityColors: { H: RATING_COLORS.P, M: RATING_COLORS.F, L: accent, REQ: RATING_COLORS.P, REC: RATING_COLORS.F },
      photoArgs: { images, numbers, areaRefs: areaReferences(overview, numbers) }
    };
    drawCover(layout, ctx);
    drawExecutiveSummary(layout, ctx);
    drawActions(layout, ctx);
    drawGeneralComments(layout, ctx);
    drawSections(layout, ctx);
    drawCompliance(layout, ctx);
    drawDisclaimer(layout, ctx);
    drawAppendix(layout, ctx);
    const pages = drawHeadersAndFooters(layout, ctx);
    onProgress(97, "Saving\u2026");
    return { blob: layout.doc.output("blob"), pages };
  }

  // src/js/model/phrases.js
  var DEFAULT_PHRASES = [
    ["TPO repairs", "TPO repairs should be per manufacturer specifications to protect the roof warranty. This should include proper materials including cut edge sealant usage."],
    ["Roof ponding", "Proper tapering and cricketing is needed to eliminate roof ponding."],
    ["Roof debris", "Roof debris needs clearing, including vegetation and mechanical parts."],
    ["Roof report", "A roofing report will provide needed information to determine remaining useful life. Then scope and budgets can be made (preferably for a ten year period)."],
    ["Gutters", "Gutters and downspouts need to be cleaned and in some areas reattached. Verify drains flow away from the buildings as designed."],
    ["Roof flashings", "Repair roof flashings. This is best done in conjunction with other roof repairs."],
    ["Efflorescence", "Clean efflorescence from block. If it returns, make corrections to the top of walls where rain is getting into the block system. The wall caps should have slope."],
    ["Windows at PTACs", "Repair windows at PTAC units to prevent rain intrusion."],
    ["Failed window seals", "Replace windows that have failed vacuum seals."],
    ["Ceiling stains", "After leaks have been properly repaired, stained ceiling tiles need to be replaced, and painted ceiling damage repaired."],
    ["Dust at air supply", "Verify proper filter changes are occurring. Inspect ducts as well. Keep ceiling tiles in place to prevent dust from above ceilings getting into conditioned areas."],
    ["Millwork", "Millwork repairs need to be with washable surfaces, especially in wet areas."],
    ["Plumbing leaks", "All plumbing leaks need to be investigated and repaired. Galvanized pipe and cracked cast iron pipe will need to be replaced long term."],
    ["HVAC maintenance", "Maintenance and repair of HVAC components needs improvement. Exhaust fans not operating causes test and balance issues with air pressures. Failure to service units and regularly change air filters allows dust to accumulate on ceilings near air vents."],
    ["LED lighting", "Convert all areas to LED lighting. Research the best companies to partner with and look for tax incentives and rebates."],
    ["Fire alarm", "Repairs should be made and trouble alerts and alarms need to be cleared from the alarm panel."],
    ["Asphalt", "A paving plan would be helpful to schedule crack sealing, seal coating, and striping. Maintenance and annual repairs are needed and seal coating should be scheduled."],
    ["Alligatoring", "Areas with alligatoring asphalt should be cut out, the subbase repaired, and repaved prior to seal coating. It should be a regular annual maintenance item."],
    ["Sidewalks", "Some repair to sidewalk cracks would help prevent further damage."],
    ["Tree pruning", "Prune trees overhanging roof areas. This will aid in keeping roofs clean."],
    ["Landscaping", "A landscaping and maintenance plan should be implemented for the property. Vegetation should be kept away from the buildings and windows."]
  ].map(([title, text], i) => ({ id: `ph${i + 1}`, title, text }));

  // src/js/state.js
  var DEFAULT_DISCLAIMER = "This report was prepared by {COMPANY} for the exclusive use of {CLIENT} in connection with {PROPERTY}. It is based on a visual, non-invasive walk-through of accessible areas on the date of the assessment, on information provided by site personnel, and on the conditions observed at that time. It is not an engineering study, a code-compliance review, or a warranty of the condition of the property, and concealed or latent conditions may exist that were not observed. Regulatory compliance items reflect information confirmed by the tenant or operator and were not independently verified. Any cost or timing references are opinions for planning purposes only. No other party may rely on this report without the written consent of {COMPANY} and {CLIENT}.";
  function defaultSettings() {
    return {
      company: "Cecil Ingram Properties LLC",
      contact: "",
      preparedBy: "Cecil Ingram",
      accent: "#1F4B6E",
      logo: null,
      disclaimer: DEFAULT_DISCLAIMER,
      keepOriginals: true,
      defaultPriorityScheme: "hml",
      // "hml" (High / Medium / Low) or "rr" (Required / Recommended, MPT)
      // How a subsection with no rating, notes or findings prints: "name" (its name only) or "text" (name, then notDiscussedText).
      phrases: deepClone(DEFAULT_PHRASES),
      // Cecil's standard wording (model/phrases.js)
      notDiscussedPrint: "name",
      notDiscussedText: "Not discussed during this visit."
      // sectionLists: { healthcare: [...], realestate: [...] } once Cecil edits a standard list (model/sections.js).
    };
  }
  var TEST_TOOLS_KEY = "crb.testTools";
  function readTestToolsPreference() {
    try {
      return localStorage.getItem(TEST_TOOLS_KEY) === "1";
    } catch {
      return false;
    }
  }
  function readTrayOpen() {
    try {
      return localStorage.getItem("crb.trayOpen") !== "0";
    } catch {
      return true;
    }
  }
  var state = {
    // Navigation
    view: "home",
    // "home" | "assessment" | "branding" | "upload" | "login"
    tab: "photos",
    // "details" | "photos" | "findings" | "review" | "report"
    modal: null,
    // { type: "new" | "photo" | "markup" | "picker" | "newFinding" | "delete", ... }
    // Data
    list: [],
    // every assessment, as last saved
    listLoaded: false,
    listError: null,
    // shown instead of "Loading…" if the saved list can't be read
    current: null,
    // the open assessment (a working copy; saved by save.js)
    settings: defaultSettings(),
    // Photos tab
    selection: /* @__PURE__ */ new Set(),
    lastSelected: null,
    tray: { open: readTrayOpen(), filter: "unsorted" },
    // the All photos tray (views/tray.js)
    versions: null,
    // { assessmentId, list } for the Versions list on the Report tab
    putInAlso: false,
    // photo viewer: the next tap on a place "also uses" the photo there instead of moving it
    stdTemplate: "healthcare",
    // the standard list shown in Branding & settings
    photoFilter: "unsorted",
    // "all" | "unsorted" | "overview" | "appendix" | "excluded" | "section:<key>"
    uploads: null,
    // { total, done, failed: [{name, why}], active, queue }
    // Findings tab
    renaming: null,
    // binding path of the item being renamed
    collapsedSections: {},
    // Review and report
    spelling: null,
    // { busy, error, results }
    pdf: null,
    // { busy, percent, message }
    includeAppendix: true,
    // Upload a walk-through
    walkUpload: null,
    // { phase: "choose" | "processing" | "failed", memo, photos, start, ... }
    // Misc
    loginError: null,
    armedDelete: null,
    // id of the item whose Delete button is waiting for a second click
    saveStatus: { label: "", error: false },
    storageUsage: null,
    testTools: readTestToolsPreference()
  };

  // src/crb-pdf-entry.js
  window.crbV1Pdf = {
    /**
     * Returns { blob, pages }. Settings are filled in with v1's defaults, and a
     * report saved in an older shape is upgraded in memory first, as v1's page
     * does before it prints (a frozen copy itself is never changed).
     */
    async build(assessment, savedSettings, onProgress = () => {
    }) {
      if (!store.backend) await store.init();
      const settings = { ...defaultSettings(), ...savedSettings || {} };
      return buildReportPdf(migrateAssessment(deepClone(assessment)), settings, { includeAppendix: true, onProgress });
    }
  };
})();
