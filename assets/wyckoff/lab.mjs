import {MIN_BARS,MAX_BYTES,parseBars,detectPatterns,sampleCsv} from './detector.mjs';

let state=null, pending=0;
const fmt = new Intl.NumberFormat('en-GB',{maximumFractionDigits:2});
const dates = new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeZone:'UTC'});
const day = s => dates.format(new Date(s+'T00:00:00Z'));
const money = n => fmt.format(n);
const esc = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function chart(bars,hits) {
  const window=bars.slice(-60), offset=bars.length-window.length;
  const shown=hits.filter(x=>x.i>=offset), guide=shown.at(-1);
  const W=640,H=222,left=63,right=18,top=20,bottom=35;
  const low=Math.min(...window.map(b=>b.low),guide?.support??Infinity);
  const high=Math.max(...window.map(b=>b.high),guide?.resistance??-Infinity);
  const span=Math.max(high-low,high*.01);
  const x=i=>left+i*(W-left-right)/(window.length-1);
  const y=p=>top+(high-p)*(H-top-bottom)/span;
  const limit=(p,color,label)=>'<path d="M'+left+' '+y(p)+'H'+(W-right)+'" stroke="'+color+'" stroke-dasharray="5 5"/><text x="'+(left-7)+'" y="'+(y(p)+4)+'" text-anchor="end" fill="'+color+'">'+esc(label)+'</text>';
  const pts=window.map((b,i)=>x(i)+','+y(b.close)).join(' ');
  return '<figure class="wy-chart"><figcaption>Daily closes <span>'+(guide?'Dashed lines: latest flagged range':'Last '+window.length+' sessions')+'</span></figcaption>'
   +'<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Daily closing prices'+(guide?' with support and resistance for the latest flagged pattern':'')+'">'
   +'<path d="M'+left+' '+(H-bottom)+'H'+(W-right)+'" stroke="#c7d0c5"/>'
   +(guide?limit(guide.resistance,'#805135',money(guide.resistance))+limit(guide.support,'#35624c',money(guide.support)):'')
   +'<polyline points="'+pts+'" fill="none" stroke="#284236" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>'
   +shown.map(h=>{
      const px=x(h.i-offset), color=h.spring?'#2b6651':'#90532c';
      return '<g><title>'+esc(h.kind+' · '+day(h.date))+'</title><path d="M'+px+' '+y(h.breach)+'V'+y(h.close)+'" stroke="'+color+'" stroke-width="2"/><circle cx="'+px+'" cy="'+y(h.breach)+'" r="4" fill="'+color+'"/></g>';
    }).join('')
   +'<text x="'+left+'" y="'+(H-7)+'">'+esc(day(window[0].date))+'</text>'
   +'<text x="'+(W-right)+'" y="'+(H-7)+'" text-anchor="end">'+esc(day(window.at(-1).date))+'</text></svg></figure>';
}

function populate(target) {
  if(!state){
    target.innerHTML='<div class="wy-empty"><strong>No history loaded</strong><p>Choose a CSV or start with the fictional sample.</p></div>';
    return;
  }
  const {bars,hits,name,symbol,demo}=state, latest=hits.at(-1);
  target.innerHTML='<div class="wy-dataset"><strong>'+esc(demo?'Fictional sample':(symbol||'Imported history'))+'</strong><span>'
    +esc(bars.length+' sessions · '+day(bars[0].date)+' to '+day(bars.at(-1).date))+'</span>'
    +(demo?'':'<small>'+esc(name)+'</small>')+'</div>'
    +chart(bars,hits)
    +'<h2>Pattern evidence</h2>'
    +(latest?'<p class="wy-muted">'+hits.length+' flag'+(hits.length===1?'':'s')+' in this file. Showing the latest '+Math.min(hits.length,8)+'.</p>'
    +'<div class="wy-hits">'+hits.slice(-8).reverse().map(h=>'<article class="wy-hit"><header><div><span>'+esc(day(h.date))+'</span><h3>'+h.kind+'</h3></div><span class="wy-chip">'+h.status+'</span></header>'
     +'<p>Price traded '+(h.spring?'below support':'above resistance')+' at '+money(h.breach)+', then closed back inside the range at '+money(h.close)+'.</p>'
     +'<dl><div><dt>Support</dt><dd>'+money(h.support)+'</dd></div><div><dt>Resistance</dt><dd>'+money(h.resistance)+'</dd></div><div><dt>Volume vs. 20-day average</dt><dd>'+(h.volumeRatio===null?'Unavailable':h.volumeRatio.toFixed(2)+'×')+'</dd></div></dl>'
     +(h.resolved?'<small>Status resolved on '+esc(day(h.resolved))+'.</small>':'')+'</article>').join('')+'</div>'
    :'<div class="wy-empty">No spring or upthrust met these rules. That doesn’t rule out other chart structures.</div>');
}

