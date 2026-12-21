// Sends the opt-out only when the person presses the button.
(function () {
  var token = new URLSearchParams(window.location.search).get('token') || '';
  var button = document.getElementById('unsub-btn');
  function done(ok) {
    document.getElementById('unsub-ok').hidden = !ok;
    document.getElementById('unsub-err').hidden = ok;
    button.hidden = ok;
    button.disabled = false;
  }
  button.addEventListener('click', function () {
    button.disabled = true;
    fetch('/api/unsubscribe?token=' + encodeURIComponent(token), { method: 'POST' })
      .then(function (res) { done(res.ok); })
      .catch(function () { done(false); });
  });
})();
