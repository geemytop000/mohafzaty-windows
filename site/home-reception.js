'use strict';
(() => {
  const area = document.getElementById('receive-demo');
  const action = document.getElementById('rx-action');
  const status = document.getElementById('rx-state');
  const feedback = document.getElementById('rx-feedback');
  const jump = document.getElementById('rx-jump');
  if (!area || !action || !status || !feedback) return;
  const steps = [...area.querySelectorAll('[data-step]')];
  const states = {
    idle: ['جاهز للتجربة', 'ابدأ وشوف العملية وهي بتنتقل للدفتر.', 'حاكِ وصول إشعار', 0],
    sending: ['الإشعار وصل', 'الإشعار وصل لموبايل الاستقبال. البيانات في طريقها للدفتر.', 'العملية في الطريق…', 1],
    review: ['في انتظار المراجعة', 'العملية ظهرت في صندوق الوارد. المبلغ ورقم العملية جاهزين للمراجعة.', 'أكّد وسجّل في الدفتر', 2],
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
