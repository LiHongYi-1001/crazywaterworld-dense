const chatButtons = [...$('tab-chat').querySelectorAll('[data-chat-channel]')];
const chatMessageList = $('chat-messages');
const chatScroll = $('chat-scroll');
const chatStatus = $('chat-status');
const chatRefresh = $('chat-refresh');
const chatThreadBar = $('chat-thread');
const chatCompose = $('chat-compose');
const chatText = $('chat-text');
const chatSend = $('chat-send');
const chatSendStatus = $('chat-send-status');
const chatEmojiToggle = $('chat-emoji-toggle');
const chatEmojiPanel = $('chat-emoji-panel');
const chatEmojiGroups = $('chat-emoji-groups');
const chatEmojiItems = $('chat-emoji-items');
const chatEmojiStatus = $('chat-emoji-status');
const chatProfileDialog = $('chat-profile-dialog');
const chatProfileBody = $('chat-profile-body');
const chatTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
let chatChannel = 'world';
let chatPeer = null;
let chatPeerAccount = null;
let chatView = null;
let chatProfileRead = null;
const chatDrafts = new Map();
const chatSending = new Set();

const chatConversationList = view => view.channel === 'private' && !view.peer;
const chatViewActive = view => Boolean(view && view === chatView && view.account === current);

function chatUnavailable() {
  if (!current) return '请选择账号';
  if (snapshot.paused) return '当前账号已暂停';
  if (!snapshot.connected || disconnected.has(current)) return '请连接当前账号后查看聊天';
  return '';
}

function resetChatView() {
  clearTimeout(chatView?.timer);
  chatView?.controller.abort();
  chatView = null;
  clear(chatMessageList);
  chatScroll.hidden = true;
  chatStatus.textContent = '';
  chatRefresh.disabled = true;
  chatThreadBar.hidden = true;
  chatCompose.hidden = true;
  chatText.value = '';
  chatSendStatus.textContent = '';
  showChatEmojiPanel(false);
  clear(chatEmojiGroups);
  clear(chatEmojiItems);
  chatProfileRead?.abort();
  chatProfileRead = null;
  if (chatProfileDialog.open) chatProfileDialog.close();
  clear(chatProfileBody);
}

function syncChatView(refresh = false, manualRefresh = false) {
  if (chatPeerAccount !== current) chatPeer = null;
  if ($('tab-chat').classList.contains('hidden') || document.hidden) {
    if (chatView) resetChatView();
    return;
  }
  const hint = chatUnavailable();
  if (chatView?.account !== current || chatView?.channel !== chatChannel || chatView?.peer?.id !== chatPeer?.id || chatView?.hint !== hint) {
    resetChatView();
    chatView = { account: current, channel: chatChannel, peer: chatPeer, hint, controller: new AbortController(), rows: null, emojiGroup: 1 };
    if (chatPeer) {
      chatThreadBar.hidden = false;
      $('chat-thread-name').textContent = chatPeer.nickname;
    }
    chatRefresh.textContent = chatConversationList(chatView) ? '刷新会话' : '刷新消息';
    chatScroll.setAttribute('aria-label', chatConversationList(chatView) ? '私聊会话列表' : '聊天消息');
    chatStatus.textContent = hint || '正在读取消息…';
    chatRefresh.disabled = Boolean(hint);
    refresh = true;
  }
  if (refresh) requestChatRefresh(false, manualRefresh);
}

// 同一视图合并连续推送，读取期间到达的推送安排一次补读。
function requestChatRefresh(force = false, manualRefresh = false) {
  const view = chatView;
  if (!chatViewActive(view) || view.hint || document.hidden) return;
  if (force) view.forceRefresh = true;
  if (view.reading) { view.dirty = true; return; }
  if (manualRefresh) {
    clearTimeout(view.timer);
    view.timer = null;
    void readChatView(view, true);
    return;
  }
  if (view.timer != null) return;
  view.timer = setTimeout(() => {
    view.timer = null;
    void readChatView(view);
  }, 100);
}

