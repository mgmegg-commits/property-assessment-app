/*
 * Additions to v1's page, which is served unchanged with this one script
 * added before </body>. v1 redraws its screens often, so anything added here
 * is put back whenever it's gone.
 *
 *   Sign-in: a Username box above v1's Password box. It's remembered on this
 *   device, and sent with v1's sign-in request.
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

  /* ---------- Requests: add the username to v1's sign-in ---------- */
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
    return originalFetch(input, init);
  };

  const refresh = () => { addUsername(); };
  new MutationObserver(refresh).observe(document.body, { childList: true, subtree: true });
  refresh();
})();
