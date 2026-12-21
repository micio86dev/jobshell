// Availability form for the first webinar. The section stays hidden until the API says the
// waitlist reached its threshold. Slots come from the API, so the options live in one place.
(function () {
  var API = '/api/webinar';
  // A public address the maintainer chose for Italian readers (it is the link in the emails), so
  // the anchor and the section id stay in Italian: they are content, not a code identifier.
  var HASH = '#disponibilita-webinar';
  var EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
  var LOCALES = { it: 'it-IT', en: 'en-GB', es: 'es-ES' };
  var FIELDS = ['email', 'slots', 'consent'];
  var TOP = 3;

  var i18n = window.JobshellI18n;
  var t = i18n && i18n.t ? i18n.t : function (key) { return key; };

  var byId = function (id) { return document.getElementById(id); };
  var boxes = {};
  var aggregate = null;
  var selected = [];
  var updated = false;

  // Slot times are wall-clock times in Italy: only the day needs formatting, so no conversion.
  function dayName(date) {
    var lang = i18n && i18n.lang ? i18n.lang() : 'it';
    return new Intl.DateTimeFormat(LOCALES[lang] || 'it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
      .format(new Date(date + 'T12:00:00Z'));
  }

  function timeRange(slot) { return slot.start + ' – ' + slot.end; }
  function slotName(slot) { return dayName(slot.date) + ', ' + timeRange(slot); }

  function make(tag, className, textContent) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (textContent !== undefined) el.textContent = textContent;
    return el;
  }

  // One group per day, in date order, keeping whatever was already ticked.
  function renderSlots() {
    var container = byId('w-slots');
    var slots = aggregate.slots.slice().sort(function (a, b) { return a.id < b.id ? -1 : 1; });
    var days = {};
    container.innerHTML = '';
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      if (!days[slot.date]) {
        var group = make('div', 'slot-day');
        group.appendChild(make('p', 'slot-date', dayName(slot.date)));
        days[slot.date] = make('div', 'slot-row');
        group.appendChild(days[slot.date]);
        container.appendChild(group);
      }
      var label = make('label', 'chip slot');
      var box = make('input');
      box.type = 'checkbox';
      box.value = slot.id;
      box.checked = boxes[slot.id] ? boxes[slot.id].checked : false;
      boxes[slot.id] = box;
      label.appendChild(box);
      label.appendChild(make('span', '', timeRange(slot)));
      days[slot.date].appendChild(label);
    }
  }

  function isTop(slot) { return slot.count > 0 && slot.count === aggregate.slots[0].count; }

  function renderResults() {
    byId('w-total').textContent = t('w.total').replace('{n}', String(aggregate.responses));
    var list = byId('w-results');
    list.innerHTML = '';
    for (var i = 0; i < aggregate.slots.length; i++) {
      var slot = aggregate.slots[i];
      var item = make('li', isTop(slot) ? 'result top-slot' : 'result');
      item.appendChild(make('span', 'result-name', slotName(slot)));
      item.appendChild(make('span', 'n', slot.count + ' (' + slot.pct + '%)'));
      var track = make('div', 'track');
      var fill = make('span', 'fill');
      fill.style.width = slot.pct + '%';
      track.appendChild(fill);
      item.appendChild(track);
      list.appendChild(item);
    }
  }

  function renderSuccess() {
    byId('w-success-title').textContent = t(updated ? 'w.ok.updated' : 'w.ok.saved');
    var mine = byId('w-success-selected');
    var top = byId('w-success-top');
    mine.innerHTML = '';
    top.innerHTML = '';
    var shown = 0;
    for (var i = 0; i < aggregate.slots.length; i++) {
      var slot = aggregate.slots[i];
      if (selected.indexOf(slot.id) !== -1) mine.appendChild(make('li', '', slotName(slot)));
      if (slot.count > 0 && shown < TOP) {
        top.appendChild(make('li', '', slotName(slot) + ': ' + slot.count + ' (' + slot.pct + '%)'));
        shown += 1;
      }
    }
  }

  function showErrors(fields) {
    for (var i = 0; i < FIELDS.length; i++) {
      var name = FIELDS[i];
      var code = fields[name];
      var key = '';
      if (code) key = name === 'slots' ? 'w.err.slots' : name === 'consent' ? 'err.consent' : code === 'invalid' ? 'err.email' : 'err.required';
      byId('w-err-' + name).textContent = key ? t(key) : '';
      if (name === 'email') {
        if (code) byId('w-' + name).setAttribute('aria-invalid', 'true');
        else byId('w-' + name).removeAttribute('aria-invalid');
      }
    }
  }

  function setStatus(kind, key) {
    var el = byId('w-status');
    el.textContent = key ? t(key) : '';
    el.setAttribute('data-kind', kind);
  }

  function collect() {
    var slots = [];
    for (var id in boxes) if (boxes[id].checked) slots.push(id);
    var body = {
      email: byId('w-email').value,
      note: byId('w-note').value,
      slots: slots,
      consent: byId('w-consent').checked,
      website: byId('w-website').value,
    };
    // The first touch of this visit, read by landing.js (memory only). Absent when there is none.
    var touch = window.JobshellFirstTouch || {};
    for (var key in touch) if (Object.prototype.hasOwnProperty.call(touch, key)) body[key] = touch[key];
    return body;
  }

  function onSubmit(event) {
    event.preventDefault();
    var body = collect();
    var fields = {};
    if (!body.email) fields.email = 'required';
    else if (!EMAIL_RE.test(body.email)) fields.email = 'invalid';
    if (body.slots.length === 0) fields.slots = 'required';
    if (!body.consent) fields.consent = 'required';
    showErrors(fields);
    byId('w-join-link').hidden = true;
    if (Object.keys(fields).length > 0) return setStatus('info', '');

    byId('w-submit').disabled = true;
    setStatus('sending', 'f.sending');
    return fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (res) { return res.json().then(function (json) { return { status: res.status, json: json }; }); })
      .then(function (result) {
        byId('w-submit').disabled = false;
        if (result.status === 200) {
          selected = result.json.selected;
          updated = result.json.updated;
          aggregate = result.json.aggregate;
          setStatus('info', '');
          renderResults();
          renderSuccess();
          byId('webinar-form').hidden = true;
          byId('webinar-success').hidden = false;
          byId('webinar-card').scrollIntoView({ block: 'start' });
          return;
        }
        if (result.status === 400 && result.json.fields && Object.keys(result.json.fields).length > 0) {
          showErrors(result.json.fields);
          return setStatus('info', '');
        }
        if (result.json.error === 'not_member') {
          byId('w-join-link').hidden = false;
          return setStatus('error', 'w.err.member');
        }
        setStatus('error', result.status === 429 ? 'err.rate' : 'err.generic');
      })
      .catch(function () {
        byId('w-submit').disabled = false;
        setStatus('error', 'err.generic');
      });
  }

  function onUpdate() {
    byId('webinar-success').hidden = true;
    byId('webinar-form').hidden = false;
    byId('w-email').focus();
  }

  // The browser cannot jump to a section that was hidden at load time, so this does it.
  function goToForm() {
    if (!aggregate) return;
    var card = byId('webinar-card');
    card.scrollIntoView({ block: 'start' });
    card.classList.add('flash');
    setTimeout(function () { card.classList.remove('flash'); }, 2000);
    firstField().focus({ preventScroll: true });
  }

  // With the email already set, the first thing left to do is picking a slot.
  function firstField() {
    var email = byId('w-email');
    if (!email.readOnly) return email;
    for (var id in boxes) return boxes[id];
    return email;
  }

  // Someone just joined (or was already listed): no retyping, and no way to change the address
  // into one that would be refused. The address stays in this page only.
  function onJoined(event) {
    load(function () {
      var email = byId('w-email');
      email.value = event.detail.email;
      email.readOnly = true;
      showErrors({});
      setStatus('info', '');
      byId('w-join-link').hidden = true;
      byId('w-welcome').hidden = false;
      byId('w-email-join').hidden = true;
      byId('webinar-success').hidden = true;
      byId('webinar-form').hidden = false;
      goToForm();
    });
  }

  // Shows the section once the API says it is open; this sign-up may be the one that opens it.
  function load(then) {
    fetch(API)
      .then(function (res) { return res.json(); })
      .then(function (state) {
        if (!state.open) return;
        aggregate = state;
        renderSlots();
        renderResults();
        byId('disponibilita-webinar').hidden = false;
        byId('webinar-cta').hidden = false;
        then();
      })
      .catch(function () { /* no API: the page stays as it is before the threshold */ });
  }

  function onLangChange() {
    if (!aggregate) return;
    renderSlots();
    renderResults();
    if (!byId('webinar-success').hidden) renderSuccess();
    showErrors({});
    setStatus('info', '');
  }

  byId('webinar-form').addEventListener('submit', onSubmit);
  byId('w-update').addEventListener('click', onUpdate);
  byId('webinar-cta').addEventListener('click', goToForm);
  window.addEventListener('hashchange', function () { if (window.location.hash === HASH) goToForm(); });
  document.addEventListener('jobshell:lang', onLangChange);

  document.addEventListener('jobshell:joined', onJoined);

  load(function () { if (window.location.hash === HASH) goToForm(); });
})();
