(function(){
  var $=function(i){return document.getElementById(i)};
  var N={v:'فودافون كاش',w:'WE Pay',o:'أورنج كاش',e:'إي آند كاش',i:'إنستا باي'};
  var B={v:['vodafone','VF'],w:['we','WE'],o:['orange','OR'],e:['etisalat','e&amp;'],i:['instapay','IP']};
  var keys=Object.keys(N);
  var S={v:3800,w:2200,o:1100,e:700,i:650,dr:6200,cm:200,tx:[
    {k:'v',n:'استلام',s:'صندوق الوارد',a:850},
    {k:'w',n:'تحويل',s:'قيد في الدفتر',a:-400},
    {k:'e',n:'استلام',s:'صندوق الوارد',a:320},
    {k:'o',n:'تحويل',s:'قيد في الدفتر',a:-250},
    {k:'i',n:'استلام',s:'قيد في الدفتر',a:1200}
  ]};
  function logo(k){
    var b=B[k], brand=window.WalletProviderBrands && window.WalletProviderBrands.get(b[0]);
    var icon=brand && /^data:image\/webp;base64,[A-Za-z0-9+/=]+$/.test(brand.image)
      ? '<img src="'+brand.image+'" width="22" height="22" alt="" decoding="async">'
      : brand && k==='v' && brand.svg ? brand.svg : b[1];
    return '<span class="demo-provider-icon" aria-hidden="true">'+icon+'</span>';
  }
  var type='w';
  function f(n){return n.toLocaleString('en-US',{maximumFractionDigits:2})}
  var manualCommission=$('fCom').value;
  function validAmount(a){return Number.isSafeInteger(a)&&a>=1&&a<=1000000}
  function decimalField(id){
    var field=$(id);
    return field.value!==''&&field.checkValidity() ? Number(field.value) : NaN;
  }
  function commission(a){
    if(!$('fAutoCom').checked)return decimalField('fCom');
    var rate=decimalField('fComRate'), minimum=decimalField('fComMin');
    if(!validAmount(a)||!Number.isFinite(rate)||!Number.isFinite(minimum))return NaN;
    return Math.max(Math.round(a*Math.round(rate*100)/100),Math.round(minimum*100))/100;
  }
  function refreshCommission(){
    var auto=$('fAutoCom').checked,c=commission(Number($('fAmt').value)),p=$('fComPreview');
    $('fComSettings').hidden=!auto;
    p.hidden=!auto;
    $('fCom').readOnly=auto;
    if(!auto)return;
    $('fCom').value=Number.isFinite(c)?String(c):'';
    p.textContent=Number.isFinite(c)?'العمولة على العملية: '+f(c)+' ج.م. بنطبّق الأكبر من النسبة المحسوبة والحد الأدنى.':'اكتب مبلغ صحيح وحدّد نسبة وحد أدنى صالحين لحساب العمولة.';
  }
  $('fAutoCom').addEventListener('change',function(){
    if(this.checked) manualCommission=$('fCom').value;
    else $('fCom').value=manualCommission;
    refreshCommission();
  });
  ['fAmt','fComRate','fComMin'].forEach(function(id){$(id).addEventListener('input',refreshCommission)});
  refreshCommission();
  function render(){
    var ln=keys.reduce(function(sum,k){return sum+S[k]},0);
    $('sCap').textContent=f(S.dr+ln+S.cm)+' ج.م';
    $('sDr').textContent=f(S.dr)+' ج.م';
    $('sLn').textContent=f(ln)+' ج.م';
    $('sCm').textContent=f(S.cm)+' ج.م';
    $('rows').innerHTML='<b style="font-size:15px;display:block;margin:14px 0 4px">آخر العمليات</b>'+S.tx.slice(0,5).map(function(t){return '<div class="rw"><div class="demo-brand-row">'+logo(t.k)+'<div>'+t.n+' · '+N[t.k]+'<small>'+t.s+'</small></div></div><b class="'+(t.a>0?'pos':'neg')+'">'+(t.a>0?'+':'−')+f(Math.abs(t.a))+' ج.م</b></div>'}).join('');
    $('lines').innerHTML=keys.map(function(k){return '<div class="rw"><div class="demo-brand-row">'+logo(k)+'<div>'+N[k]+'<small>رصيد الخط</small></div></div><b>'+f(S[k])+' ج.م</b></div>'}).join('');
    cl();
  }
  function cl(){
    var a=$('cAct').value,r=$('cRes');
    if(a===''){r.innerHTML='المفروض يكون في الدرج حسب الدفتر: <b>'+f(S.dr)+' ج.م</b>';return}
    var d=parseFloat(a)-S.dr;
    r.innerHTML=d===0?'<b class="pos">مطابق ✓</b> الدرج مظبوط مع الدفتر.':'<b class="neg">فيه فرق: '+(d>0?'+':'−')+f(Math.abs(d))+' ج.م</b> راجع آخر العمليات لتلاقي سببه.';
  }
  document.querySelectorAll('.tabs button').forEach(function(b){b.addEventListener('click',function(){
    document.querySelectorAll('.tabs button').forEach(function(x){x.setAttribute('aria-selected',x===b?'true':'false');x.tabIndex=x===b?0:-1});
    ['p1','p2','p3','p4'].forEach(function(p){$(p).hidden=(p!==b.getAttribute('data-p'))});
  })});
  $('app').querySelector('[role=tablist]').addEventListener('keydown',function(e){
    var t=Array.from(this.querySelectorAll('[role=tab]')),i=t.indexOf(e.target),n;
    if(i<0)return;
    if(e.key==='ArrowLeft')n=(i+1)%t.length;else if(e.key==='ArrowRight')n=(i+t.length-1)%t.length;
    else if(e.key==='Home')n=0;else if(e.key==='End')n=t.length-1;else return;
    e.preventDefault();t[n].click();t[n].focus();
  });
  document.querySelectorAll('.seg button').forEach(function(b){b.addEventListener('click',function(){
    type=b.getAttribute('data-t');
    document.querySelectorAll('.seg button').forEach(function(x){x.setAttribute('aria-pressed',x===b?'true':'false')});
  })});
  $('fGo').addEventListener('click',function(){
    var k=$('fLine').value,a=Number($('fAmt').value),c=commission(a),msg=$('demoStatus');
    if(!Object.prototype.hasOwnProperty.call(N,k)||!validAmount(a)||!Number.isFinite(c)||c<0||c>1000000){msg.textContent='راجع مبلغ العملية وإعدادات العمولة قبل التسجيل.';return}
    if(type==='w'&&a>S.dr){msg.textContent='كاش الدرج مش كفاية للحركة دي.';return}
    if(type==='d'&&a>S[k]){msg.textContent='رصيد الخط مش كفاية للتحويل ده.';return}
    msg.textContent='اتسجّلت الحركة في المثال.';
    if(type==='w'){S[k]+=a;S.dr-=a}else{S[k]-=a;S.dr+=a}
    S.cm=(Math.round(S.cm*100)+Math.round(c*100))/100;
    S.tx.unshift({k:k,n:(type==='w'?'استلام':'تحويل'),s:c>0?'عمولة '+f(c)+' ج.م':'بدون عمولة',a:type==='w'?a:-a});
    render();
  });
  var remind=$('demoWaToggle'), draft=$('demoWaPanel');
  if(remind && draft)remind.addEventListener('click',function(){
    draft.hidden=!draft.hidden;
    this.setAttribute('aria-expanded',String(!draft.hidden));
  });
  $('cAct').addEventListener('input',cl);
  render();
})();
