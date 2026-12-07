const { suggestThesisImpact, thesisDecisions, thesisReviewKey } = (()=>{
const thesisDecisions = [
  ['strengthens', 'Strengthens'],
  ['weakens', 'Weakens'],
  ['unchanged', 'No change'],
];

const thesisReviewKey = (period, item) => JSON.stringify([period.id, item.ticker, item.id]);

const rising = 'rose|increased|grew|improved|climbed|rises|increases|grows|improves';
const falling = 'fell|decreased|declined|dropped|contracted|falls|decreases|declines|drops';
const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normalized = value => (value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

function suggestThesisImpact(thesis, item) {
  const fact = normalized(item.fact);
  const evidence = [];
  for (const {label, direction} of thesis.metrics ?? []) {
    const term = escapePattern(normalized(label));
    if (!term) continue;
    const pattern = new RegExp('\\b'+term+'\\s+(?:(?:has|had|also)\\s+)?('+rising+'|'+falling+')\\b(?=\\s+(?:by|to|from|[0-9])\\b|[.,;]|$)', 'g');
    for (const match of fact.matchAll(pattern)) {
      const movement = new RegExp('^(?:'+rising+')$').test(match[1]) ? 'higher' : 'lower';
      evidence.push({label,movement,impact:movement === direction ? 'strengthens' : 'weakens'});
    }
  }
  if (!evidence.length) {
    return {impact:'',reason:'Review the source for changes to your thesis or tracked metrics.'};
  }
  if (evidence.some(entry => entry.impact !== evidence[0].impact)) {
    return {impact:'',reason:'The reported moves give mixed signals across your tracked metrics.'};
  }
  const {impact,label,movement} = evidence[0];
  return {impact,reason:'The briefing reports '+label+' moving '+movement+'. Your thesis treats that direction as '+(impact==='strengthens'?'supportive.':'unfavorable.')};
}

return { suggestThesisImpact, thesisDecisions, thesisReviewKey };
})();

const { averageDown, bankValue, dcf, simulate } = (()=>{
function averageDown(lots, basis, addedLots, buyPrice, feePercent) {
  const shares = lots * 100;
  const addedShares = addedLots * 100;
  const cost = addedShares * buyPrice * (1 + feePercent / 100);
  const average = (shares * basis + cost) / (shares + addedShares);
  return { lots: lots + addedLots, cost, average, change: (average / basis - 1) * 100 };
}

function dcf({ fcf, growth, wacc, terminal, debt, shares, years }) {
  if (![fcf, growth, wacc, terminal, debt, shares, years].every(Number.isFinite) || shares <= 0 ||
      wacc <= terminal || wacc <= 0 || terminal <= -100 || growth <= -100 || years < 1 || !Number.isInteger(years)) return null;
  const [g, r, t] = [growth, wacc, terminal].map(value => value / 100);
  let cash = fcf;
  let present = 0;
  const discountedCashFlows = [fcf];
  for (let year = 1; year <= years; year++) {
    cash *= 1 + g;
    const discounted = cash / (1 + r) ** year;
    discountedCashFlows.push(discounted);
    present += discounted;
  }
  const terminalPV = cash * (1 + t) / (r - t) / (1 + r) ** years;
  const enterprise = present + terminalPV;
  return { discountedCashFlows, present, terminalPV, enterprise, equity: enterprise - debt, price: (enterprise - debt) / shares };
}

function simulate(base, growthRange, discountRange, seed, count = 2500) {
  let state = seed >>> 0;
  function random() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  function triangular() {
    return random() + random() - 1;
  }
  const values = [];
  const paths = [];
  for (let i = 0; i < count; i++) {
    const result = dcf({ ...base, growth: base.growth + growthRange * triangular(), wacc: base.wacc + discountRange * triangular() });
    const valid = result && Number.isFinite(result.price) && result.discountedCashFlows.every(Number.isFinite);
    paths.push(valid ? result.discountedCashFlows : null);
    if (valid) values.push(result.price);
  }
  values.sort((a, b) => a - b);
  const percentile = p => values[Math.floor((values.length - 1) * p)];
  return { values, paths, p10: percentile(.1), p50: percentile(.5), p90: percentile(.9), rejected: count - values.length };
}

function bankValue({bankBook, bankRoe, bankCost, bankGrowth, market}) {
  if (![bankBook, bankRoe, bankCost, bankGrowth, market].every(Number.isFinite) ||
      bankBook <= 0 || bankRoe <= 0 || bankGrowth < 0 || bankGrowth >= bankRoe ||
      bankCost <= bankGrowth || market <= 0) return null;
  const justified = (bankRoe - bankGrowth) / (bankCost - bankGrowth);
  const observed = market / bankBook;
  return {
    justified,
    observed,
    value: bankBook * justified,
    payout: 100 * (1 - bankGrowth / bankRoe),
    impliedRoe: bankGrowth + observed * (bankCost - bankGrowth),
  };
}

return { averageDown, bankValue, dcf, simulate };
})();

const { valuationGuide } = (()=>{
const reading = {
  dcf: ['Aswath Damodaran · FCFF and cost of capital', 'https://pages.stern.nyu.edu/adamodar/pdfiles/eqnotes/dcfallA.pdf'],
  terminal: ['Aswath Damodaran · Terminal value and reinvestment', 'https://pages.stern.nyu.edu/adamodar/New_Home_Page/littlebook/terminalvalue.htm'],
  multiples: ['Morgan Stanley Counterpoint Global · Examining Valuation Multiples', 'https://www.morganstanley.com/im/publication/insights/articles/article_valuationmultiples.pdf'],
  bank: ['Aswath Damodaran · Valuing Financial Service Firms', 'https://pages.stern.nyu.edu/~adamodar/pdfiles/eqnotes/finsvc.pdf'],
  monte: ['Aswath Damodaran · Scenario analysis and simulation', 'https://pages.stern.nyu.edu/~adamodar/pdfiles/CLC/slides/Ch10.pdf'],
};

const guides = {
  dcf: {
    heading: 'What are the operating cash flows worth today?',
    intro: 'Start here for a nonfinancial business with cash flows you can forecast, such as an industrial or mining company. Use a normalized starting year for cyclical businesses.',
    steps: [
      ['Build a cash flow baseline', 'Start from operating profit after tax. Add depreciation and amortization, subtract capex and subtract the increase in operating working capital. Use issuer filings and remove material one-off items. The input is in IDR billions.'],
      ['Set growth and the discount rate', 'Forecast FCFF growth through the explicit period. Use a nominal IDR WACC consistent with the cash flows, based on market-value capital weights, cost of equity and after-tax cost of debt. Keep terminal growth below WACC.'],
      ['Bridge to value per share', 'Subtract net debt from enterprise value, then divide by shares entered in millions. Check buybacks and dilution. The model uses a simple net debt bridge. Material minority interests, leases, investments or other claims may require a separate reconciliation.'],
    ],
    example: 'FCFF of Rp1,000bn, 5% growth for five years, 11% WACC, 3% terminal growth, Rp500bn net debt and 1,000 million shares give approximately Rp13,497 per share.',
    details: [
      ['How the calculation works', 'Each year’s projected FCFF is discounted to today using WACC. Terminal value at the end of year N is year N cash flow × (1 + terminal growth) ÷ (WACC − terminal growth). The model discounts that value back to today and adds it to the present value of the explicit cash flows.'],
      ['What to stress test', 'Check the sensitivity table and the terminal value share. When the discount rate and terminal growth are close, small assumption changes can move value substantially. Choose long-run growth the business can sustain and check the reinvestment needed to support it. The calculator applies constant rates and does not independently model margins, capex or reinvestment.'],
      ['How to treat cyclical or negative cash flow', 'Build a mid-cycle baseline from sustainable volumes, margins, commodity prices and capital spending. A constant growth model will keep a negative starting FCFF negative. A turnaround needs a year-by-year operating forecast.'],
    ],
    sources: ['dcf', 'terminal'],
  },
  multiples: {
    heading: 'What price do comparable companies imply?',
    intro: 'Use this as a cross-check. Pick peers that earn money in similar ways, then compare their growth, returns, risk and accounting.',
    steps: [
      ['Choose a comparable period', 'Use the same period for each company and its peer multiple. Keep trailing earnings separate from forward estimates. Normalize one-off gains, loss provisions and peak-cycle margins where material.'],
      ['Choose the relevant measure', 'P/E prices common earnings. P/B prices common equity and is often useful for banks when read alongside sustainable ROE and asset quality. EV/EBITDA prices operations before financing and works best when the businesses have comparable reinvestment needs.'],
      ['Enter a defensible target multiple', 'Start from a peer median or the issuer’s historical range, then explain any premium or discount using growth, returns, leverage or risk. Compare the implied prices and investigate large gaps before relying on any one measure.'],
    ],
    example: 'Normalized EPS of Rp120 × a 12× target P/E gives Rp1,440 per share. Book value of Rp900 × 1.7× gives Rp1,530 per share.',
    details: [
      ['How the calculation works', 'P/E and P/B multiply the per-share earnings or book value by the target multiple. EV/EBITDA multiplies EBITDA by the target multiple, subtracts net debt and divides by shares. The observed multiples use the reference price and the same inputs.'],
      ['Common comparison errors', 'A low multiple can reflect weak returns, slow growth, abnormal cycle profits or higher risk. EBITDA excludes capital spending and working-capital needs. Align lease treatment, consolidation, minority interests and non-operating assets when comparing enterprise values. Negative or zero denominators are shown as N/A.'],
      ['For banks', 'Use normalized P/E and P/B, then compare sustainable ROE with the cost of equity. Use the Bank valuation tab to estimate what P/B your ROE assumptions support. Bank deposits and funding are part of the operating business, so EV/EBITDA is usually a poor fit.'],
    ],
    sources: ['multiples', 'bank'],
  },
  bank: {
    heading: 'What is the bank’s book equity worth?',
    intro: 'Use this for a bank such as BBCA, BBRI or BMRI. The model estimates a justified P/B from sustainable returns on common equity and the required return of equity investors.',
    steps: [
      ['Start with common book value per share', 'Use attributable common equity divided by ordinary shares at the same reporting date. Review provisions, asset quality and any material differences in the equity definitions you compare.'],
      ['Estimate sustainable ROE and cost of equity', 'Normalize credit costs, margins and operating costs over a cycle. Use a nominal IDR cost of equity. A short-term spike in ROE should not anchor the perpetual assumption.'],
      ['Check growth and implied payout', 'Choose stable book-value growth below both sustainable ROE and the cost of equity. The model assumes growth comes from retained profits. Compare the implied payout with the bank’s capital targets, regulatory buffers and lending plans.'],
    ],
    example: 'With Rp1,000 book value per share, 15% sustainable ROE, 12% cost of equity and 5% long-run growth, justified P/B is about 1.43× and indicated value is about Rp1,429.',
    details: [
      ['How the calculation works', 'The single-stage model uses justified P/B = (ROE − growth) ÷ (cost of equity − growth). Implied payout = 1 − growth ÷ ROE. It assumes stable profitability and capital policy, with retained earnings driving book growth and no new share issuance.'],
      ['How to read market-implied ROE', 'The lab solves the same formula for the sustainable ROE implied by your reference price. A gap against your own ROE estimate shows where your assumptions and the price diverge. Test whether margins, credit costs and capital levels make that ROE plausible.'],
      ['When to use a richer model', 'For a bank going through a turnaround, capital raise or payout change, estimate distributable cash flows or residual income year by year. A stable-growth multiple will compress those changes into one set of assumptions.'],
    ],
    sources: ['bank', 'multiples'],
  },
  monte: {
    heading: 'How sensitive is fair value to uncertain assumptions?',
    intro: 'Start with a DCF you can explain. The simulation then changes growth and WACC to show a range of possible model values.',
    steps: [
      ['Set a base case', 'Use the same cash flow, WACC and terminal assumptions you would use in DCF. Make sure the horizon and starting cash flow describe the business you are analyzing.'],
      ['Set ranges in percentage points', 'For 8% growth with a ±4 pp range, draws fall between 4% and 12%. The triangular distribution draws more often near 8%. Use evidence from company history, peers or independent scenarios to choose your ranges. A range of zero fixes the input.'],
      ['Run and read the chart', 'Each of 2,500 draws uses one growth rate and one WACC for the entire forecast. The lines show cash flow discounted to today by forecast year, with starting FCFF as the year-zero anchor. Select Show final plot to skip the tracing animation.'],
    ],
    example: 'If P10 is Rp4,000 and P90 is Rp8,000, roughly 80% of accepted model values lie between them under your chosen assumptions. P50 is the median accepted value.',
    details: [
      ['What is held fixed', 'Starting FCFF, terminal growth, net debt, shares and forecast length stay fixed. Growth and WACC are sampled independently. Real-world relationships between rates, margins and growth may change the distribution. The simulation does not evolve stock prices or redraw growth every year.'],
      ['Why some draws are rejected', 'The model rejects nonpositive WACC, WACC at or below terminal growth, growth at or below −100%, and nonfinite results. Percentiles and the share above your reference price use accepted draws only. Many rejected draws mean your chosen assumptions are being materially truncated. Low valid WACC close to terminal growth can still create extreme valuations.'],
      ['How to use the range', 'Compare the median and downside percentiles with your reference price, then stress test separate downside scenarios for cash flows and reinvestment. The share above the reference price measures model outcomes under these inputs. It does not estimate the probability of a future market return. Each run has a numerical seed shown with the results.'],
    ],
    sources: ['monte', 'terminal'],
  },
};

function valuationGuide(model) {
  const guide = guides[model];
  return `<section class="valuation-guide" aria-labelledby="valuation-guide-title">
    <div class="valuation-guide-intro"><h3 id="valuation-guide-title" tabindex="-1">${guide.heading}</h3><p>${guide.intro}</p></div>
    <ol class="valuation-steps">${guide.steps.map(([label, body]) => `<li><strong>${label}</strong><p>${body}</p></li>`).join('')}</ol>
    <div class="valuation-example"><strong>Worked example</strong><p>${guide.example}</p></div>
    <details class="valuation-method"><summary>Method, limitations and sources</summary>
      <div class="valuation-method-content">${guide.details.map(([label, body]) => `<section><h4>${label}</h4><p>${body}</p></section>`).join('')}
      <ul class="valuation-reading">${guide.sources.map(key => {
        const [label, url] = reading[key];
        return `<li><a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a></li>`;
      }).join('')}</ul></div>
    </details>
  </section>`;
}

return { valuationGuide };
})();

const localArchive = (() => {
  const json=(value,status=200)=>Response.json(value,{status});
  const assets={'/weekly-editions.json':['application/json',"[{\"id\":\"2026-11-16\",\"start\":\"2026-11-16\",\"end\":\"2026-11-22\",\"checks\":[],\"notes\":\"Interim edition covering verified developments through the 20 November trading close. Weekend coverage remains open.\",\"items\":[{\"id\":\"brief-2026-11-16-bbca\",\"ticker\":\"BBCA\",\"date\":\"2026-11-19\",\"category\":\"dividend\",\"title\":\"BCA announces Rp35 per share interim dividend\",\"fact\":\"BCA announced Rp35 per share on 19 November. The regular-market cum date is 27 November and payment is scheduled for 16 December.\",\"analysis\":\"The FY2026 interim total rises to Rp80 per share. The interim payments count toward the final FY2026 dividend.\",\"why\":\"Track cash distributions and check the final payout after shareholder approval.\",\"source\":\"BCA\",\"url\":\"https://www.bca.co.id/id/tentang-bca/media-riset/pressroom/siaran-pers/2026/11/20/09/48/pembagian-dividen-interim-dengan-akumulasi-tahun-2026-rp80-per-saham-naik-455-yoy\",\"status\":\"monitor\"},{\"id\":\"brief-2026-11-16-itmg\",\"ticker\":\"ITMG\",\"date\":\"2026-11-18\",\"category\":\"dividend\",\"title\":\"ITMG interim dividend reaches scheduled payment date\",\"fact\":\"ITMG disclosed 18 November as the planned payment date for its US$74.2 million interim dividend.\",\"analysis\":\"This is a payment milestone for an earlier announcement.\",\"why\":\"Check the cash receipt and track future payouts against coal margins and free cash flow.\",\"source\":\"IDX\",\"url\":\"https://www.idx.co.id/StaticData/NewsAndAnnouncement/ANNOUNCEMENTSTOCK/From_EREP/202611/ca02f3a71c_bc0712ab72.pdf\",\"status\":\"monitor\"},{\"id\":\"brief-2026-11-16-cdia\",\"ticker\":\"CDIA\",\"date\":\"2026-11-19\",\"category\":\"valuation\",\"title\":\"CDIA bitumen terminal and nine-month earnings in focus\",\"fact\":\"Ajaib reported on 19 November that a CDIA subsidiary opened bitumen storage in Merak earlier in November. Its article also noted a 61% decline in nine-month profit.\",\"analysis\":\"The terminal adds capacity. Its financial impact depends on utilization and margins.\",\"why\":\"Track terminal volumes and reconcile earnings with cash flow before changing valuation assumptions.\",\"source\":\"Ajaib\",\"url\":\"https://ajaib.co.id/belajar/berita/saham-cdia-hari-ini-tangki-bitumen-beroperasi-laba-9-bulan-turun-61\",\"status\":\"monitor\"}]},{\"id\":\"2026-11-09\",\"start\":\"2026-11-09\",\"end\":\"2026-11-15\",\"checks\":[],\"notes\":\"Coverage is 9–15 November 2026, Jakarta time. Bank flow data are dated to 12 November, the last session in the reported window. Earlier bank earnings were reviewed as background. BYAN primary confirmation was limited. Monitor UNTR capital-reduction completion, coal margins and index concentration effects.\",\"items\":[{\"id\":\"brief-2026-11-09-bbca-flows\",\"date\":\"2026-11-12\",\"ticker\":\"BBCA\",\"category\":\"valuation\",\"title\":\"Foreign buying around the MSCI review\",\"fact\":\"Bareksa’s 13 November report records IDR380.5 billion net foreign buying in BBCA during 10–12 November.\",\"analysis\":\"Flows can support liquidity. Sustainable returns still depend on bank earnings and capital.\",\"why\":\"Monitor credit costs, deposit funding and valuation premiums.\",\"source\":\"Bareksa\",\"url\":\"https://www.bareksa.com/berita/saham/2026-11-13/pra-pasca-msci-asing-serok-bbri-bbca-dan-jual-brpt-brms\",\"status\":\"monitor\"},{\"id\":\"brief-2026-11-09-itmg-dividend-fx\",\"date\":\"2026-11-12\",\"ticker\":\"ITMG\",\"category\":\"dividend\",\"title\":\"KSEI fixes interim dividend at IDR1,286.83 per share\",\"fact\":\"KSEI’s 12 November notice sets the rupiah interim dividend at IDR1,286.83 per share using IDR18,161 per US dollar.\",\"analysis\":\"Currency conversion determines the cash amount paid to rupiah holders.\",\"why\":\"Reconcile the payout with the announced schedule and sustainable free cash flow.\",\"source\":\"KSEI\",\"url\":\"https://web.ksei.co.id/Announcement/Files/201581_ksei_27732_jku_1126_202611131102.pdf\",\"status\":\"monitor\"},{\"id\":\"brief-2026-11-09-bbri-flows\",\"date\":\"2026-11-12\",\"ticker\":\"BBRI\",\"category\":\"valuation\",\"title\":\"Foreign buying around the MSCI review\",\"fact\":\"Bareksa’s 13 November report records IDR616 billion net foreign buying in BBRI during 10–12 November.\",\"analysis\":\"Flows can support liquidity. Sustainable returns still depend on bank earnings and capital.\",\"why\":\"Monitor credit costs, deposit funding and valuation premiums.\",\"source\":\"Bareksa\",\"url\":\"https://www.bareksa.com/berita/saham/2026-11-13/pra-pasca-msci-asing-serok-bbri-bbca-dan-jual-brpt-brms\",\"status\":\"monitor\"},{\"id\":\"brief-2026-11-09-bmri-flows\",\"date\":\"2026-11-12\",\"ticker\":\"BMRI\",\"category\":\"valuation\",\"title\":\"Foreign buying around the MSCI review\",\"fact\":\"Bareksa’s 13 November report records IDR200 billion net foreign buying in BMRI during 10–12 November.\",\"analysis\":\"Flows can support liquidity. Sustainable returns still depend on bank earnings and capital.\",\"why\":\"Monitor credit costs, deposit funding and valuation premiums.\",\"source\":\"Bareksa\",\"url\":\"https://www.bareksa.com/berita/saham/2026-11-13/pra-pasca-msci-asing-serok-bbri-bbca-dan-jual-brpt-brms\",\"status\":\"monitor\"},{\"id\":\"brief-2026-11-09-cdia-hsc\",\"date\":\"2026-11-11\",\"ticker\":\"CDIA\",\"category\":\"regulation\",\"title\":\"CDIA joins expanded high-concentration list\",\"fact\":\"Katadata’s 11 November report identifies CDIA among additions to IDX’s 383-stock high-shareholding-concentration list.\",\"analysis\":\"Concentration can affect index investability and liquidity. Inclusion alone does not establish an earnings change.\",\"why\":\"Monitor subsequent IDX weighting decisions and tradeable float.\",\"source\":\"Katadata\",\"url\":\"https://katadata.co.id/finansial/bursa/6af466a48a122/bei-umumkan-daftar-383-saham-hsc-penghuni-baru-ada-giaa-jarr-dan-cdia\",\"status\":\"monitor\"},{\"id\":\"brief-2026-11-09-itmg-9m-results\",\"date\":\"2026-11-10\",\"ticker\":\"ITMG\",\"category\":\"earnings\",\"title\":\"Nine-month profit improves with coal pricing and volume\",\"fact\":\"The 9M26 statement filed on 10 November and discussed in the issuer’s 11 November release reports approximately USD163 million attributable profit. IDXChannel and UOB Kay Hian corroborate about 25% annual growth and USD1.60 billion revenue.\",\"analysis\":\"Higher selling prices and volumes support earnings, while fuel, stripping and transport costs affect cash conversion.\",\"why\":\"Monitor realised coal prices and free cash flow. The IDXChannel headline conflicts with its body; use the filing’s attributable profit.\",\"source\":\"ITMG financial statements via IDX\",\"url\":\"https://www.idx.co.id/Portals/0/StaticData/ListedCompanies/Corporate_Actions/New_Info_JSX/Jenis_Informasi/01_Laporan_Keuangan/02_Soft_Copy_Laporan_Keuangan/Laporan%20Keuangan%20Tahun%202026/TW3/ITMG/ITM%20Consolidated%20Financial%20Statements%209M26.pdf\",\"status\":\"monitor\"},{\"id\":\"brief-2026-11-09-untr-capital-reduction\",\"date\":\"2026-11-09\",\"ticker\":\"UNTR\",\"category\":\"corporate\",\"title\":\"EGMS approves treasury-share cancellation\",\"fact\":\"The 9 November EGMS approved cancellation of 238.79 million treasury shares, representing 6.4% of issued and paid-up capital, and related articles amendments.\",\"analysis\":\"Cancellation formalises earlier buybacks. Treasury shares are already excluded from basic EPS, so avoid treating cancellation as a new earnings uplift.\",\"why\":\"Track completion of the capital reduction and future capital allocation.\",\"source\":\"United Tractors\",\"url\":\"https://www.unitedtractors.com/rupslb-pt-united-tractors-tbk-setujui-perubahan-susunan-anggota-dewan-komisaris-dan-pengalihan-saham-hasil-buyback-melalui-mekanisme-pengurangan-modal/\",\"status\":\"monitor\"},{\"id\":\"brief-2026-11-09-asii-untr-readthrough\",\"date\":\"2026-11-09\",\"ticker\":\"ASII\",\"category\":\"corporate\",\"title\":\"United Tractors capital reduction has Astra read-through\",\"fact\":\"Astra subsidiary United Tractors approved treasury-share cancellation at its 9 November EGMS.\",\"analysis\":\"This is a subsidiary development. Its effect on Astra depends on ownership and consolidation treatment.\",\"why\":\"Assess capital allocation across the group and avoid double-counting prior buybacks.\",\"source\":\"United Tractors; subsidiary read-through\",\"url\":\"https://www.unitedtractors.com/rupslb-pt-united-tractors-tbk-setujui-perubahan-susunan-anggota-dewan-komisaris-dan-pengalihan-saham-hasil-buyback-melalui-mekanisme-pengurangan-modal/\",\"status\":\"monitor\"}],\"coverage\":[{\"ticker\":\"BBCA\",\"status\":\"Verified flow development recorded; earlier earnings reviewed as background\",\"source\":\"Bareksa\",\"url\":\"https://www.bareksa.com/berita/saham/2026-11-13/pra-pasca-msci-asing-serok-bbri-bbca-dan-jual-brpt-brms\"},{\"ticker\":\"BBRI\",\"status\":\"Verified flow development recorded; earlier earnings reviewed as background\",\"source\":\"BRI Investor Relations\",\"url\":\"https://www.ir-bri.com/at_a_glance.html\"},{\"ticker\":\"BMRI\",\"status\":\"Verified flow development recorded; earlier earnings reviewed as background\",\"source\":\"Bank Mandiri\",\"url\":\"https://www.bankmandiri.co.id/en/web/guest/press-detail?backUrl=%2Fen%2Fpress%3Fp_p_id%3DPressReleasePortlet&primaryKey=617891077\"},{\"ticker\":\"UNTR\",\"status\":\"Verified development recorded\",\"source\":\"United Tractors\",\"url\":\"https://www.unitedtractors.com/rupslb-pt-united-tractors-tbk-setujui-perubahan-susunan-anggota-dewan-komisaris-dan-pengalihan-saham-hasil-buyback-melalui-mekanisme-pengurangan-modal/\"},{\"ticker\":\"ITMG\",\"status\":\"Verified development recorded\",\"source\":\"ITMG financial statements via IDX\",\"url\":\"https://www.idx.co.id/Portals/0/StaticData/ListedCompanies/Corporate_Actions/New_Info_JSX/Jenis_Informasi/01_Laporan_Keuangan/02_Soft_Copy_Laporan_Keuangan/Laporan%20Keuangan%20Tahun%202026/TW3/ITMG/ITM%20Consolidated%20Financial%20Statements%209M26.pdf\"},{\"ticker\":\"ASII\",\"status\":\"Verified development recorded — subsidiary read-through\",\"source\":\"United Tractors; subsidiary read-through\",\"url\":\"https://www.unitedtractors.com/rupslb-pt-united-tractors-tbk-setujui-perubahan-susunan-anggota-dewan-komisaris-dan-pengalihan-saham-hasil-buyback-melalui-mekanisme-pengurangan-modal/\"},{\"ticker\":\"CDIA\",\"status\":\"Verified development recorded\",\"source\":\"Katadata\",\"url\":\"https://katadata.co.id/finansial/bursa/6af466a48a122/bei-umumkan-daftar-383-saham-hsc-penghuni-baru-ada-giaa-jarr-dan-cdia\"},{\"ticker\":\"BYAN\",\"status\":\"Limited coverage: ownership reports found, but timing and primary confirmation of a new 9–15 November event remain insufficient. No new event recorded.\",\"source\":\"Bayan financial statements and news search\",\"url\":\"https://www.bayan.com.sg/financial-statements\"}]}]"]};
  const idxPriceSnapshot={"source":"Stock Analysis","quotes":{"ASII":{"2026-11-06":5000,"2026-11-13":5500,"2026-11-16":5700,"2026-11-20":5300},"BBCA":{"2026-11-06":5200,"2026-11-13":5500,"2026-11-16":5600,"2026-11-20":5550},"BBRI":{"2026-11-06":2810,"2026-11-13":3060,"2026-11-16":3100,"2026-11-20":3080},"BMRI":{"2026-11-06":3700,"2026-11-13":3890,"2026-11-16":3900,"2026-11-20":3890},"CDIA":{"2026-11-13":370,"2026-11-20":310},"ITMG":{"2026-11-06":24475,"2026-11-13":24350,"2026-11-16":24350,"2026-11-20":24300},"UNTR":{"2026-11-06":23025,"2026-11-13":24975,"2026-11-16":25000,"2026-11-20":23900},"BYAN":{"2026-11-13":8675,"2026-11-20":8250}}};
  const newsSnapshot={"BBCA":[["BCA announces Rp35 per share interim dividend","IDX","2026-11-19","https://www.idx.co.id/StaticData/NewsAndAnnouncement/ANNOUNCEMENTSTOCK/From_EREP/202611/960169d311_61ceb865f6.pdf"],["BCA sets December payment date for interim dividend","IDNFinancials","2026-11-20","https://www.idnfinancials.com/id/news/72030/bbca-bagikan-dividen-interim-rp4-2-triliun-simak-jadwalnya"]],"BBRI":[["Analysts compare BRI’s potential dividend with other large banks","Katadata","2026-11-20","https://katadata.co.id/amp/finansial/bursa/6affdcbd7634f/adu-kinclong-dividen-bank-jumbo-bbca-versus-himbara-mana-lebih-menarik"]],"BMRI":[["Analysts compare Bank Mandiri’s potential dividend with peers","Katadata","2026-11-20","https://katadata.co.id/amp/finansial/bursa/6affdcbd7634f/adu-kinclong-dividen-bank-jumbo-bbca-versus-himbara-mana-lebih-menarik"]],"UNTR":[["United Tractors schedules its interim dividend payment for 23 November","KSEI","2026-10-28","https://web.ksei.co.id/Announcement/Files/UNTR_DIV_20261109_ENG.pdf"]],"ITMG":[["Indo Tambangraya Megah files its nine-month financial statements","IDX","2026-11-10","https://www.idx.co.id/StaticData/NewsAndAnnouncement/ANNOUNCEMENTSTOCK/From_EREP/202611/20261110211144-65708-0/ITM%20Consolidated%20Financial%20Statements%209M26.pdf"],["ITMG schedules US$74.2 million interim dividend","Bisnis.com","2026-11-02","https://market.bisnis.com/read/20261102/192/2017716/indo-tambangraya-itmg-bagi-dividen-interim-us742-juta-ini-jadwalnya"]],"ASII":[["Astra announces Rp98 per share interim dividend","CNBC Indonesia","2026-10-06","https://www.cnbcindonesia.com/market/20261006101232-17-773655/astra-international--asii--bagi-dividen-rp389-t-catat-tanggalnya/amp"]],"CDIA":[["CDIA opens bitumen storage facility as nine-month earnings fall","Ajaib","2026-11-19","https://ajaib.co.id/belajar/berita/saham-cdia-hari-ini-tangki-bitumen-beroperasi-laba-9-bulan-turun-61"]],"BYAN":[["Bayan Resources reports higher nine-month profit","Riset Saham Indonesia","2026-10-30","https://www.risetsaham.id/disclosure/byan"],["Bayan calls shareholder meeting to review board composition","Jejak Saham","2026-10-30","https://jejaksaham.id/pengumuman?t=BYAN"]]};
  const profiles={"BBCA":{"sector":"Banking","url":"https://www.bca.co.id/","sources":["https://pustaka.bca.co.id/ESG/2026/File/20260212-SR25-BCA-EN.pdf"],"verifiedAt":"2026-11-20"},"BBRI":{"sector":"Banking","url":"https://www.ir-bri.com/","sources":["https://www.ir-bri.com/misc/AR/flipbook/AR2025-EN/94/"],"verifiedAt":"2026-11-20"},"BMRI":{"sector":"Banking","url":"https://www.bankmandiri.co.id/web/ir","sources":["https://www.bankmandiri.co.id/en/web/guest/profil-perusahaan","https://www.bankmandiri.co.id/web/ir"],"verifiedAt":"2026-11-20"},"UNTR":{"sector":"Heavy equipment and mining","url":"https://www.unitedtractors.com/","sources":["https://www.unitedtractors.com/rupslb-pt-united-tractors-tbk-setujui-perubahan-susunan-anggota-dewan-komisaris-dan-pengalihan-saham-hasil-buyback-melalui-mekanisme-pengurangan-modal/"],"verifiedAt":"2026-11-20"},"ITMG":{"sector":"Coal mining","url":"https://itmg.co.id/","sources":["https://web.ksei.co.id/services/registered-securities/shares/lc/ITMG?setLocale=en-US","https://itmg.co.id/files/download/investor/ITM%20Annual%20Report%202024.pdf"],"verifiedAt":"2026-11-20"},"ASII":{"sector":"Diversified industrials","url":"https://www.astra.co.id/","sources":["https://www.astra.co.id/en/press-release/astra-encourages-young-generation-to-preserve-the-environment","https://www.astra.co.id/"],"verifiedAt":"2026-11-20"},"CDIA":{"sector":"Infrastructure investment","url":"https://chandradaya-investasi.com/en/about-us","sources":["https://chandradaya-investasi.com/en/about-us"],"verifiedAt":"2026-11-20"},"BYAN":{"sector":"Coal mining","url":"https://www.bayan.com.sg/bayan-overview","sources":["https://www.bayan.com.sg/bayan-overview"],"verifiedAt":"2026-11-20"}};
  const catalog={"date":"2026-11-16","source":"snapshot","rows":[{"ticker":"BBCA","name":"PT Bank Central Asia Tbk","marketCap":678700000000000},{"ticker":"BBRI","name":"PT Bank Rakyat Indonesia (Persero) Tbk","marketCap":464080000000000},{"ticker":"BMRI","name":"PT Bank Mandiri (Persero) Tbk","marketCap":365870000000000},{"ticker":"DCII","name":"PT DCI Indonesia Tbk","marketCap":337540000000000},{"ticker":"BYAN","name":"PT Bayan Resources Tbk.","marketCap":289170000000000},{"ticker":"BREN","name":"PT Barito Renewables Energy Tbk","marketCap":288960000000000},{"ticker":"AMMN","name":"PT Amman Mineral Internasional Tbk","marketCap":259240000000000},{"ticker":"ASII","name":"PT Astra International Tbk","marketCap":218280000000000},{"ticker":"TLKM","name":"Perusahaan Perseroan (Persero) PT Telekomunikasi Indonesia Tbk","marketCap":212690000000000},{"ticker":"DNET","name":"PT Indoritel Makmur Internasional Tbk.","marketCap":141490000000000},{"ticker":"SMMA","name":"PT Sinar Mas Multiartha Tbk","marketCap":136270000000000},{"ticker":"BBNI","name":"PT Bank Negara Indonesia (Persero) Tbk","marketCap":131560000000000},{"ticker":"SRAJ","name":"PT Sejahteraraya Anugrahjaya Tbk","marketCap":129730000000000},{"ticker":"TPIA","name":"PT Chandra Asri Pacific Tbk","marketCap":114130000000000},{"ticker":"MPRO","name":"PT Maha Properti Indonesia Tbk","marketCap":114090000000000},{"ticker":"DSSA","name":"PT Dian Swastatika Sentosa Tbk","marketCap":113730000000000},{"ticker":"CASA","name":"PT Capital Financial Indonesia Tbk","marketCap":102140000000000},{"ticker":"UNTR","name":"PT United Tractors Tbk","marketCap":85750000000000},{"ticker":"AADI","name":"PT Adaro Andalan Indonesia Tbk","marketCap":83320000000000},{"ticker":"ICBP","name":"PT Indofood CBP Sukses Makmur Tbk","marketCap":80180000000000},{"ticker":"HMSP","name":"PT Hanjaya Mandala Sampoerna Tbk","marketCap":76770000000000},{"ticker":"BRPT","name":"PT Barito Pacific Tbk","marketCap":75440000000000},{"ticker":"EMAS","name":"PT Merdeka Gold Resources Tbk","marketCap":75130000000000},{"ticker":"ADRO","name":"PT Alamtri Resources Indonesia Tbk","marketCap":70270000000000},{"ticker":"PANI","name":"PT Pantai Indah Kapuk Dua Tbk","marketCap":68940000000000},{"ticker":"ANTM","name":"PT Antam (Persero) Tbk","marketCap":66080000000000},{"ticker":"INDF","name":"PT Indofood Sukses Makmur Tbk","marketCap":61900000000000},{"ticker":"UNVR","name":"PT Unilever Indonesia Tbk","marketCap":58110000000000},{"ticker":"MORA","name":"PT Mora Telematika Indonesia Tbk","marketCap":54940000000000},{"ticker":"ADMR","name":"PT Alamtri Minerals Indonesia Tbk","marketCap":54580000000000},{"ticker":"BRIS","name":"PT Bank Syariah Indonesia Tbk","marketCap":52590000000000},{"ticker":"MDKA","name":"PT Merdeka Copper Gold Tbk","marketCap":50790000000000},{"ticker":"BUMI","name":"PT Bumi Resources Tbk","marketCap":50130000000000},{"ticker":"SUPR","name":"PT Solusi Tunas Pratama Tbk","marketCap":49880000000000},{"ticker":"ISAT","name":"PT Indosat Tbk","marketCap":48540000000000},{"ticker":"BRMS","name":"PT Bumi Resources Minerals Tbk","marketCap":47920000000000},{"ticker":"PGUN","name":"PT Pradiksi Gunatama Tbk","marketCap":47770000000000},{"ticker":"NCKL","name":"PT Trimegah Bangun Persada Tbk","marketCap":46930000000000},{"ticker":"BNLI","name":"PT Bank Permata Tbk","marketCap":46670000000000},{"ticker":"MEGA","name":"PT Bank Mega Tbk","marketCap":46610000000000},{"ticker":"CUAN","name":"PT Petrindo Jaya Kreasi Tbk","marketCap":46530000000000},{"ticker":"CDIA","name":"PT Chandra Daya Investasi TBK.","marketCap":46160000000000},{"ticker":"BDMN","name":"PT Bank Danamon Indonesia Tbk","marketCap":45940000000000},{"ticker":"IMPC","name":"PT Impack Pratama Industri Tbk","marketCap":43200000000000},{"ticker":"AMRT","name":"PT Sumber Alfaria Trijaya Tbk","marketCap":43150000000000},{"ticker":"GEMS","name":"PT Golden Energy Mines Tbk","marketCap":41910000000000},{"ticker":"CPIN","name":"PT Charoen Pokphand Indonesia Tbk","marketCap":40180000000000},{"ticker":"BNGA","name":"PT Bank CIMB Niaga Tbk","marketCap":39100000000000},{"ticker":"INCO","name":"PT Vale Indonesia Tbk","marketCap":38680000000000},{"ticker":"PGEO","name":"PT Pertamina Geothermal Energy Tbk","marketCap":38480000000000},{"ticker":"INKP","name":"PT Indah Kiat Pulp & Paper Tbk","marketCap":37750000000000},{"ticker":"PGAS","name":"PT Perusahaan Gas Negara (Persero) Tbk","marketCap":37330000000000},{"ticker":"MBMA","name":"PT Merdeka Battery Materials Tbk.","marketCap":36300000000000},{"ticker":"TAPG","name":"PT Triputra Agro Persada Tbk","marketCap":36230000000000},{"ticker":"PTBA","name":"PT Bukit Asam (Persero) Tbk","marketCap":36160000000000},{"ticker":"KLBF","name":"PT Kalbe Farma Tbk.","marketCap":34350000000000},{"ticker":"CMRY","name":"PT Cisarua Mountain Dairy Tbk","marketCap":34040000000000},{"ticker":"BELI","name":"PT Global Digital Niaga Tbk","marketCap":33210000000000},{"ticker":"MKNT","name":"PT Mitra Komunikasi Nusantara Tbk","marketCap":32960000000000},{"ticker":"MYOR","name":"PT Mayora Indah Tbk","marketCap":32710000000000},{"ticker":"GGRM","name":"PT Gudang Garam Tbk","marketCap":30930000000000},{"ticker":"MEDC","name":"PT Medco Energi Internasional Tbk","marketCap":30410000000000},{"ticker":"GOTO","name":"PT GoTo Gojek Tokopedia Tbk","marketCap":27730000000000},{"ticker":"EXCL","name":"PT XLSMART Telecom Sejahtera Tbk","marketCap":27210000000000},{"ticker":"TINS","name":"PT TIMAH Tbk","marketCap":27180000000000},{"ticker":"ITMG","name":"PT Indo Tambangraya Megah Tbk","marketCap":26800000000000},{"ticker":"NISP","name":"PT Bank OCBC NISP Tbk","marketCap":26620000000000},{"ticker":"MTEL","name":"PT Dayamitra Telekomunikasi Tbk.","marketCap":25860000000000},{"ticker":"AKRA","name":"PT AKR Corporindo Tbk","marketCap":25690000000000},{"ticker":"BTPN","name":"PT Bank SMBC Indonesia Tbk","marketCap":25660000000000},{"ticker":"PTRO","name":"PT Petrosea Tbk","marketCap":25620000000000},{"ticker":"FAPA","name":"PT FAP Agri Tbk","marketCap":24830000000000},{"ticker":"TBIG","name":"PT Tower Bersama Infrastructure Tbk","marketCap":24470000000000},{"ticker":"ARCI","name":"PT Archi Indonesia Tbk","marketCap":24100000000000},{"ticker":"SRTG","name":"PT Saratoga Investama Sedaya Tbk","marketCap":22900000000000},{"ticker":"BINA","name":"PT Bank Ina Perdana Tbk","marketCap":22390000000000},{"ticker":"TOWR","name":"PT Sarana Menara Nusantara Tbk.","marketCap":22240000000000},{"ticker":"JARR","name":"PT Jhonlin Agro Raya Tbk","marketCap":21780000000000},{"ticker":"ULTJ","name":"PT Ultrajaya Milk Industry & Trading Company Tbk","marketCap":21630000000000},{"ticker":"SILO","name":"PT Siloam International Hospitals Tbk","marketCap":20910000000000},{"ticker":"GIAA","name":"PT. Garuda Indonesia (Persero) Tbk","marketCap":20760000000000},{"ticker":"SMAR","name":"PT Sinar Mas Agro Resources and Technology Tbk","marketCap":20320000000000},{"ticker":"BSWD","name":"PT Bank of India Indonesia Tbk","marketCap":20290000000000},{"ticker":"MAPI","name":"PT. Mitra Adiperkasa Tbk","marketCap":20090000000000},{"ticker":"LIFE","name":"PT MSIG Life Insurance Indonesia Tbk","marketCap":19900000000000},{"ticker":"INTP","name":"PT Indocement Tunggal Prakarsa Tbk","marketCap":19780000000000},{"ticker":"TKIM","name":"PT Pabrik Kertas Tjiwi Kimia Tbk","marketCap":19770000000000},{"ticker":"JSMR","name":"PT Jasa Marga (Persero) Tbk","marketCap":19450000000000},{"ticker":"AALI","name":"PT Astra Agro Lestari Tbk","marketCap":19150000000000},{"ticker":"MDIY","name":"PT Daya Intiguna Yasa Tbk","marketCap":19140000000000},{"ticker":"MLPT","name":"PT Multipolar Technology Tbk","marketCap":18940000000000},{"ticker":"EMTK","name":"PT Elang Mahkota Teknologi Tbk","marketCap":18350000000000},{"ticker":"JPFA","name":"PT Japfa Comfeed Indonesia Tbk","marketCap":18200000000000},{"ticker":"AVIA","name":"PT Avia Avian Tbk","marketCap":18150000000000},{"ticker":"MIKA","name":"PT Mitra Keluarga Karyasehat Tbk","marketCap":17920000000000},{"ticker":"ENRG","name":"PT Energi Mega Persada Tbk","marketCap":17800000000000},{"ticker":"PNBN","name":"PT Bank Pan Indonesia Tbk","marketCap":17570000000000},{"ticker":"MAPA","name":"PT Map Aktif Adiperkasa Tbk","marketCap":17100000000000},{"ticker":"ADES","name":"PT Akasha Wira International Tbk","marketCap":17050000000000},{"ticker":"MGLV","name":"PT NexAI Digital Infrastruktur Tbk","marketCap":16810000000000},{"ticker":"MKPI","name":"PT Metropolitan Kentjana Tbk","marketCap":16400000000000},{"ticker":"BSIM","name":"PT Bank Sinarmas Tbk","marketCap":16170000000000},{"ticker":"POWR","name":"PT Cikarang Listrindo Tbk","marketCap":15760000000000},{"ticker":"NSSS","name":"PT Nusantara Sawit Sejahtera Tbk","marketCap":15710000000000},{"ticker":"CBDK","name":"PT Bangun Kosambi Sukses Tbk","marketCap":15670000000000},{"ticker":"VKTR","name":"PT VKTR Teknologi Mobilitas Tbk","marketCap":15490000000000},{"ticker":"AUTO","name":"PT Astra Otoparts Tbk","marketCap":14990000000000},{"ticker":"JRPT","name":"PT Jaya Real Property, Tbk.","marketCap":14830000000000},{"ticker":"DSNG","name":"PT Dharma Satya Nusantara Tbk","marketCap":14100000000000},{"ticker":"BBTN","name":"PT Bank Tabungan Negara (Persero) Tbk","marketCap":14030000000000},{"ticker":"SOHO","name":"PT Soho Global Health Tbk","marketCap":13900000000000},{"ticker":"MLBI","name":"PT Multi Bintang Indonesia Tbk","marketCap":13800000000000},{"ticker":"FASW","name":"PT Fajar Surya Wisesa Tbk","marketCap":13500000000000},{"ticker":"PWON","name":"PT Pakuwon Jati Tbk","marketCap":13480000000000},{"ticker":"BSSR","name":"PT Baramulti Suksessarana Tbk","marketCap":13470000000000},{"ticker":"SINI","name":"PT Singaraja Putra Tbk","marketCap":13200000000000},{"ticker":"BBHI","name":"PT Allo Bank Indonesia Tbk","marketCap":12780000000000},{"ticker":"MCOL","name":"PT Prima Andalan Mandiri Tbk","marketCap":12480000000000},{"ticker":"BNII","name":"PT Bank Maybank Indonesia Tbk","marketCap":12350000000000},{"ticker":"CMNT","name":"PT Cemindo Gemilang Tbk","marketCap":12240000000000},{"ticker":"ALII","name":"PT Ancara Logistics Indonesia Tbk","marketCap":11870000000000},{"ticker":"CARE","name":"PT Metro Healthcare Indonesia Tbk","marketCap":11840000000000},{"ticker":"BFIN","name":"PT BFI Finance Indonesia Tbk","marketCap":11800000000000},{"ticker":"IBST","name":"PT Inti Bangun Sejahtera Tbk","marketCap":11450000000000},{"ticker":"CITA","name":"PT Cita Mineral Investindo Tbk","marketCap":11410000000000},{"ticker":"PSAB","name":"PT J Resources Asia Pasifik Tbk","marketCap":11380000000000},{"ticker":"STTP","name":"PT Siantar Top Tbk","marketCap":11170000000000},{"ticker":"RAJA","name":"PT Rukun Raharja Tbk","marketCap":11160000000000},{"ticker":"STAA","name":"PT Sumber Tani Agung Resources Tbk","marketCap":11110000000000},{"ticker":"BBSI","name":"PT Krom Bank Indonesia Tbk","marketCap":11060000000000},{"ticker":"LSIP","name":"PT Perusahaan Perkebunan London Sumatra Indonesia Tbk","marketCap":11010000000000},{"ticker":"SUPA","name":"PT Super Bank Indonesia Tbk","marketCap":10980000000000},{"ticker":"PACK","name":"PT Abadi Nusantara Hijau Investama Tbk","marketCap":10940000000000},{"ticker":"SMGR","name":"PT Semen Indonesia (Persero) Tbk","marketCap":10810000000000},{"ticker":"DEWA","name":"PT Darma Henwa Tbk","marketCap":10230000000000},{"ticker":"AGII","name":"PT Samator Indo Gas Tbk","marketCap":10210000000000},{"ticker":"BUKA","name":"PT Bukalapak.com Tbk.","marketCap":10190000000000},{"ticker":"BSDE","name":"PT Bumi Serpong Damai Tbk","marketCap":10120000000000},{"ticker":"TSPC","name":"PT Tempo Scan Pacific Tbk","marketCap":10060000000000},{"ticker":"SGER","name":"PT Sumber Global Energy Tbk","marketCap":10050000000000},{"ticker":"INDY","name":"PT. Indika Energy Tbk","marketCap":9990000000000},{"ticker":"PRAY","name":"PT Famon Awal Bros Sedaya Tbk","marketCap":9980000000000},{"ticker":"GOOD","name":"PT Garudafood Putra Putri Jaya Tbk","marketCap":9880000000000},{"ticker":"YUPI","name":"PT Yupi Indo Jelly Gum Tbk","marketCap":9870000000000},{"ticker":"SIDO","name":"PT Industri Jamu dan Farmasi Sido Muncul Tbk","marketCap":9830000000000},{"ticker":"CTRA","name":"PT Ciputra Development Tbk","marketCap":9730000000000},{"ticker":"EDGE","name":"PT Indointernet Tbk.","marketCap":9680000000000},{"ticker":"ADMF","name":"PT Adira Dinamika Multi Finance Tbk","marketCap":9560000000000},{"ticker":"SMSM","name":"PT Selamat Sempurna Tbk","marketCap":9420000000000},{"ticker":"ESSA","name":"PT ESSA Industries Indonesia Tbk.","marketCap":9300000000000},{"ticker":"HRUM","name":"PT Harum Energy Tbk","marketCap":9140000000000},{"ticker":"SSMS","name":"PT Sawit Sumbermas Sarana Tbk.","marketCap":9050000000000},{"ticker":"SMMT","name":"PT Golden Eagle Energy Tbk","marketCap":9010000000000},{"ticker":"SCMA","name":"PT Surya Citra Media Tbk","marketCap":8950000000000},{"ticker":"SIMP","name":"PT Salim Ivomas Pratama Tbk","marketCap":8910000000000},{"ticker":"CLEO","name":"PT Sariguna Primatirta Tbk","marketCap":8880000000000},{"ticker":"PLIN","name":"PT Plaza Indonesia Realty Tbk","marketCap":8870000000000},{"ticker":"BHAT","name":"PT Bhakti Multi Artha Tbk","marketCap":8850000000000},{"ticker":"MIDI","name":"PT Midi Utama Indonesia Tbk","marketCap":8560000000000},{"ticker":"CMNP","name":"PT Citra Marga Nusaphala Persada Tbk","marketCap":8500000000000},{"ticker":"BNBR","name":"PT Bakrie & Brothers Tbk","marketCap":8320000000000},{"ticker":"DUTI","name":"PT Duta Pertiwi Tbk","marketCap":8230000000000},{"ticker":"DMAS","name":"PT Puradelta Lestari Tbk","marketCap":8150000000000},{"ticker":"WIKA","name":"PT Wijaya Karya (Persero) Tbk","marketCap":8130000000000},{"ticker":"PKPK","name":"PT Paragon Karya Perkasa Tbk","marketCap":8130000000000},{"ticker":"XSPI","name":"Dana Investasi Real Estat Simas Plaza Indonesia","marketCap":8110000000000},{"ticker":"BTPS","name":"PT Bank BTPN Syariah Tbk","marketCap":7970000000000},{"ticker":"RISE","name":"PT Jaya Sukses Makmur Sentosa Tbk","marketCap":7940000000000},{"ticker":"RLCO","name":"PT Abadi Lestari Indonesia Tbk","marketCap":7910000000000},{"ticker":"BUVA","name":"PT Bukit Uluwatu Villa Tbk","marketCap":7880000000000},{"ticker":"BBMD","name":"PT Bank Mestika Dharma Tbk","marketCap":7860000000000},{"ticker":"ERAA","name":"PT Erajaya Swasembada Tbk","marketCap":7760000000000},{"ticker":"BJBR","name":"PT Bank Pembangunan Daerah Jawa Barat dan Banten Tbk","marketCap":7680000000000},{"ticker":"TFCO","name":"PT Tifico Fiber Indonesia Tbk","marketCap":7640000000000},{"ticker":"BJTM","name":"PT Bank Pembangunan Daerah Jawa Timur Tbk","marketCap":7580000000000},{"ticker":"ARTO","name":"PT Bank Jago Tbk","marketCap":7550000000000},{"ticker":"HEAL","name":"PT Medikaloka Hermina Tbk","marketCap":7530000000000},{"ticker":"CLAY","name":"PT Citra Putra Realty Tbk","marketCap":7450000000000},{"ticker":"BKSL","name":"PT Sentul City Tbk","marketCap":7380000000000},{"ticker":"ABMM","name":"PT ABM Investama Tbk","marketCap":7380000000000},{"ticker":"NATO","name":"PT Olympus Strategic Indonesia Tbk","marketCap":7320000000000},{"ticker":"BMAS","name":"PT Bank Kasikorn Indonesia Tbk","marketCap":7240000000000},{"ticker":"SGRO","name":"PT Prime Agri Resources Tbk","marketCap":7170000000000},{"ticker":"INPP","name":"PT Indonesian Paradise Property Tbk","marketCap":7160000000000},{"ticker":"RMKE","name":"PT RMK Energy Tbk","marketCap":7160000000000},{"ticker":"SMCB","name":"PT Solusi Bangun Indonesia Tbk","marketCap":6990000000000},{"ticker":"BOGA","name":"PT Apollo Global Interactive Tbk","marketCap":6960000000000},{"ticker":"HRTA","name":"PT Hartadinata Abadi Tbk","marketCap":6860000000000},{"ticker":"TCPI","name":"PT Transcoal Pacific Tbk","marketCap":6830000000000},{"ticker":"TLDN","name":"PT Teladan Prima Agro Tbk","marketCap":6730000000000},{"ticker":"POLU","name":"PT Golden Flower Tbk","marketCap":6730000000000},{"ticker":"BIKE","name":"PT Bhineka Inovasi Ketahanan Energi Tbk","marketCap":6660000000000},{"ticker":"RATU","name":"PT Raharja Energi Cepu Tbk","marketCap":6600000000000},{"ticker":"BBKP","name":"PT Bank KB Indonesia Tbk","marketCap":6580000000000},{"ticker":"TMAS","name":"PT Temas Tbk.","marketCap":6430000000000},{"ticker":"MBSS","name":"PT Mitrabahtera Segara Sejati Tbk","marketCap":6410000000000},{"ticker":"EPMT","name":"PT Enseval Putera Megatrading Tbk.","marketCap":6390000000000},{"ticker":"SHIP","name":"PT Sillo Maritime Perdana Tbk","marketCap":6310000000000},{"ticker":"VICI","name":"PT Victoria Care Indonesia Tbk","marketCap":6140000000000},{"ticker":"ACES","name":"PT Aspirasi Hidup Indonesia Tbk","marketCap":5990000000000},{"ticker":"COIN","name":"PT Indokripto Koin Semesta Tbk","marketCap":5880000000000},{"ticker":"CNMA","name":"PT Nusantara Sejahtera Raya Tbk","marketCap":5750000000000},{"ticker":"YULE","name":"PT Yulie Sekuritas Indonesia Tbk","marketCap":5670000000000},{"ticker":"BIPI","name":"PT Astrindo Nusantara Infrastruktur Tbk","marketCap":5610000000000},{"ticker":"SSIA","name":"PT Surya Semesta Internusa Tbk","marketCap":5550000000000},{"ticker":"SMDR","name":"PT Samudera Indonesia Tbk","marketCap":5500000000000},{"ticker":"MSIN","name":"PT MNC Digital Entertainment Tbk","marketCap":5460000000000},{"ticker":"GMFI","name":"PT Garuda Maintenance Facility Aero Asia Tbk","marketCap":5370000000000},{"ticker":"MTLA","name":"PT Metropolitan Land Tbk","marketCap":5360000000000},{"ticker":"UNIC","name":"PT Unggul Indah Cahaya Tbk","marketCap":5330000000000},{"ticker":"FORE","name":"PT Fore Kopi Indonesia Tbk","marketCap":5220000000000},{"ticker":"PNLF","name":"PT Panin Financial Tbk","marketCap":5220000000000},{"ticker":"MTDL","name":"PT Metrodata Electronics Tbk","marketCap":5160000000000},{"ticker":"DMND","name":"PT Diamond Food Indonesia Tbk","marketCap":5070000000000},{"ticker":"BALI","name":"PT Bali Towerindo Sentra Tbk","marketCap":4880000000000},{"ticker":"TRIM","name":"PT Trimegah Sekuritas Indonesia Tbk","marketCap":4870000000000},{"ticker":"OMED","name":"PT Jayamas Medica Industri Tbk","marketCap":4780000000000},{"ticker":"CYBR","name":"PT ITSEC Asia Tbk","marketCap":4770000000000},{"ticker":"MPMX","name":"PT Mitra Pinasthika Mustika Tbk","marketCap":4710000000000},{"ticker":"TOTL","name":"PT Total Bangun Persada Tbk","marketCap":4710000000000},{"ticker":"WIFI","name":"PT Solusi Sinergi Digital Tbk","marketCap":4700000000000},{"ticker":"APIC","name":"PT Pacific Strategic Financial Tbk","marketCap":4660000000000},{"ticker":"DRMA","name":"PT Dharma Polimetal Tbk","marketCap":4610000000000},{"ticker":"TGKA","name":"PT Tigaraksa Satria Tbk","marketCap":4580000000000},{"ticker":"PBID","name":"PT Panca Budi Idaman Tbk","marketCap":4580000000000},{"ticker":"ANJT","name":"PT Austindo Nusantara Jaya Tbk","marketCap":4560000000000},{"ticker":"SMRA","name":"PT Summarecon Agung Tbk","marketCap":4560000000000},{"ticker":"DKFT","name":"PT Central Omega Resources Tbk","marketCap":4380000000000},{"ticker":"ELSA","name":"PT Elnusa Tbk","marketCap":4380000000000},{"ticker":"INET","name":"PT Sinergi Inti Andalan Prima Tbk","marketCap":4320000000000},{"ticker":"UNSP","name":"PT Bakrie Sumatera Plantations Tbk","marketCap":4290000000000},{"ticker":"TUGU","name":"PT Asuransi Tugu Pratama Indonesia Tbk","marketCap":4270000000000},{"ticker":"MAYA","name":"PT Bank Mayapada Internasional Tbk","marketCap":4240000000000},{"ticker":"ALDO","name":"PT Alkindo Naratama Tbk","marketCap":4200000000000},{"ticker":"ARKO","name":"PT Arkora Hydro Tbk","marketCap":4060000000000},{"ticker":"SAME","name":"PT Sarana Meditama Metropolitan Tbk","marketCap":4050000000000},{"ticker":"GGRP","name":"PT Gunung Raja Paksi Tbk","marketCap":4050000000000},{"ticker":"SURE","name":"PT Super Energy Tbk","marketCap":4040000000000},{"ticker":"BPII","name":"PT Batavia Prosperindo Internasional Tbk","marketCap":3970000000000},{"ticker":"BULL","name":"PT Buana Lintas Lautan Tbk","marketCap":3970000000000},{"ticker":"GJTL","name":"PT. Gajah Tunggal Tbk","marketCap":3940000000000},{"ticker":"ELPI","name":"PT Pelayaran Nasional Ekalya Purnamasari Tbk","marketCap":3890000000000},{"ticker":"HATM","name":"PT Habco Trans Maritima Tbk","marketCap":3730000000000},{"ticker":"LPPF","name":"PT MDS Retailing Tbk","marketCap":3690000000000},{"ticker":"BIRD","name":"PT Blue Bird Tbk","marketCap":3670000000000},{"ticker":"CASS","name":"PT Cahaya Aero Services Tbk","marketCap":3650000000000},{"ticker":"MARK","name":"PT Mark Dynamics Indonesia Tbk","marketCap":3650000000000},{"ticker":"ARGO","name":"PT Argo Pantes Tbk","marketCap":3630000000000},{"ticker":"SMIL","name":"PT Sarana Mitra Luas Tbk","marketCap":3620000000000},{"ticker":"MSTI","name":"PT Mastersystem Infotama Tbk","marketCap":3610000000000},{"ticker":"BEEF","name":"PT Estika Tata Tiara Tbk","marketCap":3590000000000},{"ticker":"MKAP","name":"PT Multikarya Asia Pasifik Raya Tbk","marketCap":3560000000000},{"ticker":"ARNA","name":"PT Arwana Citramulia Tbk","marketCap":3510000000000},{"ticker":"PSGO","name":"PT Palma Serasih Tbk","marketCap":3510000000000},{"ticker":"PALM","name":"PT Provident Investasi Bersama Tbk","marketCap":3490000000000},{"ticker":"AMAR","name":"PT Bank Amar Indonesia Tbk","marketCap":3460000000000},{"ticker":"RDTX","name":"PT Roda Vivatex Tbk","marketCap":3430000000000},{"ticker":"FILM","name":"PT.MD Entertainment Tbk","marketCap":3400000000000},{"ticker":"JTPE","name":"PT Jasuindo Tiga Perkasa Tbk","marketCap":3390000000000},{"ticker":"ASGR","name":"PT Astra Graphia Tbk","marketCap":3290000000000},{"ticker":"WIIM","name":"PT Wismilak Inti Makmur Tbk","marketCap":3250000000000},{"ticker":"WBSA","name":"PT BSA Logistics Indonesia Tbk","marketCap":3240000000000},{"ticker":"TBLA","name":"PT Tunas Baru Lampung Tbk","marketCap":3240000000000},{"ticker":"DAAZ","name":"PT Daaz Bara Lestari Tbk","marketCap":3230000000000},{"ticker":"KPIG","name":"PT MNC Tourism Indonesia Tbk","marketCap":3220000000000},{"ticker":"KRAS","name":"PT Krakatau Steel (Persero) Tbk","marketCap":3210000000000},{"ticker":"TOBA","name":"PT TBS Energi Utama Tbk","marketCap":3190000000000},{"ticker":"CBUT","name":"PT Citra Borneo Utama Tbk","marketCap":3140000000000},{"ticker":"PRDA","name":"PT Prodia Widyahusada Tbk","marketCap":3130000000000},{"ticker":"LPKR","name":"PT Lippo Karawaci Tbk","marketCap":3120000000000},{"ticker":"KEEN","name":"PT Kencana Energi Lestari Tbk","marketCap":3120000000000},{"ticker":"KEJU","name":"PT Mulia Boga Raya Tbk","marketCap":3110000000000},{"ticker":"MDIA","name":"PT Intermedia Capital Tbk","marketCap":3100000000000},{"ticker":"MASB","name":"PT Bank Multiarta Sentosa Tbk","marketCap":3080000000000},{"ticker":"JECX","name":"PT Nitrasanata Dharma","marketCap":3040000000000},{"ticker":"ABDA","name":"PT Asuransi Bina Dana Arta Tbk","marketCap":2990000000000},{"ticker":"SOCI","name":"PT Soechi Lines Tbk","marketCap":2980000000000},{"ticker":"UANG","name":"PT Pakuan Tbk","marketCap":2940000000000},{"ticker":"DAYA","name":"PT Duta Intidaya Tbk","marketCap":2920000000000},{"ticker":"JSPT","name":"PT Jakarta Setiabudi Internasional Tbk","marketCap":2890000000000},{"ticker":"NOBU","name":"PT Bank Nationalnobu Tbk","marketCap":2880000000000},{"ticker":"NIRO","name":"PT City Retail Developments Tbk","marketCap":2860000000000},{"ticker":"ROCK","name":"PT Rockfields Properti Indonesia Tbk.","marketCap":2860000000000},{"ticker":"LINK","name":"PT Link Net Tbk","marketCap":2850000000000},{"ticker":"ISSP","name":"PT Steel Pipe Industry of Indonesia Tbk","marketCap":2800000000000},{"ticker":"IMAS","name":"PT Indomobil Sukses Internasional Tbk","marketCap":2800000000000},{"ticker":"PORT","name":"PT Nusantara Pelabuhan Handal Tbk","marketCap":2770000000000},{"ticker":"SAMF","name":"PT Saraswanti Anugerah Makmur, Tbk","marketCap":2770000000000},{"ticker":"ROTI","name":"PT Nippon Indosari Corpindo Tbk","marketCap":2770000000000},{"ticker":"NICL","name":"PT PAM Mineral Tbk","marketCap":2740000000000},{"ticker":"BWPT","name":"PT Eagle High Plantations Tbk","marketCap":2740000000000},{"ticker":"AGRO","name":"PT Bank Raya Indonesia Tbk","marketCap":2740000000000},{"ticker":"SFAN","name":"PT Surya Fajar Capital Tbk","marketCap":2650000000000},{"ticker":"OMRE","name":"PT Indonesia Prima Property Tbk","marketCap":2640000000000},{"ticker":"AGRS","name":"PT Bank IBK Indonesia Tbk","marketCap":2630000000000},{"ticker":"TRUK","name":"PT Guna Timur Raya Tbk","marketCap":2620000000000},{"ticker":"MDLA","name":"PT Medela Potentia Tbk","marketCap":2620000000000},{"ticker":"HEXA","name":"PT Hexindo Adiperkasa Tbk","marketCap":2600000000000},{"ticker":"PNGO","name":"PT AEP Pinago Plantations Tbk","marketCap":2590000000000},{"ticker":"IATA","name":"PT Karya Pacific Energy Tbk","marketCap":2560000000000},{"ticker":"KIJA","name":"PT Kawasan Industri Jababeka Tbk","marketCap":2500000000000},{"ticker":"MAPB","name":"PT Map Boga Adiperkasa Tbk","marketCap":2470000000000},{"ticker":"TOTO","name":"PT Surya Toto Indonesia Tbk","marketCap":2460000000000},{"ticker":"PSKT","name":"PT Red Planet Indonesia Tbk","marketCap":2440000000000},{"ticker":"WINS","name":"PT Wintermar Offshore Marine Tbk","marketCap":2390000000000},{"ticker":"INPC","name":"PT Bank Artha Graha Internasional Tbk","marketCap":2390000000000},{"ticker":"SDRA","name":"PT Bank Woori Saudara Indonesia 1906 Tbk","marketCap":2380000000000},{"ticker":"BANK","name":"PT Bank Aladin Syariah Tbk","marketCap":2370000000000},{"ticker":"MGRO","name":"PT Mahkota Group Tbk","marketCap":2350000000000},{"ticker":"ALKA","name":"PT Alakasa Industrindo Tbk","marketCap":2320000000000},{"ticker":"GOLF","name":"PT Intra Golflink Resorts Tbk","marketCap":2320000000000},{"ticker":"BESS","name":"PT Batulicin Nusantara Maritim Tbk","marketCap":2310000000000},{"ticker":"BNBA","name":"PT Bank Bumi Arta Tbk","marketCap":2300000000000},{"ticker":"RALS","name":"PT Ramayana Lestari Sentosa Tbk","marketCap":2290000000000},{"ticker":"BLTZ","name":"PT Graha Layar Prima Tbk","marketCap":2270000000000},{"ticker":"EURO","name":"PT Estee Gold Feet Tbk","marketCap":2270000000000},{"ticker":"PNIN","name":"PT Paninvest Tbk","marketCap":2260000000000},{"ticker":"MYOH","name":"PT Samindo Resources Tbk","marketCap":2200000000000},{"ticker":"MBAP","name":"PT Mitrabara Adiperdana Tbk","marketCap":2190000000000},{"ticker":"LPCK","name":"PT Lippo Cikarang Tbk","marketCap":2180000000000},{"ticker":"MCOR","name":"PT Bank China Construction Bank Indonesia Tbk","marketCap":2160000000000},{"ticker":"BUKK","name":"PT Bukaka Teknik Utama Tbk.","marketCap":2150000000000},{"ticker":"BBYB","name":"PT Bank Neo Commerce Tbk","marketCap":2150000000000},{"ticker":"FPNI","name":"PT Lotte Chemical Titan Tbk","marketCap":2150000000000},{"ticker":"KAEF","name":"PT Kimia Farma Tbk","marketCap":2140000000000},{"ticker":"TEBE","name":"PT Dana Brata Luhur Tbk","marketCap":2130000000000},{"ticker":"MAHA","name":"PT Mandiri Herindo Adiperkasa Tbk","marketCap":2130000000000},{"ticker":"CENT","name":"PT Centratama Telekomunikasi Indonesia Tbk","marketCap":2120000000000},{"ticker":"SCCO","name":"PT Supreme Cable Manufacturing & Commerce Tbk","marketCap":2110000000000},{"ticker":"CBRE","name":"PT Cakra Buana Resources Energi Tbk","marketCap":2110000000000},{"ticker":"FISH","name":"PT FKS Multi Agro Tbk","marketCap":2090000000000},{"ticker":"VICO","name":"PT Victoria Investama Tbk","marketCap":2080000000000},{"ticker":"SKRN","name":"PT Superkrane Mitra Utama Tbk","marketCap":2060000000000},{"ticker":"BRAM","name":"PT Indo Kordsa Tbk","marketCap":2040000000000},{"ticker":"MSJA","name":"PT Multi Spunindo Jaya Tbk","marketCap":2030000000000},{"ticker":"CPRO","name":"PT Central Proteina Prima Tbk","marketCap":2030000000000},{"ticker":"BGTG","name":"PT Bank Ganesha Tbk","marketCap":2010000000000},{"ticker":"ARII","name":"PT Atlas Resources Tbk","marketCap":2010000000000},{"ticker":"KINO","name":"PT Kino Indonesia Tbk","marketCap":2000000000000},{"ticker":"AYAM","name":"PT Janu Putra Sejahtera Tbk.","marketCap":1990000000000},{"ticker":"MMIX","name":"PT Multi Medika Internasional Tbk","marketCap":1960000000000},{"ticker":"NEST","name":"PT Esta Indonesia Tbk","marketCap":1960000000000},{"ticker":"APLN","name":"PT Agung Podomoro Land Tbk","marketCap":1930000000000},{"ticker":"IFII","name":"PT Indonesia Fibreboard Industry Tbk","marketCap":1920000000000},{"ticker":"SMDM","name":"PT Suryamas Dutamakmur Tbk","marketCap":1910000000000},{"ticker":"ASRI","name":"PT Alam Sutera Realty Tbk","marketCap":1910000000000},{"ticker":"ASSA","name":"PT Adi Sarana Armada Tbk","marketCap":1880000000000},{"ticker":"BOLT","name":"PT Garuda Metalindo Tbk","marketCap":1840000000000},{"ticker":"AMAG","name":"PT Asuransi Multi Artha Guna Tbk","marketCap":1840000000000},{"ticker":"LPGI","name":"PT Lippo General Insurance Tbk","marketCap":1830000000000},{"ticker":"DNAR","name":"PT Bank Oke Indonesia Tbk","marketCap":1820000000000},{"ticker":"IPCC","name":"PT Indonesia Kendaraan Terminal Tbk","marketCap":1800000000000},{"ticker":"DOOH","name":"PT Era Media Sejahtera Tbk","marketCap":1800000000000},{"ticker":"PBSA","name":"PT Paramita Bangun Sarana Tbk","marketCap":1790000000000},{"ticker":"BLES","name":"PT Superior Prima Sukses Tbk","marketCap":1780000000000},{"ticker":"BACA","name":"PT Bank Capital Indonesia Tbk","marketCap":1780000000000},{"ticker":"BCIC","name":"PT Bank JTrust Indonesia Tbk","marketCap":1770000000000},{"ticker":"MTMH","name":"PT Murni Sadar Tbk","marketCap":1770000000000},{"ticker":"DVLA","name":"PT Darya-Varia Laboratoria Tbk","marketCap":1760000000000},{"ticker":"JAWA","name":"PT Jaya Agra Wattie Tbk","marketCap":1750000000000},{"ticker":"VISI","name":"PT Satu Visi Putra Tbk","marketCap":1720000000000},{"ticker":"PMJS","name":"PT Putra Mandiri Jembar Tbk","marketCap":1720000000000},{"ticker":"KMTR","name":"PT Kirana Megatara Tbk","marketCap":1690000000000},{"ticker":"MMLP","name":"PT Mega Manunggal Property Tbk","marketCap":1680000000000},{"ticker":"INDR","name":"PT. Indo-Rama Synthetics Tbk","marketCap":1660000000000},{"ticker":"PSSI","name":"PT IMC Pelita Logistik Tbk","marketCap":1640000000000},{"ticker":"AGAR","name":"PT Asia Sejahtera Mina Tbk","marketCap":1640000000000},{"ticker":"CTBN","name":"PT Citra Tubindo Tbk","marketCap":1620000000000},{"ticker":"MINA","name":"PT Sanurhasta Mitra Tbk","marketCap":1620000000000},{"ticker":"UCID","name":"PT Uni-Charm Indonesia Tbk","marketCap":1620000000000},{"ticker":"KETR","name":"PT Ketrosden Triasmitra","marketCap":1620000000000},{"ticker":"BMHS","name":"PT Bundamedik Tbk","marketCap":1620000000000},{"ticker":"SPTO","name":"PT Surya Pertiwi Tbk","marketCap":1590000000000},{"ticker":"DGWG","name":"PT Delta Giri Wacana Tbk","marketCap":1590000000000},{"ticker":"BKSW","name":"PT Bank QNB Indonesia Tbk","marketCap":1580000000000},{"ticker":"ERAL","name":"PT Sinar Eka Selaras Tbk","marketCap":1570000000000},{"ticker":"NICK","name":"PT Charnic Capital Tbk","marketCap":1560000000000},{"ticker":"PYFA","name":"PT Pyridam Farma Tbk","marketCap":1560000000000},{"ticker":"IMJS","name":"PT Indomobil Multi Jasa Tbk","marketCap":1550000000000},{"ticker":"MERK","name":"PT Merck Tbk","marketCap":1550000000000},{"ticker":"FMII","name":"PT Fortune Mate Indonesia Tbk","marketCap":1540000000000},{"ticker":"KKGI","name":"PT Resource Alam Indonesia Tbk","marketCap":1530000000000},{"ticker":"SUNI","name":"PT Sunindo Pratama Tbk","marketCap":1530000000000},{"ticker":"BISI","name":"PT BISI International Tbk","marketCap":1520000000000},{"ticker":"NICE","name":"PT Adhi Kartiko Pratama Tbk","marketCap":1510000000000},{"ticker":"RONY","name":"PT Aracord Nusantara Group Tbk","marketCap":1490000000000},{"ticker":"IFSH","name":"PT Ifishdeco Tbk","marketCap":1490000000000},{"ticker":"HUMI","name":"PT Humpuss Maritim Internasional Tbk","marketCap":1480000000000},{"ticker":"SONA","name":"PT Sona Topas Tourism Industry Tbk","marketCap":1480000000000},{"ticker":"PNBS","name":"PT Bank Panin Dubai Syariah Tbk","marketCap":1470000000000},{"ticker":"INDS","name":"PT Indospring Tbk","marketCap":1470000000000},{"ticker":"CSAP","name":"PT Catur Sentosa Adiprana Tbk","marketCap":1430000000000},{"ticker":"FAST","name":"PT Fast Food Indonesia Tbk","marketCap":1410000000000},{"ticker":"BEKS","name":"PT. Bank Pembangunan Daerah Banten, Tbk","marketCap":1400000000000},{"ticker":"DWGL","name":"PT Dwi Guna Laksana Tbk","marketCap":1400000000000},{"ticker":"TRST","name":"PT Trias Sentosa Tbk","marketCap":1390000000000},{"ticker":"ACST","name":"PT Acset Indonusa Tbk","marketCap":1380000000000},{"ticker":"CFIN","name":"PT. Clipan Finance Indonesia Tbk","marketCap":1380000000000},{"ticker":"DLTA","name":"PT Delta Djakarta Tbk","marketCap":1380000000000},{"ticker":"MKTR","name":"PT Menthobi Karyatama Raya Tbk","marketCap":1370000000000},{"ticker":"POLI","name":"PT Pollux Hotels Group Tbk","marketCap":1370000000000},{"ticker":"ASLI","name":"PT Asri Karya Lestari Tbk","marketCap":1360000000000},{"ticker":"CSRA","name":"PT Cisadane Sawit Raya Tbk","marketCap":1360000000000},{"ticker":"DEPO","name":"PT Caturkarda Depo Bangunan Tbk","marketCap":1360000000000},{"ticker":"IPCM","name":"PT Jasa Armada Indonesia Tbk","marketCap":1350000000000},{"ticker":"BVIC","name":"PT Bank Victoria International Tbk","marketCap":1340000000000},{"ticker":"AMFG","name":"PT Asahimas Flat Glass Tbk","marketCap":1340000000000},{"ticker":"BHIT","name":"PT MNC Asia Holding Tbk","marketCap":1340000000000},{"ticker":"CEKA","name":"PT Wilmar Cahaya Indonesia Tbk.","marketCap":1320000000000},{"ticker":"KBLI","name":"PT KMI Wire and Cable Tbk","marketCap":1310000000000},{"ticker":"HERO","name":"PT DFI Retail Nusantara Tbk","marketCap":1310000000000},{"ticker":"MAIN","name":"PT Malindo Feedmill Tbk","marketCap":1300000000000},{"ticker":"CARS","name":"PT Industri dan Perdagangan Bintraco Dharma Tbk","marketCap":1290000000000},{"ticker":"IRSX","name":"PT Folago Global Nusantara Tbk","marketCap":1280000000000},{"ticker":"STAR","name":"PT Calculus Global Ventures Tbk","marketCap":1270000000000},{"ticker":"COCO","name":"PT Wahana Interfood Nusantara Tbk","marketCap":1270000000000},{"ticker":"LTLS","name":"PT Lautan Luas Tbk","marketCap":1260000000000},{"ticker":"JKON","name":"PT Jaya Konstruksi Manggala Pratama Tbk","marketCap":1260000000000},{"ticker":"DATA","name":"PT Remala Abadi Tbk","marketCap":1250000000000},{"ticker":"PTSN","name":"PT Sat Nusapersada Tbk","marketCap":1230000000000},{"ticker":"SMBR","name":"PT Semen Baturaja (Persero) Tbk","marketCap":1220000000000},{"ticker":"RANS","name":"PT Rans Entertainmen Indonesia Tbk","marketCap":1210000000000},{"ticker":"TRGU","name":"PT Cerestar Indonesia Tbk","marketCap":1200000000000},{"ticker":"NFCX","name":"PT NFC Indonesia Tbk","marketCap":1190000000000},{"ticker":"ATIC","name":"PT Anabatic Technologies Tbk","marketCap":1170000000000},{"ticker":"GTSI","name":"PT GTS Internasional Tbk","marketCap":1150000000000},{"ticker":"OASA","name":"PT Maharaksa Biru Energi Tbk","marketCap":1150000000000},{"ticker":"SKLT","name":"PT Sekar Laut Tbk","marketCap":1140000000000},{"ticker":"SIPD","name":"PT Sreeya Sewu Indonesia Tbk","marketCap":1140000000000},{"ticker":"MLIA","name":"PT Mulia Industrindo Tbk","marketCap":1120000000000},{"ticker":"ADHI","name":"PT Adhi Karya (Persero) Tbk","marketCap":1120000000000},{"ticker":"NETV","name":"PT MDTV Media Technologies Tbk","marketCap":1120000000000},{"ticker":"ADCP","name":"PT Adhi Commuter Properti Tbk","marketCap":1110000000000},{"ticker":"PANS","name":"PT Panin Sekuritas Tbk","marketCap":1110000000000},{"ticker":"GSMF","name":"PT Equity Development Investment Tbk","marketCap":1100000000000},{"ticker":"BKDP","name":"PT Bukit Darmo Property Tbk","marketCap":1100000000000},{"ticker":"BMTR","name":"PT Global Mediacom Tbk","marketCap":1100000000000},{"ticker":"SQMI","name":"PT Wilton Makmur Indonesia Tbk.","marketCap":1090000000000},{"ticker":"EKAD","name":"PT Ekadharma International Tbk","marketCap":1080000000000},{"ticker":"DILD","name":"PT Intiland Development Tbk","marketCap":1080000000000},{"ticker":"NRCA","name":"PT Nusa Raya Cipta Tbk","marketCap":1070000000000},{"ticker":"TPMA","name":"PT Trans Power Marine Tbk","marketCap":1060000000000},{"ticker":"PSAT","name":"PT Pancaran Samudera Transport Tbk","marketCap":1050000000000},{"ticker":"BLOG","name":"PT Trimitra Trans Persada Tbk","marketCap":1050000000000},{"ticker":"VOKS","name":"PT Voksel Electric Tbk","marketCap":1050000000000},{"ticker":"STRK","name":"PT Lovina Beach Brewery Tbk","marketCap":1040000000000},{"ticker":"BBLD","name":"PT Buana Finance Tbk","marketCap":1040000000000},{"ticker":"ITMA","name":"PT Sumber Energi Andalan Tbk","marketCap":1020000000000},{"ticker":"GWSA","name":"PT Greenwood Sejahtera Tbk","marketCap":1010000000000},{"ticker":"MNCN","name":"PT. Media Nusantara Citra Tbk","marketCap":1010000000000},{"ticker":"PTPP","name":"PT PP (Persero) Tbk","marketCap":995840000000},{"ticker":"BEST","name":"PT Bekasi Fajar Industrial Estate Tbk","marketCap":993670000000},{"ticker":"DOID","name":"PT Buma Internasional Grup Tbk","marketCap":993220000000},{"ticker":"TIFA","name":"PT KDB Tifa Finance Tbk","marketCap":987520000000},{"ticker":"MFMI","name":"PT Multifiling Mitra Indonesia Tbk","marketCap":984860000000},{"ticker":"BABP","name":"PT Bank MNC Internasional Tbk","marketCap":978100000000},{"ticker":"TCID","name":"PT. Mandom Indonesia Tbk","marketCap":973160000000},{"ticker":"MINE","name":"PT SINAR TERANG MANDIRI Tbk","marketCap":972100000000},{"ticker":"ELTY","name":"PT Bakrieland Development Tbk","marketCap":957480000000},{"ticker":"WOOD","name":"PT Integra Indocabinet Tbk","marketCap":945860000000},{"ticker":"PDPP","name":"PT Primadaya Plastisindo Tbk","marketCap":942890000000},{"ticker":"WOMF","name":"PT Wahana Ottomitra Multiartha Tbk","marketCap":933040000000},{"ticker":"GRIA","name":"PT Ingria Pratama Capitalindo Tbk","marketCap":929340000000},{"ticker":"ARTA","name":"PT Arthavest Tbk","marketCap":929080000000},{"ticker":"BUDI","name":"PT Budi Starch & Sweetener Tbk","marketCap":925200000000},{"ticker":"BUAH","name":"PT Segar Kumala Indonesia Tbk","marketCap":924000000000},{"ticker":"PTPW","name":"PT Pratama Widya Tbk","marketCap":913320000000},{"ticker":"DMMX","name":"PT Digital Mediatama Maxima Tbk","marketCap":907430000000},{"ticker":"BSBK","name":"PT Wulandari Bangun Laksana Tbk","marketCap":903310000000},{"ticker":"AISA","name":"PT FKS Food Sejahtera Tbk","marketCap":903240000000},{"ticker":"LFLO","name":"PT Imago Mulia Persada Tbk","marketCap":902340000000},{"ticker":"BACH","name":"PT Bach Multi Global Tbk.","marketCap":898570000000},{"ticker":"BCAP","name":"PT MNC Kapital Indonesia Tbk","marketCap":895000000000},{"ticker":"MLPL","name":"PT Multipolar Tbk","marketCap":889960000000},{"ticker":"RSGK","name":"PT Kedoya Adyaraya Tbk","marketCap":887840000000},{"ticker":"SKBM","name":"PT Sekar Bumi Tbk","marketCap":882350000000},{"ticker":"MITI","name":"PT Mitra Investindo Tbk","marketCap":877620000000},{"ticker":"PPRO","name":"PT Pembangunan Perumahan Properti Tbk","marketCap":863460000000},{"ticker":"RELI","name":"PT Reliance Sekuritas Indonesia Tbk","marketCap":860400000000},{"ticker":"RAAM","name":"PT Tripar Multivision Plus Tbk","marketCap":858520000000},{"ticker":"GHON","name":"PT Gihon Telekomunikasi Indonesia Tbk","marketCap":858000000000},{"ticker":"FUTR","name":"PT Futura Energi Global Tbk","marketCap":849350000000},{"ticker":"HGII","name":"PT Hero Global Investment Tbk","marketCap":845000000000},{"ticker":"MOLI","name":"PT Madusari Murni Indah Tbk","marketCap":844450000000},{"ticker":"KSIX","name":"PT Kentanix Supra International Tbk","marketCap":833750000000},{"ticker":"HITS","name":"PT Humpuss Intermoda Transportasi Tbk.","marketCap":823730000000},{"ticker":"INRU","name":"PT Toba Pulp Lestari Tbk","marketCap":819440000000},{"ticker":"TALF","name":"PT Tunas Alfin Tbk","marketCap":812060000000},{"ticker":"URBN","name":"PT Urban Jakarta Propertindo Tbk.","marketCap":811100000000},{"ticker":"TBMS","name":"PT Tembaga Mulia Semanan Tbk","marketCap":808150000000},{"ticker":"AXIO","name":"PT Tera Data Indonusa Tbk","marketCap":805940000000},{"ticker":"SPMA","name":"PT Suparma Tbk","marketCap":804890000000},{"ticker":"GDST","name":"PT Gunawan Dianjaya Steel Tbk","marketCap":804100000000},{"ticker":"BOLA","name":"PT Bali Bintang Sejahtera Tbk","marketCap":804000000000},{"ticker":"IPTV","name":"PT MNC Vision Networks Tbk","marketCap":801760000000},{"ticker":"GULA","name":"PT Aman Agrindo Tbk","marketCap":797420000000},{"ticker":"CAMP","name":"PT Campina Ice Cream Industry, Tbk.","marketCap":794480000000},{"ticker":"TAMU","name":"PT Pelayaran Tamarin Samudra Tbk","marketCap":787500000000},{"ticker":"RANC","name":"PT Supra Boga Lestari Tbk","marketCap":782240000000},{"ticker":"BBRM","name":"PT Pelayaran Nasional Bina Buana Raya Tbk","marketCap":780110000000},{"ticker":"BLUE","name":"PT Berkah Prima Perkasa Tbk","marketCap":779570000000},{"ticker":"MPPA","name":"PT Matahari Putra Prima Tbk","marketCap":778060000000},{"ticker":"BLTA","name":"PT Berlian Laju Tanker Tbk","marketCap":777270000000},{"ticker":"GMTD","name":"PT Gowa Makassar Tourism Development Tbk","marketCap":776770000000},{"ticker":"AMOR","name":"PT Ashmore Asset Management Indonesia Tbk","marketCap":775530000000},{"ticker":"KING","name":"PT Hoffmen Cleanindo Tbk","marketCap":770440000000},{"ticker":"WSBP","name":"PT Waskita Beton Precast Tbk","marketCap":769090000000},{"ticker":"JGLE","name":"PT Graha Andrasentra Propertindo Tbk","marketCap":767780000000},{"ticker":"ZINC","name":"PT Kapuas Prima Coal Tbk","marketCap":757500000000},{"ticker":"JIHD","name":"PT Jakarta International Hotels & Development Tbk","marketCap":754610000000},{"ticker":"ADMG","name":"PT. Polychem Indonesia Tbk","marketCap":750610000000},{"ticker":"CMPP","name":"PT AirAsia Indonesia Tbk","marketCap":737270000000},{"ticker":"WMPP","name":"PT Widodo Makmur Perkasa Tbk","marketCap":735480000000},{"ticker":"GZCO","name":"PT Gozco Plantations Tbk","marketCap":728240000000},{"ticker":"AMAN","name":"PT Makmur Berkah Amanda Tbk","marketCap":728220000000},{"ticker":"PPRE","name":"PT PP Presisi Tbk","marketCap":725920000000},{"ticker":"DGIK","name":"PT Nusa Konstruksi Enjiniring Tbk","marketCap":719730000000},{"ticker":"KDSI","name":"PT Kedawung Setia Industrial Tbk","marketCap":716040000000},{"ticker":"PTMR","name":"PT Master Print Tbk","marketCap":713220000000},{"ticker":"IPOL","name":"PT Indopoly Swakarsa Industry Tbk","marketCap":702330000000},{"ticker":"EMMI","name":"PT Esa Medika Mandiri Tbk","marketCap":700630000000},{"ticker":"SOTS","name":"PT Satria Mega Kencana Tbk","marketCap":700000000000},{"ticker":"PGJO","name":"PT Bahtera Bumi Raya Tbk","marketCap":692400000000},{"ticker":"INPS","name":"PT Indah Prakasa Sentosa Tbk","marketCap":692250000000},{"ticker":"RSCH","name":"PT Charlie Hospital Semarang Tbk","marketCap":683700000000},{"ticker":"VERN","name":"PT Verona Indah Pictures Tbk","marketCap":681490000000},{"ticker":"SOSS","name":"PT Alsok Indonesia Services Tbk","marketCap":670100000000},{"ticker":"CBPE","name":"PT Citra Buana Prasida Tbk","marketCap":667280000000},{"ticker":"PJAA","name":"PT Pembangunan Jaya Ancol Tbk","marketCap":662400000000},{"ticker":"MTWI","name":"PT Malacca Trust Wuwungan Insurance Tbk","marketCap":649240000000},{"ticker":"SHID","name":"PT Hotel Sahid Jaya International Tbk","marketCap":643610000000},{"ticker":"CITY","name":"PT Natura City Developments Tbk","marketCap":637810000000},{"ticker":"WMUU","name":"PT Widodo Makmur Unggas Tbk","marketCap":634120000000},{"ticker":"BPFI","name":"PT Woori Finance Indonesia Tbk","marketCap":625710000000},{"ticker":"IKBI","name":"PT Sumi Indo Kabel Tbk","marketCap":609550000000},{"ticker":"INDO","name":"PT Royalindo Investa Wijaya Tbk","marketCap":604900000000},{"ticker":"BTEK","name":"PT Bumi Teknokultura Unggul Tbk","marketCap":601610000000},{"ticker":"TIRT","name":"PT Tirta Mahakam Resources Tbk","marketCap":596950000000},{"ticker":"ASLC","name":"PT Autopedia Sukses Lestari Tbk","marketCap":596420000000},{"ticker":"KOTA","name":"PT DMS Propertindo Tbk","marketCap":590580000000},{"ticker":"SRSN","name":"PT Indo Acidatama Tbk","marketCap":583940000000},{"ticker":"IBOS","name":"PT Indo Boga Sukses Tbk","marketCap":580740000000},{"ticker":"SMGA","name":"PT Sumber Mineral Global Abadi Tbk","marketCap":577500000000},{"ticker":"WTON","name":"PT Wijaya Karya Beton Tbk","marketCap":575220000000},{"ticker":"PEVE","name":"PT. Penta Valent Tbk","marketCap":568530000000},{"ticker":"MPXL","name":"PT MPX Logistics International Tbk","marketCap":568000000000},{"ticker":"ZONE","name":"PT Mega Perintis Tbk","marketCap":548210000000},{"ticker":"ATAP","name":"PT Trimitra Prawara Goldland Tbk","marketCap":547500000000},{"ticker":"IRRA","name":"PT Itama Ranoraya Tbk","marketCap":542810000000},{"ticker":"SAFE","name":"PT Steady Safe Tbk","marketCap":542000000000},{"ticker":"GUNA","name":"PT Gunanusa Eramandiri Tbk","marketCap":530000000000},{"ticker":"HDFA","name":"PT Radana Bhaskara Finance Tbk","marketCap":529940000000},{"ticker":"BELL","name":"PT Trisula Textile Industries Tbk","marketCap":529250000000},{"ticker":"KONI","name":"PT Perdana Bangun Pusaka Tbk","marketCap":525720000000},{"ticker":"WIRG","name":"PT WIR ASIA Tbk","marketCap":525300000000},{"ticker":"ASPI","name":"PT Andalan Sakti Primaindo Tbk","marketCap":523120000000},{"ticker":"BDKR","name":"PT Berdikari Pondasi Perkasa Tbk","marketCap":518590000000},{"ticker":"PBRX","name":"PT Pan Brothers Tbk","marketCap":515570000000},{"ticker":"AWAN","name":"PT Era Digital Media Tbk","marketCap":515250000000},{"ticker":"LABS","name":"PT UBC Medical Indonesia Tbk","marketCap":504700000000},{"ticker":"YPAS","name":"PT Yanaprima Hastapersada Tbk","marketCap":501000000000}]};
  const workspaceKey='idx-weekly.workspace.v1';
  const emptyWorkspace={revision:0,data:null};
  function readWorkspace(){
    try {
      const value=JSON.parse(localStorage.getItem(workspaceKey));
      if(Number.isSafeInteger(value?.revision)&&Array.isArray(value.data?.periods)&&value.data.periods.length&&Array.isArray(value.data?.watch)&&Array.isArray(value.data?.holdings))return value;
    } catch {}
    return emptyWorkspace;
  }
  const publicEditions = JSON.parse(assets['/weekly-editions.json'][1]);

function idxNewsResponse(request, ticker) {
  if (request.method !== 'GET') return json({error:'Method unavailable.'}, 405);
  const stories = publicEditions.flatMap(edition => edition.items)
    .filter(item => item.ticker === ticker && item.url && item.source)
    .map(({title,source,date,url}) => ({title,source,date,link:url}));
  for (const [title,source,date,link] of newsSnapshot[ticker] ?? []) {
    stories.push({title,source,date,link});
  }
  const unique = [...new Map(stories.map(story => [story.link,story])).values()];
  unique.sort((a,b) => b.date.localeCompare(a.date));
  return json({items:unique.slice(0,6), mode:'published'});
}


  const dayMs = 86400000;

function weekStart(date) {
  const day = new Date(date + 'T00:00:00Z');
  return day.getTime() - ((day.getUTCDay() + 6) % 7) * dayMs;
}

function idxPriceResponse(request, ticker) {
  if (request.method !== 'GET') return json({error:'Method unavailable.'}, 405);
  const history = Object.entries(idxPriceSnapshot.quotes[ticker] ?? {})
    .filter(([, price]) => Number.isFinite(price) && price > 0)
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, price]) => ({date, price}));
  const current = history[0];
  if (!current) return json({error:'No verified weekly close yet.'}, 404);
  const previousWeek = weekStart(current.date) - 7 * dayMs;
  const previous = history.find(entry => weekStart(entry.date) === previousWeek) ?? null;
  return json({
    latest: current,
    current,
    previous,
    change: previous ? current.price - previous.price : null,
    source: idxPriceSnapshot.source,
  });
}

  return async (path, init={})=>{
    const method=init.method||'GET';
    const request={method};
    if(path==='/api/workspace'){
      const workspace=readWorkspace();
      if(method==='GET') return json(workspace);
      if(method!=='PUT') return json({error:'Method unavailable.'},405);
      const {revision,data}=JSON.parse(init.body);
      if(revision!==workspace.revision) return json({error:'This workspace changed in another tab. Reload before editing.'},409);
      try{localStorage.setItem(workspaceKey,JSON.stringify({revision:revision+1,data}));}
      catch{return json({error:'Your browser could not save changes locally. The last saved copy was not changed.'},507);}
      return json({revision:revision+1});
    }
    if(path==='/weekly-editions.json'){
      try {
        const response=await globalThis.fetch(new URL('./data/automated-editions.json',import.meta.url));
        if(response.ok){
          const editions=await response.json();
          if(Array.isArray(editions))return json([...publicEditions,...editions]);
        }
      }catch{}
      return json(publicEditions);
    }
    if(path==='/api/idx-stocks') return json(catalog);
    const ticker=path.split('/').at(-1);
    if(path.startsWith('/api/idx-price/')) return idxPriceResponse(request,ticker);
    if(path.startsWith('/api/idx-news/')) return idxNewsResponse(request,ticker);
    if(path.startsWith('/api/idx-profile/')){
      const profile=profiles[ticker]||catalog.rows.find(row=>row.ticker===ticker);
      return profile?json(profile):json({error:'No profile in this snapshot.'},404);
    }
    return json({error:'Unavailable in this archive.'},404);
  };
})();
const fetch=localArchive;

