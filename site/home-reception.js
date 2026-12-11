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
  const scenarios = [...area.querySelectorAll('[data-rx-scenario]')];
  const examples = {
    in: ['استلام على محفظة', 'عميل تجريبي', '٨٥٠', '٢٬٣٥٠', 'DEMO-0248', '010 2278 9336', '011 4776 8949', 'فودافون', 'اتصالات'],
    out: ['تحويل من المحفظة', 'خط المتجر التجريبي', '٣٠٠', '١٬٢٠٠', 'DEMO-0249', '010 2278 9336', '011 4776 8949', 'فودافون', 'اتصالات'],
  };
  const fields = ['rx-kind','rx-sender-name','rx-amount-number','rx-balance-number','rx-reference','rx-sender','rx-recipient','rx-sender-network','rx-recipient-network'];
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
    scenarios.forEach(button => { button.disabled = next === 'sending' || next === 'review'; });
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
  scenarios.forEach(button => button.addEventListener('click', () => {
    const values = examples[button.dataset.rxScenario];
    if (!values || state === 'sending' || state === 'review') return;
    fields.forEach((id,i) => {
      const field = document.getElementById(id);
      if (!field) return;
      field.textContent = values[i];
      if (id === 'rx-sender' || id === 'rx-recipient') field.setAttribute('aria-label', values[i].replace(/[^0-9]/g, ''));
    });
    scenarios.forEach(option => option.setAttribute('aria-pressed', String(option === button)));
    show('idle');
  }));
  show('idle');
})();
