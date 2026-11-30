/*
 * The "PDFs & backup" page: issued reports with their PDFs, a full backup,
 * and importing a backup (v1's .json, or this app's .tar).
 * Everything comes from the API; this page holds no data itself.
 */
(() => {
  const $ = (id) => document.getElementById(id);
  const escape = (text) => String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const formatDate = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
    return m ? `${m[2]}/${m[3]}/${m[1]}` : "";
  };
  const formatWhen = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }); };
  const mb = (bytes) => `${(bytes / 1_048_576).toFixed(1)} MB`;

  function setStatus(element, text, kind = "ok") {
    element.className = `status ${kind}`;
    element.textContent = text;
  }

  async function api(url) {
    const response = await fetch(url, { headers: { accept: "application/json" } });
    if (response.status === 401) { location.href = "/"; throw new Error("Sign in first."); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `The website answered ${response.status}.`);
    return data;
  }

  /* ---------- Issued reports ---------- */
  async function loadIssued() {
    const list = $("issuedList");
    try {
      const { issued } = await api("/api/issued");
      if (!issued.length) {
        list.innerHTML = '<li class="muted">No reports issued yet. Issue one from its Review tab; its PDF is saved here.</li>';
        return;
      }
      list.innerHTML = issued.map((r) => {
        const key = `${escape(r.reportId)}/${r.revision}`;
        const pdf = r.pdf
          ? `<a class="btn primary" href="/api/issued/${key}/pdf" data-download>Download PDF</a><span class="muted small">${r.pdf.pages ? `${r.pdf.pages} pages, ` : ""}${mb(r.pdf.bytes)}</span>`
          : `<button class="btn" type="button" data-make="${key}">Make the PDF</button><span class="muted small">Not saved yet</span>`;
        return `<li class="item"><div class="what"><strong>${escape(r.propertyName || "Untitled")}</strong>
          <span class="muted small">${escape(formatDate(r.date))} · Rev ${r.revision} · issued ${escape(formatWhen(r.issuedAt))}${r.clientName ? ` · ${escape(r.clientName)}` : ""}</span></div>${pdf}</li>`;
      }).join("");
    } catch (error) {
      list.innerHTML = "";
      setStatus($("issuedStatus"), `Couldn't load the issued reports: ${error.message}`, "error");
    }
  }

  $("issuedList").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-make]");
    if (!button) return;
    const [id, revision] = button.dataset.make.split("/");
    button.disabled = true;
    const status = $("issuedStatus");
    try {
      await window.crbIssuedPdf.make(id, Number(revision), (percent, message) => { button.textContent = `${message} ${percent}%`; });
      setStatus(status, "PDF saved.");
    } catch (error) {
      setStatus(status, `The PDF wasn't saved: ${error.message}`, "error");
    }
    await loadIssued();
  });

  /* ---------- Import ---------- */
  const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  function describeImport(r) {
    const lines = [];
    lines.push(r.reports.added ? `Imported ${count(r.reports.added, "report")}.` : "No new reports in this file.");
    if (r.reports.alreadyHere) lines.push(`${count(r.reports.alreadyHere, "report was", "reports were")} already here and left as they are.`);
    if (r.issued.added) lines.push(`${count(r.issued.added, "issued revision")} added to Issued reports.`);
    if (r.files.added) lines.push(`${count(r.files.added, "photo or PDF", "photos and PDFs")} added.`);
    if (r.settings === "added") lines.push("Branding & settings came from the backup.");
    if (r.settings === "kept") lines.push("Your Branding & settings were kept.");
    if (r.missingPhotos) lines.push(`${count(r.missingPhotos, "photo isn't", "photos aren't")} in this file (v1's backup has no photo files), so they show as missing.`);
    for (const problem of r.problems) lines.push(`Note: ${problem}.`);
    return lines.join(" ");
  }

  /** XMLHttpRequest rather than fetch, to show how much of a large backup has been sent. */
  function upload(file, onProgress) {
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("POST", "/api/import");
      const isJson = /\.json$/i.test(file.name) || file.type === "application/json";
      request.setRequestHeader("content-type", isJson ? "application/json" : "application/x-tar");
      request.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((100 * e.loaded) / e.total)); };
      request.onload = () => {
        let data = {};
        try { data = JSON.parse(request.responseText); } catch { /* not JSON */ }
        if (request.status === 401) location.href = "/";
        if (request.status >= 200 && request.status < 300) resolve(data);
        else reject(new Error(data.error || `The website answered ${request.status}.`));
      };
      request.onerror = () => reject(new Error("The connection dropped. Try again."));
      request.send(file);
    });
  }

  $("importForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const file = $("importFile").files[0];
    const status = $("importStatus");
    if (!file) return setStatus(status, "Choose a backup file first.", "error");
    const button = $("importButton");
    button.disabled = true;
    setStatus(status, `Sending ${file.name}…`);
    try {
      const result = await upload(file, (percent) => setStatus(status, percent < 100 ? `Sending ${file.name}… ${percent}%` : "Importing…"));
      setStatus(status, describeImport(result), result.problems.length ? "error" : result.missingPhotos ? "note" : "ok");
      $("importForm").reset();
      await loadIssued();
    } catch (error) {
      setStatus(status, `Nothing was imported: ${error.message}`, "error");
    } finally {
      button.disabled = false;
    }
  });

  loadIssued();
})();
