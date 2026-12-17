// Runs in Chrome's isolated world, once per tick. No listeners or timers remain on the page.
export function probe(config) {
  const {date, endDate=date, auto, run} = config;
  const period=date===endDate ? date : date+' 至 '+endDate;
  const wait = (message, warning=false) => ({message, warning});
  if (!date || !endDate || date>endDate) return wait('请检查起止日期。', true);
  if (document.visibilityState !== 'visible' ||
      !location.pathname.startsWith('/ebp/account-manage/ecp/bidding/')) {
    return wait('请打开巨量工作台的商品投放账户。');
  }
  const all = (selector, parent=document) => Array.from(parent.querySelectorAll(selector));
  const visible = el => el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const clean = s => s.replace(/\s+/g,'');
  const text = el => el.innerText.trim();
  const inputs = all('input').filter(visible);
  const searches = inputs.filter(i => /请输入计划|搜索计划|计划名称/.test(i.placeholder) && !i.readOnly);
  if (searches.length !== 1) return wait('请进入单个账户，展开「计划」列表。');
  const search = searches[0];
  const word = auto ? config.word : search.value.trim();
  const pageText = document.body.innerText;
  const m = pageText.match(/(?:^|\n)[ \t]*([^\n]{1,100}?)\s*ID\s*[：:]\s*(\d{12,22})\s*日预算\s*[：:]/i);
  if (!m) return wait('未识别到账户名称和 ID，请打开带有日预算的账户页。', true);
  const [,name,id] = m;
  const start = inputs.find(i=>i.placeholder.includes('开始日期'));
  const end = inputs.find(i=>i.placeholder.includes('结束日期'));
  if (!start || !end) return wait('找不到起止日期，请检查工作台日期栏。',true);

  // Only inspect the header, summary and first few plans, even on large pages.
  const rows = document.querySelectorAll('tr,[role="row"]');
  const cells = row => Array.from(row.children).filter(c =>
    c.matches('th,td,[role="cell"],[role="gridcell"],[role="columnheader"]') && visible(c));
  let header;
  const after=[];
  for (const row of rows) {
    if (!visible(row)) continue;
    if (!header) {
      const title=clean(text(row));
      if (title.includes('计划信息') && title.includes('整体消耗')) header=row;
    } else if (after.push(row)>=7) break;
  }
  if (!header) return wait('请显示计划信息和整体消耗，等待表格加载。');
  const headers = cells(header).map(c=>clean(text(c)).replace(/[（(]元[）)]$/,''));
  const desired = ['整体消耗','整体成交订单数','整体成交金额','整体支付ROI'];
  const indexes = desired.map(k=>headers.indexOf(k));
  if (indexes.includes(-1)) return wait('缺少列：'+desired.filter((_,i)=>indexes[i]<0).join('、'),true);

  const total = after.slice(0,5).find(r=>/^合计([（(]|$)/.test(clean(text(r))) || cells(r).some(c=>/^合计([（(]|$)/.test(clean(text(c)))));
  const firstPlan = after.find(r=>r!==total && /ID\s*[：:]\s*\d{10,}/i.test(text(r)));
  const firstText=firstPlan ? text(firstPlan) : '';
  const firstId=firstText.match(/ID\s*[：:]\s*(\d{10,})/i)?.[1];
  const fingerprint = (total ? text(total) : '')+'|'+firstText;
  const key = JSON.stringify([run,id,date,endDate,word]);
  let state = globalThis.__qcActive;
  if (state?.key !== key) {
    const previous = state;
    state = globalThis.__qcActive = {key, id, word, born:Date.now(), tries:0};
    if (previous?.id && previous.id !== id && previous.observed) {
      state.before = previous.observed;
      state.priorPlan = previous.observed.firstId;
    }
    if (previous?.id===id && previous.word!==word && !auto) state.beforeSearch=previous.observed;
  }
  state.observed = {total, fingerprint, firstId};
  const loading = all('[aria-busy=true],.ant-spin-spinning,.arco-spin-loading,.semi-spin-spinning,[class*="spin-loading"],[class*="spin-spinning"]').some(visible);
  if (loading || !total) state.reloaded = true;
  const remember = () => {state.before = state.observed; state.reloaded = false;};
  const now = Date.now();
  if (loading || now-state.born < 120) return wait('正在加载 '+name.trim()+'…');
  const dateOK = start.value === date && end.value === endDate;
  const picker = () => all('[class*="picker-dropdown"],[class*="picker-container"],[class*="picker-panel"],[class*="picker-popup"],[class*="picker-range-wrapper"],[class*="calendar-panel"],[class*="calendar-picker-container"],[class*="datepicker-popup"],[role=dialog]').find(el=>
    visible(el) && /(?:今天|昨天|今日|昨日|星期|周一|一\s*二\s*三|年\s*\d+\s*月)/.test(text(el)) && !el.contains(search));
  const popup = picker();
  if (!dateOK || popup) {
    if (!auto) {
      if (!dateOK && !state.awaitingDates) {
        remember();
        state.awaitingDates=true;
      }
      return wait('请在网页将起止日期设为 '+period+'，确认后关闭日历。');
    }
    if (!state.picking && dateOK) return wait('请先关闭网页日期面板。');
    if (!state.picking) {
      remember();
      state.picking = {time:now, hits:0, months:new Set()};
      start.click();
      return wait('正在选择 '+period+'…');
    }
    const p = state.picking;
    const needDate = () => wait('请在网页手动选择 '+period+'，确认后自动继续。若后台不支持该范围，请调整日期。',true);
    if (p.stalled) return needDate();
    if (!popup) return now-p.time<1800 ? wait('正在打开日期选择器…') : needDate();
    const findLabel = re => all('button,a,span,li,div',popup).find(el=>visible(el) &&
      !el.children.length && re.test(clean(text(el))) && !el.closest('[disabled],[aria-disabled=true],[class*="disabled"]'));
    const today = new Date();
    const dayDiff = (Date.UTC(today.getFullYear(),today.getMonth(),today.getDate())-Date.parse(date))/86400000;
    const quick = dayDiff === 0 ? findLabel(/^(今天|今日)$/) : dayDiff === 1 ? findLabel(/^(昨天|昨日)$/) : null;
    if (date===endDate && !p.hits && quick) {
      quick.click();
      p.hits=2;
      return wait('正在应用日期…');
    }
    if (p.hits < 2) {
      const target=p.hits===0 ? date : endDate;
      const enabled=el=>visible(el) && !el.closest('[class*="disabled"],[aria-disabled=true],[disabled]');
      const day = all('[title],[data-date],[aria-label]',popup).find(el=>
        enabled(el) && ['title','data-date','aria-label'].some(a=>el.getAttribute(a)===target));
      if (day) {
        day.click();
        p.hits++;
        p.months.clear();
        p.lastMonth=null;
        return wait('正在选择 '+target+'…');
      }
      // Navigate either endpoint independently. Stop if navigation stalls or loops,
      // never because the requested interval exceeds a particular number of months.
      const months=Array.from(text(popup).matchAll(/(\d{4})\s*年\s*(\d{1,2})\s*月/g),
        m=>Number(m[1])*12+Number(m[2]));
      if (months.length) {
        const goal=Number(target.slice(0,4))*12+Number(target.slice(5,7));
        const delta=goal-Math.max(Math.min(...months),Math.min(goal,Math.max(...months)));
        const monthKey=months.join('/');
        if (p.lastMonth===monthKey && now-p.movedAt<1500) return wait('正在切换月份…');
        if (p.months.has(monthKey)) {p.stalled=true;return needDate();}
        const yearNav=delta<0 ? '[title*="上一年"],[class*="super-prev-btn"],[class*="prev-year"]'
          : '[title*="下一年"],[class*="super-next-btn"],[class*="next-year"]';
        const nav=delta<0 ? '[title*="上个月"],[title*="上一月"],[class*="prev-btn"]:not([class*="super"]),[class*="prev-month"]'
          : '[title*="下个月"],[title*="下一月"],[class*="next-btn"]:not([class*="super"]),[class*="next-month"]';
        const arrow=selector=>all(selector,popup).filter(enabled).at(delta<0?0:-1);
        const control=(Math.abs(delta)>=12 && arrow(yearNav)) || arrow(nav);
        if (control && delta) {
          p.months.add(monthKey);
          p.lastMonth=monthKey;
          p.movedAt=now;
          control.click();
          return wait('正在切换日历至 '+target.slice(0,7)+'…');
        }
      }
      return needDate();
    }
    const apply = findLabel(/^(确认|确定|应用)$/);
    if (apply && !p.applied) {p.applied=true; apply.click(); return wait('正在应用日期…');}
    return needDate();
  }
  if (state.picking || state.awaitingDates) {
    state.picking=null;
    state.awaitingDates=false;
    state.dateAt=now;
  }
  if (now-(state.dateAt||0)<140) return wait('正在更新日期…');
  if (!word) return wait('请在网页的计划搜索框输入关键词并按回车。');
  const params = [new URLSearchParams(location.search),new URLSearchParams(location.hash.replace(/^#\??/,''))];
  const keyParam = params.find(x=>x.has('keyword'))?.get('keyword');
  let urlWord = keyParam;
  try {
    const decoded=JSON.parse(keyParam);
    if (Array.isArray(decoded)) urlWord=decoded.join(',');
  } catch {}
  const urlOK = keyParam == null || urlWord === word;
  if (search.value.trim() !== word || !urlOK) {
    if (!auto) return wait('请按回车提交网页搜索，等待结果更新。');
    if (state.submitted && now-state.submitted<4000) return wait('正在等待搜索结果…');
    if (state.tries>=2) return wait('请手动在计划框搜索「'+word+'」并按回车。',true);
    if (document.activeElement===search && !state.submitted) return wait('正在编辑搜索框，点击页面空白处后继续。');
    state.beforeSearch=state.observed;
    state.reloaded=false;
    state.tries++;
    state.submitted=now;
    search.focus({preventScroll:true});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,word);
    search.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:word}));
    search.dispatchEvent(new Event('change',{bubbles:true}));
    for (const type of ['keydown','keypress','keyup']) {
      search.dispatchEvent(new KeyboardEvent(type,{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}));
    }
    return wait('正在搜索「'+word+'」…');
  }
  // The URL can change before the reporting table does. Only take the
  // fast path once displayed results change or a real loading cycle completes.
  const firstMatches=firstText.toLowerCase().includes(word.toLowerCase());
  const unchanged = state.beforeSearch?.fingerprint === fingerprint && state.beforeSearch.total === total;
  if (unchanged && !state.reloaded && (!firstMatches || now-(state.submitted||state.born)<1100)) {
    return wait('正在等待搜索结果刷新…');
  }
  if (!total) return wait('未找到计划合计，空结果不会自动记作 0。',true);
  if ((state.priorPlan && state.priorPlan===firstId) ||
      (state.before && !state.reloaded && state.before.total === total && state.before.fingerprint === fingerprint)) {
    return wait('尚未检测到表格刷新，请核对后重新搜索或刷新网页。',true);
  }
  state.before = null;
  state.priorPlan = null;
  // Different keywords can return exactly the same plans. A changed, committed
  // query is enough evidence in that case. Never rely solely on text being typed.
  if (keyParam == null) {
    if ((unchanged && !state.reloaded) || !firstMatches) {
      return wait('尚未确认搜索生效，请在网页计划框按回车。',true);
    }
  }
  const line = cells(total);
  const labelIndex = line.findIndex(c=>/^合计([（(]|$)/.test(clean(text(c))));
  if (labelIndex<0) return wait('未找到合计标签。',true);
  const amountCells = line.slice(labelIndex+1);
  // The first summary cell spans checkbox, switch and plan name in this table.
  const offset = headers.indexOf('计划信息')+1;
  if (!offset || offset>Math.min(...indexes) || Math.max(...indexes)-offset>=amountCells.length) return wait('合计列与表头未对齐，请核对列设置。',true);
  const vals = indexes.map(i=>clean(text(amountCells[i-offset])).replace(/^[¥￥]/,''));
  const valid = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;
  if (!vals.every(v=>valid.test(v))) return wait('合计存在空值或非数字，未记录。',true);
  const [spend, orders, amount, roi] = vals.map(v=>Number(v.replaceAll(',','')));
  if (!Number.isSafeInteger(orders) || ![spend,amount,roi].every(Number.isFinite)) return wait('数值异常，未记录。',true);

  const countText = clean(text(line[labelIndex])).match(/合计[（(]([\d,]+)项/)?.[1];
  const count = countText ? Number(countText.replaceAll(',','')) : null;
  if (count === 0) return wait('该关键词没有匹配计划，未记录。', true);
  // The summary spans every result page, including all categories and plan types.
  return {word, record:{id,name:name.trim(),spend,orders,amount,roi,count}};
}