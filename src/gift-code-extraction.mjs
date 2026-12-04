export const defaultGiftPattern = String.raw`(?:礼包码|兑换码)[：:][ \t]*(?<code>[\p{L}\p{N}_-]+)`;

// 游侠网的正文在「兑换码」「使用方式」两节之间，保留代码和精确有效期。
export const giftArticleRule = {
  mode:'text', jsonField:'',
  pattern:/更新时间[：:][^\S\r\n]*(?<updatedAt>\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)|^(?<=疯狂水世界[\s\S]*?^[^\S\r\n]*一[、.．][^\S\r\n]*兑换码[^\S\r\n]*$[\s\S]*?)(?![^\r\n]*兑换码[：:]?[^\S\r\n]*$)[^\S\r\n]*(?<code>[\p{L}\p{N}_-]{1,128})(?:[^\S\r\n]*[（(]有效期至[^\S\r\n]*(?<expiresAt>[^）)\r\n]+)[）)])?[^\S\r\n]*$(?=[\s\S]*?^[^\S\r\n]*二[、.．][^\S\r\n]*使用方式[^\S\r\n]*$)/.source,
};

const codePattern = /^[\p{L}\p{N}_-]{1,128}$/u;

export function giftSourceTime(value,endOfDay=false) {
  if (value == null || value === '') return null;
  const parts = typeof value === 'string' && /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?)(Z|[+-]\d{2}:\d{2})?)?$/.exec(value);
  if (!parts) throw Error('礼包码来源的时间格式异常');
  const [,year,month,day,time,zone] = parts;
  const date = [year,month.padStart(2,'0'),day.padStart(2,'0')].join('-');
  const midnight = Date.parse(date+'T00:00:00Z');
  const stamp = Date.parse(date+'T'+(time ?? (endOfDay?'23:59:59.999':'00:00:00'))+(zone ?? '+08:00'));
  if (!Number.isFinite(stamp) || !Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0,10) !== date)
    throw Error('礼包码来源的时间格式异常');
  return stamp;
}

function articleText(html) {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'')
    .replace(/<(?:br\b[^>]*|\/p|\/div|\/li|\/h[1-6])>/gi,'\n').replace(/<[^>]*>/g,'')
    .replace(/&#(x[0-9a-f]+|[0-9]+);/gi,(_,value)=>{
      const n = /^x/i.test(value) ? parseInt(value.slice(1),16) : Number(value);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }).replace(/&(nbsp|amp|quot|apos|lt|gt);/gi,(_,key)=>({nbsp:' ',amp:'&',quot:'"',apos:"'",lt:'<',gt:'>'})[key.toLowerCase()]);
}

export function extractGiftRows({mode,pattern,jsonField},body,time) {
  const regex = new RegExp(pattern,'gmu'), rows = new Map();
  let updatedAt = null;
  function collect(text) {
    for (const match of text.matchAll(regex)) {
      const groups = match.groups ?? {};
      if (groups.updatedAt) updatedAt = giftSourceTime(groups.updatedAt.trim());
      const code = (Object.hasOwn(groups,'code') ? groups.code : match.length > 1 ? match[1] : match[0])?.trim();
      if (!code) continue;
      if (!codePattern.test(code)) throw Error('匹配结果含有无效礼包码，请用捕获组只选中码值');
      const startsAt = giftSourceTime(groups.startsAt?.trim()), expiresAt = giftSourceTime(groups.expiresAt?.trim(),true);
      if (startsAt !== null && expiresAt !== null && startsAt > expiresAt)
        throw Error('礼包码来源的生效时间晚于到期时间');
      rows.set(code,{code,startsAt,expiresAt});
      if (rows.size > 500) throw Error('匹配超过 500 个不同礼包码，请缩小匹配范围');
    }
  }
  if (mode === 'raw' && jsonField) {
    let data;
    try { data = JSON.parse(body); } catch { throw Error('来源返回的 JSON 格式异常'); }
    if (!data || !Object.hasOwn(data,jsonField) || !Array.isArray(data[jsonField])) throw Error('响应缺少 JSON 数组字段 '+jsonField);
    for (const entry of data[jsonField]) collect(JSON.stringify(entry,null,2));
  } else {
    collect(mode === 'text' ? articleText(body) : body);
    if (!rows.size) throw Error('未匹配到礼包码，请检查提取规则');
  }
  return {updatedAt:new Date(updatedAt ?? time).toISOString(),rows:[...rows.values()]};
}
