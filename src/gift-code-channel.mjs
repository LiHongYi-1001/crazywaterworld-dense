import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { Worker } from 'node:worker_threads';

const MAX_SOURCE_BYTES = 1024 * 1024;
const restricted = new BlockList();
for (const [address,prefix] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
  ['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],
  ['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],
  ['203.0.113.0',24],['224.0.0.0',3],
]) restricted.addSubnet(address,prefix);
for (const [address,prefix] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]])
  restricted.addSubnet(address,prefix,'ipv6');
const publicAddress = address => isIP(address) === 4 ? !restricted.check(address)
  : isIP(address) === 6 && /^[23]/.test(address) && !restricted.check(address,'ipv6');

function channelUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw Error('请输入完整的渠道网址'); }
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password)
    throw Error('渠道需要无需登录的 HTTP 或 HTTPS 网址');
  const host = url.hostname.replace(/^\[|\]$/g,'');
  if (isIP(host) ? !publicAddress(host) : !host.includes('.') || /(?:^|\.)(localhost|local)\.?$/i.test(host))
    throw Error('请输入可公开访问的渠道网址');
  url.hash = '';
  return url;
}

export function giftChannelConfig(input) {
  const name = typeof input?.name === 'string' && input.name.trim();
  if (!name || name.length > 80) throw Error('渠道名称需要 1 至 80 个字符');
  if (typeof input.url !== 'string' || input.url.length > 4096) throw Error('渠道网址无效');
  const url = channelUrl(input.url).href;
  const {mode,pattern} = input;
  if (!['text','raw'].includes(mode)) throw Error('请选择提取方式');
  const jsonField = mode === 'raw' ? input.jsonField ?? '' : '';
  if (typeof jsonField !== 'string' || jsonField.length > 128) throw Error('JSON 数组字段无效');
  if (typeof pattern !== 'string' || !pattern.trim() || pattern.length > 2000)
    throw Error('请输入 1 至 2000 个字符的提取正则');
  try { new RegExp(pattern,'gmu'); } catch { throw Error('提取正则格式无效'); }
  return {name,url,mode,pattern,jsonField:jsonField.trim()};
}

// 校验这次连接真正使用的地址，DNS 变化时也要重新核对。
function publicLookup(host,options,callback) {
  lookup(host,{...options,all:true},(error,entries)=>{
    if (error) return callback(error);
    if (!entries.length || entries.some(entry=>!publicAddress(entry.address)))
      return callback(Error('渠道地址需要指向公网'));
    if (options.all) return callback(null,entries);
    callback(null,entries[0].address,entries[0].family);
  });
}

function requestPublic(url,options) {
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve,reject)=>{
    transport.get(url,{...options,agent:false,lookup:publicLookup},body=>{
      const status = body.statusCode;
      resolve({body,status,ok:status >= 200 && status < 300});
    }).on('error',reject);
  });
}

export async function fetchGiftChannel(value,fetcher,signal) {
  const url = channelUrl(value);
  const request = new AbortController();
  const signals = [request.signal,AbortSignal.timeout(15000)];
  if (signal) signals.push(signal);
  const options = {signal:AbortSignal.any(signals),redirect:'error',
    headers:{'user-agent':'CrazyWaterWorld-GiftCatalog/1.0',accept:'text/html, text/plain, application/json'}};
  try {
    const response = await (fetcher ? fetcher(url.href,options) : requestPublic(url,options));
    if (!response.ok || !response.body) throw Error('礼包码来源暂时不可用（HTTP '+response.status+'）');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_SOURCE_BYTES) throw Error('礼包码来源页面超过读取上限');
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally { request.abort(); }
}

export function parseGiftChannel(config,body,time,signal) {
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const worker = new Worker(new URL('./gift-code-channel-worker.mjs',import.meta.url),{
      workerData:{config:{mode:config.mode,pattern:config.pattern,jsonField:config.jsonField},body,time},
      execArgv:[],
    });
    let done = false;
    const finish = (error,result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      void worker.terminate().catch(()=>{});
      if (error) reject(error);
      else resolve(result);
    };
    const abort = () => finish(signal.reason ?? Error('渠道读取已取消'));
    const timer = setTimeout(()=>finish(Error('渠道提取超时，请缩小匹配范围')),1500);
    signal?.addEventListener('abort',abort,{once:true});
    worker.once('message',result=>finish(result.error ? Error(result.error) : null,result));
    worker.once('error',error=>finish(error));
    worker.once('exit',()=>finish(Error('渠道提取中止')));
  });
}
