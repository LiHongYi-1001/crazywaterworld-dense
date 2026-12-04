import { readProtocolSource } from './protocol-source.mjs';
export { PROTO_BUNDLE } from './protocol-source.mjs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { installedWechatPackage } from './wechat-package-store.mjs';
import { protocolFromWxapkgSchema } from './wxapkg-protocol-schema.mjs';

const require = createRequire(import.meta.url);

const TARGET = 'chunks:///_virtual/proto-bundle.js';

function instanceOf(n, t) {
  return t != null && typeof Symbol !== 'undefined' && t[Symbol.hasInstance]
    ? !!t[Symbol.hasInstance](n)
    : n instanceof t;
}

const SWC_HELPERS = {
  _instanceof: { _: instanceOf },
  _type_of: { _: (v) => typeof v },
};

const emptyHelpers = new Proxy({}, { get: () => () => undefined });

function makeSystem(collector) {
  return {
    register(name, deps, declare) {
      if (typeof name !== 'string') {
        collector.outer = { deps: name, declare: deps };
        return;
      }
      if (name === TARGET) collector.target = { deps, declare };
    },
  };
}

function moduleRequire(name) {
  const base = name.slice(name.lastIndexOf('/') + 1);
  if (SWC_HELPERS[base]) return SWC_HELPERS[base];
  return emptyHelpers;
}

let cachedProtocol;
let uploadedProtocol;

export function loadProtocol(bundlePath, reportSource, previous) {
  if (!bundlePath && !process.env.CW_PROTO_BUNDLE) {
    const installed = installedWechatPackage();
    if (installed) {
      const source = { type:'已上传的协议包', version:null, signature:'wxapkg:' + installed.id };
      if (uploadedProtocol?.source.signature !== source.signature) {
        const schema = JSON.parse(fs.readFileSync(installed.descriptor, 'utf8'));
        uploadedProtocol = { source, protocol:protocolFromWxapkgSchema(schema) };
      }
      reportSource?.({ ...source });
      return previous?.source?.signature === source.signature ? previous.protocol : uploadedProtocol.protocol;
    }
  }
  const cached = cachedProtocol;
  let source, identity;
  const src = readProtocolSource(bundlePath, (info, stamp) => { source = info; identity = stamp; }, cached?.identity);
  if (src === null) {
    reportSource?.({ ...cached.source });
    return previous?.source?.signature === cached.source.signature ? previous.protocol : cached.protocol;
  }
  source = { ...source, signature: createHash('sha256').update(JSON.stringify(source)).update(src).digest('hex') };
  reportSource?.({ ...source });
  if (cached?.source.signature === source.signature) {
    cachedProtocol = { ...cached, source, identity };
    return previous?.source?.signature === source.signature ? previous.protocol : cached.protocol;
  }
  if (previous?.source?.signature === source.signature) {
    if (previous.protocol) cachedProtocol = { protocol:previous.protocol, source, identity };
    return previous.protocol;
  }
  const collector = { outer: null, target: null };

  const System = makeSystem(collector);
  const defined = new Map();
  const cache = new Map();

  function define(name, factory) {
    defined.set(name, factory);
  }

  function req(name) {
    if (cache.has(name)) return cache.get(name);
    const factory = defined.get(name);
    if (!factory) return moduleRequire(name);
    const mod = { exports: {} };
    cache.set(name, mod.exports);
    factory(req, mod, mod.exports);
    cache.set(name, mod.exports);
    return mod.exports;
  }

  const runtimeRequire = (name) => moduleRequire(name);

  new Function('define', 'require', 'System', 'console', src)(
    define,
    req,
    System,
    console,
  );

  const entry = [...defined.keys()].find((k) => /^src\/chunks\/bundle\..*\.js$/.test(k));
  if (entry) req(entry);
  // APP 的 Cocos 协议文件可直接注册模块，微信资源会先执行 define 包装层。
  if (collector.outer) {
    const outerApi = collector.outer.declare(() => {}, { id: '', meta: { url: '' } });
    outerApi.execute();
  }

  if (!collector.target) throw new Error(`module not captured: ${TARGET}`);
  if (collector.target.deps.length !== 2) {
    throw new Error(`unexpected deps: ${JSON.stringify(collector.target.deps)}`);
  }

  let exports = {};
  const _export = (k, v) => {
    if (typeof k === 'object') Object.assign(exports, k);
    else exports[k] = v;
  };
  const api = collector.target.declare(_export, { id: TARGET, meta: { url: TARGET } });
  const minimal = require('protobufjs/minimal');
  api.setters[1]({ default: minimal });
  api.execute();

  const protocol = exports.protocol;
  if (!protocol) throw new Error('protocol table not exported');
  cachedProtocol = { protocol, source, identity };
  return protocol;
}

export function describe(protocol) {
  const keys = Object.keys(protocol);
  let messages = 0;
  let enums = 0;
  const services = [];
  for (const k of keys) {
    const v = protocol[k];
    if (typeof v === 'function' && typeof v.encode === 'function') messages++;
    else if (typeof v === 'function' && /Service/.test(k)) services.push(k);
    else if (v && typeof v === 'object' && !v.encode) enums++;
  }
  return { total: keys.length, messages, enums, services };
}
