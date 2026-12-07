const fields = ['date','open','high','low','close','volume'];
export const MIN_BARS = 30;
export const MAX_BYTES = 2_000_000;
const mean = xs => xs.reduce((a,b)=>a+b,0)/xs.length;

function csvRows(input) {
  const rows = [], row = [];
  let value = '', quoted = false, closed = false;
  const push = () => {row.push(value.trim());value='';closed=false;};
  const line = () => {push();if(row.some(Boolean)) rows.push(row.slice());row.length=0;};
  for(let i=0;i<input.length;i++){
    const ch = input[i];
    if(quoted){
      if(ch === '"'){
        if(input[i+1] === '"'){value+='"';i++;}
        else {quoted=false;closed=true;}
      } else value += ch;
    }else if(ch===',') push();
    else if(ch==='\n' || ch==='\r'){if(ch==='\r' && input[i+1]==='\n') i++;line();}
    else if(closed){if(!/\s/.test(ch)) throw Error('Invalid characters after a quoted value.');}
    else if(ch==='"'){if(value.trim()) throw Error('Invalid quote inside a CSV value.');value='';quoted=true;}
    else value+=ch;
  }
  if(quoted) throw Error('The CSV has an unclosed quote.');
  line();return rows;
}

function dateKey(value) {
  if(/^(19|20)\d\d-\d\d-\d\d$/.test(value)){
    const time=Date.parse(value+'T00:00:00Z');
    if(Number.isFinite(time) && new Date(time).toISOString().slice(0,10)===value) return value;
  } else if(/^\d{10}(?:\d{3})?$/.test(value)){
    const d=new Date(Number(value)*(value.length===10?1000:1)+25_200_000);
    if(d.getUTCFullYear()>=1990&&d.getUTCFullYear()<=2099) return d.toISOString().slice(0,10);
  }
  throw Error('Use daily dates in YYYY-MM-DD or Unix timestamps.');
}

const num = v => {
  if(!/^(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(v)) throw Error('Prices and volume must be numbers with no thousands separators.');
  const x=Number(v);
  if(!Number.isFinite(x)||x>1e18) throw Error('A value is outside the supported numeric range.');
  return x;
};

export function parseBars(input) {
  const rows=csvRows(input.replace(/^\uFEFF/,''));
  if(!rows.length) throw Error('The CSV is empty.');
  const h=rows.shift().map(s=>s.toLowerCase().replace(/[ _-]/g,''));
  const col=fields.map(f=>h.findIndex(x=>x===f || (f==='date' && ['time','timestamp','datetime'].includes(x))));
  if(col.some(i=>i<0)) throw Error('Required columns: Date, Open, High, Low, Close, Volume.');
  if(new Set(h).size!==h.length) throw Error('The CSV contains duplicate headers.');
  if(rows.length<MIN_BARS) throw Error('Provide at least '+MIN_BARS+' daily rows.');
  if(rows.length>10_000) throw Error('Use no more than 10,000 daily rows.');
  const symbolCol = h.findIndex(x=>x==='symbol'||x==='ticker');
  const symbols=new Set(), dates=new Set();
  let nonzero=0;
  const bars=rows.map((row,i)=>{
    try{
      if(row.length!==h.length) throw Error('The number of values does not match the header.');
      const [raw,o,hg,l,c,v]=col.map(j=>row[j]);
      const date=dateKey(raw), open=num(o), high=num(hg), low=num(l), close=num(c), volume=num(v);
      if(dates.has(date)) throw Error('Duplicate trading date. Use one daily row per date.');
      dates.add(date);
      if(low<=0 || high<Math.max(open,close) || low>Math.min(open,close)) throw Error('The OHLC prices are inconsistent or not positive.');
      if(volume>0) nonzero++;
      if(symbolCol>=0 && row[symbolCol]) symbols.add(row[symbolCol].toUpperCase());
      return {date,open,high,low,close,volume};
    }catch(e){throw Error('Data row '+(i+1)+': '+e.message);}
  });
  if(symbols.size>1) throw Error('Use one ticker per file.');
  if(!nonzero) throw Error('Volume is zero throughout. Supply daily trading volume.');
  bars.sort((a,b)=>a.date.localeCompare(b.date));
  return {bars,symbol:[...symbols][0]??''};
}

function separatedTouches(bars,test) {
  let touches=0,last=-3;
  bars.forEach((b,i)=>{if(i-last>=3 && test(b)){touches++;last=i;}});
  return touches;
}

export function detectPatterns(bars) {
  const results=[];
  for(let i=20;i<bars.length;i++){
    const p=bars[i], look=bars.slice(i-20,i), support=Math.min(...look.map(b=>b.low)), resistance=Math.max(...look.map(b=>b.high));
    const width=resistance-support, pct=width/((support+resistance)/2);
    if(pct<.02||pct>.18) continue;
    const tol=width*.15;
    if(separatedTouches(look,b=>b.low<=support+tol)<2 || separatedTouches(look,b=>b.high>=resistance-tol)<2) continue;
    if(p.close<=support||p.close>=resistance) continue;
    const below=p.low<=support*.998 && support-p.low<=width*.35;
    const above=p.high>=resistance*1.002 && p.high-resistance<=width*.35;
    if(below===above || (p.low<support && p.high>resistance)) continue;
    const spring=below, next=bars.slice(i+1,i+6);
    let status='Awaiting follow-through', resolved=null;
    for(const b of next){
      if(spring ? b.close<p.low : b.close>p.high){status='Invalidated';resolved=b.date;break;}
      if(spring ? b.close>p.high : b.close<p.low){status='Follow-through observed';resolved=b.date;break;}
    }
    if(!resolved && next.length===5) status='No follow-through in 5 sessions';
    const avgVolume=mean(look.map(b=>b.volume));
    results.push({i,date:p.date,kind:spring?'Possible spring':'Possible upthrust',spring,support,resistance,status,resolved,
      breach:spring?p.low:p.high,close:p.close,volumeRatio:avgVolume>0?p.volume/avgVolume:null});
  }
  return results;
}

export function sampleCsv() {
  const rows=['Ticker,Date,Open,High,Low,Close,Volume'];
  for(let i=0;i<42;i++){
    const d=new Date(Date.UTC(2025,0,6+i+2*Math.floor(i/5))).toISOString().slice(0,10);
    const k=i%7;
    let values=[102, k===4?110:106, k===0?100:101, 103+k%3, 850+((i*73)%300)];
    if(i===30) values=[102,104,99,103,1375];
    if(i===31) values=[103,107,102,106,1555];
    rows.push(['DEMO',d,...values].join(','));
  }
  return rows.join('\n')+'\n';
}