async function readChatView(view, manualRefresh = false) {
  if (!chatViewActive(view) || chatUnavailable()) return;
  view.reading = true;
  chatRefresh.disabled = true;
  const query = new URLSearchParams({ channel: view.channel });
  if (view.peer) query.set('peer', view.peer.id);
  if (view.forceRefresh) query.set('refresh', '1');
  view.forceRefresh = false;
  try {
    const data = await call('/api/chat?' + query, { signal: view.controller.signal }, { quiet:true, manualRefresh });
    if (!chatViewActive(view)) return;
    if (!Array.isArray(data.rows) || !data.scope || view.peer && view.peer.id !== data.peer?.id) throw Error('聊天记录与当前会话不符。');
    if (view.scope !== data.scope) {
      let draft = chatDrafts.get(view.account);
      if (draft?.scope !== data.scope) chatDrafts.set(view.account, draft = { scope: data.scope, messages: new Map() });
      view.scope = data.scope;
      view.drafts = draft.messages;
      view.draftKey = view.channel + '/' + (view.peer?.id ?? '');
      chatText.value = view.drafts.get(view.draftKey) ?? '';
      chatSendStatus.textContent = '';
      view.selectedEmoji = null;
      view.emojiData = null;
      showChatEmojiPanel(false);
    }
    if (data.peer) $('chat-thread-name').textContent = data.peer.nickname;
    view.canSend = data.canSend === true;
    paintChatComposer();
    paintChatMessages(view, data.rows);
    chatStatus.textContent = data.hint || (data.rows.length ? '' : '暂无消息');
  } catch (error) {
    if (chatViewActive(view) && !view.controller.signal.aborted) {
      view.canSend = false;
      paintChatComposer();
      paintChatMessages(view, []);
      chatStatus.textContent = error.message || '聊天消息读取失败';
    }
  } finally {
    view.reading = false;
    if (chatViewActive(view)) {
      chatRefresh.disabled = Boolean(chatUnavailable());
      if (view.dirty) { view.dirty = false; requestChatRefresh(); }
    }
  }
}

function chatAvatar(url, name, size) {
  return iconEl(typeof url === 'string' && url.startsWith('/api/art/icon/') ? { thumb: url } : null, size, name);
}

function chatTime(value) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > 2147483647) return null;
  const date = new Date(value * 1000);
  const node = el('time', 'dim', chatTimeFormat.format(date));
  node.dateTime = date.toISOString();
  return node;
}

function chatSticker(url, name) {
  const node = el('span', 'chat-sticker');
  const fallback = el('span', '', name);
  if (typeof url === 'string' && url.startsWith('/api/art/icon/')) {
    const image = el('img');
    image.alt = name;
    image.decoding = 'async';
    image.addEventListener('error', () => { image.remove(); fallback.hidden = false; }, { once: true });
    image.src = url;
    fallback.hidden = true;
    node.append(image);
  }
  node.append(fallback);
  return node;
}

function paintChatMessages(view, rows) {
  const signature = JSON.stringify(rows);
  if (signature === view.rows) return;
  const list = chatConversationList(view);
  const stickToEnd = !list && (view.rows == null || chatScroll.scrollHeight - chatScroll.clientHeight - chatScroll.scrollTop <= 32);
  const top = chatScroll.getBoundingClientRect().top;
  const anchor = stickToEnd ? null : [...chatMessageList.children].find(row => row.getBoundingClientRect().bottom > top);
  const offset = anchor ? anchor.getBoundingClientRect().top - top : 0;
  const oldRows = new Map([...chatMessageList.children].map(row => [row.chatSignature, row]));
  const nextRows = rows.map(data => {
    const key = JSON.stringify(data);
    const node = oldRows.get(key) || (list ? chatConversation(data) : chatMessage(view, data));
    node.chatSignature = key;
    oldRows.delete(key);
    return node;
  });
  chatMessageList.replaceChildren(...nextRows);
  chatScroll.hidden = !rows.length;
  if (stickToEnd) chatScroll.scrollTop = chatScroll.scrollHeight;
  else if (anchor?.isConnected) chatScroll.scrollTop += anchor.getBoundingClientRect().top - top - offset;
  view.rows = signature;
}

