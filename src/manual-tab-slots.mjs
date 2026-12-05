// 在浏览器中运行。事务只负责一次点击的判断，游戏请求不在事务里执行。
export function createManualTabSlots(version) {
  let database, opening;
  const owned = new Map();
  const seenGifts = new Map();
  let scope, policy;
  const policyKey = () => 'cw-manual-limit:'+scope;
  const clock = () => performance.timeOrigin + performance.now();
  const frequent = () => Object.assign(Error('操作频繁'), {code:'ACCOUNT_RESOURCE_BUSY',notSent:true});
  const unavailable = () => Object.assign(Error('浏览器暂时无法核对跨页名额，请重新点击'), {notSent:true});
  function applyPolicy(next) {
    if (next?.version!==version || next.scope!==scope || !Number.isSafeInteger(next.revision) || !Number.isInteger(next.limit) || next.limit<1 || next.limit>10) return false;
    if (policy && next.revision<=policy.revision) return false;
    policy=next;
    return true;
  }
  function readPolicy() {
    if (scope) try { applyPolicy(JSON.parse(localStorage.getItem(policyKey()))); } catch { /* 当前页仍接收服务端更新。 */ }
    return policy?.limit;
  }
  function setPolicy(next) {
    if (next?.version!==version || typeof next.scope!=='string' || !next.scope || (scope && scope!==next.scope)) return;
    scope=next.scope;
    if (policy && next.revision<=policy.revision) return;
    readPolicy();
    if (applyPolicy(next)) {
      try { localStorage.setItem(policyKey(),JSON.stringify(policy)); } catch { /* 仍有事件流和状态快照。 */ }
    }
  }
  const ticketOf = token => token.slice(token.lastIndexOf('/')+1);
  function occupied(row) {
    const gift=row.gift?.version===version && row.gift.ticket;
    return row.active.length + (gift && !row.active.some(token=>ticketOf(token)===gift) ? 1 : 0);
  }
  function rememberRelease(row, before, at) {
    for (let n=before; n>occupied(row); n--) row.below[n]=Math.max(at,row.below[n] || 0);
  }

  function open() {
    if (database) return Promise.resolve(database);
    if (!opening) opening = new Promise((resolve,reject) => {
      if (!globalThis.indexedDB) { reject(unavailable()); return; }
      const request = indexedDB.open('cw-manual-slots',1);
      request.onupgradeneeded = () => request.result.createObjectStore('accounts');
      request.onerror = () => reject(unavailable());
      request.onsuccess = () => {
        const db = database = request.result;
        db.onversionchange = () => { db.close(); if (database===db) database=null; };
        db.onclose = () => { if (database===db) database=null; };
        resolve(db);
      };
    }).finally(() => { opening=null; });
    return opening;
  }

  function transaction(keys, change, mode = 'readwrite') {
    function start(db) {
      return new Promise((resolve,reject) => {
        const tx = db.transaction('accounts',mode), store = tx.objectStore('accounts');
        const rows = new Map();
        let result, failure;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(failure || unavailable());
        for (const key of keys) {
          const request = store.get(key);
          request.onsuccess = () => {
            rows.set(key, request.result || {active:[],below:{}});
            if (rows.size !== keys.length) return;
            try { result = change(rows,(key,row)=>store.put(row,key)); }
            catch (error) { failure=error; tx.abort(); }
          };
        }
      });
    }
    return database ? start(database) : open().then(start);
  }

  function remove(rows, save, tokens, at) {
    for (const [key,row] of rows) {
      const remaining = row.active.filter(token=>!tokens.has(token));
      if (remaining.length===row.active.length) continue;
      // 已点下的操作即使稍后才进入本地事务，也不能用点击之后释放的名额。
      const before=occupied(row);
      row.active=remaining;
      rememberRelease(row,before,at);
      save(key,row);
    }
  }

  // 标签页被浏览器直接终止时，属于该文档的空 Blob URL 会自动失效。
  // 仅探测本源临时 Blob，不访问控制台或游戏，也不依赖后台页的定时心跳。
  function alive(token) {
    if (typeof token!=='string' || !token.startsWith('blob:'+location.origin+'/')) return Promise.resolve(false);
    return new Promise(resolve=>{
      const xhr=new XMLHttpRequest();
      xhr.open('GET',token); xhr.onload=()=>resolve(xhr.status===200); xhr.onerror=()=>resolve(false);
      xhr.onabort=xhr.ontimeout=()=>resolve(true);
      xhr.timeout=1500; xhr.send();
    });
  }

  let sweeping = null;
  function recover(keys) {
    keys=[...new Set(keys)];
    if (!keys.length || sweeping) return sweeping;
    sweeping=(async()=>{
      const tokens=await transaction(keys,rows=>[...new Set([...rows.values()].flatMap(row=>row.active))],'readonly');
      if (!tokens.length) return;
      const canary=URL.createObjectURL(new Blob([]));
      try { if (!await alive(canary)) return; } finally { URL.revokeObjectURL(canary); }
      const dead=new Set((await Promise.all(tokens.map(async token=>!await alive(token) && token))).filter(Boolean));
      if (dead.size) await transaction(keys,(rows,save)=>remove(rows,save,dead,clock()));
    })().catch(()=>{}).finally(()=>{sweeping=null;});
    return sweeping;
  }

  function syncGift(key, notice) {
    if (!key || !notice || notice.version!==version || !Number.isSafeInteger(notice.revision)) return;
    if ((seenGifts.get(key) ?? -1)>=notice.revision) return;
    seenGifts.set(key,notice.revision);
    return transaction([key],(rows,save)=>{
      const row=rows.get(key);
      if (row.gift?.version===version && row.gift.revision>=notice.revision) return;
      const before=occupied(row);
      row.gift=notice;
      rememberRelease(row,before,clock());
      save(key,row);
    }).catch(error=>{ if(seenGifts.get(key)===notice.revision) seenGifts.delete(key); throw error; });
  }

  async function acquire(keys, {partial=false,signal}={}) {
    keys=[...new Set(keys)];
    if (!keys.length) return null;
    const clicked=clock(), initial=readPolicy();
    signal?.throwIfAborted();
    const token=URL.createObjectURL(new Blob([]));
    let granted;
    try {
      granted=await transaction(keys,(rows,save)=>{
        signal?.throwIfAborted();
        const limit=Math.min(initial,readPolicy());
        if (!Number.isSafeInteger(limit) || limit<1) throw unavailable();
        const available=keys.filter(key=>{
          const row=rows.get(key);
          return occupied(row)<limit && (row.below[limit] || 0)<=clicked;
        });
        if (!available.length || (!partial && available.length!==keys.length)) throw frequent();
        for (const key of available) {
          const row=rows.get(key); row.active.push(token); save(key,row);
        }
        return available;
      });
    } catch (error) {
      URL.revokeObjectURL(token);
      if (error.code==='ACCOUNT_RESOURCE_BUSY') void recover(keys);
      throw error;
    }
    const held=new Set(granted);
    let releasing=0;
    async function release(subset=granted) {
      const drop=subset.filter(key=>held.delete(key));
      if (!drop.length) return;
      releasing++;
      try { await transaction(drop,(rows,save)=>remove(rows,save,new Set([token]),clock())); }
      finally {
        releasing--;
        if (!releasing && !held.size) { owned.delete(token); URL.revokeObjectURL(token); }
      }
    }
    owned.set(token,release);
    if (signal?.aborted) { await release(); signal.throwIfAborted(); }
    return {granted,ticket:ticketOf(token),release};
  }
  return {acquire,recover,setPolicy,syncGift,close() { for (const release of owned.values()) void release().catch(()=>{}); }};
}
