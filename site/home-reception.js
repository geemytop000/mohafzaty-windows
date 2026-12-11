'use strict';
(() => {
  const area = document.getElementById('receive-demo');
  const action = document.getElementById('rx-action');
  const status = document.getElementById('rx-state');
  const feedback = document.getElementById('rx-feedback');
  const jump = document.getElementById('rx-jump');
  const setup = document.getElementById('rx-setup');
  const setupNote = document.getElementById('rx-setup-note');
  if (!area || !action || !status || !feedback) return;
  const steps = [...area.querySelectorAll('[data-step]')];
  const states = {
    idle: ['جاهز للتجربة', 'ابدأ وشوف العملية وهي بتنتقل للدفتر.', 'ابدأ تجربة الإشعار', 0],
    sending: ['جارٍ الاستقبال', 'بنحاكي وصول إشعار للموبايل وإرساله للدفتر.', 'جارٍ وصول الإشعار…', 1],
    review: ['في انتظار المراجعة', 'العملية ظهرت في صندوق الوارد. راجع المبلغ وبيانات الراسل والمستلم ورقم العملية قبل التأكيد.', 'أكّد وسجّل في الدفتر', 2],
    recorded: ['اتسجّلت في الدفتر', 'اتسجّلت العملية في المثال. مفيش تحويل أو تسجيل حقيقي اتعمل.', 'جرّب من جديد', 3],
  };
  let state = 'idle', timer;
  function show(next) {
    state = next;
    area.dataset.state = next;
    const [badge, text, label, current] = states[next];
    status.textContent = badge;
    feedback.textContent = text;
    action.textContent = label;
    action.disabled = next === 'sending';
    if (setup) setup.hidden = next !== 'recorded';
    if (setupNote) setupNote.hidden = next !== 'recorded';
    steps.forEach((step, i) => {
      if (i + 1 === current) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    });
  }
  function start() {
    if (state === 'sending' || state === 'review') return;
    clearTimeout(timer);
    show('sending');
    timer = setTimeout(() => {
      show('review');
      if (document.activeElement === document.body) action.focus({preventScroll:true});
    }, 730);
  }
  action.hidden = false;
  action.addEventListener('click', () => {
    if (state === 'review') show('recorded');
    else start();
  });
  if (jump) jump.addEventListener('click', () => {
    area.setAttribute('tabindex', '-1');
    area.focus({preventScroll:true});
    start();
  });
  show('idle');
})();
