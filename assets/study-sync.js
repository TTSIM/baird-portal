// Only course materials load this script. Old, unowned browser storage is
// deliberately untouched. Start the lesson after its account snapshot arrives.
(() => {
  const { file, edition, course } = document.currentScript.dataset;
  const endpoint = "/api/progress?file=" + encodeURIComponent(file);
  const home = "/baird_implant_portal.html?course=" + encodeURIComponent(course);
  const status = document.createElement("button");
  status.type = "button";
  status.style.cssText = "position:fixed;z-index:2147483647;right:12px;bottom:60px;font:600 12px system-ui;padding:8px 12px;border:1px solid #8ebfb6;border-radius:12px;background:#103444;color:white;max-width:82vw";
  document.body.append(status);
  let timer;
  function message(text, action, temporary = false) {
    clearTimeout(timer);
    status.textContent = text;
    status.hidden = !text;
    status.style.display = text ? "block" : "none";
    status.onclick = action || (() => { status.style.display = "none"; });
    if (temporary) timer = setTimeout(() => { status.style.display = "none"; }, 1500);
    const note = document.getElementById("save");
    if (note && file.endsWith("implant-revision.html")) note.textContent = text;
  }

  async function start() {
    message("Loading progress…");
    document.body.inert = true;
    let snapshot;
    try {
      const response = await fetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw Error();
      snapshot = await response.json();
    } catch {
      document.body.inert = false;
      message("Couldn’t load progress · Retry", () => location.reload());
      return;
    }
    const { state, account, allowed } = snapshot;
    let version = snapshot.version;
    const data = state?.edition === edition ? state : { edition, values: {}, actions: [], random: [] };
    let loading = true, sending = false, pending, conflict = false, randomIndex = 0;
    let last = JSON.stringify(state);
    const practice = document.createElement("button");
    practice.textContent = "Practice · Return to full attempt";
    practice.style.cssText = status.style.cssText + ";right:auto;left:10px;bottom:8px;";
    practice.style.display = data.full ? "block" : "none";
    document.body.append(practice);
    practice.onclick = () => {
      data.values = data.full;
      delete data.full;
      saveAndReload();
    };
    async function saveAndReload() {
      save();
      await flush();
      while (sending) await new Promise(resolve => setTimeout(resolve, 40));
      if (!pending && !conflict) reload();
    }
    const reload = () => location.reload();

    async function flush() {
      if (sending || !pending || conflict) return;
      sending = true;
      const current = pending;
      pending = null;
      try {
        const response = await fetch(endpoint, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ account, version, state: JSON.parse(current) }),
          keepalive: true, signal: AbortSignal.timeout(15000)
        });
        if ([401, 403, 409].includes(response.status)) {
          conflict = true;
          message("Account or progress changed · Reload", reload);
          return;
        }
        if (!response.ok) throw Error();
        version = (await response.json()).version;
        if (!pending) message("Progress saved", null, true);
      } catch {
        pending ||= current;
        message("Progress not saved · Retry", flush);
        return;
      } finally { sending = false; }
      if (pending) return flush();
    }
    function save(value = data) {
      const next = JSON.stringify(value);
      if (conflict || next === last) return;
      last = pending = next;
      message("Saving…", null, true);
      queueMicrotask(flush);
    }

    // Older quizzes have no serialisable state. Record their named answer
    // and navigation operations and run only the format's own allowlist.
    function bind(handlers, resetNames = []) {
      const commands = new Map(Object.entries(handlers));
      for (const [name, fn] of commands) {
        window[name] = (...args) => {
          const result = fn(...args);
          if (!loading) {
            if (resetNames.includes(name)) data.actions = [];
            else data.actions.push([name, ...args]);
            save();
          }
          return result;
        };
      }
      for (const [name, ...args] of data.actions) {
        if (!commands.has(name) || !args.every(Number.isInteger)) throw Error("Incompatible attempt");
        commands.get(name)(...args);
      }
    }
    window.Baird = {
      home, bind, state,
      practice() {
        data.full ||= { ...data.values };
        practice.style.display = "block";
      },
      full() {
        delete data.full;
        practice.style.display = "none";
      },
      canOpen: url => allowed.includes(decodeURIComponent(new URL(url, location.href).pathname).slice(1)),
      slides: (at, n, seen) => save({ at, n, seen }),
      random() {
        if (randomIndex === data.random.length) data.random.push(Math.random());
        return data.random[randomIndex++];
      },
      storage: {
        getItem: key => data.values[key] ?? null,
        setItem(key, value) {
          data.values[key] = String(value);
          if (!loading) save();
        },
        removeItem(key) {
          delete data.values[key];
          if (!loading) save();
        }
      },
      async reset() {
        data.actions = [];
        data.values = {};
        data.random = [];
        delete data.full;
        await saveAndReload();
      }
    };
    message("");
    for (const template of document.querySelectorAll('script[type="text/baird"]')) {
      const script = document.createElement("script");
      script.textContent = template.textContent;
      template.replaceWith(script);
    }
    // The imported HTML also contains inline links outside the main controls.
    for (const link of document.links) {
      if (link.origin === location.origin && link.pathname.startsWith("/materials/") &&
          link.pathname.endsWith(".html") && link.pathname !== location.pathname && !Baird.canOpen(link.href)) {
        link.removeAttribute("href");
        link.append(" · Locked");
      }
    }
    loading = false;
    document.body.inert = false;
    window.addEventListener("online", flush);
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", event => {
      if (!pending) return;
      event.preventDefault();
      event.returnValue = true;
    });
    window.addEventListener("pageshow", event => { if (event.persisted) reload(); });
  }
  start();
})();