const categories = [
  ['earnings','Earnings','chart','blue','Check earnings growth, margins, and cash flow.'],
  ['dividend','Dividends','coins','green','Check dividends per share, payment dates, and payout ratios.'],
  ['corporate','Corporate actions','layers','purple','Check buybacks, share issuance, and acquisitions.'],
  ['regulation','Regulation','shield','amber','Check effective dates and affected issuers.'],
  ['valuation','Valuation catalysts','trend','pink','Check the effect on earnings, risk, or valuation.'],
];
const sourceList = [
  ['IDX','Issuer disclosures','https://www.idx.co.id/id/perusahaan-tercatat/keterbukaan-informasi/','layers'],
  ['KSEI','Cash dividend schedules','https://web.ksei.co.id/publications/corporate-action-schedules/cash-dividend','coins'],
  ['OJK','Capital market regulation','https://ojk.go.id/id/regulasi/Default.aspx','shield'],
  ['MSCI','Index announcements','https://www.msci.com/indexes/index-resources/index-announcements','trend'],
];
const watch = [
  {ticker:'BBCA',name:'Bank Central Asia',sector:'Banking',url:'https://www.bca.co.id/id/tentang-bca/Hubungan-Investor/laporan-presentasi/Laporan-Keuangan'},
  {ticker:'BBRI',name:'Bank Rakyat Indonesia',sector:'Banking',url:'https://www.ir-bri.com/'},
  {ticker:'BMRI',name:'Bank Mandiri',sector:'Banking',url:'https://www.bankmandiri.co.id/web/ir'},
  {ticker:'UNTR',name:'United Tractors',sector:'Heavy equipment & mining',url:'https://www.unitedtractors.com/en/financial-statement/'},
  {ticker:'ITMG',name:'Indo Tambangraya Megah',sector:'Coal mining',url:'https://itmg.co.id/'},
];
const seed = {
  periods: [
    { id:'2026-11-09', start:'2026-11-09', end:'2026-11-15', notes:'Follow up on MSCI and the ITMG dividend payment.', checks:[], items:[
      {id:'itmg-record',date:'2026-11-12',category:'dividend',ticker:'ITMG',title:'ITMG reaches the interim dividend record date',status:'monitor',fact:'KSEI set the record date for November 12. The regular market ex-dividend date was November 11, with payment scheduled for November 18, 2026.',analysis:'Assess the interim dividend alongside cash flow and coal prices. One payment offers limited evidence about sustainable payouts.',why:'The record date determines dividend entitlement. Track the payment and confirm the net cash received.',source:'KSEI',url:'https://web.ksei.co.id/Announcement/Files/ITMG_DIV_20261112_ID.pdf'},
      {id:'msci-review',date:'2026-11-12',category:'valuation',ticker:'Market',title:'MSCI publishes its November index review',status:'monitor',fact:'MSCI released its results on November 12 Jakarta time. Global changes are scheduled for the close of November 30. The Indonesia classification consultation announced on October 15 runs separately.',analysis:'Index changes can move passive flows. Assess any effect on Indonesian issuers using Indonesia-specific notices and constituent lists.',why:'Monitor changes in index weights or market status that could affect liquidity and risk premiums.',source:'MSCI',url:'https://ir.msci.com/news-releases/news-release-details/msci-equity-indexes-november-2026-index-review'},
    ]},
    { id:'2026-11-02', start:'2026-11-02', end:'2026-11-08', notes:'This initial archive contains selected developments.', checks:[], items:[
      {id:'itmg-schedule',date:'2026-11-03',category:'dividend',ticker:'ITMG',title:'KSEI announces the ITMG interim dividend schedule',status:'reviewed',fact:'The November 3 KSEI notice set the regular market cum-dividend date for November 10 and payment for November 18, 2026.',analysis:'The schedule establishes the distribution timeline. A yield estimate requires the payout per share and a reference price.',why:'Use the cum-dividend and payment dates to track eligibility and cash receipts.',source:'KSEI',url:'https://web.ksei.co.id/Announcement/Files/ITMG_DIV_20261112_ID.pdf'},
      {id:'msci-schedule',date:'2026-11-05',category:'valuation',ticker:'Market',title:'MSCI sets the November index review timetable',status:'reviewed',fact:'MSCI announced that the review would be released on November 11 European time, with changes implemented after the November 30 close.',analysis:'The release and rebalance dates mark two distinct points for monitoring index flows.',why:'Both dates help track potential shifts in index-fund flows.',source:'MSCI',url:'https://ir.msci.com/news-releases/news-release-details/msci-november-index-review-announcement-scheduled-november-11'},
    ]},
  ],
  watch, holdings:[], priorities:categories.map(([key])=>key), models:{},
};
const paths = {
  logo:'<path d="m3 16 6-6 4 4 7-8M15 6h5v5"/><path d="M3 21h18" opacity=".4"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  brief:'<path d="M4 8h16v12H4zM8 8V5h8v3M4 12l8 3 8-3"/>',
  watch:'<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>',
  chart:'<path d="M4 4v16h16M9 15v-4m4 4V7m4 8v-6"/>',
  layers:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5"/>',
  coins:'<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v5c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 11v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/>',
  shield:'<path d="M12 3 4 6v5c0 4 3 7 8 10 5-3 8-6 8-10V6l-8-3Z"/><path d="m9 12 2 2 4-4"/>',
  trend:'<path d="m3 17 6-6 4 4 7-8m-5 0h5v5"/>',
  calendar:'<rect x="4" y="6" width="16" height="15" rx="2"/><path d="M8 3v6m8-6v6M4 11h16"/>',
  plus:'<path d="M12 5v14M5 12h14"/>', right:'<path d="m9 6 6 6-6 6"/>', left:'<path d="m15 6-6 6 6 6"/>',
  external:'<path d="M13 5h6v6m0-6-8 8m-1-7H5v13h13v-5"/>',
  compare:'<path d="M4 8h15m-4-4 4 4-4 4m5 4H5m4-4-4 4 4 4"/>',
  sliders:'<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="currentColor"/><circle cx="15" cy="17" r="2" fill="currentColor"/>',
  check:'<path d="m5 12 4 4L19 6"/>', clock:'<circle cx="12" cy="12" r="8"/><path d="M12 8v5l3 2"/>',
  edit:'<path d="m14 6 4 4M5 19l4-1L20 7l-4-4L5 14l-1 6Z"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>', book:'<path d="M4 5h6l2 2 2-2h6v14h-6l-2 2-2-2H4zM12 7v14"/>',
  down:'<path d="m6 9 6 6 6-6"/>', arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>', folder:'<path d="M3 7h7l2 2h9v10H3z"/>',
};
const icon = (name, size=18) => '<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(paths[name]??paths.grid)+'</svg>';
const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const safeUrl = value => {try {const u=new URL(value); return u.protocol==='https:'||u.protocol==='http:' ? u.href : '';} catch{return '';}};
const date = (value, year=false) => new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',...(year?{year:'numeric'}:{}),timeZone:'UTC'}).format(new Date(value+'T12:00:00Z'));
const range = (p, year=true) => p.start.slice(0,7)===p.end.slice(0,7)
  ? Number(p.start.slice(8))+'–'+date(p.end,year) : date(p.start,p.start.slice(0,4)!==p.end.slice(0,4))+' – '+date(p.end,year);
