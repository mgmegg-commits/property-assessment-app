/*
 * Additions to v1's page, which is served unchanged with this one script
 * added before </body>. v1 redraws its screens often, so anything added here
 * is put back whenever it's gone.
 *
 *   Sign-in: a Username box above v1's Password box. It's remembered on this
 *   device, and sent with v1's sign-in request.
 *   Home page: a "PDFs & backup" button beside "Upload a walk-through" (v1's
 *   top bar is already full at iPhone width).
 *   Phones: v1's top bar (brand, Branding & settings, Sign out) can be a few
 *   pixels wider than an iPhone; under 480 px its gaps tighten and it may
 *   wrap to a second line, so nothing runs off the screen.
 *   Issuing: when a save issues a revision, the server answers { issued },
 *   and this makes the PDF with v1's own PDF code and saves it with the
 *   issued report (issued-pdf.js), showing its progress at the bottom.
 */
(() => {
  const REMEMBER = "crb.username";
  const remembered = () => { try { return localStorage.getItem(REMEMBER) || ""; } catch { return ""; } };
  const remember = (value) => { try { localStorage.setItem(REMEMBER, value); } catch { /* private browsing */ } };
  let username = remembered();

  /* ---------- Sign-in: the Username box ---------- */
  function addUsername() {
    const password = document.getElementById("loginPassword");
    if (!password || document.getElementById("crbUsername")) return;
    const label = document.createElement("label");
    label.className = "f";
    label.innerHTML = '<span>Username</span><input id="crbUsername" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required>';
    const input = label.querySelector("input");
    input.value = username;
    input.addEventListener("input", () => { username = input.value; });
    password.closest("label").before(label);
    if (!username) input.focus();
  }

  /* ---------- Phones: v1's top bar fits the screen ---------- */
  const phoneStyle = document.createElement("style");
  phoneStyle.id = "crbPhoneFit";
  // "html body" outranks v1's own rules, which come later in the page.
  phoneStyle.textContent = "@media (max-width:480px){html body .top .bar{gap:6px;flex-wrap:wrap;row-gap:2px}html body .top .bar .btn.ghost{padding-left:8px;padding-right:8px}}";
  document.head.append(phoneStyle);

  /* ---------- Home page: the PDFs & backup button ---------- */
  function addBackupButton() {
    const row = document.querySelector(".home-head .row");
    if (!row || document.getElementById("crbBackup")) return;
    const link = document.createElement("a");
    link.id = "crbBackup";
    link.className = "btn";
    link.href = "/backup";
    link.textContent = "PDFs & backup";
    row.prepend(link);
  }

  /* ---------- Issuing: save the PDF ---------- */
  let bar = null;
  function showPdfStatus(text, kind = "busy") {
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "crbPdfStatus";
      bar.setAttribute("role", "status");
      Object.assign(bar.style, {
        position: "fixed", left: "12px", right: "12px", bottom: "calc(12px + env(safe-area-inset-bottom, 0px))", zIndex: "60",
        maxWidth: "560px", margin: "0 auto", padding: "12px 14px", borderRadius: "8px", font: "500 14px/1.4 -apple-system, 'Segoe UI', Roboto, sans-serif",
        boxShadow: "0 4px 18px rgba(0,0,0,.18)", display: "flex", gap: "10px", alignItems: "center",
      });
    }
    if (!bar.isConnected) document.body.append(bar);
    const colors = { busy: ["#1F4B6E", "#FFFFFF"], ok: ["#2D7A4C", "#FFFFFF"], error: ["#B2392D", "#FFFFFF"] }[kind];
    bar.style.background = colors[0];
    bar.style.color = colors[1];
    bar.innerHTML = "";
    const message = document.createElement("span");
    message.style.flex = "1";
    message.textContent = text;
    bar.append(message);
    if (kind === "error") {
      const link = Object.assign(document.createElement("a"), { href: "/backup", textContent: "PDFs & backup" });
      Object.assign(link.style, { color: "inherit", fontWeight: "700" });
      bar.append(link);
    }
    if (kind !== "busy") {
      const close = Object.assign(document.createElement("button"), { type: "button", textContent: "OK" });
      Object.assign(close.style, { minHeight: "36px", padding: "4px 12px", border: "1px solid currentColor", borderRadius: "6px", background: "transparent", color: "inherit", font: "inherit" });
      close.addEventListener("click", () => bar.remove());
      bar.append(close);
      if (kind === "ok") setTimeout(() => bar?.remove(), 8000);
    }
  }

  let loadingMaker = null;
  const loadMaker = () => {
    if (window.crbIssuedPdf) return Promise.resolve();
    loadingMaker ??= new Promise((resolve, reject) => {
      const script = Object.assign(document.createElement("script"), { src: "/app/issued-pdf.js", async: true });
      script.onload = () => resolve();
      script.onerror = () => { loadingMaker = null; reject(new Error("the PDF tools didn't load")); };
      document.head.append(script);
    });
    return loadingMaker;
  };

  async function saveIssuedPdf(reportId, revision) {
    showPdfStatus(`Saving the PDF of revision ${revision}…`);
    try {
      await loadMaker();
      const { pages } = await window.crbIssuedPdf.make(reportId, revision, (percent, message) => showPdfStatus(`Issued PDF: ${message} (${percent}%)`));
      showPdfStatus(`Revision ${revision} issued. Its PDF is saved${pages ? ` (${pages} pages)` : ""}.`, "ok");
    } catch (error) {
      showPdfStatus(`Revision ${revision} is issued, but its PDF wasn't saved (${error.message}). Make it from`, "error");
    }
  }

  /* ---------- Requests: add the username to v1's sign-in; notice an issue ---------- */
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    if (url === "/api/login" && (init.method || "GET").toUpperCase() === "POST") {
      const field = document.getElementById("crbUsername");
      if (field) username = field.value.trim();
      const body = JSON.parse(init.body || "{}");
      const response = await originalFetch(input, { ...init, body: JSON.stringify({ ...body, username }) });
      if (response.ok) remember(username);
      return response;
    }
    const response = await originalFetch(input, init);
    const saving = /^\/api\/assessments\/([A-Za-z0-9_-]+)$/.exec(url);
    if (saving && (init.method || "GET").toUpperCase() === "PUT" && response.ok) {
      response.clone().json().then((data) => {
        if (data?.issued) saveIssuedPdf(saving[1], data.issued.revision);
      }, () => {});
    }
    return response;
  };

  const refresh = () => { addUsername(); addBackupButton(); };
  new MutationObserver(refresh).observe(document.body, { childList: true, subtree: true });
  refresh();
})();