function chatConversation(data) {
  const row = el('li', 'chat-conversation');
  const button = el('button', 'chat-conversation-button');
  button.type = 'button';
  button.setAttribute('aria-label', '打开私聊 · ' + data.peer.nickname);
  button.onclick = () => selectChatChannel('private', data.peer);
  const content = el('span');
  const head = el('span', 'chat-message-head');
  head.append(el('strong', '', data.peer.nickname));
  const timestamp = chatTime(data.time);
  if (timestamp) head.append(timestamp);
  content.append(head, el('span', 'dim chat-conversation-preview', (data.own ? '我 · ' : '') + data.text));
  const avatar = chatAvatar(data.peer.avatar, data.peer.nickname, 28);
  avatar.setAttribute('aria-hidden', 'true');
  button.append(avatar, content);
  row.append(button);
  return row;
}

function chatMessage(view, data) {
  const row = el('li', 'chat-message');
  row.classList.toggle('chat-notice', Boolean(data.system));
  row.classList.toggle('is-own', Boolean(data.own));
  const name = data.sender || '未知玩家';
  const head = el('div', 'chat-message-head');
  if (!data.system) {
    const portrait = chatAvatar(data.avatar, name, 28);
    portrait.setAttribute('aria-hidden', 'true');
    if (/^[1-9]\d*$/.test(data.senderId || '')) {
      const button = el('button', 'chat-player-button');
      button.type = 'button';
      button.setAttribute('aria-label', '查看玩家资料 · ' + name);
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-controls', 'chat-profile-dialog');
      button.append(portrait);
      button.onclick = () => void openChatProfile(view, data);
      row.append(button);
    } else row.append(portrait);
  }
  head.append(el('strong', '', name));
  const timestamp = chatTime(data.time);
  if (timestamp) head.append(timestamp);
  const body = el('p', 'chat-message-text');
  if (data.system && Array.isArray(data.parts) && data.parts.length) {
    for (const part of data.parts) {
      const span = el(part.bold ? 'strong' : 'span', '', part.text);
      if (typeof part.color === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(part.color)) span.style.color = part.color;
      body.append(span);
    }
  } else if (data.sticker) body.append(chatSticker(data.sticker, data.text));
  else body.textContent = data.text || '';
  const content = el('div', 'chat-message-main');
  content.append(head, body);
  row.append(content);
  return row;
}

async function openChatProfile(view, data) {
  if (view !== chatView || view.account !== current || chatUnavailable() || document.querySelector('dialog[open]')) return;
  chatProfileRead?.abort();
  const controller = chatProfileRead = new AbortController();
  $('chat-profile-title').textContent = '玩家资料';
  clear(chatProfileBody).append(el('p', 'dim', '正在读取资料…'));
  chatProfileDialog.showModal();
  const active = () => !controller.signal.aborted && chatProfileRead === controller && chatProfileDialog.open &&
    view === chatView && view.account === current;
  try {
    const query = new URLSearchParams({ peer: data.senderId, channel: view.channel, scope: view.scope });
    if (view.peer) query.set('conversation', view.peer.id);
    const profile = await call('/api/chat/profile?' + query, { signal: controller.signal }, { quiet: true });
    if (!active()) return;
    if (profile.id !== data.senderId) throw Error('玩家资料与所选发言人不一致');
    paintChatProfile(view, profile);
  } catch (error) {
    if (active()) clear(chatProfileBody).append(el('p', 'warn', error.message || '玩家资料读取失败'));
  }
}

