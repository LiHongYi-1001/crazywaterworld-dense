import protobuf from 'protobufjs';

// 网页收到的协议包只有声明数据会进入控制台。不要执行包内的 JavaScript。
const namePattern = '[A-Za-z_][A-Za-z0-9_]*';
const variablePattern = '[A-Za-z_$][A-Za-z0-9_$]*';
const unsafeNames = new Set(['__proto__', 'prototype', 'constructor', 'toJSON', 'toObject', 'hasOwnProperty', '$type']);
const reservedFields = new Set(['encode', 'decode', 'encodeDelimited', 'decodeDelimited', 'fromObject', 'verify', 'create']);
const validName = name => new RegExp('^' + namePattern + '$').test(name) && !unsafeNames.has(name);
const quote = value => value.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&');
const scalars = 'double|float|int32|uint32|sint32|fixed32|sfixed32|int64|uint64|sint64|fixed64|sfixed64|bool|string|bytes';
const scalarTypes = new Set(scalars.split('|'));
const mapKeys = new Set('int32 uint32 sint32 fixed32 sfixed32 int64 uint64 sint64 fixed64 sfixed64 bool string'.split(' '));

function fieldDefault(text) {
  if (text === 'null' || /\.(?:emptyArray|emptyObject|newBuffer\(\[\]\))$/.test(text)) return undefined;
  if (/^[-+]?\d+(?:\.\d+)?(?:e[-+]?\d+)?$/i.test(text)) {
    const value = Number(text);
    if (Number.isFinite(value)) return value;
  }
  if (text === '!0' || text === 'true') return true;
  if (text === '!1' || text === 'false') return false;
  const long = text.match(/^\w+\.Long\?\w+\.Long\.fromBits\((-?\d+),0,!1\):(-?\d+)$/);
  if (long && long[1] === long[2] && Number.isSafeInteger(Number(long[2]))) return Number(long[2]);
  if (/^"(?:[^"\\]|\\.)*"$/.test(text)) return JSON.parse(text);
  throw new Error('协议包含尚未支持的字段默认值');
}

function parseMessage(body, ctor) {
  const encode = body.indexOf(ctor + '.encode=function(');
  const decode = body.indexOf(ctor + '.decode=function(', encode === -1 ? 0 : encode);
  if (encode < 0 || decode < 0) throw new Error('协议消息编码声明不完整');
  const encoded = body.slice(encode, decode);
  const args = encoded.match(new RegExp('^' + quote(ctor) + '\\.encode=function\\((' + variablePattern + '),(' + variablePattern + ')\\)'));
  if (!args) throw new Error('协议消息编码格式未识别');
  const [, input, writer] = args.map(quote);
  const proto = quote(ctor) + '\\.prototype\\.(' + namePattern + ')=';
  const fields = Object.create(null);
  const ids = new Set();
  const declarations = body.slice(0, encode);
  for (const match of declarations.matchAll(new RegExp(proto + '([\\s\\S]*?)(?=,' + proto + '|,Object\\.defineProperty|,$|$)', 'g'))) {
    const [, name, defaultValue] = match;
    if (!validName(name) || reservedFields.has(name) || fields[name]) throw new Error('协议字段名称无效或重复');
    const fieldStart = input + '\\.' + quote(name);
    const scalar = encoded.match(new RegExp(writer + '\\.uint32\\((\\d+)\\)\\.(' + scalars + ')\\(' + fieldStart + '(?:\\[' + variablePattern + '\\])?\\)'));
    const nested = encoded.match(new RegExp('\\.protocol\\.(' + namePattern + ')\\.encode\\(' + fieldStart
      + '(?:\\[' + variablePattern + '\\])?,' + writer + '\\.uint32\\((\\d+)\\)\\.fork\\(\\)\\)'));
    const repeated = /\.emptyArray$/.test(defaultValue);
    let id = Number(scalar?.[1] ?? nested?.[2]) >>> 3;
    let type = scalar?.[2] ?? nested?.[1];
    let keyType;
    if (/\.emptyObject$/.test(defaultValue)) {
      const map = encoded.match(new RegExp('Object\\.keys\\(' + fieldStart + '\\)[\\s\\S]{0,160}?\\b' + writer
        + '\\.uint32\\((\\d+)\\)\\.fork\\(\\)\\.uint32\\(\\d+\\)\\.(' + scalars + ')\\('));
      const value = fieldStart + '\\[' + variablePattern + '\\[' + variablePattern + '\\]\\]';
      const primitive = encoded.match(new RegExp('\\.(' + scalars + ')\\(' + value + '\\)'));
      const message = encoded.match(new RegExp('\\.protocol\\.(' + namePattern + ')\\.encode\\(' + value + ','));
      id = Number(map?.[1]) >>> 3;
      keyType = map?.[2];
      type = primitive?.[1] ?? message?.[1];
      if (!mapKeys.has(keyType)) throw new Error('协议映射键类型未识别');
    }
    if (!id || ids.has(id) || !type || !validName(type)) throw new Error('协议字段声明未识别：' + name);
    ids.add(id);
    const required = body.slice(decode).includes("missing required '" + name + "'");
    const value = fieldDefault(defaultValue);
    const field = { id, type };
    if (keyType) field.keyType = keyType;
    else if (repeated) {
      field.rule = 'repeated';
      // 现有生成器写入非紧凑数组，读取端仍兼容紧凑格式。
      if (scalar) field.options = { packed: false };
    } else {
      if (required) field.rule = 'required';
      if (value !== undefined) field.options = { default: value };
    }
    fields[name] = field;
  }
  const oneofs = Object.create(null);
  const oneof = new RegExp('Object\\.defineProperty\\(' + quote(ctor) + '\\.prototype,"(' + namePattern
    + ')",\\{get:' + variablePattern + '\\.oneOfGetter\\(' + variablePattern + '=(\\[[^\\]]*\\])','g');
  for (const match of declarations.matchAll(oneof)) {
    const [, name, members] = match;
    if (!validName(name) || reservedFields.has(name) || Object.hasOwn(fields,name)) throw new Error('协议互斥字段名称无效');
    const list = JSON.parse(members);
    if (list.length<1 || !list.every(field=>typeof field==='string'&&Object.hasOwn(fields,field))) throw new Error('协议互斥字段声明无效');
    oneofs[name] = { oneof:list };
  }
  return Object.keys(oneofs).length ? { fields, oneofs } : { fields };
}