const numeric = (n, digits=0) => new Intl.NumberFormat('en-GB',{maximumFractionDigits:digits}).format(n);
const rp = (n,d=0) => 'Rp'+numeric(n,d);
const statusLabel = {new:'Unreviewed',monitor:'Monitor',reviewed:'Reviewed'};
const sections = [['briefing','Weekly briefing','grid'],['watchlist','Watchlist','watch'],['portfolio','Portfolio','brief'],['valuation','Valuation lab','chart'],['technical','Technical Lab','chart'],['settings','Settings','sliders']];
let data = structuredClone(seed), revision = 0, connection = 'loading', saving = false;
let view = 'briefing', category = 'all', filter = 'all', selected = '';
let heroSeen = false;
let compareOpen = false, mobileOpen = false, valuationTab = 'dcf', holdingSelected = '', toastTimer;

const shell = $('#shell'), dialog = $('#dialog');
const sorted = () => [...data.periods].sort((a,b)=>b.start.localeCompare(a.start));
const current = () => data.periods.find(p=>p.id===selected)??sorted()[0];
const previous = () => sorted().find(p=>p.end<current().start);
const sourceLink = (title,url,cls='link') => safeUrl(url) ? '<a class="'+cls+'" href="'+esc(safeUrl(url))+'" target="_blank" rel="noopener noreferrer">'+esc(title)+' '+icon('external',14)+'</a>' : '';
const button = (text, id, type='secondary', glyph='', extra='') => '<button type="button" class="button '+type+'" data-action="'+id+'" '+extra+'>'+(glyph?icon(glyph,17):'')+esc(text)+'</button>';
const field = (label,name,value='',type='text',attr='') => '<label class="field"><span>'+label+'</span><input type="'+type+'" name="'+name+'" value="'+esc(value)+'" '+attr+'></label>';
const area = (label,name,value='',attr='') => '<label class="field"><span>'+label+'</span><textarea name="'+name+'" rows="3" '+attr+'>'+esc(value)+'</textarea></label>';
const options = (items,current) => items.map(([id,label])=>'<option value="'+esc(id)+'" '+(id===current?'selected':'')+'>'+esc(label)+'</option>').join('');
const choose = (label,name,items,value,attr='') => '<label class="field"><span>'+label+'</span><select name="'+name+'" '+attr+'>'+options(items,value)+'</select></label>';
function notify(message) {
  const t=$('#toast');
  t.innerHTML=icon('check',17)+'<span>'+esc(message)+'</span>';
  t.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>t.classList.remove('visible'),3200);
}

