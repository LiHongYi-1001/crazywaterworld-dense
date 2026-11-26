import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { LayoutDashboard, Timer, ContactRound, Gift, Settings, Settings2, SlidersHorizontal, Pencil, Trash2, ArrowLeftRight, Play, Pause, Copy, Search, Zap, ListPlus, Eye, Save } from "lucide-react"
import { Button } from "./button"
import { Switch } from "./switch"
import { Badge } from "./badge"
import { Card, CardContent, CardHeader, CardTitle } from "./card"
import { NativeSelect } from "./native-select"
import { Input } from "./input"
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "./table"
import { LOG_MENU } from "../log-categories.mjs"

const tabs = [
  ["overview", "总览", "icon_btn_bottom_home", LayoutDashboard], ["idle", "挂机", "icon_btn_offline", Timer],
  ["settings", "配置", "", Settings2],
  ["resources", "手动", "icon_activity_week_month", Gift], ["account", "账号", "icon_btn_moreFunc", ContactRound],
  ["general", "通用", "", SlidersHorizontal],
] as const

type Sprite = { url: string; x: number; y: number; w: number; h: number; rotated: boolean }
function GameIcon({ sprite, size, children }: { sprite: Sprite | null; size: number; children: React.ReactNode }) {
  if (!sprite) return children;
  const { url, x, y, w, h, rotated } = sprite;
  const scale = size / Math.max(w, h);
  return <span aria-hidden="true" style={{ position: "relative", display: "inline-block", flexShrink: 0,
    width: w * scale, height: h * scale, overflow: "hidden" }}>
    <span style={{ position: "absolute", top: 0, left: 0, width: rotated ? h : w, height: rotated ? w : h,
      background: `url("${url}") ${-x}px ${-y}px no-repeat`, transformOrigin: "0 0",
      transform: rotated ? `translateY(${h * scale}px) rotate(-90deg) scale(${scale})` : `scale(${scale})` }} />
  </span>
}

export function chrome(icon: (name: string) => Sprite | null, mastIconUrl: string) {
  return renderToStaticMarkup(<header>
    <div className="headline">
      <div className="mast-icon" role="img" aria-label="疯狂水世界"><img src={mastIconUrl} width={32} height={32} alt="" /></div>
      <div className="connection">
        <label className="account-label" htmlFor="account">当前账号</label>
        <select id="account" className="config-select" title="选择账号" />
      </div>
      <div className="header-actions">
        <Button id="account-pause" size="sm" variant="outline" disabled>开始挂机</Button>
        <Button id="logs-open" size="sm" variant="outline" aria-haspopup="dialog" aria-controls="journal-dialog">日志 <span id="log-top-count">0</span></Button>
        <Button id="console-search-open" type="button" size="icon-sm" variant="outline" aria-label="站内搜索" aria-haspopup="dialog" aria-controls="console-search" title="站内搜索（Ctrl+K）"><Search className="size-3.5" aria-hidden="true" /></Button>
      </div>
    </div>
    <nav id="tabs" aria-label="功能导航">{tabs.map(([key, title, name, Icon]) =>
      <Button key={key} data-tab={key} aria-current={key === "overview" ? "page" : undefined} variant="ghost" className="h-8 gap-1 px-2"><GameIcon sprite={icon(name)} size={20}><Icon aria-hidden="true" /></GameIcon>{title}</Button>
    )}</nav>
  </header>)
}

export function journal() {
  return renderToStaticMarkup(<dialog id="journal-dialog" aria-label="运行日志"><aside id="journal" aria-label="运行日志"><Card>
    <CardHeader><div className="journal-top"><CardTitle>运行日志</CardTitle><Badge id="log-count">0</Badge><Button id="logs-close" size="sm" variant="outline" aria-label="关闭运行日志">关闭</Button></div></CardHeader>
    <CardContent>
      <div className="log-tag-row"><div className="log-tags" id="log-account-filters" role="group" aria-label="日志账号筛选" /></div>
      <div className="log-toolbar">
        <select id="log-category" aria-label="日志功能分类" defaultValue="all">
          <option value="all">全部功能</option>
          {Object.entries(LOG_MENU).map(([group, sections]) => <React.Fragment key={group}>
            <option value={'group:' + group}>{group}</option>
            {Object.entries(sections).map(([section, categories]) => {
              const entries = Object.entries(categories);
              const hasSubgroup = section !== group;
              const indent = hasSubgroup ? '　　' : '　';
              if (hasSubgroup && entries.length === 1) {
                return <option key={section} value={entries[0][0]} data-log-indent="　">{'　' + section}</option>;
              }
              return <React.Fragment key={section}>
                {hasSubgroup && <option value={'section:' + section}>{'　' + section}</option>}
                {entries.map(([key, label]) => <option key={key} value={key} data-log-indent={indent}>{indent + label}</option>)}
              </React.Fragment>;
            })}
          </React.Fragment>)}
        </select>
        <div className="log-filter" role="group" aria-label="日志筛选">
          <Button id="log-all" size="sm" variant="outline" aria-pressed="true">全部</Button>
          <Button id="log-issues" size="sm" variant="outline" aria-pressed="false">异常</Button>
        </div>
        <Button id="log-clear" size="sm" variant="outline" disabled>清空日志</Button>
      </div>
      <div id="log" role="log" aria-live="polite" aria-label="操作记录" />
      <p id="log-empty">还没有运行记录</p>
    </CardContent>
  </Card></aside></dialog>)
}

