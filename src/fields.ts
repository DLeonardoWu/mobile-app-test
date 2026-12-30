// 动态值仅在本屏内比较，日志中只出现字段名和校验类型。
export type FieldFormat = 'date' | 'amount' | 'status' | 'maskedName' | 'maskedId';

export function fieldFormat(value: unknown): value is FieldFormat {
  return ['date', 'amount', 'status', 'maskedName', 'maskedId'].some(k => k === value);
}

function validDate(value: string): boolean {
  const parts = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(value) ??
    /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (!parts) return false;
  const [y, m, d] = parts.slice(1).map(Number);
  const date = new Date(Date.UTC(y, m-1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m-1 && date.getUTCDate() === d;
}

function fieldValue(texts: string[], label: string):string {
  const key = label.trim();
  if (!key) return '';
  // Android 无障碍节点会把标签和值拼成“标签,值”。排除同名前缀和空标签。
  const visible = texts.map(t => t.trim()).filter(Boolean);
  const values = visible.filter(t => t.startsWith(key))
    .map(t => t.slice(key.length)).filter(t => /^[,，:：\s]/.test(t))
    .map(t => t.replace(/^\s*[,，:：]?\s*/, '').trim());
  // 部分详情页将标题与值拆成两个相邻的文本节点。
  for (const [index, text] of visible.entries()) {
    if (text === key) values.push(visible[index+1] ?? '');
  }
  return values.length===1?values[0]:'';
}

// 仅在内存比对已核实钱包的可见字符和掩码长度。报告不记录实名值。
export function identityMatches(texts:string[],name:string,idCard:string){
  const stars=(v:string)=>v.replace(/(\d{1,2})个星号/g,(_,n)=>'*'.repeat(Number(n)))
    .replace(/星号/g,'*').replace(/[,，\s]/g,'');
  const visibleName=stars(fieldValue(texts,'姓名'));
  const visibleId=stars(fieldValue(texts,'证件号码')).toUpperCase();
  const expected=name.trim();
  if([...expected].length<2||!/^\d{17}[\dX]$/i.test(idCard))return false;
  const parts=visibleId.match(/^(\d{1,6})(\*+)(\d{1,4}[\dX]?)$/);
  return fieldValue(texts,'证件类型')==='居民身份证'&&
    visibleName==='*'.repeat([...expected].length-1)+[...expected].at(-1)&&
    !!parts&&visibleId.length===18&&idCard.startsWith(parts[1])&&idCard.toUpperCase().endsWith(parts[3]);
}

export function checkField(texts: string[], label: string, format: FieldFormat): boolean {
  const value = fieldValue(texts,label);
  if(!value)return false;
  switch (format) {
    case 'date': return validDate(value);
    case 'amount': return /^[+-]?[¥￥]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2}|点\d{1,2})?元?$/.test(value);
    case 'status': return /^(?:交易|支付|转账|收款|转钱|充值|退款|充钱包|存银行)?(?:成功|失败|处理中|已完成|已退款|已关闭)$/.test(value);
    case 'maskedName': return /^(?:星号,|[1-9]\d?个星号,|\*+)[\p{Script=Han}]$/u.test(value);
    case 'maskedId': {
      const parts = /^(\d{1,6}),([1-9]\d?)个星号,(\d{1,4}[\dX]?),?$/.exec(value);
      return !!parts && parts[1].length + Number(parts[2]) + parts[3].length === 18;
    }
    default: return false;
  }
}

// 支持日历月、闭区间和快捷选项。标题和可见交易必须同时匹配。
function timeOfDay(label: string): number {
  if (!validDate(label)) return NaN;
  const [y,m,d] = label.split(/\D/).map(Number);
  return Date.UTC(y,m-1,d);
}

function explicitPeriod(label: string) {
  const month = /^(\d{4})年([1-9]|1[0-2])月$/.exec(label);
  if (month && +month[1] >= 1000) {
    return { start:Date.UTC(+month[1],+month[2]-1,1), end:Date.UTC(+month[1],+month[2],0), heading:label };
  }
  const parts = label.split('至');
  if (parts.length !== 2 || !parts.every(d => d.endsWith('日'))) return;
  const [start,end] = parts.map(timeOfDay);
  if (start <= end) return {start,end,heading:label};
}

const offsets = new Map([['上月',1],['近三月',2],['近一年',11]]);
export function validPeriod(value: unknown): value is string {
  return typeof value === 'string' && (offsets.has(value) || !!explicitPeriod(value));
}

export function periodFor(preset:string, now:Date) {
  const offset = offsets.get(preset);
  if (offset === undefined) return explicitPeriod(preset);
  const [year,month,day] = now.toLocaleDateString('sv-SE',{ timeZone:'Asia/Hong_Kong' }).split('-').map(Number);
  const start = Date.UTC(year,month-1-offset,1);
  const end = preset === '上月' ? Date.UTC(year,month-1,0) : Date.UTC(year,month-1,day);
  const chinese = (date:Date) => `${date.getUTCFullYear()}年${date.getUTCMonth()+1}月${date.getUTCDate()}日`;
  const heading = preset === '上月' ? chinese(new Date(start)).replace(/1日$/,'') : chinese(new Date(start))+'至'+chinese(new Date(end));
  return {start,end,heading};
}

export function checkPeriod(buttons: string[], preset: string, now = new Date()): boolean {
  const range = periodFor(preset,now);
  if (!range) return false;
  const {start,end,heading} = range;
  const labels = buttons.map(b => b.replace(/\s/g,''));
  const titles = labels.filter(t => !t.includes('余额') && /^\d{4}年/.test(t));
  if (titles.length !== 1 || titles[0].replace(/[,，]可切换日期$/,'') !== heading) return false;
  const rows = labels.filter(t=>t.includes('余额'));
  return !!rows.length && rows.every(t=>{
    const dates = t.match(/\d{4}年\d{1,2}月\d{1,2}日/g);
    if (dates?.length !== 1) return false;
    const time = timeOfDay(dates[0]);
    return time >= start && time <= end;
  });
}