function paintChatProfile(view, profile) {
  const name = profile.nickname || '玩家';
  $('chat-profile-title').textContent = name;
  const heading = el('div', 'chat-profile-summary');
  heading.append(chatAvatar(profile.avatar, name, 38), el('span', 'dim', 'ID ' + profile.id));
  const details = el('dl', 'chat-profile-fields');
  const power = /^\d{1,20}$/.test(profile.power) ? BigInt(profile.power).toLocaleString('zh-CN') : '—';
  const pairs = [['等级', fmt(profile.level)], ['战力', power], ['联盟', profile.guild], ['称号', profile.title]];
  for (const [label, value] of pairs) {
    if (!value) continue;
    const item = el('div');
    item.append(el('dt', 'dim', label), el('dd', '', value));
    details.append(item);
  }
  clear(chatProfileBody).append(heading, details);
  const showMembers = (label, rows) => {
    if (!rows.length) return;
    const list = el('ul', 'chat-profile-members');
    for (const row of rows) list.append(el('li', '', [row.name, row.level ? row.level + ' 级' : '', row.star ? row.star + ' 星' : ''].filter(Boolean).join(' · ')));
    chatProfileBody.append(el('h4', '', label), list);
  };
  showMembers('展示英雄', Array.isArray(profile.heroes) ? profile.heroes : []);
  showMembers('展示海兽', profile.pet ? [profile.pet] : []);
  if (profile.canMessage && !profile.own && view.peer?.id !== profile.id) {
    const privateButton = el('button', 'config-small-button chat-start-private', '私聊');
    privateButton.type = 'button';
    privateButton.onclick = () => selectChatChannel('private', { id: profile.id, nickname: name });
    chatProfileBody.append(privateButton);
  }
}

function selectChatChannel(channel, peer = null) {
  chatChannel = channel;
  chatPeer = peer;
  chatPeerAccount = current;
  for (const item of chatButtons) item.setAttribute('aria-current', item.dataset.chatChannel === channel ? 'page' : 'false');
  syncChatView();
  if (peer) $('chat-back').focus();
}

function showChatEmojiPanel(open) {
  chatEmojiPanel.hidden = !open;
  chatEmojiToggle.setAttribute('aria-expanded', String(open));
}

function paintChatComposer() {
  const view = chatView;
  chatCompose.hidden = !view?.canSend;
  const busy = chatSending.has(view?.account);
  chatEmojiToggle.disabled = busy;
  chatSend.disabled = !view?.canSend || busy || (!view.selectedEmoji && !chatText.value.trim());
  chatSend.textContent = busy ? '发送中…' : view?.selectedEmoji ? '发送表情' : '发送';
}

function chooseChatEmoji(view, item) {
  view.selectedEmoji = view.selectedEmoji?.id === item.id ? null : item;
  chatSendStatus.textContent = view.selectedEmoji ? '已选「' + item.name + '」' : '';
  for (const button of chatEmojiItems.children) button.setAttribute('aria-pressed', String(Number(button.dataset.emoji) === view.selectedEmoji?.id));
  paintChatComposer();
}

function paintChatEmojis(view) {
  const { groups, items, hint } = view.emojiData;
  clear(chatEmojiGroups).append(...groups.map(group => {
    const button = el('button', 'chat-emoji-group', '第 ' + group + ' 组');
    button.type = 'button';
    button.setAttribute('aria-current', view.emojiGroup === group ? 'page' : 'false');
    button.onclick = () => {
      if (view.emojiGroup !== group) {
        view.emojiGroup = group;
        paintChatEmojis(view);
        chatEmojiGroups.querySelector('[aria-current="page"]')?.focus({preventScroll:true});
      }
    };
    return button;
  }));
  const visible = items.filter(item => item.group === view.emojiGroup);
  clear(chatEmojiItems).append(...visible.map(item => {
    const button = el('button', 'config-small-button chat-emoji-button');
    button.type = 'button';
    button.dataset.emoji = item.id;
    button.setAttribute('aria-label', item.name);
    button.setAttribute('aria-pressed', String(view.selectedEmoji?.id === item.id));
    button.append(chatSticker(item.sticker, item.name));
    button.onclick = () => chooseChatEmoji(view, item);
    return button;
  }));
  chatEmojiItems.scrollTop = 0;
  chatEmojiStatus.textContent = hint || (visible.length ? '' : '本组暂无可用表情。');
}

