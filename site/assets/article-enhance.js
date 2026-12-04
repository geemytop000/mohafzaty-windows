/* Article helpers: reveal the mobile CTA after the first screen, and add a copy button to every code chip. */
(function () {
  var bar = document.getElementById('articleMobileCta');
  if (bar) {
    var dismissed = false;
    var closeBtn = document.getElementById('closeArticleCta');
    if (closeBtn) {
      closeBtn.addEventListener('click', function () { dismissed = true; }, true);
    }
    var update = function () {
      if (dismissed || !document.body.contains(bar)) return;
      if (window.scrollY > window.innerHeight * 0.7) bar.classList.add('is-visible');
      else bar.classList.remove('is-visible');
    };
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
  }

  Array.prototype.forEach.call(document.querySelectorAll('bdi.code-chip'), function (chip) {
    if (chip.getAttribute('data-copy-ready')) return;
    chip.setAttribute('data-copy-ready', '1');
    var code = (chip.textContent || '').trim();
    if (!code) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'code-copy';
    btn.textContent = 'نسخ';
    btn.setAttribute('aria-label', 'نسخ الكود ' + code);
    var done = function () {
      btn.textContent = 'تم النسخ';
      setTimeout(function () { btn.textContent = 'نسخ'; }, 1500);
    };
    var fallback = function () {
      var field = document.createElement('textarea');
      field.value = code;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.appendChild(field);
      field.select();
      try { document.execCommand('copy'); } catch (error) {}
      document.body.removeChild(field);
      done();
    };
    btn.addEventListener('click', function () {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(done, fallback);
      } else {
        fallback();
      }
    });
    chip.insertAdjacentElement('afterend', btn);
  });
})();