export function extractWxapkgProtocolSchema(source) {
  const module = /System\.register\(["']chunks:\/\/\/_virtual\/proto-bundle\.js["'],/.exec(source);
  if (!module) throw new Error('协议分包缺少 proto-bundle 模块');
  const tail = source.slice(module.index + module[0].length);
  const nextModule = tail.indexOf('System.register(');
  const protocol = nextModule < 0 ? tail : tail.slice(0, nextModule);
  const namespace = new RegExp('["\']protocol["\'],' + variablePattern + '\\.protocol=\\(\\((' + variablePattern + ')=\\{\\}\\)\\.').exec(protocol);
  if (!namespace) throw new Error('协议包声明格式未识别');
  const declarations = protocol.slice(namespace.index + namespace[0].length - 1);
  const owner = quote(namespace[1]);
  const members = [...declarations.matchAll(new RegExp('(?:^\\.|,' + owner + '\\.)(' + namePattern
    + ')=(function\\(\\)\\{(?:var [\\w$,]+;)?function (' + variablePattern + ')\\(|\\(\\((' + variablePattern + ')=Object\\.create\\(('
    + variablePattern + ')=\\{\\}\\)\\))','g'))];
  if (members.length < 100 || members.length > 5000) throw new Error('协议分包消息数量异常');
  const result = Object.create(null);
  for (let i = 0; i < members.length; i++) {
    const member = members[i];
    const [, name, , ctor, enumObject, enumNames] = member;
    if (!validName(name) || result[name]) throw new Error('协议消息名称无效或重复');
    const body = declarations.slice(member.index + member[0].length, members[i + 1]?.index);
    // 控制台通过消息编解码与网关通信，无需导入客户端 RPC 服务。
    if (ctor && !body.includes(ctor + '.encode=function(') && /\.rpc\.Service\.call\(this,/.test(body)) continue;
    try {
      if (ctor) result[name] = parseMessage(body, ctor);
      else {
        const pattern = new RegExp('(?:^|' + quote(enumObject) + ')\\[' + quote(enumNames) + '\\[(-?\\d+)\\]="('
          + namePattern + ')"\\]=(-?\\d+)','g');
        const values = Object.create(null);
        for (const [, key, label, number] of body.matchAll(pattern)) {
          if (!validName(label) || key !== number || Object.hasOwn(values, label)) throw new Error('协议枚举声明无效');
          values[label] = Number(number);
        }
        if (!Object.keys(values).length) throw new Error('协议枚举缺少数值');
        result[name] = { values };
      }
    } catch (error) {
      throw new Error(name + '：' + error.message);
    }
  }
  return result;
}

export function protocolFromWxapkgSchema(schema) {
  for (const [name, declaration] of Object.entries(schema)) {
    if (!validName(name)) throw new Error('协议声明名称无效');
    for (const [fieldName, field] of Object.entries(declaration.fields ?? {})) {
      if (!validName(fieldName) || reservedFields.has(fieldName)
        || (!scalarTypes.has(field.type) && !Object.hasOwn(schema, field.type))
        || (field.keyType !== undefined && !mapKeys.has(field.keyType))) throw new Error('协议字段类型无效');
    }
    for (const name of Object.keys(declaration.values ?? {})) if (!validName(name)) throw new Error('协议枚举名称无效');
  }
  const namespace = protobuf.Root.fromJSON({ nested: { protocol: { nested: schema } } }).resolveAll().lookup('protocol');
  return Object.fromEntries(namespace.nestedArray.map(entry => [
    entry.name, entry instanceof protobuf.Type ? entry.ctor : entry.values,
  ]));
}
