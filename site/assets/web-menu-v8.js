'use strict';
const siteMenu = document.querySelector('.mobile-site-menu');
if (siteMenu) {
  const summary = siteMenu.querySelector('summary');
  siteMenu.addEventListener('click', (event) => {
    if (event.target.closest('a[href]')) siteMenu.open = false;
  });
  document.addEventListener('click', (event) => {
    if (siteMenu.open && !siteMenu.contains(event.target)) siteMenu.open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && siteMenu.open && siteMenu.contains(document.activeElement)) {
      siteMenu.open = false;
      summary.focus();
    }
  });
}