async function readChatEmojis(view) {
  if (!chatViewActive(view) || !view.canSend) return;
  const request = view.emojiRequest = Symbol();
  const scope = view.scope;
  const active = () => chatViewActive(view) && view.scope === scope && view.emojiRequest === request && !chatEmojiPanel.hidden;
  if (!view.emojiData) chatEmojiStatus.textContent = '正在读取表情…';
  try {
    const data = await call('/api/chat/emojis', { signal: view.controller.signal }, { quiet: true });
    if (!active()) return;
    if (data.scope !== scope || !Array.isArray(data.items) || !Array.isArray(data.groups)) throw Error('表情与当前角色不符。');
    if (view.selectedEmoji && !data.items.some(item => item.id === view.selectedEmoji.id)) chooseChatEmoji(view, view.selectedEmoji);
    view.emojiData = data;
    paintChatEmojis(view);
  } catch (error) {
    if (active()) chatEmojiStatus.textContent = error.message || '表情读取失败。';
  }
}

async function sendChatMessage(view) {
  if (!chatViewActive(view) || !view.canSend || chatUnavailable() || chatSending.has(view.account)) return;
  const emoji = view.selectedEmoji, text = chatText.value;
  if (!emoji && !text.trim()) return;
  const { scope, draftKey, drafts } = view;
  chatSending.add(view.account);
  paintChatComposer();
  chatSendStatus.textContent = '';
  let status = '', refresh = false, forceRefresh = false;
  try {
    const result = await call('/api/chat/send', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        confirm: true, scope, channel: view.channel, peer: view.peer?.id ?? null, ...(emoji ? { emoji: emoji.id } : { text }),
      }),
    }, { quiet: true });
    refresh = true;
    if (result.status === 'sent') {
      status = '已发送';
      if (!emoji && drafts.get(draftKey) === text) drafts.delete(draftKey);
      if (emoji && view.selectedEmoji === emoji) view.selectedEmoji = null;
    } else status = '发送结果未确认，请先查看聊天记录。';
  } catch (error) {
    forceRefresh = error instanceof TypeError || error instanceof SyntaxError;
    refresh = forceRefresh;
    status = forceRefresh ? '发送结果未确认，请先查看聊天记录。' : error.message || '发送失败。';
  } finally {
    chatSending.delete(view.account);
    if (chatView?.account === view.account && chatView.scope === scope && chatView.draftKey === draftKey) {
      if (!emoji && !drafts.has(draftKey)) chatText.value = '';
      if (emoji && !view.selectedEmoji && chatView === view) showChatEmojiPanel(false);
      chatSendStatus.textContent = status;
    }
    if (current === view.account) {
      paintChatComposer();
      if (refresh) requestChatRefresh(forceRefresh);
    }
  }
}

chatButtons.forEach(button => { button.onclick = () => selectChatChannel(button.dataset.chatChannel); });
$('chat-back').onclick = () => selectChatChannel('private');
chatRefresh.onclick = () => requestChatRefresh(true, true);
chatEmojiToggle.onclick = () => {
  const view = chatView, open = chatEmojiPanel.hidden;
  showChatEmojiPanel(open);
  if (open) void readChatEmojis(view);
  else if (view?.selectedEmoji) chooseChatEmoji(view, view.selectedEmoji);
};
chatText.addEventListener('input', () => {
  const view = chatView;
  if (!view?.drafts) return;
  if (chatText.value) view.drafts.set(view.draftKey, chatText.value);
  else view.drafts.delete(view.draftKey);
  if (view.selectedEmoji) chooseChatEmoji(view, view.selectedEmoji);
  chatSendStatus.textContent = '';
  paintChatComposer();
});
chatText.addEventListener('keydown', event => {
  if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229)) event.preventDefault();
});
chatCompose.addEventListener('submit', event => {
  event.preventDefault();
  void sendChatMessage(chatView);
});
chatProfileDialog.addEventListener('close', () => {
  if (chatProfileDialog.open) return;
  chatProfileRead?.abort();
  chatProfileRead = null;
  clear(chatProfileBody);
});
document.addEventListener('visibilitychange', () => syncChatView());