const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const revealEase = 'cubic-bezier(.22,1,.36,1)';
let briefingObserver;

function reveal(selector, {distance=12, duration=420, stagger=45, opacity=.38}={}) {
  if (prefersReducedMotion()) return;
  document.querySelectorAll(selector).forEach((element,index)=>{
    element.animate(
      [{opacity,translate:'0 '+distance+'px'},{opacity:1,translate:'0 0'}],
      {duration,easing:revealEase,delay:Math.min(index,5)*stagger,fill:'backwards'}
    );
  });
}
function revealBriefingOnScroll() {
  if (prefersReducedMotion() || !('IntersectionObserver' in window)) return;
  briefingObserver = new IntersectionObserver((entries,observer)=>{
    for (const {target,isIntersecting} of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      target.animate([{opacity:.48,translate:'0 17px'},{opacity:1,translate:'0 0'}],
        {duration:540,easing:revealEase});
    }
  },{threshold:.12});
  document.querySelectorAll('.brief-main, .brief-side > section, .sources').forEach(element=>briefingObserver.observe(element));
}
let briefingMotionFrame = 0;

function scenePhase(progress, start, end) {
  const t = Math.max(0, Math.min(1, (progress - start) / (end - start)));
  return t*t*(3-2*t);
}

function updateBriefingMotion() {
  briefingMotionFrame = 0;
  const scene = $('.briefing-scene'), hero = $('.hero');
  if (!scene || !hero) return;
  const motion = !prefersReducedMotion();
  const control = hero.querySelector('.scene-brief');
  if (!motion) {
    control.inert=false;
    return;
  }
  const bounds = scene.getBoundingClientRect();
  const progress = Math.min(1, Math.max(0, -bounds.top / Math.max(1, bounds.height - hero.offsetHeight)));
  const phases = {
    'scene-progress': progress,
    'scene-expand': scenePhase(progress,.015,.43),
    'scene-lens': scenePhase(progress,.055,.56),
    'scene-tone': scenePhase(progress,.12,.42),
    'scene-leave': scenePhase(progress,.065,.315),
    'scene-label': scenePhase(progress,.33,.46)*(1-scenePhase(progress,.62,.74)),
    'scene-copy': scenePhase(progress,.375,.515)*(1-scenePhase(progress,.645,.775)),
    'scene-paper': scenePhase(progress,.67,.95),
    'scene-coverage': scenePhase(progress,.765,.97),
  };
  for (const [name, value] of Object.entries(phases)) hero.style.setProperty('--'+name,value.toFixed(4));
  control.inert=phases['scene-coverage']<.9;
}

