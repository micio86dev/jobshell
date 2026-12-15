// Landing behaviour for the Jobshell validation page: the public counter and the join form.
// It talks to /api/waitlist and /api/waitlist/stats through fetch, like the rest of the site.
// Dynamic text comes from the i18n dictionary (window.JobshellI18n.t), never from user input.
(function () {
  var API_JOIN = '/api/waitlist';
  var API_STATS = '/api/waitlist/stats';
  var ROLES = ['creator', 'developer', 'seeker', 'freelance', 'senior', 'other'];
  var EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
  var COUNT_UP_MS = 1200;

  var t = window.JobshellI18n && window.JobshellI18n.t
    ? window.JobshellI18n.t
    : function (key) { return key; };

  var lastStats = null;
  var lastStatusKind = null;
  var lastStatusText = null;

  function reducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // Count-up: animate the public total from the old value to the new one, or set it
  // directly when the visitor prefers reduced motion.
  function countUp(el, from, to) {
    if (reducedMotion()) {
      el.textContent = String(to);
      return;
    }
    var start = null;
    function frame(ts) {
      if (start === null) start = ts;
      var progress = Math.min((ts - start) / COUNT_UP_MS, 1);
      var eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = String(Math.round(from + (to - from) * eased));
      if (progress < 1) requestAnimationFrame(frame);
      else el.textContent = String(to);
    }
    requestAnimationFrame(frame);
  }

  // Render the public statistics. Only real sign-ups reach this code: the API never
  // returns an email, and the list carries initials, role and city only.
  function renderStats(stats) {
    var total = Number(stats.total);
    var totalEl = document.getElementById('count-total');
    var filled = document.getElementById('count-filled');
    var empty = document.getElementById('count-empty');
    var error = document.getElementById('count-error');
    var demo = document.getElementById('count-demo');

    error.hidden = true;
    demo.hidden = !stats.demo;

    if (total > 0) {
      filled.hidden = false;
      empty.hidden = true;

      var bars = document.getElementById('count-bars');
      var latest = document.getElementById('count-latest');
      bars.innerHTML = '';
      latest.innerHTML = '';

      // Bars: one per role, width = the role's share of the largest role count. The CSS
      // transition animates the width; reduced motion disables it in landing.css.
      var byRole = stats.byRole || {};
      var max = 0;
      for (var r = 0; r < ROLES.length; r++) {
        var role = ROLES[r];
        var n = Number(byRole[role] || 0);
        if (n > max) max = n;
        var li = document.createElement('li');
        li.className = 'bar';
        var label = document.createElement('span');
        label.textContent = t('role.' + role);
        var track = document.createElement('div');
        track.className = 'track';
        var fill = document.createElement('span');
        fill.className = 'fill';
        fill.style.width = '0';
        track.appendChild(fill);
        var countEl = document.createElement('span');
        countEl.className = 'n';
        countEl.textContent = String(n);
        li.appendChild(label);
        li.appendChild(track);
        li.appendChild(countEl);
        bars.appendChild(li);
        // Set the real width one frame later, capturing this iteration's values,
        // so the CSS transition plays per bar.
        (function (el, value) {
          requestAnimationFrame(function () {
            el.style.width = (max > 0 ? (value / max) * 100 : 0) + '%';
          });
        })(fill, n);
      }

      // Latest sign-ups: initials, role label and city, never the email.
      var rows = stats.latest || [];
      for (var l = 0; l < rows.length; l++) {
        var row = rows[l];
        var item = document.createElement('li');
        var ini = document.createElement('span');
        ini.className = 'ini';
        ini.textContent = String(row.initials || '?');
        var roleLabel = document.createElement('span');
        roleLabel.textContent = t('role.' + (row.role || 'other'));
        item.appendChild(ini);
        item.appendChild(roleLabel);
        if (row.city) {
          var city = document.createElement('span');
          city.textContent = String(row.city);
          item.appendChild(city);
        }
        latest.appendChild(item);
      }

      countUp(totalEl, lastStats ? Number(lastStats.total) : 0, total);
      lastStats = stats;
    } else {
      // Empty state: "Sii il primo ad aderire", the counter starts at zero.
      filled.hidden = true;
      empty.hidden = false;
      totalEl.textContent = '0';
      lastStats = { total: 0, byRole: {}, latest: [], demo: stats.demo };
    }
  }

  function loadStats() {
    fetch(API_STATS)
      .then(function (res) { return res.json(); })
      .then(function (stats) { renderStats(stats); })
      .catch(function () {
        document.getElementById('count-filled').hidden = true;
        document.getElementById('count-empty').hidden = true;
        document.getElementById('count-error').hidden = false;
      });
  }

  // Map a server response to the message shown under the form.
  function messageFor(status, body) {
    if (status === 409) return t('err.duplicate');
    if (status === 429) return t('err.rate');
    if (status === 400) {
      var fields = body && body.fields ? body.fields : {};
      if (fields.email === 'invalid') return t('err.email');
      if (fields.consent) return t('err.consent');
      return t('err.required');
    }
    return t('err.generic');
  }

  function showStatus(kind, text) {
    var el = document.getElementById('form-status');
    el.textContent = text;
    el.setAttribute('data-kind', kind);
    lastStatusKind = kind;
    lastStatusText = text;
  }

  // A server field code becomes the localized message shown under that field.
  function fieldMessage(field, code) {
    if (field === 'email' && code === 'invalid') return t('err.email');
    if (field === 'consent') return t('err.consent');
    return t('err.required');
  }

  // The form has one <p data-err> per field. Fill only the fields that failed, so a single
  // correction never erases the message on another field.
  function showFieldErrors(fields) {
    var nodes = document.querySelectorAll('[data-err]');
    for (var i = 0; i < nodes.length; i++) {
      var name = nodes[i].getAttribute('data-err');
      var code = fields && fields[name];
      nodes[i].textContent = code ? fieldMessage(name, code) : '';
      var input = document.getElementById('f-' + name);
      if (input) {
        if (code) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
      }
    }
  }

  // The same rules the server applies, checked locally for faster feedback. It never replaces
  // the server check, which runs again on POST.
  function clientFields(body) {
    var fields = {};
    if (body.name.trim().length < 2) fields.name = 'required';
    if (!body.email) fields.email = 'required';
    else if (!EMAIL_RE.test(body.email)) fields.email = 'invalid';
    if (ROLES.indexOf(body.role) === -1) fields.role = 'required';
    if (!body.consent) fields.consent = 'required';
    return fields;
  }

  function clearStatus() {
    var el = document.getElementById('form-status');
    el.textContent = '';
    el.removeAttribute('data-kind');
    lastStatusKind = null;
    lastStatusText = null;
    showFieldErrors({});
  }

  // Collect the form fields into the JSON payload the API expects.
  function collect(form) {
    var interests = [];
    var boxes = form.querySelectorAll('input[name="interests"]');
    for (var i = 0; i < boxes.length; i++) {
      if (boxes[i].checked) interests.push(boxes[i].value);
    }
    var consentBox = document.getElementById('f-consent');
    var publicBox = document.getElementById('f-public');
    return {
      name: (document.getElementById('f-name') || {}).value || '',
      email: (document.getElementById('f-email') || {}).value || '',
      role: (document.getElementById('f-role') || {}).value || '',
      city: (document.getElementById('f-city') || {}).value || '',
      interests: interests,
      website: (form.querySelector('input[name="website"]') || {}).value || '',
      consent: consentBox ? consentBox.checked : false,
      publicListing: publicBox ? publicBox.checked : false,
    };
  }

  function onSubmit(event) {
    event.preventDefault();
    var form = document.getElementById('join-form');
    var body = collect(form);
    showFieldErrors({});

    // Client-side pre-check: the server validates too, this just gives faster feedback.
    var fields = clientFields(body);
    var names = Object.keys(fields);
    if (names.length > 0) {
      showFieldErrors(fields);
      var first = names[0];
      showStatus(first === 'consent' ? 'consent' : 'invalid', fieldMessage(first, fields[first]));
      return;
    }

    showStatus('sending', t('f.sending'));

    fetch(API_JOIN, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
      .then(function (res) { return res.json().then(function (json) { return { status: res.status, json: json }; }); })
      .then(function (result) {
        if (result.status === 200) {
          // Success: hide the form, show the welcome panel, refresh the counter.
          document.getElementById('join-form').hidden = true;
          document.getElementById('join-success').hidden = false;
          clearStatus();
          loadStats();
          return;
        }
        if (result.status === 400) showFieldErrors(result.json && result.json.fields);
        showStatus(result.status >= 400 ? 'error' : 'info', messageFor(result.status, result.json));
      })
      .catch(function () {
        showStatus('error', t('err.generic'));
      });
  }

  // Copy the landing link after a successful join, for sharing.
  function onCopyLink() {
    var url = window.location.href;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url)
        .then(function () { showStatus('copied', t('ok.copied')); })
        .catch(function () { showStatus('error', t('err.generic')); });
    } else {
      showStatus('error', t('err.generic'));
    }
  }

  // Re-render the dynamic parts when the language changes, so role labels and
  // status messages stay translated.
  function onLangChange() {
    if (lastStats) renderStats(lastStats);
    if (lastStatusKind && lastStatusText) {
      var el = document.getElementById('form-status');
      el.textContent = lastStatusText;
      el.setAttribute('data-kind', lastStatusKind);
    }
  }

  document.getElementById('join-form').addEventListener('submit', onSubmit);
  var copyBtn = document.getElementById('copy-link');
  if (copyBtn) copyBtn.addEventListener('click', onCopyLink);
  document.addEventListener('jobshell:lang', onLangChange);

  loadStats();
})();