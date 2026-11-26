export const feedbackCss = `
.console-feedback { position:fixed; inset:auto 16px max(12px, env(safe-area-inset-bottom)) auto; z-index:1100;
  display:grid; gap:6px; width:min(400px, calc(100% - 32px)); margin:0; padding:0;
  border:0; background:transparent; color:var(--ink,#18343c); pointer-events:none; }
.console-feedback[hidden], .console-feedback[popover]:not(:popover-open) { display:none; }
.console-feedback-card { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:4px 8px; align-items:start;
  padding:8px 9px 8px 11px; border:1px solid var(--line,#bfd1cf); border-inline-start:3px solid var(--teal,#136779);
  border-radius:6px; background:#fff; box-shadow:0 4px 16px #102d3926; pointer-events:auto; }
.console-feedback-card[data-kind=success] { border-inline-start-color:#26705b; }
.console-feedback-card[data-kind=error] { border-inline-start-color:#a1362c; }
.console-feedback-card[data-kind=warning] { border-inline-start-color:#90601f; }
.console-feedback-text { padding-block:3px; font-size:13px; line-height:1.5; max-height:22dvh;
  overflow:auto; overflow-wrap:anywhere; }
.console-feedback-card button { font:inherit; border:1px solid var(--line,#bfd1cf); border-radius:4px; background:#fff; color:inherit; }
.console-feedback-close { min-width:26px; min-height:26px; cursor:pointer; }
.console-feedback-action { grid-column:1; justify-self:start; cursor:pointer; }
@media(max-width:600px) { .console-feedback { inset-inline:12px; width:auto; } }
`;

export const feedbackScript = `
const feedbackNotices = new Map();
let feedbackLayer;

function dismissFeedback(key) {
  const notice = feedbackNotices.get(key);
  if (!notice) return;
  clearTimeout(notice.timer);
  notice.card.remove();
  feedbackNotices.delete(key);
  if (!feedbackNotices.size) {
    if (feedbackLayer.hidePopover && feedbackLayer.matches(':popover-open')) feedbackLayer.hidePopover();
    feedbackLayer.hidden = true;
  }
}

function feedbackKind(key) {
  return feedbackNotices.get(key)?.kind;
}

document.addEventListener('close', event => {
  if (event.target === feedbackLayer?.parentElement && !event.target.open) {
    for (const key of feedbackNotices.keys()) dismissFeedback(key);
  }
}, true);

function showFeedback(key, text, kind = 'info', action) {
  if (!text) { dismissFeedback(key); return; }
  const previous = feedbackNotices.get(key);
  if (previous?.text === text && previous.kind === kind) return;
  dismissFeedback(key);
  if (feedbackNotices.size >= 3) dismissFeedback(feedbackNotices.keys().next().value);
  const owner = document.activeElement?.closest('dialog[open]') ||
    [...document.querySelectorAll('dialog:modal')].at(-1) || document.body;
  if (!feedbackLayer?.isConnected) {
    feedbackLayer = document.createElement('div');
    feedbackLayer.className = 'console-feedback';
    if (feedbackLayer.showPopover) feedbackLayer.setAttribute('popover', 'manual');
  }
  if (feedbackLayer.parentElement !== owner) owner.append(feedbackLayer);
  feedbackLayer.hidden = false;
  if (feedbackLayer.showPopover && !feedbackLayer.matches(':popover-open')) feedbackLayer.showPopover();

  const card = document.createElement('div');
  card.className = 'console-feedback-card';
  card.dataset.kind = kind;
  const message = document.createElement('div');
  message.className = 'console-feedback-text';
  message.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  const close = document.createElement('button');
  close.className = 'console-feedback-close';
  close.type = 'button';
  close.setAttribute('aria-label', '关闭提示');
  close.textContent = '×';
  close.onclick = () => dismissFeedback(key);
  card.append(message, close);
  if (action) {
    const button = document.createElement('button');
    button.className = 'console-feedback-action';
    button.type = 'button';
    button.textContent = action.label;
    button.onclick = action.run;
    card.append(button);
  }
  const notice = { text, kind, card, timer:null };
  const schedule = () => {
    clearTimeout(notice.timer);
    if (feedbackNotices.get(key) === notice && !card.matches(':hover') && !card.contains(document.activeElement)) {
      notice.timer = setTimeout(() => dismissFeedback(key), action ? 12000 : kind === 'error' ? 8000 : 5000);
    }
  };
  card.onpointerenter = card.onfocusin = () => clearTimeout(notice.timer);
  card.onpointerleave = schedule;
  card.onfocusout = event => { if (!card.contains(event.relatedTarget)) queueMicrotask(schedule); };
  feedbackNotices.set(key, notice);
  feedbackLayer.append(card);
  message.textContent = text;
  schedule();
}
`;