function queueBriefingMotion() {
  if (view!=='briefing' || briefingMotionFrame) return;
  briefingMotionFrame=requestAnimationFrame(updateBriefingMotion);
}

window.addEventListener('scroll',queueBriefingMotion,{passive:true});
window.addEventListener('resize',queueBriefingMotion,{passive:true});
matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change',queueBriefingMotion);

function render() {
  briefingObserver?.disconnect();
  const session = connection==='ready' ? 'On this browser' : connection==='loading' ? 'Opening archive…' : 'Storage disconnected';
  shell.innerHTML = '<header class="masthead"><a href="#briefing" class="brand" data-view="briefing"><img class="brand-logo" src="./assets/idx-weekly-logo.webp" alt="IDX Weekly" width="640" height="140"></a><button class="icon-button mobile-menu" type="button" data-action="mobile" aria-label="Open menu" aria-expanded="'+mobileOpen+'">'+icon('menu')+'</button><nav class="'+(mobileOpen?'mobile-open':'')+'" aria-label="Primary navigation">'+sections.map(([key,label])=>'<a href="#'+key+'" data-view="'+key+'" class="nav-link '+(key===view?'active':'')+'" '+(key===view?'aria-current="page"':'')+'>'+label+'<span class="nav-indicator" aria-hidden="true"></span></a>').join('')+'</nav><div class="mast-account"><span class="zone"><i></i>'+session+'</span>'+'</div></header><main id="main" class="'+(view==='briefing'?'briefing-page':'inner-page')+'">'+(connection==='error'?'<div class="warning">Storage is unavailable. <button type="button" data-action="retry">Try again</button></div>':'')+({briefing,watchlist,portfolio,valuation,technical,settings}[view])()+'<aside class="archive-notice" aria-label="Data status">Archive &amp; official notices · Weekly updates cover selected official notices. Watchlist quotes are end-of-day data from TradingView, not live prices. Valuation outputs are illustrative, not investment advice.</aside></main>';
  for (const panel of shell.querySelectorAll('details')) {
    panel.classList.add('motion-disclosure');
    const summary = panel.querySelector(':scope > summary');
    if (!summary || summary.nextElementSibling?.classList.contains('company-news-body')) continue;
    const body = document.createElement('div');
    body.className = 'disclosure-body';
    while (summary.nextSibling) body.append(summary.nextSibling);
    panel.append(body);
  }
  if (view==='valuation') fillValuationPrice();
  if (view==='technical') {
    const lab = shell.querySelector('#technical-lab');
    import('./assets/wyckoff/lab.mjs?v=1').then(({mountTechnicalLab})=>{
      if(lab?.isConnected) mountTechnicalLab(lab);
    }).catch(()=>{
      if(lab?.isConnected) lab.textContent='Technical Lab did not load. Refresh the page to try again.';
    });
  }
  if (view==='watchlist') { fillWatchCards(); fillCompanyNews(); }
  if (view==='watchlist' || view==='briefing') fillWatchPrices();
  queueBriefingMotion();
  if (view==='briefing' && !heroSeen && connection!=='loading') {
    heroSeen=true;
    revealBriefingOnScroll();
  }
}

function heading(title,description,action='') {
  return '<div class="page-heading"><div><h1>'+title+'</h1><p>'+description+'</p></div>'+action+'</div>';
}

const fullDate = new Intl.DateTimeFormat('en-GB', {day:'numeric', month:'long', year:'numeric', timeZone:'UTC'});
function longRange(period) {
  const start = fullDate.format(new Date(period.start+'T12:00:00Z'));
  const end = fullDate.format(new Date(period.end+'T12:00:00Z'));
  return (period.start.slice(0,7)===period.end.slice(0,7) ? Number(period.start.slice(-2)) : start)+'–'+end;
}

