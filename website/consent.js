// Cloudflare Web Analytics runs unless the visitor turns it off under "Statistics preferences".
// The opt-out is the only thing the site stores in the browser. Legal assessment:
// docs/website-analytics-assessment.md.
(function () {
  var KEY = "jobshell.analytics";
  var BEACON = "https://static.cloudflareinsights.com/beacon.min.js";
  var TOKEN = "19ffb7b6e9ad4b5aa2614aa9f9a6798d";

  var TEXT = {
    it: { label: "Statistiche", on: "Le statistiche aggregate su visite e pagine viste sono attive. Puoi disattivarle in qualsiasi momento.", off: "Le statistiche sono disattivate in questo browser. Puoi riattivarle in qualsiasi momento.", more: "Informativa privacy", turnOff: "Disattiva", turnOn: "Attiva", close: "Chiudi", settings: "Preferenze statistiche" },
    en: { label: "Statistics", on: "Aggregate statistics on visits and page views are on. You can turn them off at any time.", off: "Statistics are off in this browser. You can turn them on again at any time.", more: "Privacy notice", turnOff: "Turn off", turnOn: "Turn on", close: "Close", settings: "Statistics preferences" },
    es: { label: "Estadísticas", on: "Las estadísticas agregadas de visitas y páginas vistas están activadas. Puedes desactivarlas en cualquier momento.", off: "Las estadísticas están desactivadas en este navegador. Puedes volver a activarlas en cualquier momento.", more: "Política de privacidad", turnOff: "Desactivar", turnOn: "Activar", close: "Cerrar", settings: "Preferencias de estadísticas" },
  };

  var CSS = ".analytics-consent{position:fixed;left:16px;right:16px;bottom:16px;z-index:50;max-width:560px;margin:0 auto;padding:16px 18px;border-radius:12px;border:1px solid #8886;background:Canvas;color:CanvasText;box-shadow:0 12px 32px -12px #0008;font-size:.95rem}" +
    ".analytics-consent p{margin:0 0 12px}.analytics-consent div{display:flex;gap:10px}" +
    ".analytics-consent button{flex:1;min-height:44px;border-radius:8px;border:1px solid currentColor;background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer}" +
    ".analytics-consent-settings{display:block;margin:0 auto 24px;border:0;background:none;color:inherit;font:inherit;font-size:.85rem;text-decoration:underline;cursor:pointer}";

  var banner = null;
  var loaded = false;
  var send = null;

  function words() {
    return TEXT[String(document.documentElement.lang).slice(0, 2)] || TEXT.it;
  }

  function el(tag, text) {
    var node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }

  // Kept in memory too, so the choice holds on this page when storage is blocked.
  var off = false;

  // "reject" is what the earlier consent banner stored: it stays an opt-out.
  function optedOut() {
    try {
      var saved = String(localStorage.getItem(KEY));
      if (saved === "off" || saved.indexOf('"reject"') !== -1) return true;
      // A browser that cannot keep an opt-out gets no statistics. The probe is removed at once.
      localStorage.setItem(KEY + ".probe", "1");
      localStorage.removeItem(KEY + ".probe");
      return false;
    } catch (error) {
      return true;
    }
  }

  function load() {
    if (loaded || off) return;
    loaded = true;
    var script = el("script");
    script.type = "module";
    script.src = BEACON;
    script.setAttribute("data-cf-beacon", JSON.stringify({ token: TOKEN }));
    document.body.append(script);
  }

  function choose(enabled) {
    off = !enabled;
    var saved = true;
    try {
      if (enabled) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, "off");
    } catch (error) {
      // Storage is blocked: the choice lasts until the page is left.
      saved = false;
    }
    close();
    if (enabled) {
      if (send) navigator.sendBeacon = send;
      load();
    }
    else if (loaded) {
      // A running script cannot be unloaded and would report once more as the page goes away.
      send = navigator.sendBeacon;
      navigator.sendBeacon = function () { return true; };
      // Without the stored opt-out a reload would start the statistics again.
      if (saved) location.reload();
    }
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
    var text = el("p", (off ? t.off : t.on) + " ");
    var link = el("a", t.more);
    link.href = "/privacy.html";
    text.append(link);
    var actions = el("div");
    var toggle = el("button", off ? t.turnOn : t.turnOff);
    toggle.type = "button";
    toggle.addEventListener("click", function () { choose(off); });
    var done = el("button", t.close);
    done.type = "button";
    done.addEventListener("click", close);
    actions.append(toggle, done);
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

  off = optedOut();
  load();
})();
