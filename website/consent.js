// Cloudflare Web Analytics runs only after the visitor accepts it. The choice is the only thing the
// site stores in the browser, and it is asked again after six months.
(function () {
  var KEY = "jobshell.analytics";
  var MAX_AGE = 183 * 24 * 60 * 60 * 1000;
  var BEACON = "https://static.cloudflareinsights.com/beacon.min.js";
  var TOKEN = "19ffb7b6e9ad4b5aa2614aa9f9a6798d";

  var TEXT = {
    it: { label: "Statistiche", text: "Possiamo contare visite e pagine viste con Cloudflare Web Analytics? Lo facciamo solo se accetti.", more: "Informativa privacy", accept: "Accetta", reject: "Rifiuta", settings: "Preferenze statistiche" },
    en: { label: "Statistics", text: "May we count visits and page views with Cloudflare Web Analytics? We only do it if you accept.", more: "Privacy notice", accept: "Accept", reject: "Reject", settings: "Statistics preferences" },
    es: { label: "Estadísticas", text: "¿Podemos contar visitas y páginas vistas con Cloudflare Web Analytics? Solo lo hacemos si aceptas.", more: "Política de privacidad", accept: "Aceptar", reject: "Rechazar", settings: "Preferencias de estadísticas" },
  };

  var CSS = ".analytics-consent{position:fixed;left:16px;right:16px;bottom:16px;z-index:50;max-width:560px;margin:0 auto;padding:16px 18px;border-radius:12px;border:1px solid #8886;background:Canvas;color:CanvasText;box-shadow:0 12px 32px -12px #0008;font-size:.95rem}" +
    ".analytics-consent p{margin:0 0 12px}.analytics-consent div{display:flex;gap:10px}" +
    ".analytics-consent button{flex:1;min-height:44px;border-radius:8px;border:1px solid currentColor;background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer}" +
    ".analytics-consent-settings{display:block;margin:0 auto 24px;border:0;background:none;color:inherit;font:inherit;font-size:.85rem;text-decoration:underline;cursor:pointer}";

  var banner = null;
  var loaded = false;

  function words() {
    return TEXT[String(document.documentElement.lang).slice(0, 2)] || TEXT.it;
  }

  function el(tag, text) {
    var node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }

  // A blocked or full storage only means the question is asked again.
  function read() {
    try {
      var saved = JSON.parse(localStorage.getItem(KEY));
      return saved && Date.now() - saved.at < MAX_AGE ? saved.choice : null;
    } catch (error) {
      return null;
    }
  }

  function load() {
    if (loaded) return;
    loaded = true;
    var script = el("script");
    script.type = "module";
    script.src = BEACON;
    script.setAttribute("data-cf-beacon", JSON.stringify({ token: TOKEN }));
    document.body.append(script);
  }

  function choose(choice) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ choice: choice, at: Date.now() }));
    } catch (error) {
      // Nothing to do: see read().
    }
    close();
    if (choice === "accept") load();
    // A script already running cannot be unloaded: start the page again without it.
    else if (loaded) location.reload();
  }

  function close() {
    if (banner) banner.remove();
    banner = null;
  }

  function ask() {
    close();
    var t = words();
    banner = el("section");
    banner.className = "analytics-consent";
    banner.setAttribute("role", "dialog");
    banner.setAttribute("aria-label", t.label);
    var text = el("p", t.text + " ");
    var link = el("a", t.more);
    link.href = "/privacy.html";
    text.append(link);
    var actions = el("div");
    [["reject", t.reject], ["accept", t.accept]].forEach(function (option) {
      var button = el("button", option[1]);
      button.type = "button";
      button.addEventListener("click", function () { choose(option[0]); });
      actions.append(button);
    });
    banner.append(text, actions);
    document.body.append(banner);
  }

  var style = el("style", CSS);
  document.head.append(style);
  var settings = el("button", words().settings);
  settings.type = "button";
  settings.className = "analytics-consent-settings";
  settings.addEventListener("click", ask);
  document.body.append(settings);
  document.addEventListener("jobshell:lang", function () {
    settings.textContent = words().settings;
    if (banner) ask();
  });

  var saved = read();
  if (saved === "accept") load();
  else if (saved === null) ask();
})();