function briefing() {
  const p=current(), prior=previous(), periods=sorted(), pos=periods.indexOf(p);
  const reviewed=p.items.filter(i=>i.status==='reviewed').length;
  const monitored=p.items.filter(i=>i.status==='monitor').length;
  const listed = p.items.filter(i=>(category==='all'||i.category===category)&&(filter==='all'||i.status===filter)).sort((a,b)=>b.date.localeCompare(a.date));
  const highlights = [...p.items].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,3);
  const highlightPanel = '<aside class="scene-highlights" aria-label="Developments this week"><h3>This week’s developments</h3>'
    +(highlights.length ? '<ol>'+highlights.map(item=>'<li><span>'+esc(item.ticker)+' · '+date(item.date)+'</span><strong>'+esc(item.title)+'</strong></li>').join('')+'</ol>'
      : '<p>No developments recorded for this period.</p>')+'</aside>';
  return '<div class="briefing-scene"><section class="hero '+(connection==='loading'?'hero-awaiting':heroSeen?'':'hero-enter')+'" aria-label="Weekly briefing">'
    +'<div class="hero-depth" aria-hidden="true"><div class="hero-photo"></div></div><div class="scene-paper" aria-hidden="true"></div>'
    +'<div class="hero-content"><div class="hero-intro-copy"><div class="hero-label">INDONESIA STOCK EXCHANGE</div><h1><span class="hero-line"><span>The Weekly</span></span><span class="hero-line"><span>Briefing<span class="hero-period">.</span></span></span></h1><p>Market developments through a value investor’s lens.</p></div><time class="hero-intro-date" datetime="'+esc(p.end)+'">'+esc(longRange(p))+'</time></div>'
    +'<div class="scene-copy" aria-hidden="true"><span>INDONESIA STOCK EXCHANGE</span><p>'+range(p)+'</p></div>'
    +'<div class="scene-brief"><div class="hero-coverage"><div class="hero-label">'+icon('calendar',15)+' ARCHIVE · JAKARTA TIME</div><h2>'+range(p)+'</h2><p>'+(prior?'Previous week · '+range(prior):'No previous period')+'</p><div class="hero-counts"><div><strong>'+p.items.length+'</strong><small>Recorded</small></div><div><strong>'+monitored+'</strong><small>Monitoring</small></div><div><strong>'+reviewed+'</strong><small>Reviewed</small></div></div>'
    +'<div class="hero-actions">'+button('Compare weeks','compare','hero-button','compare','aria-expanded="'+compareOpen+'" aria-controls="week-comparison"')+button('New period','new-period','hero-link','plus')+'</div></div>'+highlightPanel+'</div>'
    +'<a href="#market-developments" class="hero-scroll">Skip to briefing</a>'
    +'<span class="hero-progress" aria-hidden="true"></span></section></div>'
    +'<div class="period-toolbar"><div class="period-step"><button type="button" data-action="older" class="icon-button" aria-label="Older period" '+(pos===periods.length-1?'disabled':'')+'>'+icon('left',15)+'</button><label class="period-select">'+icon('calendar',16)+'<select id="period-select" aria-label="Select coverage period">'+options(periods.map(period=>[period.id,range(period)]),p.id)+'</select></label><button type="button" data-action="newer" class="icon-button" aria-label="Newer period" '+(pos===0?'disabled':'')+'>'+icon('right',15)+'</button></div><button type="button" class="text-button" data-action="notes">'+icon('edit',15)+' Period notes</button>'+button('Edit dates','edit-period','secondary','calendar')+'</div>'
    +(compareOpen?comparison(p,prior):'')
    +thesisQueue(p)
    +'<div class="brief-grid" id="market-developments" tabindex="-1"><div class="brief-main"><div class="section-heading"><div><h2>Market developments</h2><p>'+listed.length+(listed.length===1?' development':' developments')+'</p></div>'+button('Add development','new-item','primary','plus')+'</div><div class="filters" aria-label="Filter by topic"><button class="chip '+(category==='all'?'on':'')+'" data-category="all" aria-pressed="'+(category==='all')+'">All</button>'+categories.map(([id,title])=>'<button class="chip '+(category===id?'on':'')+'" data-category="'+id+'" aria-pressed="'+(category===id)+'">'+title+'</button>').join('')+'</div><div class="event-list">'+(listed.length?listed.map(eventCard).join(''):'<div class="empty">'+icon('folder',25)+'<strong>No items match this filter</strong><p>Add a development from a source you have verified.</p></div>')+'</div><div class="filter-footer"><label>Status <select id="status-filter">'+options([['all','All statuses'],...Object.entries(statusLabel)],filter)+'</select></label></div></div><aside class="brief-side"><section class="panel checklist"><div class="panel-heading"><div><h3>Research checklist</h3><p>'+p.checks.length+' of '+categories.length+' topics checked</p></div><span class="glyph blue">'+icon('check',17)+'</span></div>'+[...categories].sort((a,b)=>Number(data.priorities.includes(b[0]))-Number(data.priorities.includes(a[0]))).map(([id,title,glyph,color,help])=>'<label class="check-row"><span class="glyph '+color+'">'+icon(glyph,16)+'</span><span><strong>'+title+(data.priorities.includes(id)?' <i class="priority-dot" title="Priority topic"></i>':'')+'</strong><small>'+help+'</small></span><input aria-label="'+title+' checked" type="checkbox" data-check="'+id+'" '+(p.checks.includes(id)?'checked':'')+'></label>').join('')+'</section><section class="panel side-watch"><div class="panel-heading"><div><h3>Watchlist</h3><p>'+data.watch.length+(data.watch.length===1?' stock':' stocks')+' tracked</p></div><button class="icon-button" data-action="watchlist" aria-label="Open watchlist">'+icon('arrow',17)+'</button></div>'+data.watch.map(w=>'<button class="ticker-row" data-watch-ticker="'+esc(w.ticker)+'"><span class="ticker">'+esc(w.ticker)+'</span><span>'+esc(w.name)+'</span><span class="stock-price compact" data-price-ticker="'+esc(w.ticker)+'"></span>'+icon('right',14)+'</button>').join('')+'</section></aside></div>'
    + (p.coverage?.length ? '<section class="panel padded sources"><details><summary>Ticker coverage</summary><ul>'+p.coverage.map(entry=>'<li><strong>'+esc(entry.ticker)+'</strong> · '+esc(entry.status)+(entry.url?' · '+sourceLink(entry.source||'Source',entry.url):'')+'</li>').join('')+'</ul></details></section>' : '')
    +'<section class="sources"><div class="section-heading"><div><h2>Primary sources</h2></div></div><div class="source-grid">'+sourceList.map(([name,description,url,glyph])=>'<a class="source-card" href="'+url+'" target="_blank" rel="noopener noreferrer"><span class="glyph blue">'+icon(glyph,17)+'</span><span><strong>'+name+'</strong><small>'+description+'</small></span>'+icon('external',15)+'</a>').join('')+'</div></section>';
}
function comparison(p, prior) {
  const count=(period,key)=>period.items.filter(i=>i.category===key).length;
  return '<section class="panel compare-panel" id="week-comparison"><div class="panel-heading"><div><h3>Week-over-week comparison</h3><p>Recorded items by topic</p></div></div>'+(prior?'<div class="table-scroll"><table><thead><tr><th>Topic</th><th>'+range(p)+'</th><th>'+range(prior)+'</th><th>Change</th></tr></thead><tbody>'+categories.map(([id,name])=>{const now=count(p,id), then=count(prior,id), delta=now-then;return '<tr><th>'+name+'</th><td>'+now+'</td><td>'+then+'</td><td>'+(delta>0?'+':'')+delta+'</td></tr>';}).join('')+'</tbody></table></div><div class="note-pair"><div><strong>Current period notes</strong><p>'+esc(p.notes||'No notes yet.')+'</p></div><div><strong>Previous period notes</strong><p>'+esc(prior.notes||'No notes yet.')+'</p></div></div><div class="note-pair"><div><strong>Current developments</strong>'+p.items.map(i=>'<p>'+esc(i.ticker+' · '+i.title)+'</p>').join('')+'</div><div><strong>Previous developments</strong>'+prior.items.map(i=>'<p>'+esc(i.ticker+' · '+i.title)+'</p>').join('')+'</div></div>':'<p class="muted">Add a prior period to compare coverage.</p>')+'</section>';
}
function eventCard(i) {
  const [,label,glyph,color]=categories.find(c=>c[0]===i.category);
  return '<article class="event"><div class="event-top"><div class="event-meta"><span class="glyph '+color+'">'+icon(glyph,17)+'</span><span class="tag '+color+'">'+label+'</span><span class="mini-ticker">'+esc(i.ticker)+'</span><span class="event-date">'+date(i.date)+'</span></div><button class="icon-button event-edit" data-item="'+esc(i.id)+'" aria-label="Edit '+esc(i.title)+'">'+icon('edit',16)+'</button></div><h3>'+esc(i.title)+'</h3><p class="fact-preview">'+esc(i.fact)+'</p><details><summary>Facts, analysis & impact '+icon('down',15)+'</summary><div class="event-detail"><div><strong>Facts</strong><p>'+esc(i.fact)+'</p></div><div><strong>Analysis</strong><p>'+esc(i.analysis||'No analysis yet.')+'</p></div><div class="impact"><strong>Why it matters</strong><p>'+esc(i.why||'No impact notes yet.')+'</p></div></div></details><div class="event-bottom">'+sourceLink(i.source||'Open source',i.url)+'<label class="status '+i.status+'"><span></span><select aria-label="Status '+esc(i.title)+'" data-status="'+esc(i.id)+'">'+options(Object.entries(statusLabel),i.status)+'</select></label></div></article>';
}
const issuerProfiles = new Map();
const profileRequests = new Map();

function withIssuerProfile(stock) {
  const profile = issuerProfiles.get(stock.ticker);
  return {...stock,sector:stock.sector||profile?.sector||'',industry:stock.industry||profile?.industry||'',
    url:safeUrl(stock.url)||safeUrl(profile?.url)};
}

function issuerDescription(stock) {
  const details = [stock.sector,stock.industry].filter(Boolean);
  return esc(details.join(' · ')||'Sector unavailable');
}

function issuerLinks(stock) {
  if (stock.url) return sourceLink('Issuer website',stock.url);
  if (/^[A-Z]{4}$/.test(stock.ticker)) {
    return sourceLink('Company profile','https://stockanalysis.com/quote/idx/'+stock.ticker+'/company/');
  }
  return '';
}

function getIssuerProfile(ticker) {
  if (issuerProfiles.has(ticker)) return Promise.resolve(issuerProfiles.get(ticker));
  if (!/^[A-Z]{4}$/.test(ticker)) return Promise.resolve({});
  if (!profileRequests.has(ticker)) {
    const request = fetch('/api/idx-profile/'+ticker).then(async response=>{
      if (!response.ok) return {};
      const profile=await response.json();
      if (profile.sector || profile.industry || profile.url) issuerProfiles.set(ticker,profile);
      return profile;
    }).catch(()=>({})).finally(()=>profileRequests.delete(ticker));
    profileRequests.set(ticker,request);
  }
  return profileRequests.get(ticker);
}

async function fillWatchCards() {
  const cards = data.watch;
  for (let i=0;i<cards.length;i+=4) {
    if (view!=='watchlist') return;
    await Promise.all(cards.slice(i,i+4).map(async ({ticker})=>{
      const card = document.getElementById('watch-'+ticker);
      if (!card || card.dataset.profileRequested) return;
      card.dataset.profileRequested='true';
      await getIssuerProfile(ticker);
      const stock=data.watch.find(entry=>entry.ticker===ticker);
      if (!stock || !card.isConnected) return;
      const display=withIssuerProfile(stock);
      card.querySelector('.issuer-description').innerHTML=issuerDescription(display);
      card.querySelector('.issuer-links').innerHTML=issuerLinks(display);
    }));
  }
}

// Dated, independently checked closes remain visible without the quote provider.
// These reference points are not live data and never feed portfolio calculations.
const knownCloses = Object.freeze({
  BBCA:[6100,'2026-12-04','https://jalavest.com/stocks/bbca','Jalavest'],
  BBRI:[3100,'2026-12-04','https://investsaham.com/ihsg/stocks/BBRI','InvestSaham'],
  BMRI:[4000,'2026-12-04','https://jalavest.com/stocks/bmri','Jalavest'],
  UNTR:[24575,'2026-12-04','https://saham.ijoy.co.id/saham/UNTR','JOY'],
  ITMG:[24950,'2026-12-04','https://saham.ijoy.co.id/saham/ITMG','JOY']
});
function officialQuote(ticker){
  if (!/^[A-Z]{4}$/.test(ticker)) return '';
  const tv='https://www.tradingview.com/symbols/IDX-'+ticker+'/';
  const stockbit='https://stockbit.com/symbol/'+ticker;
  const close=knownCloses[ticker];
  const date=close ? new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(close[1]+'T00:00:00Z')) : '';
  const archived=close && Date.now()-Date.parse(close[1]+'T00:00:00+07:00')>7*86400000;
  const reference=close ? '<div class="quote-reference"><strong>Rp'+new Intl.NumberFormat('id-ID').format(close[0])+'</strong><small>'
      +(archived?'Archived close':'Verified close')+' · '+date+' · <a href="'+close[2]+'" target="_blank" rel="noopener noreferrer">'+close[3]+'</a></small></div>' : '';
  // Match the official Single Ticker initializer; use a cross-origin frame
  // so the provider cannot access local notes, theses or holdings.
  const config=encodeURIComponent(JSON.stringify({
    symbol:'IDX:'+ticker,width:'100%',height:69,colorTheme:'light',isTransparent:true,
    utm_source:location.hostname,utm_medium:'widget_new',utm_campaign:'single-quote',
    'page-uri':location.host+location.pathname
  }));
  return '<div class="official-quote">'+reference+'<p class="quote-source">Automatic end-of-day quote</p>'
    +'<iframe title="'+ticker+' end-of-day quote from TradingView" loading="lazy" scrolling="no" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="strict-origin" src="https://www.tradingview-widget.com/embed-widget/single-quote/?locale=en#'+config+'"></iframe>'
    +'<div class="quote-links"><a href="'+tv+'" rel="noopener noreferrer" target="_blank">TradingView '+icon('external',13)+'</a>'
    +'<a href="'+stockbit+'" rel="noopener noreferrer" target="_blank">Stockbit '+icon('external',13)+'</a></div></div>';
}

function fillWatchPrices() {
  for(const slot of document.querySelectorAll('[data-price-ticker]')){
    const ticker=slot.dataset.priceTicker;
    if(!/^[A-Z]{4}$/.test(ticker)){slot.textContent='Quote unavailable';continue;}
    if(!slot.classList.contains('compact')){slot.innerHTML=officialQuote(ticker);continue;}
    // The briefing's compact watch rows navigate to Watchlist instead of
    // implying that the old stored close is still the current quote.
    slot.innerHTML='<small>View quote</small>';
  }
}

// Keep the native disclosure as the fallback when motion is reduced.
const disclosureAnimations = new WeakMap();
shell.addEventListener('click', event => {
  const summary = event.target.closest('.motion-disclosure > summary');
  if (!summary || matchMedia('(prefers-reduced-motion: reduce)').matches ||
      CSS.supports('selector(details::details-content) and (interpolate-size: allow-keywords)')) return;

  const panel = summary.parentElement;
  const body = summary.nextElementSibling;
  if (!body.animate) return;
  event.preventDefault();
  const previous = disclosureAnimations.get(panel);
  const opening = previous ? !previous.opening : !panel.open;
  const from = panel.open ? body.getBoundingClientRect().height : 0;
  previous?.animation.cancel();
  panel.open = true;
  panel.classList.toggle('closing', !opening);
  const animation = body.animate([{height:from+'px'}, {height:(opening ? body.getBoundingClientRect().height : 0)+'px'}],
    {duration:320,easing:'cubic-bezier(.22,.8,.25,1)'});
  disclosureAnimations.set(panel,{animation,opening});
  animation.onfinish = () => {
    panel.open = opening;
    panel.classList.remove('closing');
    disclosureAnimations.delete(panel);
  };
});

const companyNewsRequests = new Map();
function getCompanyNews(ticker) {
  const cached = companyNewsRequests.get(ticker);
  if (cached && cached.until > Date.now()) return cached.request;
  const entry = {until:Date.now()+300000};
  entry.request = fetch('/api/idx-news/'+encodeURIComponent(ticker))
    .then(response => response.ok ? response.json() : null).catch(() => null)
    .then(result => {
      if (!result) entry.until = Date.now()+30000;
      return result;
    });
  companyNewsRequests.set(ticker,entry);
  return entry.request;
}

async function fillCompanyNews() {
  const slots = [...document.querySelectorAll('[data-news-ticker]')];
  for (let i=0;i<slots.length;i+=4) {
    await Promise.all(slots.slice(i,i+4).map(async slot => {
      if (!slot.isConnected) return;
      const result = await getCompanyNews(slot.dataset.newsTicker);
      if (!slot.isConnected) return;
      if (!result?.items?.length) {
        slot.textContent = result ? 'No published coverage for this ticker yet.' : 'Company news is temporarily unavailable.';
        return;
      }
      slot.innerHTML = (result.mode === 'published' ? '<small>Published coverage</small>' : '')+'<ul>'+result.items.map(article =>
        '<li>'+sourceLink(article.title,article.link)+'<small>'+esc(article.source)+' · '+esc(date(article.date,true))+'</small></li>'
      ).join('')+'</ul>';
    }));
  }
}

let thesisQueueOpen = false;
const thesisLabel = key => thesisDecisions.find(([value])=>value===key)?.[1] ?? 'Review needed';
const thesisEditControl = (ticker, label) => button(label,'edit-thesis','secondary','', 'data-thesis-ticker="'+esc(ticker)+'"');

document.addEventListener('toggle', event=>{
  if (event.target.id==='thesis-reviews' && event.target.isConnected) thesisQueueOpen=event.target.open;
}, true);

function thesisCard(stock) {
  if (connection!=='ready') return '';
  const thesis = data.theses?.[stock.ticker];
  if (!thesis) return '<div class="thesis-card">'+thesisEditControl(stock.ticker,'Add investment thesis')+'</div>';
  return '<details class="thesis-card watch-history"><summary>Investment thesis</summary><div class="thesis-card-content">'
    +'<p>'+esc(thesis.statement)+'</p>'
    +(thesis.metrics.length ? '<ul>'+thesis.metrics.map(metric=>'<li>'+esc(metric.label)
      +' <small>· '+(metric.direction==='higher'?'Higher supports thesis':'Lower supports thesis')+'</small></li>').join('')+'</ul>' : '')
    +(thesis.invalidation ? '<p><strong>Revisit if</strong> '+esc(thesis.invalidation)+'</p>' : '')
    +'<div class="thesis-actions">'+thesisEditControl(stock.ticker,'Edit thesis')
    +button('Weekly thesis review','thesis-briefing','secondary')+'</div></div></details>';
}

function thesisQueue(period) {
  if (connection!=='ready') return '';
  const tracked = new Set(data.watch.filter(stock=>data.theses?.[stock.ticker]).map(stock=>stock.ticker));
  const items = period.items.filter(item=>tracked.has(item.ticker)).sort((a,b)=>b.date.localeCompare(a.date));
  const reviewed = items.filter(item=>data.thesisReviews?.[thesisReviewKey(period,item)]).length;
  const description = !tracked.size ? 'Add a thesis in Watchlist to review developments against it.'
    : !items.length ? 'No published or recorded developments for your theses in this period.'
    : (items.length-reviewed)+' pending · '+reviewed+' reviewed';
  return '<details class="thesis-queue" id="thesis-reviews" '+(thesisQueueOpen?'open':'')+'>'
    +'<summary><span><strong>Thesis review</strong><small>'+esc(description)+'</small></span></summary>'
    +'<div class="thesis-queue-content">'+(!tracked.size ? button('Open Watchlist','watchlist')
      : items.map(item=>{
        const review = data.thesisReviews?.[thesisReviewKey(period,item)];
        const suggestion = suggestThesisImpact(data.theses[item.ticker],item);
        const impact = review?.decision || suggestion.impact;
        return '<article class="thesis-review"><div><div class="thesis-meta"><strong>'+esc(item.ticker)+'</strong> · '+date(item.date)
          +' · '+(review?'Reviewed':impact?'Suggested':'Pending')+'</div><h3>'+esc(item.title)+'</h3>'
          +'<p>'+esc(review?.reason || suggestion.reason)+'</p>'+sourceLink(item.source||'Open source',item.url)+'</div>'
          +'<div class="thesis-review-controls"><span class="thesis-impact" data-impact="'+impact+'">'+thesisLabel(impact)+'</span>'
          +button(review?'Edit review':'Review impact','review-thesis','secondary','', 'data-thesis-item="'+esc(item.id)+'"')+'</div></article>';
      }).join(''))+'</div></details>';
}

function editThesis(ticker) {
  if (connection!=='ready' || !data.watch.some(stock=>stock.ticker===ticker)) return;
  const thesis=data.theses?.[ticker];
  const metrics=Array.from({length:3},(_,index)=>{
    const metric=thesis?.metrics[index];
    return '<div class="fields two">'+field('Metric '+(index+1),'metric'+index,metric?.label,'text','maxlength="80"')
      +choose('What supports your thesis?','direction'+index,[['higher','Higher'],['lower','Lower']],metric?.direction??'higher')+'</div>';
  }).join('');
  openForm('thesis',ticker+' investment thesis',
    '<input type="hidden" name="ticker" value="'+esc(ticker)+'">'
    +area('Why this investment makes sense','statement',thesis?.statement,'required maxlength="1500"')
    +area('What would make you reconsider?','invalidation',thesis?.invalidation,'maxlength="800"')
    +'<p class="field-note thesis-form-note">Track up to three metrics. If a briefing explicitly reports a move in a metric, the workspace suggests an impact based on the direction you choose.</p>'
    +metrics);
}

function editThesisReview(item) {
  const thesis=item && data.theses?.[item.ticker];
  if (connection!=='ready' || !thesis) return;
  const review=data.thesisReviews?.[thesisReviewKey(current(),item)];
  const suggestion=suggestThesisImpact(thesis,item);
  openForm('thesis-review',item.ticker+' thesis review',
    '<input type="hidden" name="itemId" value="'+esc(item.id)+'">'
    +'<div class="thesis-evidence"><strong>'+esc(item.title)+'</strong><p>'+esc(item.fact)+'</p>'
    +sourceLink(item.source||'Open source',item.url)+'</div>'
    +'<div class="thesis-evidence"><strong>Your thesis</strong><p>'+esc(thesis.statement)+'</p>'
    +(thesis.invalidation?'<p><strong>Revisit if</strong> '+esc(thesis.invalidation)+'</p>':'')+'</div>'
    +'<p class="field-note thesis-form-note">'+esc(suggestion.reason)+'</p>'
    +'<label class="field"><span>Thesis impact</span><select required name="decision">'
    +options([['','Choose impact'],...thesisDecisions],review?.decision??suggestion.impact)+'</select></label>'
    +area('Reason for your decision','reason',review?.reason??(suggestion.impact?suggestion.reason:''),'required maxlength="800"'));
}

function watchlist() {
  return heading('Watchlist',data.watch.length+(data.watch.length===1?' company tracked':' companies tracked'),button('Add stock','new-watch','primary','plus'))
    +'<div class="watch-register">'+(data.watch.length?data.watch.map(stock=>{
      const w=withIssuerProfile(stock);
      const items=sorted().flatMap(p=>p.items.filter(i=>i.ticker===w.ticker)).sort((a,b)=>b.date.localeCompare(a.date));
      return '<section class="watch-card" id="watch-'+esc(w.ticker)+'"><div class="watch-issuer"><div class="panel-heading"><span class="ticker">'+esc(w.ticker)+'</span><button class="icon-button" data-edit-watch="'+esc(w.ticker)+'" aria-label="Edit '+esc(w.ticker)+'">'+icon('edit',16)+'</button></div><h2>'+esc(w.name)+'</h2><p class="issuer-description">'+issuerDescription(w)+'</p><div class="issuer-links">'+issuerLinks(w)+'</div></div><div class="stock-price" data-price-ticker="'+esc(w.ticker)+'"></div><div class="watch-coverage"><div class="watch-latest"><strong>Latest development</strong><p>'+esc(items[0]?.title||'No recorded developments.')+'</p></div>'+'<details class="watch-history"><summary>Coverage history ('+items.length+')</summary>'
        +(items.length
          ?items.map(i=>'<p>'+date(i.date,true)+' · '+esc(i.title)+'</p>').join('')
          :'<p>No briefing entries recorded for this ticker yet.</p>')+'</details>'+'</div><details class="company-news watch-history"><summary>Company news</summary><div class="company-news-body"><div data-news-ticker="'+esc(w.ticker)+'" aria-live="polite">Loading news…</div><a class="company-news-more" href="https://news.google.com/search?q='+encodeURIComponent('"'+w.ticker+'" saham')+'&amp;hl=id&amp;gl=ID&amp;ceid=ID%3Aid" target="_blank" rel="noopener noreferrer">More news</a></div></details>'+thesisCard(w)+'</section>';
    }).join(''):'<div class="empty">Your watchlist is empty.</div>')+'</div>';
}
function portfolio() {
  const selectedHolding=data.holdings.find(h=>h.ticker===holdingSelected)??data.holdings[0];
  const total=data.holdings.reduce((sum,h)=>sum+h.lots*h.basis*100,0);
  return heading('Portfolio','Track your positions and model how an additional purchase changes your cost basis.',button('Add holding','new-holding','primary','plus'))
   +'<div class="brief-grid portfolio-grid"><section class="panel padded"><div class="panel-heading"><div><h3>Holdings</h3><p>'+data.holdings.length+' positions · Cost basis '+rp(total)+'</p></div><span class="glyph blue">'+icon('brief',17)+'</span></div>'
   +(data.holdings.length?'<div class="table-scroll"><table><thead><tr><th>Stock</th><th>Lot</th><th>Average cost</th><th>Cost basis</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>'+data.holdings.map(h=>'<tr><th>'+esc(h.ticker)+'</th><td>'+numeric(h.lots)+'</td><td>'+rp(h.basis,2)+'</td><td>'+rp(h.lots*h.basis*100)+'</td><td><button class="icon-button" data-edit-holding="'+esc(h.ticker)+'" aria-label="Edit '+esc(h.ticker)+'">'+icon('edit',16)+'</button></td></tr>').join('')+'</tbody></table></div>':'<div class="empty">'+icon('brief',25)+'<strong>No holdings yet</strong><p>Enter positions from your brokerage statement to use the calculator.</p></div>')+'</section><section class="panel padded"><div class="panel-heading"><div><h3>Average-down calculator</h3><p>1 lot = 100 shares. Purchases are modeled in IDR.</p></div><span class="glyph green">'+icon('coins',17)+'</span></div>'
   +(selectedHolding?'<form id="average-form">'+choose('Holding','ticker',data.holdings.map(h=>[h.ticker,h.ticker]),selectedHolding.ticker)+'<p class="holding-context">'+numeric(selectedHolding.lots)+' lot · Average '+rp(selectedHolding.basis,2)+'</p><div class="fields two">'+field('Additional lots','lots','','number','min="1" step="1" required')+field('Buy price per share','price','','number','min="0.01" step="any" required')+'</div>'+field('Buy fee (%)','fee',0,'number','min="0" max="100" step="any" required')+'<div id="average-result" class="calc-result">Enter your planned purchase to see the new average cost.</div></form>':'<div class="empty"><p>Add a holding to populate the current lots and cost basis.</p></div>')+'</section></div>';
}
const defaults = {fcf:1000,growth:5,wacc:11,terminal:3,debt:500,shares:1000,years:5,market:1800,growthRange:4,discountRange:2,eps:120,bvps:900,multiple:12,pb:1.7,ebitda:1400,evmultiple:8,bankBook:1000,bankRoe:15,bankCost:12,bankGrowth:5};
const metricHelp = {
  fcf:'Free cash flow to the firm after operating costs, tax, reinvestment, and working capital. Higher starting FCFF raises the modeled enterprise value, all else equal.',
  growth:'Annual FCFF growth over the forecast period. Higher growth raises projected cash flows and the final-year cash flow that anchors terminal value.',
  wacc:'Weighted average cost of capital, used to discount future cash flows. A higher WACC lowers present value and must stay above terminal growth.',
  terminal:'Long-run annual growth after the forecast period. Higher terminal growth raises terminal value, especially when it approaches WACC.',
  debt:'Debt minus cash. Subtract it from enterprise value to reach equity value. Negative net debt means net cash.',
  shares:'Use diluted shares outstanding if available. More shares divide the same equity value into a lower value per share.',
  years:'Years of explicit cash-flow forecasts before terminal growth begins. Use a horizon that reflects how long the company takes to reach steady state.',
  market:'Reference share price for comparing model estimates with the market. Changing it does not change the estimated fair value.',
  eps:'Earnings per share. Multiply normalized positive EPS by a justified target P/E to estimate equity value per share.',
  multiple:'Price divided by earnings per share. A higher target P/E raises implied value. Compare companies with similar growth, risk, and earnings quality.',
  bvps:'Common equity divided by shares. For banks, consider book value alongside sustainable return on equity and asset quality.',
  pb:'Price divided by book value per share. A higher target P/B raises implied price. Sustainable ROE relative to the cost of equity helps explain the multiple.',
  ebitda:'Earnings before interest, tax, depreciation, and amortization. EBITDA can differ substantially from free cash flow in capital-intensive businesses.',
  evmultiple:'Enterprise value divided by EBITDA. Apply the target multiple, subtract net debt, then divide by shares. Usually unsuitable for banks.',
  growthRange:'Maximum deviation in percentage points from your base growth assumption. A wider range generally increases valuation uncertainty.',
  discountRange:'Maximum deviation in percentage points from base WACC. Low WACC draws can create a right tail, especially near terminal growth. Growth and WACC draws are independent in this model.',
  bankBook:'Common equity attributable to shareholders divided by ordinary shares. Use figures from the same reporting date.',
  bankRoe:'Sustainable return on beginning common equity. Normalize credit costs and margins over a full cycle.',
  bankCost:'The annual return common shareholders require in nominal IDR. This rate must exceed long-run book growth.',
  bankGrowth:'Long-run annual growth in book value. The model assumes that retained earnings fund this growth.',
  modelBank:'A stable-growth equity model that links book value, sustainable ROE, cost of equity and retained earnings.',
  modelDcf:'Discounted cash flow (DCF) estimates the value of future cash flows today. Growth increases projected cash flow and WACC discounts it. FCFF-based DCF is generally better suited to nonfinancial businesses.',
  modelMultiples:'Relative valuation estimates prices from financial metrics and a target multiple. Peer quality, growth, returns, and risk help justify the multiple.',
  modelMonte:'Each scenario draws independent growth and WACC values from symmetric triangular distributions and recalculates DCF. Results describe these assumptions. They are conditional model outcomes.',
  p10:'Ten percent of accepted modeled values fall at or below this level.',
  p50:'The median accepted modeled value. Half of accepted draws lie on each side.',
  p90:'Ninety percent of accepted modeled values fall at or below this level.',
  above:'Share of valid draws above your reference price under the chosen assumptions.',
};
function help(label,key) {
  return '<span class="help"><button type="button" class="help-button" aria-label="About '+esc(label)+'" aria-describedby="tip-'+key+'" aria-expanded="false" data-tip>?</button><span class="help-tip" id="tip-'+key+'" role="tooltip">'+metricHelp[key]+'</span></span>';
}
const modelField = (label,key,m,attr='')=>'<div class="model-field">'+field(label,key,m[key],'number','step="any" required '+attr)+help(label,key)+'</div>';
const models = {
  dcf:['Discounted cash flow','Discount projected FCFF and terminal value to estimate equity value per share.','modelDcf'],
  multiples:['Valuation multiples','Estimate prices from earnings, book value, and EBITDA using your target multiples.','modelMultiples'],
  bank:['Bank valuation','Estimate the justified P/B and the return on equity implied by the reference price.','modelBank'],
  monte:['Monte Carlo simulation','Draw 2,500 growth and WACC scenarios and calculate a fresh DCF for each.','modelMonte'],
};
let monteRun = null;
let valuationTicker = '';
const valuationDrafts = new Map();