export function mountTechnicalLab(root){
  if(!root || root.dataset.ready) return;
  root.dataset.ready='true';
  root.innerHTML='<div class="wy-intro"><div><span class="wy-overline">Daily price &amp; volume</span><h2>Wyckoff pattern scanner</h2>'
    +'<p>Spot possible springs and upthrusts, then see what price and volume did next.</p></div>'
    +'<div class="wy-controls"><label class="wy-label" for="wy-file">Import daily OHLCV CSV</label><input id="wy-file" type="file" accept=".csv,text/csv">'
    +'<div class="wy-actions"><button type="button" class="wy-button" data-wy="sample">Try sample</button><button type="button" class="wy-button" data-wy="template">Download sample CSV</button><button type="button" class="wy-button" data-wy="clear">Clear data</button></div>'
    +'<small>One ticker, at least '+MIN_BARS+' daily rows, up to 2 MB. Date, Open, High, Low, Close, Volume. Ticker is optional.</small></div></div>'
    +'<p class="wy-status" role="status" aria-live="polite"></p><div class="wy-result"></div>'
    +'<details class="wy-rules"><summary>How the scanner decides</summary><p>It estimates support and resistance from the previous 20 sessions. A qualifying range is 2–18% wide, with at least two separated touches near each edge. A spring or upthrust must pierce one edge by at least 0.2% and close back inside. Deep breaks and bars crossing both edges are skipped.</p><p>Over the next five uploaded sessions, a spring gets follow-through if a close clears the signal candle’s high; a close below its low invalidates it. The rules reverse for an upthrust. Volume is evidence, not a pass/fail filter. Split gaps, missing sessions and illiquid stocks can distort the results.</p><p>This flags candidates, not full Wyckoff phases or trade recommendations. Files stay in this tab and are cleared on reload. No AI, account, API key or upload is needed. <a href="https://chartschool.stockcharts.com/table-of-contents/market-analysis/wyckoff-analysis-articles/the-wyckoff-method-a-tutorial" target="_blank" rel="noopener noreferrer">Wyckoff background</a>.</p></details>';
  const result=root.querySelector('.wy-result'), status=root.querySelector('.wy-status'), input=root.querySelector('input');
  const refresh=()=>{populate(result);root.querySelector('[data-wy="clear"]').disabled=!state;};
  const apply=(csv,name,demo)=>{
    const {bars,symbol}=parseBars(csv);
    state={bars,symbol,name,demo,hits:detectPatterns(bars)};
    refresh();status.textContent=demo?'Fictional data loaded.':'CSV analyzed locally.';
  };
  root.addEventListener('click',e=>{
    const action=e.target.closest('button')?.dataset.wy;
    if(!action) return;
    pending++;input.value='';
    if(action==='clear'){state=null;refresh();status.textContent='Data cleared.';}
    else if(action==='sample') apply(sampleCsv(),'wyckoff-demo.csv',true);
    else if(action==='template'){
      const url=URL.createObjectURL(new Blob([sampleCsv()],{type:'text/csv;charset=utf-8'}));
      const a=document.createElement('a'); a.download='wyckoff-demo.csv';a.href=url;root.append(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
  });
  input.addEventListener('change',async()=>{
    const f=input.files?.[0];if(!f)return;
    const id=++pending;input.value='';status.textContent='Reading CSV…';
    try{
      if(f.size>MAX_BYTES) throw Error('The file exceeds the 2 MB limit.');
      const csv=await f.text();
      if(id!==pending||!root.isConnected) return;
      apply(csv,f.name,false);
    }catch(e){
      if(id===pending&&root.isConnected) status.textContent='Could not import: '+e.message+(state?' Previous results are unchanged.':'');
    }
  });
  refresh();
}
