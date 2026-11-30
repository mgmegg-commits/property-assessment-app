/*
 * Makes an issued revision's PDF in the browser with v1's own PDF code
 * (/app/v1-pdf.js, built from the same pinned v1 commit as v1's page) and
 * saves it with the issued report on the server. Used by v1's page right
 * after Issue (v1-extras.js) and by the "PDFs & backup" page.
 *
 *   window.crbIssuedPdf.make(reportId, revision, onProgress) -> { pages }
 */
(() => {
  let loading = null;
  const loadV1Pdf = () => {
    if (window.crbV1Pdf) return Promise.resolve();
    loading ??= new Promise((resolve, reject) => {
      const script = Object.assign(document.createElement("script"), { src: "/app/v1-pdf.js", async: true });
      script.onload = () => resolve();
      script.onerror = () => { loading = null; reject(new Error("The PDF tools didn't load. Check the connection and try again.")); };
      document.head.append(script);
    });
    return loading;
  };

  async function readError(response) {
    const data = await response.json().catch(() => ({}));
    return new Error(data.error || `The website answered ${response.status}.`);
  }

  async function make(reportId, revision, onProgress = () => {}) {
    const base = `/api/issued/${encodeURIComponent(reportId)}/${revision}`;
    onProgress(1, "Getting the issued report…");
    const response = await fetch(base, { headers: { accept: "application/json" } });
    if (!response.ok) throw await readError(response);
    const issued = await response.json();
    if (issued.pdf) return { pages: null, already: true };
    await loadV1Pdf();
    const { blob, pages } = await window.crbV1Pdf.build(issued.doc, issued.settings, onProgress);
    onProgress(98, "Saving the PDF…");
    const saved = await fetch(`${base}/pdf`, { method: "POST", headers: { "content-type": "application/pdf", "x-pdf-pages": String(pages) }, body: await blob.arrayBuffer() });
    // 409: another device saved it first, which is just as good.
    if (!saved.ok && saved.status !== 409) throw await readError(saved);
    onProgress(100, "Saved");
    return { pages };
  }

  window.crbIssuedPdf = { make };
})();
