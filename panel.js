import {periodLabel,localDay,clipboardText,totals,groupKey,upsert,Stability} from './model.js';
import {probe} from './probe.js';
import {workbook} from './xlsx.js';

const $ = id=>document.getElementById(id);
const mode = ()=>document.querySelector('[name=mode]:checked').value;
function settings(){
  const date=$('date').value, endDate=$('range').checked ? $('endDate').value : date;
  return {word:$('word').value.trim(),date,endDate,period:periodLabel(date,endDate),auto:mode()==='auto'};
}
let legacy=false, clearing=false;
const key = ()=>groupKey(settings().period, settings().word, legacy);
const countLabel = row => row.count == null ? '网页合计' : '合计 '+row.count+' 项';
const money = n=>n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:3});
const stability = new Stability();
let data={}, active=null, busy=false, timer, notification, winId, lastSaved='', currentTab;
let writes = Promise.resolve();

function status(msg,cls='') {
  if($('status').textContent===msg && $('status').className===cls) return;
  $('status').textContent=msg;
  $('status').className=cls;
}
function toast(msg) {
  $('toast').textContent=msg;
  $('toast').hidden=false;
  clearTimeout(notification);
  notification=setTimeout(()=>$('toast').hidden=true,2300);
}
function ask(title,description) {
  const modal=$('modal');
  $('question').textContent=title;
  $('description').textContent=description;
  modal.returnValue='';
  modal.showModal();
  return new Promise(resolve=>modal.addEventListener('close',()=>resolve(modal.returnValue==='yes'),{once:true}));
}
function rows() {return data[key()]||[];}
function save(group,items) {
  data[group]=items;
  if(group===key()) render();
  const snapshot=structuredClone(items);
  writes=writes.then(()=>snapshot.length ? chrome.storage.local.set({[group]:snapshot}) : chrome.storage.local.remove(group))
    .catch(()=>{
      stop();
      status('本机存储失败。请先导出备份，检查存储空间。','warn');
    });
  return writes;
}
function filtered() {
  const q=$('filter').value.trim().toLowerCase();
  return rows().filter(r=>(r.name+' '+r.id).toLowerCase().includes(q));
}
function render() {
  const list=$('list'), all=rows(), shown=filtered(), empty=!all.length;
  $('scope').textContent=legacy?'旧版 · 旧版':'网页搜索合计';
  $('toolbar').hidden=$('totals').hidden=document.querySelector('footer').hidden=empty;
  $('empty').hidden=!empty;
  $('amount').textContent=all.length;
  $('progress').textContent='已复制 '+all.filter(r=>r.copied).length+' / '+all.length;
  $('copy').textContent=$('filter').value.trim()?'复制筛选结果':'全部复制';
  $('copy').disabled=!shown.length;
  $('clear').disabled=empty || clearing;
  $('history').disabled=Boolean(active);
  const t=totals(all);
  $('spend').textContent=money(t.spend);
  $('sales').textContent=money(t.amount);
  $('orders').textContent=t.orders;
  $('roi').textContent=t.roi;
  list.replaceChildren();
  if (!empty && !shown.length) list.textContent='找不到该账户';
  for (const row of shown) {
    const index=all.indexOf(row);
    const el=$('entry').content.firstElementChild.cloneNode(true);
    const find=q=>el.querySelector(q);
    el.dataset.id=row.id;
    find('.name').textContent=(index+1)+'. '+row.name;
    find('.meta').textContent='ID '+row.id+' · '+new Date(row.time).toLocaleTimeString('zh-CN',{hour12:false});
    for (const [label,val] of [['消耗',money(row.spend)],['成交数',row.orders],['成交金额',money(row.amount)],['ROI',row.roi.toFixed(2)]]) {
      const div=document.createElement('div'), b=document.createElement('strong');
      b.textContent=val;
      div.append(label,b);
      find('.metrics').append(div);
    }
    find('.source').textContent=legacy ? '旧版 · '+row.used+'/'+row.count+' 项'+(row.derived?' · ROI 重算':'')
      : settings().word+' · '+countLabel(row);
    find('.source').classList.toggle('calc',row.derived);
    if(row.copied){el.classList.add('copied');find('.copy').textContent='已复制 ✓'; find('.copy').title='点击再次复制';}
    find('[data-act=up]').disabled=!index || shown.length!==all.length;
    find('[data-act=down]').disabled=index===all.length-1 || shown.length!==all.length;
    list.append(el);
  }
}
async function copy(selected) {
  const group=key();
  if (!selected.length) return;
  if (selected.length>1 && !(await ask('复制 '+selected.length+' 个账户？','请确保钉钉中的目标行连续且顺序一致。如果中间有其他记录，请使用「复制本行」。'))) return;
  const current=data[group]||[];
  if (selected.some(r=>!current.includes(r))) return toast('记录有更新，请重新复制');
  try {
    await navigator.clipboard.writeText(clipboardText(selected));
    const next=(data[group]||[]).map(r=>selected.includes(r)?{...r,copied:true}:r);
    await save(group,next);
    toast('已复制 '+selected.length+' 行 × 6 列');
  } catch {toast('复制失败，请聚焦侧边栏后再试');}
}
$('list').onclick=async e=>{
  const act=e.target.closest('button')?.dataset.act;
  if(!act) return;
  const group=key(), id=e.target.closest('article').dataset.id;
  const row=rows().find(r=>r.id===id);
  if(!row) return;
  if(act==='copy') return copy([row]);
  if(act==='remove'){
    if(await ask('删除这行记录？',row.name+' · '+id)) await save(group,data[group].filter(r=>r.id!==id));
    return;
  }
  const next=rows().slice(), i=next.indexOf(row), j=i+(act==='up'?-1:1);
  if(next[j]){
    [next[i],next[j]]=[next[j],next[i]];
    await save(group,next);
    document.querySelector('article[data-id="'+id+'"]')?.scrollIntoView({block:'nearest'});
  }
};
$('copy').onclick=()=>copy(filtered());
$('export').onclick=()=>{
  const {period:date,word}=settings();
  const a=document.createElement('a');
  a.href=URL.createObjectURL(workbook(date,word,rows(),legacy));
  a.download=date+'_'+word.replace(/[\\/:*?"<>|]/g,'_')+(legacy?'_旧版.xlsx':'_搜索合计.xlsx');
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  toast('已导出本组全部 '+rows().length+' 行');
};
$('clear').onclick=async()=>{
  if(clearing || !rows().length) return;
  const group=key(), count=rows().length;
  const {period:date,word}=settings();
  const scope=legacy?'旧版':'网页搜索合计';
  const title=active?'停止采集并清空本组？':'清空本组全部记录？';
  const detail=date+' · '+word+' · '+scope+'，共 '+count+' 行。'+
    ($('filter').value.trim()?'包含被筛选隐藏的账户。':'')+'清空后无法恢复。';
  clearing=true;
  // Invalidate in-flight reads but preserve this run if the user cancels.
  if(active) active={...active};
  try {
    if(!await ask(title,detail)) return;
    if(active) stop();
    // Finish earlier writes before removing only the confirmed group.
    await writes;
    await chrome.storage.local.remove(group);
    delete data[group];
    $('filter').value='';
    $('past').hidden=true;
    toast('已清空本组 '+count+' 行记录');
  } catch {
    toast('清空失败，记录已保留，请重试');
  } finally {
    clearing=false;
    render();
  }
};
$('filter').oninput=render;
$('history').onclick=()=>{
  const select=$('past');
  if(!select.hidden){select.hidden=true;return;}
  select.replaceChildren(new Option('选择历史日期和关键词',''));
  for(const group of Object.keys(data).filter(k=>k.startsWith('batch:') && data[k].length).sort().reverse()){
    const [date,word,source]=JSON.parse(group.slice(6));
    select.add(new Option(date+' · '+word+' · '+(source?'搜索合计':'旧版')+' · '+data[group].length+' 个账户',group));
  }
  if(select.length===1) return toast('还没有历史记录');
  select.hidden=false;
  select.focus();
};
$('past').onchange=()=>{
  if(!$('past').value) return;
  const [date,word,source]=JSON.parse($('past').value.slice(6));
  const [start,end]=date.split(' 至 ');
  $('range').checked=Boolean(end);
  $('date').value=start;
  $('endDate').value=end||start;
  $('word').value=word;
  change(!source);
};
function change(showOld=false){
  legacy=showOld===true;
  $('help').textContent=legacy?'正在查看旧版 记录。开启采集会切回网页搜索合计，保留旧记录。':
    mode()==='auto'?'按所选日期自动搜索，记录网页合计。只搜姓名会包含同名下所有品类。':'开启后跟随网页搜索词，按词分组。请在网页选好相同日期并按回车搜索。';
  const range=$('range').checked;
  const {date,endDate,period}=settings();
  $('endDate').min=date;
  $('endLine').hidden=$('startLabel').hidden=$('rangeHint').hidden=!range;
  $('yesterday').hidden=$('today').hidden=range;
  const error=!date || !endDate ? '请选好开始和结束日期。'
    : endDate<date ? '结束日期不能早于开始日期。' : '';
  $('rangeHint').classList.toggle('invalid',Boolean(error));
  $('rangeHint').textContent=error || '共 '+(1+(Date.parse(endDate)-Date.parse(date))/86400000)+' 天（含起止日），每个账户记录一行合计。';
  $('rangeSummary').hidden=!range || Boolean(error) || date===endDate;
  $('rangeSummary').textContent=period+' · 区间合计';
  $('yesterday').classList.toggle('active',$('date').value===localDay(-1));
  $('today').classList.toggle('active',$('date').value===localDay());
  $('past').hidden=true;
  $('filter').value='';
  render();
}
$('today').onclick=()=>{$('date').value=localDay();change();};
$('yesterday').onclick=()=>{$('date').value=localDay(-1);change();};
$('config').oninput=e=>{
  if(e.target===$('range') && $('range').checked) $('endDate').value=$('date').value;
  change();
};
function resetProbe(){
  stability.reset();
  lastSaved='';
  if(active) active={...active,run:crypto.randomUUID()};
}
function stop(){
  active=null;
  clearTimeout(timer);
  resetProbe();
  document.body.classList.remove('running');
  $('badge').textContent='已关闭';
  $('config').disabled=false;
  $('toggle').textContent='开启采集';
  $('retry').hidden=true;
  status('已停止，浏览和搜索不会被记录。');
  render();
}
// Recheck rapidly during a transition, then back off once the row is saved.
const FAST_MS=160, IDLE_MS=500, WAIT_MS=650;
function schedule(delay){
  clearTimeout(timer);
  if(active) timer=setTimeout(tick,delay);
}
async function tick(){
  if(busy || !active) return;
  if(clearing) return schedule(FAST_MS);
  busy=true;
  let delay=FAST_MS;
  let task=active;
  try {
    const [tab]=await chrome.tabs.query({active:true,windowId:winId});
    if(task!==active) return;
    if(tab?.id!==currentTab){
      currentTab=tab?.id;
      resetProbe();
      task=active;
    }
    if(!tab?.url?.startsWith('https://business.oceanengine.com/ebp/account-manage/ecp/bidding/')){
      stability.reset();
      delay=WAIT_MS;
      return status('请在本窗口打开巨量工作台的商品投放账户。');
    }
    const [{result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:probe,args:[task]});
    if(task!==active) return;
    if(!result?.record){
      stability.reset();
      if(result?.warning) delay=WAIT_MS;
      return status(result?.message||'尚未识别表格，请稍后重新检测。',result?.warning?'warn':'');
    }
    const {record:r,word}=result;
    const signature=JSON.stringify(result);
    if(!stability.ready(result,Date.now())) return status('正在核对 '+r.name+' · '+word+' 的合计…');
    if(signature!==lastSaved){
      const [still]=await chrome.tabs.query({active:true,windowId:winId});
      if(task!==active || still?.id!==tab.id || still.url!==tab.url) return;
      if(!task.auto && $('word').value!==word){
        $('word').value=word;
        $('filter').value='';
      }
      lastSaved=signature;
      const group=groupKey(task.period,word);
      await save(group,upsert(data[group]||[],r));
    }
    delay=IDLE_MS;
    if(task===active) status('已记录 '+r.name+' · '+word+' · '+countLabel(r)+' · 消耗 '+money(r.spend)+'，可切换账户。','good');
  } catch {
    if(task===active){stability.reset();status('页面正在切换或无法读取，请检查扩展的网站访问权限并重新检测。','warn');}
    delay=WAIT_MS;
  } finally {
    busy=false;
    schedule(task===active ? delay : FAST_MS);
  }
}
$('toggle').onclick=()=>{
  if(clearing) return;
  if(active) return stop();
  const opts=settings();
  if(opts.auto && !opts.word) return $('word').focus();
  if(!$('date').reportValidity() || ($('range').checked && !$('endDate').reportValidity())) return;
  $('word').value=opts.word;
  if(legacy) change();
  active={...opts,run:crypto.randomUUID()};
  chrome.storage.local.set({prefs:{word:opts.word,auto:opts.auto}});
  $('filter').value='';
  $('past').hidden=true;
  $('config').disabled=true;
  $('badge').textContent='采集中';
  $('toggle').textContent='停止采集';
  $('retry').hidden=false;
  document.body.classList.add('running');
  render();
  status('正在检测当前账户…');
  tick();
};
chrome.tabs.onActivated.addListener(({windowId})=>{
  if(active && windowId===winId){
    resetProbe();
    schedule(0);
  }
});
$('retry').onclick=()=>{resetProbe();status('正在重新检测…');tick();};
window.addEventListener('pagehide',stop);
document.addEventListener('visibilitychange',()=>{if(document.hidden && active) stop();});
async function init(){
  winId=(await chrome.windows.getCurrent()).id;
  data=await chrome.storage.local.get(null);
  $('date').value=$('endDate').value=localDay(-1);
  $('word').value=data.prefs?.word||'';
  if(data.prefs?.auto===false) document.querySelector('[value=manual]').checked=true;
  $('config').disabled=$('toggle').disabled=false;
  change();
}
init().catch(()=>status('无法读取本地记录，请重新加载扩展。','warn'));