function fillValuationPrice() {
  const status = $('#valuation-quote');
  if (!valuationTicker || !status || !/^[A-Z]{4}$/.test(valuationTicker)) return;
  status.innerHTML='Enter an IDR reference price manually. '+sourceLink(
    'View '+valuationTicker+' quote','https://www.tradingview.com/symbols/IDX-'+valuationTicker+'/');
}

function technical() {
  return heading('Technical Lab','Explore daily price and volume with a rule-based Wyckoff scanner.')
    +'<div id="technical-lab" class="wy-lab">Loading scanner…</div>';
}

function valuation() {
  if (!data.watch.some(stock => stock.ticker === valuationTicker)) valuationTicker = '';
  const saved = valuationTicker ? data.models?.byTicker?.[valuationTicker] : data.models?.assumptions;
  const baseline = valuationTicker ? {years:5} : defaults;
  const m = {...baseline,...saved,...valuationDrafts.get(valuationTicker)};
  const issuerSelect = '<div class="valuation-issuer"><label class="field"><span>Company</span><select id="valuation-ticker">'
    +'<option value="">Standalone example</option>'+data.watch.map(stock=>'<option value="'+esc(stock.ticker)+'"'
      +(stock.ticker===valuationTicker?' selected':'')+'>'+esc(stock.ticker+' · '+stock.name)+'</option>').join('')
    +'</select></label><p class="field-note" id="valuation-quote" role="status">'
    +(valuationTicker?'Loading weekly close…':'Choose a company from your watchlist to value it separately.')+'</p></div>';
  const dcfFields = modelField('Latest FCFF (IDR bn)','fcf',m)+modelField('FCFF growth (%)','growth',m,'min="-99.99" max="200"')+modelField('WACC (%)','wacc',m,'min="0.01" max="100"')+modelField('Terminal growth (%)','terminal',m,'min="-99.99" max="100"')+modelField('Net debt (IDR bn)','debt',m)+modelField('Shares outstanding (millions)','shares',m,'min="0.001"')+modelField('Forecast years','years',m,'min="1" max="15"')+modelField('Reference price (IDR)','market',m,'min="0.01"');
  const multipFields = modelField('EPS (IDR/share)','eps',m)+modelField('Target P/E (×)','multiple',m,'min="0.01"')+modelField('BVPS (IDR/share)','bvps',m)+modelField('Target P/B (×)','pb',m,'min="0.01"')+modelField('EBITDA (IDR bn)','ebitda',m)+modelField('Target EV/EBITDA (×)','evmultiple',m,'min="0.01"')+modelField('Net debt (IDR bn)','debt',m)+modelField('Shares outstanding (millions)','shares',m,'min="0.001"')+modelField('Reference price (IDR)','market',m,'min="0.01"');
  const bankFields = modelField('Common book value (IDR/share)','bankBook',m,'min="0.01"')
    +modelField('Sustainable ROE (%)','bankRoe',m,'min="0.01"')
    +modelField('Cost of equity (%)','bankCost',m,'min="0.01"')
    +modelField('Long-run book growth (%)','bankGrowth',m,'min="0"')
    +modelField('Reference price (IDR)','market',m,'min="0.01"');
  const fields = {dcf:dcfFields,multiples:multipFields,bank:bankFields,monte:dcfFields};
  const [title,description,info]=models[valuationTab];
  return heading('Valuation lab','Estimate value, compare it with the market, and see which assumptions matter.',button('How to use','valuation-guide','secondary'))
    +issuerSelect+'<div class="tabs">'+[['dcf','DCF'],['multiples','Multiples'],['bank','Bank valuation'],['monte','Monte Carlo']].map(([key,label])=>'<button class="chip '+(valuationTab===key?'on':'')+'" data-val="'+key+'" aria-pressed="'+(valuationTab===key)+'">'+label+'</button>').join('')+'</div><div class="brief-grid valuation-grid"><section class="panel padded"><div class="panel-heading"><div><h3>'+title+' '+help(title,info)+'</h3><p>'+description+'</p></div></div><form id="model-form"><div class="fields two">'+fields[valuationTab]+(valuationTab==='monte'?modelField('Growth range (± pp)','growthRange',m,'min="0" max="100"')+modelField('WACC range (± pp)','discountRange',m,'min="0" max="100"'):'')+'</div><div class="form-actions inline">'+(valuationTab==='monte'?button('Run simulation','resimulate','primary','trend'):'')+'<button class="button '+(valuationTab==='monte'?'secondary':'primary')+'" type="submit">'+icon('check',17)+' Save assumptions</button></div><p class="field-note">'+(valuationTicker?'Enter the company financials and your assumptions. Saved inputs are specific to this ticker.':saved?'Your saved standalone assumptions.':'Illustrative inputs. Replace them with your own assumptions.')+'</p></form></section><section class="panel padded results"><div class="panel-heading"><div><h3>'+ (valuationTab==='monte'?'Simulation paths':'Model output')+'</h3><p>IDR per share unless otherwise specified.</p></div><span class="glyph green">'+icon('trend',17)+'</span></div><div id="model-result"></div></section></div>' + valuationGuide(valuationTab);
}
function dcfSensitivity(assumptions) {
  const waccRates = [-1,0,1].map(delta=>assumptions.wacc+delta);
  const terminalRates = [-1,0,1].map(delta=>assumptions.terminal+delta);
  const rate = value => numeric(value,2)+'%';
  return '<div class="valuation-sensitivity"><h4>WACC × terminal growth</h4><table>'
    +'<caption>Value per share at different rates (IDR)</caption><thead><tr><th scope="col">WACC ↓</th>'
    +terminalRates.map(value=>'<th scope="col">'+rate(value)+'</th>').join('')+'</tr></thead><tbody>'
    +waccRates.map(wacc=>'<tr><th scope="row">'+rate(wacc)+'</th>'+terminalRates.map(terminal=>{
      const value=dcf({...assumptions,wacc,terminal})?.price;
      const baseCase=wacc===assumptions.wacc && terminal===assumptions.terminal;
      return '<td'+(baseCase?' class="base-case"':'')+'>'+(Number.isFinite(value)?numeric(value):'—')+'</td>';
    }).join('')+'</tr>').join('')+'</tbody></table><p class="field-note">Each rate moves by one percentage point. A dash marks an invalid combination.</p></div>';
}

function displayResults() {
  const form=$('#model-form'), target=$('#model-result');
  if(!form||!target) return;
  const m=Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,Number(value)]));
  const result = (label,value,cls='',info='')=>'<div class="result-line '+cls+'"><span>'+label+(info?' '+help(label,info):'')+'</span><strong>'+value+'</strong></div>';
  if(valuationTab==='monte'&&!monteRun) {
    target.innerHTML='<div class="simulation-empty"><span class="glyph blue">'+icon('chart',22)+'</span><h4>Run your first simulation</h4><p>Set a growth and WACC range, then select <strong>Run simulation</strong> to trace each scenario and see the valuation percentiles.</p></div>';
    return;
  }
  if(!form.checkValidity() || ((valuationTab==='dcf'||valuationTab==='monte')&&!Number.isInteger(m.years))) {
    target.innerHTML='<div class="empty">Enter valid inputs'+(form.elements.years?'. Forecast years must be a whole number.':'.')+'</div>';
    return;
  }
  if (valuationTab==='bank') {
    const bank = bankValue(m);
    if (!bank) {
      target.innerHTML='<div class="warning">Long-run book growth must be below both sustainable ROE and the cost of equity.</div>';
      return;
    }
    target.innerHTML=result('Indicated value per share',rp(bank.value),'emphasis')
      +result('Justified P/B',numeric(bank.justified,2)+'×')
      +result('Observed P/B',numeric(bank.observed,2)+'×')
      +result('Implied payout ratio',numeric(bank.payout,1)+'%')
      +result('Market-implied sustainable ROE',numeric(bank.impliedRoe,1)+'%')
      +result('Difference vs. reference price',numeric((bank.value/m.market-1)*100,1)+'%');
    return;
  }
  if(valuationTab==='multiples') {
    const marketEv=m.market*m.shares/1000+m.debt;
    target.innerHTML=result('P/E implied price',m.eps>0?rp(m.eps*m.multiple):'N/A')+result('P/B implied price',m.bvps>0?rp(m.bvps*m.pb):'N/A')+result('EV/EBITDA implied price',m.ebitda>0?rp((m.ebitda*m.evmultiple-m.debt)*1000/m.shares):'N/A')+'<p class="field-note">At '+rp(m.market)+', observed P/E is '+(m.eps>0?numeric(m.market/m.eps,2)+'×':'N/A')+', P/B is '+(m.bvps>0?numeric(m.market/m.bvps,2)+'×':'N/A')+' and EV/EBITDA is '+(m.ebitda>0?numeric(marketEv/m.ebitda,2)+'×':'N/A')+'.</p>';
    return;
  }
  if(m.wacc<=m.terminal) {target.innerHTML='<div class="warning">WACC must exceed terminal growth.</div>';return;}
  const assumptions={...m,shares:m.shares/1000};
  const base=dcf(assumptions);
  if(!base||!Number.isFinite(base.price)) {target.innerHTML='<div class="warning">These inputs produce a value outside the supported range.</div>';return;}
  if(valuationTab==='dcf') {
    target.innerHTML=result('Estimated fair value',rp(base.price),'emphasis')+result('Difference vs. reference price',numeric((base.price/m.market-1)*100,1)+'%')+result('Enterprise value',rp(base.enterprise,1)+' bn')+result('Equity value',rp(base.equity,1)+' bn')+result('Present value of forecast cash flows',rp(base.present,1)+' bn')+result('Present value of terminal value',rp(base.terminalPV,1)+' bn')
      +(base.enterprise>0&&base.present>=0&&base.terminalPV>=0?result('Terminal value share of enterprise value',numeric(base.terminalPV/base.enterprise*100,1)+'%'):'')
      +dcfSensitivity(assumptions);
    return;
  }
  const {sim, market, seed}=monteRun;
  const n=sim.values.length;
  if(!n) {target.innerHTML='<div class="warning">No valid scenarios. Review your assumption ranges.</div>';return;}
  const above=sim.values.filter(v=>v>market).length;
  target.innerHTML='<div class="simulation-output enter">'+spaghettiPlot()+'<div class="monte-summary" aria-live="polite" hidden>'+result('P10',rp(sim.p10),'','p10')+result('P50 · median',rp(sim.p50),'emphasis','p50')+result('P90',rp(sim.p90),'','p90')+result('Draws above reference price',numeric(above/n*100,1)+'%','','above')+'<p class="field-note">'+numeric(n)+' valid · '+numeric(sim.rejected)+' rejected · seed '+seed+'. Valuation metrics use all valid draws.</p></div></div>';
  traceSpaghetti(target, monteRun);
}
function spaghettiPlot() {
  return '<figure class="spaghetti"><figcaption><strong>Discounted cash flow by year</strong><span>IDR billion</span></figcaption>'
    +'<svg viewBox="0 0 360 205" role="img" aria-label="Monte Carlo spaghetti plot of discounted cash flows by forecast year"></svg>'
    +'<div class="trace-progress"><progress aria-label="Scenarios processed"></progress><span aria-hidden="true"></span></div>'
    +'<p class="field-note">Each line starts at the latest FCFF and traces one valid scenario. Rejected draws count toward progress.</p>'
    +'<button type="button" class="button secondary trace-finish">Show final plot</button></figure>';
}

function traceSpaghetti(target, run) {
  const plot = target.querySelector('.spaghetti');
  const svg = plot.querySelector('svg');
  const progress = plot.querySelector('progress');
  const counter = plot.querySelector('.trace-progress span');
  const finishButton = plot.querySelector('.trace-finish');
  const summary = target.querySelector('.monte-summary');
  const {paths} = run.sim;
  let min = Infinity, max = -Infinity;
  for (const path of paths) {
    if (!path) continue;
    min = Math.min(min, ...path);
    max = Math.max(max, ...path);
  }
  const padding = min===max ? Math.max(1, Math.abs(min)*.05) : (max-min)*.06;
  min -= padding;
  max += padding;
  const x = year => 58 + 289 * year / run.years;
  const y = value => 173 - 160 * ((value-min)/(max-min));
  const compact = new Intl.NumberFormat('en-GB',{notation:'compact',maximumFractionDigits:2});
  const grid = Array.from({length:5},(_,index)=>{
    const value = min+(max-min)*index/4;
    const at = y(value);
    return '<path class="trace-grid" d="M58 '+at+'H347"/><text x="50" y="'+(at+3)+'" text-anchor="end">'+compact.format(value)+'</text>';
  });
  const labels = Array.from({length:run.years+1},(_,year)=>{
    if (year!==run.years && year%Math.ceil(run.years/5)!==0) return '';
    return '<text x="'+x(year)+'" y="190" text-anchor="middle">'+(year===0?'Latest':'Y'+year)+'</text>';
  });
  svg.innerHTML = grid.join('') + labels.join('') + '<g class="trace-paths"></g>';
  const lines = svg.querySelector('g');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  progress.max = paths.length;
  let index = run.processed ?? 0;
  for (const path of paths.slice(0,index)) appendPath(path);
  let active;
  let frame;
  const activeRun = () => plot.isConnected && monteRun===run;
  function appendPath(path, highlight=false) {
    if (!path) return;
    const line = document.createElementNS('http://www.w3.org/2000/svg','path');
    line.setAttribute('d',path.map((value,year)=>(year?'L':'M')+x(year).toFixed(2)+' '+y(value).toFixed(2)).join(' '));
    if (highlight) {
      line.setAttribute('class','trace-active');
      line.setAttribute('pathLength','1');
    }
    lines.append(line);
    return line;
  }
  function report() {
    run.processed=index;
    progress.value=index;
    counter.textContent=numeric(index)+' / '+numeric(paths.length)+' draws';
  }
  function complete() {
    run.complete=true;
    finishButton.hidden=true;
    summary.hidden=false;
  }
  function finish() {
    if (!activeRun()) return;
    if (frame!==undefined) cancelAnimationFrame(frame);
    active?.classList.remove('trace-active');
    while (index<paths.length) appendPath(paths[index++]);
    report();
    complete();
  }
  function trace(time) {
    if (!activeRun()) return;
    if (motion.matches) return finish();
    active?.classList.remove('trace-active');
    if (index===paths.length) return complete();
    active=appendPath(paths[index++],true);
    report();
    function waitForLine(nextTime) {
      if (!activeRun()) return;
      if (nextTime-time>=23) trace(nextTime);
      else frame=requestAnimationFrame(waitForLine);
    }
    frame=requestAnimationFrame(waitForLine);
  }
  finishButton.addEventListener('click',()=>{finish();summary.querySelector('strong')?.scrollIntoView({block:'nearest'});});
  report();
  if (run.complete || motion.matches) finish();
  else frame=requestAnimationFrame(trace);
}

function runMonte() {
  const form=$('#model-form');
  if(!form.reportValidity()) return;
  const m=Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,Number(value)]));
  if(!Number.isInteger(m.years)||m.wacc<=m.terminal) {
    notify('Use a whole-number forecast horizon and a WACC above terminal growth.');
    return;
  }
  const seed=crypto.getRandomValues(new Uint32Array(1))[0];
  const sim=simulate({...m,shares:m.shares/1000},m.growthRange,m.discountRange,seed);
  monteRun={sim,seed,market:m.market,years:m.years,complete:false};
  displayResults();
}
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&e.target.matches('.help-button')) {e.target.setAttribute('aria-expanded','false');e.target.blur();}
});
function displayAverage() {
  const form=$('#average-form');
  if(!form) return;
  const h=data.holdings.find(h=>h.ticker===form.elements.ticker.value);
  const target=$('#average-result');
  if(!h) return;
  form.querySelector('.holding-context').textContent=numeric(h.lots)+' lot · Average '+rp(h.basis,2);
  if(!form.checkValidity()) {target.textContent='Enter your planned purchase to see the new average cost.';return;}
  const {lots,cost,average,change}=averageDown(h.lots,h.basis,form.elements.lots.valueAsNumber,form.elements.price.valueAsNumber,form.elements.fee.valueAsNumber);
  target.innerHTML='<small>New average cost</small><strong>'+rp(average,2)+'</strong><p>'+numeric(lots)+' lot · Additional cost '+rp(cost,2)+'</p><p>'+numeric(Math.abs(change),2)+'% '+(change<0?'lower':change>0?'higher':'change')+' versus the current average.</p>';
}
function settings() {
  return heading('Settings','Set research priorities and open past briefing periods.')
   +'<p class="archive-notice">This workspace is stored only in this browser. It is not an account or a cloud backup. Do not use a shared browser for private holdings.</p><div class="brief-grid portfolio-grid"><section class="panel padded"><div class="panel-heading"><div><h3>Topic priorities</h3><p>Priority topics appear first on each period’s checklist.</p></div></div><form id="priority-form">'+categories.map(([key,label,glyph,color,help])=>'<label class="check-row"><span class="glyph '+color+'">'+icon(glyph,16)+'</span><span><strong>'+label+'</strong><small>'+help+'</small></span><input type="checkbox" name="priority" value="'+key+'" '+(data.priorities.includes(key)?'checked':'')+'></label>').join('')+'<div class="form-actions inline"><button class="button primary" type="submit">Save priorities</button></div></form></section><section class="panel padded"><div class="panel-heading"><div><h3>Coverage archive</h3><p>Default coverage is Monday through Sunday, Jakarta time (WIB).</p></div><span class="glyph blue">'+icon('calendar',17)+'</span></div>'+sorted().map(p=>'<button class="ticker-row archive-row" data-period="'+esc(p.id)+'"><span>'+range(p)+'</span><small>'+p.items.length+' item</small>'+icon('right',15)+'</button>').join('')+button('New period','new-period','secondary','plus')+'</section></div>';
}
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
function offset(value,days) {
  const d=new Date(value+'T12:00:00Z');
  d.setUTCDate(d.getUTCDate()+days);
  return d.toISOString().slice(0,10);
}
let dialogExit;
function closeEditor() {
  if (!dialog.open || dialogExit) return;
  if (prefersReducedMotion() || !dialog.animate) {
    dialog.close();
    return;
  }
  dialogExit = dialog.animate([
    {opacity:1, transform:'none'},
    {opacity:0, transform:'translateY(8px) scale(.99)'},
  ], {duration:180, easing:'ease-in', fill:'forwards'});
  dialogExit.onfinish = () => {
    dialog.close();
    dialogExit.cancel();
    dialogExit = null;
  };
}
function openForm(kind,title,body,remove=false) {
  dialog.innerHTML='<form id="editor" data-kind="'+kind+'"><header><h2 id="dialog-title">'+title+'</h2><button type="button" class="icon-button" aria-label="Close" data-action="close">'+icon('close',19)+'</button></header><div class="dialog-body">'+body+'<p class="form-error" role="alert"></p></div><footer class="form-actions">'+(remove?button('Delete','delete','danger'):'')+'<span class="spacer"></span>'+button('Cancel','close')+'<button type="submit" class="button primary">Save</button></footer></form>';
  dialogExit?.cancel();
  dialogExit = null;
  if(!dialog.open) dialog.showModal();
}
function periodForm(edit) {
  const p=edit?current():null;
  const now=today(), weekday=new Date(now+'T12:00:00Z').getUTCDay();
  const thisMonday=offset(now,-((weekday+6)%7));
  const latest=sorted()[0];
  const start=p?.start??(latest.end>=thisMonday?offset(latest.end,1):thisMonday);
  openForm(edit?'period-edit':'period-new',edit?'Edit period':'New period','<div class="fields two">'+field('Start date','start',start,'date','required')+field('End date','end',p?.end??offset(start,6),'date','required')+'</div>'+area('Notes and follow-up','notes',p?.notes??'','maxlength="3000"')+'<p class="field-note">Coverage dates use Jakarta time (WIB).</p>');
}
function itemForm(item) {
  const p=current();
  openForm('item',item?'Edit development':'Add development','<input type="hidden" name="id" value="'+esc(item?.id)+'">'+field('Headline','title',item?.title,'text','required maxlength="180"')+'<div class="fields two">'+choose('Topic','category',categories.map(([key,label])=>[key,label]),item?.category??(category==='all'?'earnings':category))+field('Date','date',item?.date??(today()>=p.start&&today()<=p.end?today():p.start),'date','required min="'+p.start+'" max="'+p.end+'"')+field('Stock ticker or Market','ticker',item?.ticker??'','text','required maxlength="16" list="ticker-choices"')+choose('Status','status',Object.entries(statusLabel),item?.status??'new')+'</div><datalist id="ticker-choices"><option value="Market">'+data.watch.map(w=>'<option value="'+esc(w.ticker)+'">').join('')+'</datalist>'+area('Verified facts','fact',item?.fact,'required maxlength="3500"')+area('Analysis','analysis',item?.analysis,'maxlength="3500"')+area('Why it matters / follow-up','why',item?.why,'maxlength="3500"')+'<div class="fields two">'+field('Source name','source',item?.source,'text','required maxlength="100"')+field('Source URL','url',item?.url,'url','required maxlength="1000"')+'</div>',Boolean(item));
}
let stockCatalog;
let catalogRequest;
let chosenStock;
const idxSource = 'https://www.idx.co.id/en/market-data/trading-summary/stock-summary';

