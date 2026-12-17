export function localDay(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return [d.getFullYear(), d.getMonth()+1, d.getDate()].map(x => String(x).padStart(2,'0')).join('-');
}

// Keep the existing single-day keys, including a range with equal endpoints.
export const periodLabel = (start,end=start) => start===end ? start : start+' 至 '+end;

export const fields = ['消耗','转化数','成交数','成交金额','转化成本','ROI'];
export function six({spend, orders, amount, roi}) {
  return [spend.toFixed(3),String(orders),String(orders),amount.toFixed(3),spend.toFixed(3),roi.toFixed(2)];
}
export const clipboardText = rows => rows.map(r => six(r).join('\t')).join('\r\n');
export const groupKey = (date, word, legacy=false) =>
  'batch:' + JSON.stringify(legacy ? [date,word] : [date,word,'summary']);

export function upsert(rows, record) {
  const next = rows.slice();
  const i = next.findIndex(a => a.id === record.id);
  const old = next[i];
  next[i < 0 ? next.length : i] = {
    ...record, copied: Boolean(old?.copied && clipboardText([old]) === clipboardText([record])),
    time: Date.now()
  };
  return next;
}

export function totals(rows) {
  const sum = k => rows.reduce((n,row) => n + Math.round(row[k] * 1000),0)/1000;
  const spend = sum('spend'), amount = sum('amount');
  return {spend, amount, orders: sum('orders'), roi: spend ? (amount/spend).toFixed(2) : '—'};
}

// Only consider a result after several identical observations of a foreground page.
export class Stability {
  reset() { this.last = null; this.since = 0; this.samples = 0; }
  ready(result, now) {
    const key = JSON.stringify(result);
    if (key !== this.last) {
      this.last = key;
      this.since = now;
      this.samples = 1;
      return false;
    }
    return ++this.samples >= 3 && now-this.since >= 300;
  }
}
