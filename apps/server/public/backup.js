/*
 * The "PDFs & backup" page: issued reports with their PDFs.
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

  loadIssued();
})();
