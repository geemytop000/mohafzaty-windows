(function(){
  var $=function(i){return document.getElementById(i)};
  var S={v:4200,w:2650,o:1600,dr:6200,cm:200,tx:[{n:'استلام · فودافون كاش',s:'صندوق الوارد',a:850},{n:'إيداع · WE Pay',s:'قيد في الدفتر',a:-400}]};
  var N={v:'فودافون كاش',w:'WE Pay',o:'أورنج كاش'};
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
    var ln=S.v+S.w+S.o;
    $('sCap').textContent=f(S.dr+ln+S.cm)+' ج.م';
    $('sDr').textContent=f(S.dr)+' ج.م';
    $('sLn').textContent=f(ln)+' ج.م';
    $('sCm').textContent=f(S.cm)+' ج.م';
    $('rows').innerHTML='<b style="font-size:15px;display:block;margin:14px 0 4px">آخر العمليات</b>'+S.tx.slice(0,4).map(function(t){return '<div class="rw"><div>'+t.n+'<small>'+t.s+'</small></div><b class="'+(t.a>0?'pos':'neg')+'">'+(t.a>0?'+':'−')+f(Math.abs(t.a))+' ج.م</b></div>'}).join('');
    $('lines').innerHTML=['v','w','o'].map(function(k){return '<div class="rw"><div>'+N[k]+'<small>رصيد الخط</small></div><b>'+f(S[k])+' ج.م</b></div>'}).join('');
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
    if(type==='w'&&a>S.dr){msg.textContent='كاش الدرج مش كفاية للسحب ده.';return}
    if(type==='d'&&a>S[k]){msg.textContent='رصيد الخط مش كفاية للإيداع ده.';return}
    msg.textContent='اتسجّلت الحركة في المثال.';
    if(type==='w'){S[k]+=a;S.dr-=a}else{S[k]-=a;S.dr+=a}
    S.cm=(Math.round(S.cm*100)+Math.round(c*100))/100;
    S.tx.unshift({n:(type==='w'?'سحب':'إيداع')+' · '+N[k],s:c>0?'عمولة '+f(c)+' ج.م':'بدون عمولة',a:type==='w'?-a:a});
    render();
  });
  $('cAct').addEventListener('input',cl);
  render();
})();
