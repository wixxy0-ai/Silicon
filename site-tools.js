(function () {
  var banner = document.querySelector('[data-cookie-banner]');
  if (!banner) return;
  var ok = false;
  try { ok = window.localStorage.getItem('silicon_cookie_ok') === '1'; } catch (error) { ok = false; }
  if (!ok) banner.hidden = false;
  var button = banner.querySelector('[data-cookie-ok]');
  if (button) {
    button.addEventListener('click', function () {
      try { window.localStorage.setItem('silicon_cookie_ok', '1'); } catch (error) { /* ignore */ }
      banner.hidden = true;
    });
  }
}());
