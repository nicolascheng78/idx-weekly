"""Validate and archive official KSEI cash-dividend notices; no price estimates."""
import argparse
from datetime import date, datetime, timedelta
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import time
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

SOURCE = "https://web.ksei.co.id/publications/corporate-action-schedules/cash-dividend?setLocale=en-US"
OUTPUT = Path("data/automated-editions.json")
MONTHS = {s[:3].lower():i for i,s in enumerate("January February March April May June July August September October November December".split(),1)}
MONTHS.update({"mei":5,"agu":8,"okt":10,"des":12})

class Rows(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows=[]; self.cells=None; self.cell=None; self.links=[]
    def handle_starttag(self,tag,attrs):
        attrs=dict(attrs)
        if tag=="tr":self.cells=[];self.links=[]
        if tag=="td" and self.cells is not None:self.cell=[]
        if tag=="a" and self.cells is not None and attrs.get("href"):self.links.append(attrs["href"])
    def handle_data(self,text):
        if self.cell is not None:self.cell.append(text)
    def handle_endtag(self,tag):
        if tag=="td" and self.cell is not None:
            self.cells.append(" ".join("".join(self.cell).split()));self.cell=None
        if tag=="tr" and self.cells is not None:
            self.rows.append((self.cells,self.links));self.cells=self.cell=None

def parse_date(text):
    for fmt in ("%B %d, %Y","%d %B %Y","%d-%m-%Y","%Y-%m-%d","%b %d, %Y"):
        try:return datetime.strptime(text,fmt).date()
        except ValueError:pass
    m=re.fullmatch(r"(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})",text)
    if m and (month:=MONTHS.get(m[2][:3].lower())):
        try:return date(int(m[3]),month,int(m[1]))
        except ValueError:pass
    return None

def safe_link(links):
    for entry in links:
        url=urljoin(SOURCE,entry)
        p=urlsplit(url)
        if p.scheme=="https" and p.netloc=="web.ksei.co.id" and not p.fragment and (
            "file=" in p.query or p.path.lower().endswith(".pdf")):
            return url
    return SOURCE

def parse_rows(html):
    parser=Rows();parser.feed(html);parser.close()
    notices={}
    for cells, links in parser.rows:
        if len(cells)<3:continue
        found=next(((i,x) for i,c in enumerate(cells) if (x:=parse_date(c))),None)
        reference=next((c for c in cells if re.search(r"KSEI\s*[-–]\s*\d+",c,re.I)),"")
        if not found or not reference:continue
        i,published=found
        title=next((c for c in cells[1:i] if c!=reference and len(c)>12 and re.search(r"dividend|deviden|dividen",c,re.I)),"")
        if not title:continue
        ticker=re.search(r"\(([A-Z]{4})\)",title)
        # Reject non-listed crowdfunding/security codes; don't guess missing symbols.
        if not ticker or not re.search(r"\bTbk\b",title,re.I):continue
        symbol=ticker[1]
        link=safe_link(links)
        key="ksei-"+sha256((reference+symbol).encode()).hexdigest()[:14]
        notices[key]={"id":key,"date":published.isoformat(),"category":"dividend","ticker":symbol,
          "title":symbol+" · Cash dividend notice","status":"new","fact":"KSEI published a cash dividend schedule for "+symbol+". Reference: "+reference+".",
          "analysis":"", "why":"Check the official notice for the amount and applicable market dates.",
          "source":"KSEI","url":link}
    if not notices:
        raise ValueError("No recognizable listed-equity dividend rows; source format or access may have changed.")
    return list(notices.values())

def fetch_source():
    error=None
    for pause in (0,3,10):
        if pause:time.sleep(pause)
        try:
            request=Request(SOURCE,headers={"User-Agent":"IDXWeeklyArchive/1.0 (public official notice index)","Accept":"text/html","Accept-Encoding":"identity"})
            with urlopen(request,timeout=24) as r:
                if urlsplit(r.geturl()).netloc!="web.ksei.co.id":raise ValueError("Unexpected redirect")
                content=r.read(2_000_001)
                if len(content)>2_000_000:raise ValueError("Unexpectedly large source document")
                return content.decode(r.headers.get_content_charset() or "utf-8",errors="replace")
        except (OSError,ValueError) as exc:error=exc
    raise RuntimeError("Official KSEI source did not respond") from error

def update(data, anchor):
    end=anchor-timedelta(days=(anchor.weekday()-4)%7);start=end-timedelta(days=4);week=start.isoformat()
    items=sorted((n for n in data if week<=n["date"]<=end.isoformat()),key=lambda n:(n["date"],n["ticker"],n["id"]))
    if not items:
        print("No qualifying notices in the latest completed trading week; previous editions are unchanged.")
        return False
    existing=json.loads(OUTPUT.read_text()) if OUTPUT.exists() else []
    if not isinstance(existing,list):raise ValueError("Edition archive is not an array")
    previous=next((e for e in existing if e["id"]==week),None)
    if previous:
        # Preserve notices that scrolled off the source table between reruns.
        items=sorted({e["id"]:e for e in previous["items"]+items}.values(),key=lambda n:(n["date"],n["ticker"],n["id"]))
    edition={"id":week,"start":week,"end":end.isoformat(),"notes":"Automatically compiled from published KSEI cash-dividend notices. Not all market events are covered. No live quotes or AI analysis.","checks":[],"items":items}
    new=sorted([e for e in existing if e["id"]!=week]+[edition],key=lambda e:e["start"],reverse=True)
    if new==existing: return False
    tmp=OUTPUT.with_suffix(".tmp")
    tmp.write_text(json.dumps(new,ensure_ascii=False,indent=2)+"\n");tmp.replace(OUTPUT)
    print(f"Prepared {len(items)} official notices for {week}.")
    return True

if __name__=="__main__":
    args=argparse.ArgumentParser()
    args.add_argument("--fixture",type=Path)
    args.add_argument("--as-of",type=date.fromisoformat,default=datetime.now(ZoneInfo("Asia/Jakarta")).date())
    opt=args.parse_args()
    raw=opt.fixture.read_text() if opt.fixture else fetch_source()
    update(parse_rows(raw),opt.as_of)
