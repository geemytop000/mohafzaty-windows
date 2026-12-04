(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root&&root.document)root.WalletAccent=api.install(root);
})(typeof window==='object'?window:null,function(){
  'use strict';
  const KEY='mp:appearance:accent:v1';
  const DEFAULT='#16788A';
  const PRESETS=Object.freeze([
    ['تركواز','#16788A'],['أزرق','#2857C5'],['بنفسجي','#7448B4'],
    ['وردي غامق','#AF366D'],['أخضر','#2C7759'],['برتقالي','#BA551D']
  ]);
  function normalize(x){
    if(typeof x!=='string')return null;
    const s=x.trim();
    return /^#?[0-9a-f]{6}$/i.test(s)?'#'+s.slice(-6).toUpperCase():null;
  }
  function rgb(x){const s=normalize(x);if(!s)throw Error('Invalid color');return [1,3,5].map(i=>parseInt(s.slice(i,i+2),16));}
  function lum(x){
    return rgb(x).map(v=>{let c=v/255;return c<=.04045?c/12.92:Math.pow((c+.055)/1.055,2.4);})
      .reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);
  }
  function ratio(a,b){const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
  function mix(a,b,t){
    const x=rgb(a),y=rgb(b);
    return '#'+x.map((v,i)=>Math.round(v+(y[i]-v)*t).toString(16).padStart(2,'0')).join('').toUpperCase();
  }
  function readable(selected,bg,toward){
    for(let i=0;i<=20;i++){
      const c=mix(selected,toward,i/20);if(ratio(c,bg)>=4.6)return c;
    }
    return toward;
  }
  function palette(x){
    const c=normalize(x);if(!c)return null;
    const on=ratio(c,'#FFFFFF')>=ratio(c,'#000000')?'#FFFFFF':'#000000';
    const light=mix(c,'#FFFFFF',.88),dark=mix(c,'#102332',.81);
    const p={c,on,light,dark,inkLight:readable(c,light,'#000000'),inkDark:readable(c,dark,'#FFFFFF')};
    for(const mode of ['light','dark']){
      const nocturnal=mode==='dark';
      const basis=nocturnal?'#0B1724':'#FFFFFF';
      const ratios=nocturnal?{bg:.15,card:.085,soft:.20,border:.39,field:.065}:{bg:.15,card:.055,soft:.22,border:.34,field:.032};
      for(const k in ratios)p[mode+'-'+k]=mix(basis,c,ratios[k]);
      const tint=p[mode+'-soft'];
      const ink=nocturnal?'#F4F8FF':'#142236',muted=nocturnal?'#B6C5D5':'#46566A';
      const common=Object.keys(ratios).filter(k=>k!=='border').map(k=>p[mode+'-'+k]);
      const contrasting=(color)=>{
        const towards=nocturnal?'#FFFFFF':'#000000';
        for(let i=0;i<=20;i++){
          const x=mix(color,towards,i/20);
          if(common.every(bg=>ratio(x,bg)>=4.6))return x;
        }
        return towards;
      };
      p[mode+'-text']=contrasting(ink);
      p[mode+'-muted']=contrasting(muted);
      p[mode+'-link']=contrasting(readable(c,tint,nocturnal?'#FFFFFF':'#000000'));
    }
    return p;
  }
  function install(env){
    const d=env.document, html=d.documentElement;
    let current=null;
    try{current=normalize(env.localStorage.getItem(KEY));}catch{}
    function paint(){
      const p=palette(current);
      html.toggleAttribute('data-user-accent',!!p);
      const values={'color':'c','on':'on','light':'light','dark':'dark','ink-light':'inkLight','ink-dark':'inkDark'};
      for(const mode of ['light','dark'])for(const token of ['bg','card','soft','border','field','text','muted','link']) values[mode+'-'+token]=mode+'-'+token;
      for(const n in values){
        if(p)html.style.setProperty('--user-accent-'+n,p[values[n]]);
        else html.style.removeProperty('--user-accent-'+n);
      }
    }
    function markup(){
      const value=current||DEFAULT;
      return '<div class="wallet-accent-panel" data-wallet-accent-panel>'+
      '<p>اختار لون الدفتر. درجات اللون بتظهر في الخلفية والكروت والقوائم والنماذج. الثيم بيتحفظ على الجهاز ده، وألوان العمليات والتنبيهات بتفضل زي ما هي.</p>'+
      '<div class="wallet-accent-presets" role="group" aria-label="ألوان جاهزة">'+
      PRESETS.map(([name,c])=>'<button type="button" class="wallet-accent-preset" data-accent-preset="'+c+'" aria-pressed="'+(value===c)+'"><span aria-hidden="true" style="--chip:'+c+'"></span>'+name+'</button>').join('')+'</div>'+
      '<div class="wallet-accent-fields"><label>لون مخصص <input type="color" data-accent-picker value="'+value+'"></label>'+
      '<label>كود اللون (اختياري)<input type="text" maxlength="7" dir="ltr" autocomplete="off" spellcheck="false" data-accent-hex value="'+value+'" placeholder="#16788A"></label></div>'+
      '<div class="wallet-accent-preview" data-accent-sample><div class="wallet-accent-preview-card"><strong>معاينة الثيم</strong><span>خلفية الدفتر وكارت وأزرار</span><b>زر العملية</b></div></div>'+
      '<div class="wallet-accent-actions"><button type="button" data-accent-save>حفظ اللون</button><button type="button" data-accent-reset>الرجوع للون الأصلي</button></div>'+
      '<p class="wallet-accent-status" data-accent-status role="status" aria-live="polite"></p></div>';
    }
    function sample(panel,val,from){
      const p=palette(val);const hex=panel.querySelector('[data-accent-hex]');
      if(!p){hex.setAttribute('aria-invalid','true');return false;}
      hex.removeAttribute('aria-invalid');
      if(from!=='hex')hex.value=p.c;
      panel.querySelector('[data-accent-picker]').value=p.c.toLowerCase();
      const swatch=panel.querySelector('[data-accent-sample]');
      swatch.style.setProperty('--accent-sample-bg',p.c);
      swatch.style.setProperty('--accent-sample-fg',p.on);
      for(const mode of ['light','dark'])for(const name of ['bg','card','border','text','muted']){
        const key=mode+'-'+name;
        swatch.style.setProperty('--accent-sample-'+key,p[key]);
      }
      for(const button of panel.querySelectorAll('[data-accent-preset]'))button.setAttribute('aria-pressed',String(button.dataset.accentPreset===p.c));
      return true;
    }
    function status(panel,msg){panel.querySelector('[data-accent-status]').textContent=msg;}
    function save(raw,panel){
      current=raw;paint();sample(panel,current||DEFAULT,'sync');
      try{
        if(current)env.localStorage.setItem(KEY,current);else env.localStorage.removeItem(KEY);
        status(panel,current?'اتحفظ لون الواجهة على الجهاز ده.':'رجع اللون الأصلي.');
      }catch{status(panel,'اللون اتغيّر دلوقتي، لكن الجهاز مأذنش بحفظه بعد الإغلاق.');}
    }
    d.addEventListener('click',e=>{
      const b=e.target.closest?.('button[data-accent-preset],button[data-accent-save],button[data-accent-reset]');
      const panel=b?.closest('[data-wallet-accent-panel]');if(!panel)return;
      if(b.hasAttribute('data-accent-preset')){
        sample(panel,b.dataset.accentPreset,'preset');status(panel,'معاينة بس. اضغط «حفظ اللون» لتطبيقه.');
      }else if(b.hasAttribute('data-accent-reset'))save(null,panel);
      else{
        const field=panel.querySelector('[data-accent-hex]');const raw=normalize(field.value);
        if(raw)save(raw,panel);else{field.setAttribute('aria-invalid','true');status(panel,'اكتب ست خانات من 0 إلى 9 أو من A إلى F، مثال #2857C5.');field.focus();}
      }
    });
    d.addEventListener('input',e=>{
      const t=e.target;
      const panel=t.closest?.('[data-wallet-accent-panel]');if(!panel)return;
      if(t.hasAttribute('data-accent-picker')){sample(panel,t.value,'picker');status(panel,'معاينة بس. اضغط «حفظ اللون» لتطبيقه.');}
      if(t.hasAttribute('data-accent-hex')){sample(panel,t.value,'hex');status(panel,'');}
    });
    // The ledger may re-render the settings panel. Initialize its sample on open.
    d.addEventListener('toggle',e=>{
      if(!e.target.matches?.('details[data-settings-group="appearance"]')||!e.target.open)return;
      const p=e.target.querySelector('[data-wallet-accent-panel]');
      if(p)sample(p,p.querySelector('[data-accent-hex]').value,'sync');
    },true);
    env.addEventListener('storage',e=>{
      if(e.key===KEY||e.key===null){
        try{current=normalize(env.localStorage.getItem(KEY));}catch{current=null;}
        paint();
        for(const p of d.querySelectorAll('[data-wallet-accent-panel]'))sample(p,current||DEFAULT,'sync');
      }
    });
    paint();return {settingsMarkup:markup};
  }
  return {normalize,ratio,palette,install,KEY};
});
