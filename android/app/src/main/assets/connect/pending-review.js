(function (root) {
  'use strict';
  const KINDS = {deposit:'إيداع', cash_in:'إيداع', withdraw:'سحب', cash_out:'سحب', send:'تحويل صادر',
    receive:'استلام', transfer:'تحويل', bill:'دفع فاتورة', incoming:'عملية واردة', outgoing:'عملية صادرة'};
  const REASONS = {
    denied:'السيرفر رفض حفظ المعاملة. سبب الرفض التفصيلي مش متاح.',
    rejected:'السيرفر ما قبلش بيانات المعاملة.',
    conflict_retry:'السيرفر رجّع تعارض. المعاملة لسه معلّقة.',
    network:'تعذّر الاتصال بالسيرفر.', signin:'تعذّر تسجيل دخول الموبايل.',
    membership_unavailable:'السيرفر ما أكدش إن الموبايل عنده صلاحية إرسال.',
    busy:'السيرفر مشغول، جرّب بعد شوية.', server:'حصل خطأ على السيرفر.',
    missing:'المسار المطلوب مش متاح على السيرفر.',
    scope_unverified:'الربط الحالي مش مطابق للمعاملة.', not_paired:'الموبايل مش مربوط.',
    revoked:'الموبايل اتفصل من الدفتر.', connect_disabled:'خدمة الإرسال متوقفة للدفتر ده.'
  };
  const OUTCOMES = {
    sent:'المعاملة وصلت أو كانت موجودة بالفعل. راجع صندوق الوارد.',
    failed:'المعاملة ما اتبعتتش ولسه محفوظة على الموبايل. شوف آخر نتيجة تحتها.',
    excluded:'تم استبعاد المعاملة من المعلّقات على الموبايل. الدفتر والرصيد زي ما هما.',
    exclude_failed:'ما قدرناش نستبعد المعاملة. افتح القائمة تاني وراجع حالتها.',
    not_found:'المعاملة مش في القائمة دلوقتي. راجع صندوق الوارد.',
    unavailable:'المعاملة غير متاحة للربط الحالي.',
    busy:'في مزامنة شغّالة دلوقتي. جرّب بعد ما تخلص.'
  };
  function match(map,k,fallback){return Object.prototype.hasOwnProperty.call(map,k) ? map[k] : fallback;}
  function mount(w,bridge) {
    if (!bridge || typeof bridge.pendingReview !== 'function' || typeof bridge.retryPending !== 'function') return null;
    const d=w.document, el=id=>d.getElementById(id), box=el('pending-review');
    if (!box) return null;
    const feedback=el('pending-feedback'), rows=el('pending-rows'), pages=el('pending-pages');
    const prev=el('pending-prev'), next=el('pending-next'), pos=el('pending-position');
    let offset=0, active=false, lastSync='', rendered='', poll=null;
    const make=(tag,text)=>{const n=d.createElement(tag); if (text) n.textContent=text; return n;};
    const labelTime=ms=> ms>0 ? new Date(ms).toLocaleString('ar-EG') : 'الوقت مش متاح';
    const say=message=>{feedback.textContent=message;};
    function render() {
      if (!box.open) return;
      let data;
      try { data=JSON.parse(bridge.pendingReview(offset)); } catch (_) { data={}; }
      // Sync can finish in the background without a screen event. Re-enable the row without a tap.
      if (data.busy && !active && poll===null && typeof w.setTimeout==='function') {
        poll=w.setTimeout(()=>{poll=null; render();},700);
      }
      const signature=JSON.stringify([data,active,offset]);
      if (signature===rendered) return;
      rendered=signature;
      rows.replaceChildren();
      const items=Array.isArray(data.rows) ? data.rows : [];
      const busy=active || data.busy;
      offset=Number(data.offset)||0;
      const total=Number(data.total)||0, step=Number(data.step)||20;
      pages.hidden=total<=step;
      pos.textContent=total>0 ? (offset+1)+'–'+(offset+items.length)+' من '+total : '';
      prev.disabled=busy || offset===0;
      next.disabled=busy || offset+items.length>=total;
      if (!data.ready || !items.length) {
        rows.append(make('li',data.ready ? 'مفيش معاملات معلّقة على الربط الحالي.' : 'قائمة المعاملات غير متاحة للربط الحالي.'));
        return;
      }
      items.forEach(row=>{
        if (!row || typeof row.id!=='string') return;
        const line=make('li'), info=make('div');
        const title=match(KINDS,row.kind,'عملية غير محددة');
        info.append(make('strong',title),make('time','اتضافت على الموبايل: '+labelTime(row.queuedAt)));
        info.append(make('p',row.attemptAt
          ? 'آخر محاولة: '+labelTime(row.attemptAt)+' · '+match(REASONS,row.reason,'السبب مش معروف.')
          : 'مفيش نتيجة إرسال محفوظة للمعاملة دي.'));
        const retry=make('button','إعادة الإرسال');
        retry.type='button'; retry.className='btn ghost compact'; retry.disabled=Boolean(busy);
        retry.setAttribute('aria-label','إعادة إرسال '+title+' المضافة '+labelTime(row.queuedAt));
        retry.onclick=()=>{
          if (active) return;
          try {
            const status=bridge.retryPending(row.id);
            if (status==='started') { active=true; say('جارِ إعادة إرسال المعاملة دي…'); }
            else say(match(OUTCOMES,status,OUTCOMES.unavailable));
          } catch (_) { say(OUTCOMES.unavailable); }
          render();
        };
        line.append(info,retry);
        if (typeof bridge.confirmExcludePending==='function') {
          const exclude=make('button','استبعاد من المعلّقات');
          exclude.type='button'; exclude.className='btn ghost compact pending-exclude'; exclude.disabled=Boolean(busy);
          exclude.setAttribute('aria-label','استبعاد '+title+' المضافة '+labelTime(row.queuedAt)+' من المعلّقات');
          exclude.onclick=()=>{
            if (active || exclude.disabled) return;
            try { bridge.confirmExcludePending(row.id); }
            catch (_) { say(OUTCOMES.exclude_failed); }
          };
          line.append(exclude);
        }
        rows.append(line);
      });
      prev.onclick=()=>{offset=Math.max(0,offset-step); render();};
      next.onclick=()=>{offset+=step; render();};
    }
    box.addEventListener('toggle',render);
    box.hidden=false;
    if (box.open) render();
    return {
      onSync(s) {
        const sy=s && s.sync || {};
        const signature=JSON.stringify([s && s.pending, s && s.configured, s && s.pairState, sy.at,sy.running]);
        if (lastSync!==signature) { lastSync=signature; render(); }
      },
      onResult(status) {
        active=false;
        say(match(OUTCOMES,status,OUTCOMES.unavailable));
        render();
      }
    };
  }
  if (typeof module==='object' && module.exports) module.exports={mount};
  else {
    root.PendingReceiptReview=mount(root,root.AndroidBridge);
    root.pendingRetryResult=status=>{if (root.PendingReceiptReview) root.PendingReceiptReview.onResult(status);};
    root.pendingExcludeResult=status=>{
      if (root.PendingReceiptReview) root.PendingReceiptReview.onResult(status);
      root.document.dispatchEvent(new Event('capture-state-changed'));
    };
  }
})(typeof window!=='undefined' ? window : null);