function watchForm(w) {
  if (w) {
    w=withIssuerProfile(w);
    openForm('watch','Edit stock','<input type="hidden" name="old" value="'+esc(w.ticker)+'">'+field('Stock ticker','ticker',w.ticker,'text','readonly')+field('Company name','name',w.name,'text','required maxlength="120"')+field('Sector','sector',w.sector,'text','maxlength="100"')+field('Investor relations URL','url',w.url,'url','maxlength="1000"'),true);
    return;
  }
  chosenStock = undefined;
  openForm('watch-lookup','Add IDX stock',
    '<p class="field-note idx-intro">Search by ticker or company name. Only stocks with a market cap above IDR 500 billion are eligible.</p>'
    +field('Ticker or company','stock-query','','search','autocomplete="off" maxlength="120" placeholder="e.g. BBCA or Bank Central Asia"')
    +'<p class="field-note" id="idx-state" role="status"></p><div class="idx-results" id="idx-results" aria-label="Matching stocks"></div>');
  const form = $('#editor');
  form.elements['stock-query'].focus();
  form.querySelector('[type="submit"]').disabled = true;
  loadStockCatalog(form);
}

async function loadStockCatalog(form) {
  const hint = form.querySelector('#idx-state');
  const list = form.querySelector('#idx-results');
  hint.textContent = 'Loading the IDX stock directory…';
  list.replaceChildren();
  try {
    catalogRequest ??= fetch('/api/idx-stocks').then(async response => {
      if (!response.ok) throw new Error('IDX directory unavailable');
      const payload = await response.json();
      if (!Array.isArray(payload.rows) || !/^\d{4}-\d{2}-\d{2}$/.test(payload.date)) throw new Error('Invalid IDX directory');
      stockCatalog = payload;
    }).finally(() => { catalogRequest = undefined; });
    await catalogRequest;
    if (form.isConnected && dialog.open) renderStockMatches(form);
  } catch {
    if (!form.isConnected || !dialog.open) return;
    stockCatalog = undefined;
    hint.textContent = 'The IDX directory is unavailable right now.';
    list.innerHTML = button('Try again','idx-retry')+' '+sourceLink('Open IDX Stock Summary',idxSource);
  }
}

function renderStockMatches(form, focusTicker) {
  const hint = form.querySelector('#idx-state');
  const list = form.querySelector('#idx-results');
  if (!stockCatalog) return;
  const query = form.elements['stock-query'].value.trim().toLowerCase();
  const matches = stockCatalog.rows.filter(stock => stock.ticker.toLowerCase().includes(query) || stock.name.toLowerCase().includes(query));
  if (query) matches.sort((a,b) =>
    Number(b.ticker.toLowerCase()===query)-Number(a.ticker.toLowerCase()===query) ||
    Number(b.ticker.toLowerCase().startsWith(query))-Number(a.ticker.toLowerCase().startsWith(query)));
  const shown = matches.slice(0,12);
  const tracked = new Set(data.watch.map(stock => stock.ticker));
  hint.textContent = (matches.length ? 'Showing '+shown.length+' of '+matches.length+' matches' : 'No eligible stocks match your search')
    +' · Monthly snapshot · '+date(stockCatalog.date,true)+' · '+(stockCatalog.provider==='IDX'?'IDX':'Stock Analysis');
  list.innerHTML = shown.map(stock => '<button type="button" class="idx-choice" data-idx-stock="'+esc(stock.ticker)
    +'" aria-pressed="'+(chosenStock?.ticker===stock.ticker)+'" '+(tracked.has(stock.ticker)?'disabled':'')+'>'
    +'<span class="ticker">'+esc(stock.ticker)+'</span><strong>'+esc(stock.name)+'</strong><small>'
    +(tracked.has(stock.ticker)?'On watchlist':'IDR '+numeric(stock.marketCap/1e9,1)+' bn')
    +'</small></button>').join('');
  form.querySelector('[type="submit"]').disabled = !chosenStock;
  if (focusTicker) list.querySelector('[data-idx-stock="'+focusTicker+'"]')?.focus();
}
function holdingForm(h) {
  openForm('holding',h?'Edit holding':'Add holding','<input type="hidden" name="old" value="'+esc(h?.ticker)+'">'+field('Stock ticker','ticker',h?.ticker,'text','required maxlength="10" pattern="[A-Za-z0-9]+" list="holding-choices"')+'<datalist id="holding-choices">'+data.watch.map(w=>'<option value="'+esc(w.ticker)+'">').join('')+'</datalist><div class="fields two">'+field('Number of lots','lots',h?.lots,'number','required min="1" max="1000000000" step="1"')+field('Average cost per share (IDR)','basis',h?.basis,'number','required min="0.01" max="1000000000" step="any"')+'</div><p class="field-note">Use the average cost per share reported by your broker.</p>',Boolean(h));
}
function removeFormEntry() {
  const form=$('#editor'), values=new FormData(form), kind=form.dataset.kind;
  if(form.dataset.confirmDelete!=='yes') {
    form.dataset.confirmDelete='yes';
    form.querySelector('[data-action="delete"]').textContent='Confirm deletion';
    return;
  }
  commit(next=>{
    if(kind==='item') {
      const period=next.periods.find(p=>p.id===current().id);
      const itemId=values.get('id');
      period.items=period.items.filter(item=>item.id!==itemId);
      if (itemId.startsWith('brief-')) (period.dismissedPublicItems ??= []).push(itemId);
    }
    if(kind==='watch') next.watch=next.watch.filter(w=>w.ticker!==values.get('old'));
    if(kind==='holding') next.holdings=next.holdings.filter(h=>h.ticker!==values.get('old'));
  },'Deleted.',()=>closeEditor());
}
async function handleEditor(form) {
  const value=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,v.trim()]));
  const kind=form.dataset.kind, p=current();
  const error=message=>form.querySelector('.form-error').textContent=message;
  if (kind==='thesis') {
    const {ticker,statement,invalidation}=value;
    if (!data.watch.some(stock=>stock.ticker===ticker) || !statement) return error('Select a watchlist company and enter a thesis.');
    const metrics=[0,1,2].flatMap(index=>value['metric'+index]
      ? [{label:value['metric'+index],direction:value['direction'+index]}] : []);
    commit(next=>{
      (next.theses ??= {})[ticker]={statement,invalidation,metrics};
    },'Thesis saved.',closeEditor);
    return;
  }
  if (kind==='thesis-review') {
    const item=p.items.find(entry=>entry.id===value.itemId);
    if (!item || !data.theses?.[item.ticker] || !thesisDecisions.some(([key])=>key===value.decision) || !value.reason) {
      return error('Choose an impact and explain your decision.');
    }
    const key = thesisReviewKey(p,item);
    commit(next=>{
      (next.thesisReviews ??= {})[key]={decision:value.decision,reason:value.reason};
    },'Thesis review saved.',closeEditor);
    return;
  }
  if (kind==='watch-lookup') {
    if (!chosenStock) return error('Select an IDX stock first.');
    const stock=chosenStock;
    const submit=form.querySelector('[type="submit"]');
    submit.disabled=true;
    await getIssuerProfile(stock.ticker);
    if (!form.isConnected || !dialog.open || chosenStock!==stock) return;
    submit.disabled=false;
    if (data.watch.some(entry => entry.ticker===stock.ticker)) return error('This stock is already on your watchlist.');
    const {ticker,name,sector,industry,url}=withIssuerProfile(stock);
    commit(next=>{next.watch.push({ticker,name,sector,industry,url});},'Watchlist saved.',()=>closeEditor());
    return;
  }
  if(kind.startsWith('period')) {
    if(value.start>value.end) return error('The end date must be on or after the start date.');
    if(data.periods.some(q=>(kind==='period-new'||q.id!==p.id)&&q.start<=value.end&&q.end>=value.start)) return error('This period overlaps an existing one.');
    if(kind==='period-edit'&&p.items.some(i=>i.date<value.start||i.date>value.end)) return error('Existing developments fall outside the new dates. Update their dates first.');
    const id=kind==='period-new'?crypto.randomUUID():p.id;
    commit(next=>{
      if(kind==='period-new') next.periods.push({id,...value,items:[],checks:[]});
      else Object.assign(next.periods.find(q=>q.id===p.id),value);
    },'Period saved.',()=>{selected=id; go('briefing',false);closeEditor();});
  }
  if(kind==='notes') commit(next=>{next.periods.find(q=>q.id===p.id).notes=value.notes;},'Notes saved.',()=>closeEditor());
  if(kind==='item') {
    if(!value.title||!value.fact||!value.source||!value.ticker) return error('Enter a headline, facts, ticker, and source name.');
    if(!safeUrl(value.url)) return error('Use a source URL starting with https:// or http://.');
    value.ticker=value.ticker.toLowerCase()==='market'||value.ticker.toLowerCase()==='pasar'?'Market':value.ticker.toUpperCase();
    value.id ||= crypto.randomUUID();
    commit(next=>{
      const items=next.periods.find(q=>q.id===p.id).items, index=items.findIndex(i=>i.id===value.id);
      if(index<0) items.push(value); else items[index]=value;
    },'Development saved.',()=>{category='all';filter='all';closeEditor();});
  }
  if(kind==='watch'||kind==='holding') {
    const ticker=value.ticker.toUpperCase();
    const collection=kind==='watch'?'watch':'holdings';
    if(data[collection].some(x=>x.ticker===ticker&&x.ticker!==value.old)) return error('This ticker already exists.');
    if(kind==='watch'&&!value.name) return error('Enter the company name.');
    if(kind==='watch'&&value.url&&!safeUrl(value.url)) return error('Enter a URL starting with https:// or http://.');
    const entry=kind==='watch'?{...data.watch.find(stock=>stock.ticker===ticker),ticker,name:value.name,sector:value.sector,url:value.url}:{ticker,lots:Number(value.lots),basis:Number(value.basis)};
    commit(next=>{
      const index=next[collection].findIndex(x=>x.ticker===value.old);
      if(index<0) next[collection].push(entry); else next[collection][index]=entry;
    },kind==='watch'?'Watchlist saved.':'Holding saved.',()=>{if(kind==='holding') holdingSelected=ticker;closeEditor();});
  }
}
function mergeWeeklyEditions(workspace, editions) {
  for (const edition of editions) {
    const existing = workspace.periods.find(period => period.id===edition.id || (period.start===edition.start && period.end===edition.end));
    if (!existing) {
      workspace.periods.push(edition);
      continue;
    }
    const dismissed = new Set(existing.dismissedPublicItems ?? []);
    const ids = new Set(existing.items.map(item=>item.id));
    existing.items.push(...edition.items.filter(item=>!ids.has(item.id) && !dismissed.has(item.id)));
    if (edition.coverage) existing.coverage=edition.coverage;
  }
  return workspace;
}

async function load() {
  const publicEditions = fetch('/weekly-editions.json').then(async response=>{
    if (!response.ok) return [];
    const editions = await response.json();
    return Array.isArray(editions) ? editions : [];
  }).catch(()=>[]);
  try {
    const response=await fetch('/api/workspace');
    if (response.status===401) connection='auth';
    else {
      if(!response.ok) throw Error('load');
      const result=await response.json();
      data=result.data??structuredClone(seed);
      revision=result.revision;
      connection='ready';
    }
  } catch {connection='error';}
  const previousLatest = sorted()[0]?.id;
  mergeWeeklyEditions(data,await publicEditions);
  if (!selected || selected===previousLatest || !data.periods.some(period=>period.id===selected)) selected=sorted()[0]?.id;
  render(); displayResults(); displayAverage();
}
async function commit(mutate,message,onSuccess) {
  if(saving) {render();displayResults();displayAverage();return;}
  if(connection!=='ready') {
    const message='Local storage is unavailable; reload and try again.';
    if(dialog.open) dialog.querySelector('.form-error').textContent=message; else notify(message);
    return;
  }
  const next=structuredClone(data);
  mutate(next);
  saving=true;
  const controls=dialog.open?[...dialog.querySelectorAll('button')]:[];
  controls.forEach(button=>button.disabled=true);
  try {
    const response=await fetch('/api/workspace',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({revision,data:next})});
    const result=await response.json();
    if(!response.ok) throw Error(result.error);
    data=next;
    revision=result.revision;
    onSuccess?.();
    render();displayResults();displayAverage();notify(message);
  } catch(error) {
    const message=error.message||'Could not save your changes.';
    if(dialog.open) dialog.querySelector('.form-error').textContent=message;
    else {render();displayResults();displayAverage();notify(message);}
  } finally {
    saving=false;
    controls.forEach(button=>button.disabled=false);
  }
}
function go(key, repaint=true) {
  const changed = key!==view;
  const previousTab = changed ? $('.nav-link.active')?.getBoundingClientRect() : null;
  view=key;
  mobileOpen=false;
  history.replaceState(null,'','#'+key);
  if (!repaint) return;
  render();
  displayResults();
  displayAverage();
  window.scrollTo(0,0);
  if (!changed) return;
  const tab = $('.nav-link.active');
  const nextTab = tab?.getBoundingClientRect();
  if (previousTab?.width && nextTab?.width && !prefersReducedMotion()) {
    tab.querySelector('.nav-indicator')?.animate(
      [{transform:'translateX('+(previousTab.left-nextTab.left)+'px) scaleX('+previousTab.width/nextTab.width+')'},{transform:'none'}],
      {duration:380,easing:revealEase}
    );
  }
  if (view==='briefing') {
    reveal('.hero-content, .hero-coverage',{distance:15,duration:560});
    revealBriefingOnScroll();
  } else {
    reveal('.page-heading, .tabs, .valuation-grid > section, .portfolio-grid > section, .watch-card',
      {distance:18,duration:480,stagger:58});
  }
}
function selectPeriod(id, trigger) {
  if(!id || id===selected) return;
  selected=id;
  category='all';
  filter='all';
  render();
  if (!trigger) return;
  const nextTrigger = trigger==='select' ? $('#period-select') : $('[data-action="'+trigger+'"]');
  (nextTrigger?.disabled ? $('#period-select') : nextTrigger)?.focus({preventScroll:true});
  if (!prefersReducedMotion()) {
    const offset = trigger==='older' ? -12 : 12;
    $('.hero-coverage')?.animate([{opacity:.45,translate:offset+'px 0'},{opacity:1,translate:'0 0'}],
      {duration:365,easing:revealEase});
    reveal('.event-list > *',{distance:9,duration:335,stagger:34});
  }
}
document.addEventListener('click',event=>{
  if (event.target.closest('.hero-scroll')) {
    const developments = $('#market-developments');
    if (!developments) return;
    event.preventDefault();
    developments.focus({preventScroll:true});
    developments.scrollIntoView({behavior:prefersReducedMotion()?'instant':'smooth',block:'start'});
    return;
  }
  const control=event.target.closest('button, [data-view]');
  if(!control) return;
  const d=control.dataset;
  if(control.hasAttribute('data-tip')) {const open=control.getAttribute('aria-expanded')==='true';document.querySelectorAll('.help-button[aria-expanded="true"]').forEach(button=>button.setAttribute('aria-expanded','false'));control.setAttribute('aria-expanded',String(!open));if(open) control.blur();return;}
  if(d.view) {event.preventDefault();go(d.view);return;}
  if(d.category) {if(category===d.category)return;category=d.category;render();document.querySelector('[data-category="'+category+'"]')?.focus({preventScroll:true});reveal('.event-list > *',{distance:8,duration:320,stagger:30});return;}
  if(d.val) {if(valuationTab===d.val)return;valuationTab=d.val;monteRun=null;render();displayResults();document.querySelector('[data-val="'+valuationTab+'"]')?.focus({preventScroll:true});reveal('.valuation-grid > section',{distance:12,duration:425});return;}
  if(d.item) {itemForm(current().items.find(i=>i.id===d.item));return;}
  if (d.idxStock) {
    chosenStock = stockCatalog?.rows.find(stock => stock.ticker===d.idxStock);
    if (chosenStock) getIssuerProfile(chosenStock.ticker);
    renderStockMatches(control.form,d.idxStock);
    return;
  }
  if (d.thesisTicker) { editThesis(d.thesisTicker); return; }
  if (d.thesisItem) { editThesisReview(current().items.find(item=>item.id===d.thesisItem)); return; }
  if (d.action==='thesis-briefing') {
    selected=sorted()[0].id;
    thesisQueueOpen=true;
    go('briefing');
    $('#thesis-reviews summary')?.focus({preventScroll:true});
    $('#thesis-reviews')?.scrollIntoView({block:'start',behavior:prefersReducedMotion()?'instant':'smooth'});
    return;
  }
  if (d.action==='idx-retry') { loadStockCatalog(control.form); return; }
  if(d.editWatch) {watchForm(data.watch.find(w=>w.ticker===d.editWatch));return;}
  if(d.editHolding) {holdingForm(data.holdings.find(h=>h.ticker===d.editHolding));return;}
  if(d.watchTicker) {go('watchlist');document.getElementById('watch-'+d.watchTicker)?.scrollIntoView({block:'nearest'});return;}
  if(d.period) {selectPeriod(d.period);go('briefing');return;}
  const p=current();
  const actions={
    'new-period':()=>periodForm(false),'edit-period':()=>periodForm(true),
    'new-item':()=>itemForm(),'new-watch':()=>watchForm(),'new-holding':()=>holdingForm(),
    'notes':()=>openForm('notes','Period notes',area('Summary and follow-up','notes',p.notes,'maxlength="3000"')),
    'compare':()=>{
      compareOpen=!compareOpen;
      render();
      $('[data-action="compare"]')?.focus({preventScroll:true});
      if (!compareOpen) return;
      reveal('.compare-panel',{distance:20,duration:530});
      const panel=$('#week-comparison');
      if (panel.getBoundingClientRect().top>window.innerHeight-160) {
        panel.scrollIntoView({block:'start',behavior:prefersReducedMotion()?'instant':'smooth'});
      }
    },
    'older':()=>selectPeriod(sorted()[sorted().indexOf(p)+1]?.id,'older'),
    'newer':()=>selectPeriod(sorted()[sorted().indexOf(p)-1]?.id,'newer'),
    'settings':()=>go('settings'),'watchlist':()=>go('watchlist'),
    'mobile':()=>{mobileOpen=!mobileOpen;render();},'close':()=>closeEditor(),'delete':removeFormEntry,
    'resimulate':runMonte,
    'valuation-guide':()=>{
      const guide=$('#valuation-guide-title');
      guide?.focus({preventScroll:true});
      guide?.scrollIntoView({behavior:prefersReducedMotion()?'instant':'smooth',block:'start'});
    },
    'retry':load,
  };
  actions[d.action]?.();
});
document.addEventListener('change',event=>{
  if (event.target.id==='valuation-ticker') {
    valuationTicker = event.target.value;
    monteRun = null;
    render();
    displayResults();
    $('#valuation-ticker')?.focus({preventScroll:true});
    return;
  }

  const target=event.target, d=target.dataset;
  if(target.id==='period-select') selectPeriod(target.value,'select');
  if(target.id==='status-filter') {filter=target.value;render();$('#status-filter')?.focus();}
  if(d.check) {
    const checked=target.checked;
    commit(next=>{
      const p=next.periods.find(q=>q.id===current().id);
      p.checks=p.checks.filter(key=>key!==d.check);
      if(checked) p.checks.push(d.check);
    },'Checklist updated.');
  }
  if(d.status) {
    const status=target.value;
    commit(next=>{next.periods.find(q=>q.id===current().id).items.find(i=>i.id===d.status).status=status;},'Status updated.');
  }
  if(target.form?.id==='average-form') {holdingSelected=target.form.elements.ticker.value;displayAverage();}
});
document.addEventListener('input',event=>{
  if (event.target.name==='stock-query') {
    chosenStock = undefined;
    renderStockMatches(event.target.form);
  }
  if(event.target.form?.id==='model-form') {
    const {name,value} = event.target;
    valuationDrafts.set(valuationTicker,{...valuationDrafts.get(valuationTicker),[name]:value});
    monteRun=null;
    displayResults();
  }
  if(event.target.form?.id==='average-form') displayAverage();
});
document.addEventListener('submit',event=>{
  event.preventDefault();
  const form=event.target;
  if(form.id==='editor') handleEditor(form);
  if(form.id==='priority-form') {
    const priorities=new FormData(form).getAll('priority');
    commit(next=>{next.priorities=priorities;},'Priorities saved.');
  }
  if(form.id==='model-form') {
    if(form.elements.years&&(!Number.isInteger(Number(form.elements.years.value))||Number(form.elements.wacc.value)<=Number(form.elements.terminal.value))) {
      notify('Check forecast years and WACC before saving.');
      return;
    }
    const values=Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,Number(value)]));
    if (valuationTab==='bank' && !bankValue(values)) {
      notify('Use book growth below sustainable ROE and the cost of equity.');
      return;
    }
    const ticker = valuationTicker;
    commit(next=>{
      next.models ??= {};
      if (ticker) {
        next.models.byTicker ??= {};
        next.models.byTicker[ticker] = {...next.models.byTicker[ticker],...values};
      } else {
        next.models.assumptions = {...next.models.assumptions,...values};
      }
    },'Assumptions saved.');
  }
});
dialog.addEventListener('click',event=>{if(event.target===dialog&&!saving)closeEditor();});
dialog.addEventListener('cancel',event=>{event.preventDefault();if(!saving)closeEditor();});
const hash=location.hash.slice(1);
if(sections.some(([key])=>key===hash)) view=hash;
render();displayResults();load();
