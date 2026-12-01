(() => {
  const $ = id => document.getElementById(id);
  const wallets = ['فودافون كاش', 'أورنج كاش', 'اتصالات كاش', 'WE Pay'];
  const initial = () => ({cash: 2500000, wallet: [1500000, 800000, 1200000, 500000], fees: 0, debt: 0, history: [], count: 0});
  const money = new Intl.NumberFormat('ar-EG', {style:'currency', currency:'EGP'});
  const format = cents => money.format(cents / 100);
  const cents = (data, key) => Math.round(Number(data.get(key)) * 100);
  let data = initial();
  let completed = false;
  function track(name) { window.mohafzatyAnalytics?.emit(name); }

  function renderValues(element, values) {
    element.replaceChildren(...values.map(([label, value]) => {
      const block = document.createElement('div');
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = label;
      detail.textContent = value;
      block.append(term, detail);
      return block;
    }));
  }

  function render() {
    renderValues($('balances'), [['رصيد الدرج', format(data.cash)], ...wallets.map((name, index) => [name, format(data.wallet[index])])]);
    renderValues($('report'), [['عدد عمليات المحافظ', String(data.count)], ['العمولات المحصّلة', format(data.fees)], ['الربح التجريبي من العمولات', format(data.fees)]]);
    $('debt').textContent = format(data.debt);
    $('history').replaceChildren(...data.history.map(text => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
    $('empty-history').hidden = data.history.length > 0;
  }

  function record(text) {
    data.history.unshift(text);
    if (data.history.length > 50) data.history.pop();
    $('closing-status').textContent = '';
    render();
  }

  for (const id of ['wallet', 'destination']) {
    wallets.forEach((name, index) => $(id).add(new Option(name, String(index))));
  }
  $('destination').value = '1';
  function updateDestination() {
    $('destination-field').hidden = $('kind').value !== 'transfer';
    $('destination').disabled = $('destination-field').hidden;
  }
  $('kind').addEventListener('change', updateDestination);
  updateDestination();

  $('operation').addEventListener('submit', event => {
    event.preventDefault();
    const input = new FormData(event.target);
    const kind = input.get('kind');
    const from = Number(input.get('wallet'));
    const to = Number(input.get('destination'));
    const amount = cents(input, 'amount');
    const fee = cents(input, 'fee');
    const status = $('operation-status');
    if (kind === 'transfer' && from === to) {
      status.textContent = 'اختر محفظتين مختلفتين.';
      return;
    }
    if (kind === 'withdraw' ? data.cash < amount : data.wallet[from] < amount) {
      status.textContent = 'الرصيد لا يكفي لتنفيذ العملية التجريبية.';
      return;
    }
    const label = {withdraw:'سحب', deposit:'إيداع', transfer:'تحويل'}[kind];
    if (kind === 'withdraw') {
      data.cash -= amount;
      data.wallet[from] += amount;
    } else {
      data.wallet[from] -= amount;
      if (kind === 'transfer') data.wallet[to] += amount;
      else data.cash += amount;
    }
    data.cash += fee;
    data.fees += fee;
    data.count += 1;
    record(label + ' · ' + wallets[from] + (kind === 'transfer' ? ' إلى ' + wallets[to] : '') + ' · ' + format(amount));
    status.textContent = 'تم تسجيل العملية التجريبية.';
    if (!completed) { completed = true; track('demo_complete'); }
  });
  $('customer').addEventListener('submit', event => {
    event.preventDefault();
    const input = new FormData(event.target);
    const amount = cents(input, 'amount');
    const payment = input.get('kind') === 'payment';
    if (payment && amount > data.debt) {
      $('customer-status').textContent = 'مبلغ السداد أكبر من دين العميل.';
      return;
    }
    data.debt += payment ? -amount : amount;
    if (payment) data.cash += amount;
    record((payment ? 'سداد دين' : 'إضافة دين') + ' · ' + format(amount));
    $('customer-status').textContent = 'تم تحديث حساب العميل التجريبي.';
  });
  $('closing').addEventListener('submit', event => {
    event.preventDefault();
    const difference = cents(new FormData(event.target), 'observed') - data.cash;
    $('closing-status').textContent = difference === 0 ? 'النقد يطابق رصيد الدرج.' : 'فرق الإقفال: ' + format(difference);
  });
  $('reset').addEventListener('click', () => {
    data = initial();
    for (const form of document.querySelectorAll('form')) form.reset();
    $('destination').value = '1';
    updateDestination();
    for (const status of document.querySelectorAll('[role="status"]')) status.textContent = '';
    $('reset-status').textContent = 'عادت الأرصدة إلى قيمها التجريبية الأولى.';
    track('demo_reset');
    render();
  });
  render();
  track('demo_start');
})();