export function dialogs() {
  return renderToStaticMarkup(<>
    <dialog id="console-search" aria-labelledby="console-search-title"><Card>
      <CardHeader><div className="console-search-heading"><CardTitle id="console-search-title">站内搜索</CardTitle><Button id="console-search-close" type="button" size="sm" variant="outline">关闭</Button></div></CardHeader>
      <CardContent><Input id="console-search-query" type="search" placeholder="搜索功能或配置项" aria-label="搜索功能或配置项" aria-controls="console-search-results" />
        <div id="console-search-results" aria-live="polite" />
      </CardContent>
    </Card></dialog>
    <dialog id="gear-detail-dialog" aria-labelledby="gear-detail-title"><div id="gear-detail-content" /></dialog>
    <dialog id="modal" aria-labelledby="m-title"><Card>
      <CardHeader><CardTitle id="m-title" /></CardHeader>
      <CardContent><div id="m-body" />
        <div className="bar dialog-actions"><Button id="m-ok">确认</Button><Button id="m-factory-auto" type="button" variant="outline" hidden>自动生产</Button><Button id="m-cancel" variant="outline">取消</Button></div>
      </CardContent>
    </Card></dialog>
    <dialog id="account-dialog" aria-labelledby="account-title"><form method="dialog"><Card>
      <CardHeader><CardTitle id="account-title" /></CardHeader>
      <CardContent><p id="account-message" /><Input id="account-label-input" aria-label="账号备注" />
        <div className="bar dialog-actions"><Button value="ok">确认</Button><Button value="cancel" variant="outline">取消</Button></div>
      </CardContent>
    </Card></form></dialog>
    <div id="ui-help-popover" className="help-popover" role="dialog" aria-modal="false" aria-labelledby="ui-help-title" tabIndex={-1} hidden>
      <div className="help-popover-head"><strong id="ui-help-title">说明</strong><button type="button" id="ui-help-close" aria-label="关闭说明">关闭</button></div>
      <div id="ui-help-body" />
    </div>
  </>)
}

// Clone these rendered components for data that arrives after the initial page.
export function templates() {
  return renderToStaticMarkup(<>
    <template id="ui-table"><Table><TableHeader><TableRow><TableHead /></TableRow></TableHeader><TableBody><TableRow><TableCell /></TableRow></TableBody></Table></template>
    <template id="ui-button"><Button variant="outline" size="sm" /></template>
    <template id="ui-primary-button"><Button size="sm" /></template>
    <template id="ui-speed-up-icon"><Button type="button" variant="outline" size="icon-sm" title="加速" aria-haspopup="dialog"><Zap className="size-3.5" aria-hidden="true" /></Button></template>
    <template id="ui-factory-start"><Button type="button" variant="outline" size="icon-xs" title="手动排产" aria-haspopup="dialog"><ListPlus className="size-3.5" aria-hidden="true" /></Button></template>
    <template id="ui-factory-settings"><Button type="button" variant="outline" size="icon-xs" title="游戏内自动生产设置" aria-haspopup="dialog"><Settings className="size-3.5" aria-hidden="true" /></Button></template>
    <template id="ui-select"><NativeSelect size="sm" /></template>
    <template id="ui-delete"><Button variant="destructive" size="sm" /></template>
    <template id="ui-switch"><Switch type="button" className="p-0" /></template>
    <template id="ui-account-switch"><Button type="button" variant="outline" size="icon-sm" title="切换到它"><ArrowLeftRight aria-hidden="true" className="size-3.5" /></Button></template>
    <template id="ui-account-management"><Button type="button" variant="outline" size="icon-sm"><Play aria-hidden="true" className="size-3.5" data-management-icon="play" /><Pause aria-hidden="true" className="size-3.5" data-management-icon="pause" /></Button></template>
    <template id="ui-account-login-settings"><Button type="button" variant="outline" size="icon-sm" title="登录设置" aria-haspopup="dialog"><Settings2 aria-hidden="true" className="size-3.5" /></Button></template>
    <template id="ui-account-copy"><Button type="button" variant="outline" size="icon-sm" title="复制配置" aria-haspopup="dialog"><Copy aria-hidden="true" className="size-3.5" /></Button></template>
    <template id="ui-account-rename"><Button type="button" variant="outline" size="icon-sm" title="改备注" aria-haspopup="dialog"><Pencil aria-hidden="true" className="size-3.5" /></Button></template>
    <template id="ui-account-delete"><Button type="button" variant="destructive" size="icon-sm" title="删除" aria-haspopup="dialog"><Trash2 aria-hidden="true" className="size-3.5" /></Button></template>
    <template id="ui-fleet-view"><Button type="button" variant="outline" size="icon-sm" aria-haspopup="dialog"><Eye aria-hidden="true" className="size-3.5" /></Button></template>
    <template id="ui-fleet-edit"><Button type="button" variant="outline" size="icon-sm" aria-haspopup="dialog"><Pencil aria-hidden="true" className="size-3.5" /></Button></template>
    <template id="ui-fleet-save"><Button type="button" variant="outline" size="icon-sm"><Save aria-hidden="true" className="size-3.5" /></Button></template>
    <template id="ui-badge"><Badge variant="outline" /></template>
  </>)
}
