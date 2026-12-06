import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Button } from "./button"
import { Card, CardContent, CardHeader, CardTitle } from "./card"
import { Input } from "./input"
import { Switch } from "./switch"
import { HelpTip } from "./help-tip"

type AutoTask = { key: string; label: string; group: string; help?: string; idleGroup?: string; configTarget?: string; idleLabel?: string }
type ConfigCategory = { title: string; families?: { id: string; title: string; groups: string[] }[]; groups?: string[] }

export function idlePanel(tasks: AutoTask[], configMenu: Record<string, ConfigCategory>) {
  const modules = tasks.filter(task => task.idleGroup);
  const categories = Object.entries(configMenu);
  const modulesFor = (targets: string[]) => targets.flatMap(target => modules.filter(task => task.configTarget === target));
  const rows = (items: AutoTask[]) => <div className="task-grid idle-module-grid">
    {items.map(t => <div className="task-setting" key={t.key}>
      <div className="task-label-block">
        <div className="task-label-line"><label htmlFor={'auto-' + t.key}>{t.idleLabel||t.label}</label>{t.help && <HelpTip title={t.label}>{t.help}</HelpTip>}</div>
        <span className="dim task-activity-blocker" id={'activity-blocker-' + t.key} hidden />
        {['treasure.enabled','cityWar.enabled','cityWar.defenceEnabled'].includes(t.key) &&
          <span className="dim task-activity-blocker idle-fleet-scan" id={'idle-fleet-scan-' + t.key} hidden />}
      </div>
      <div className="idle-module-actions"><Button type="button" size="sm" variant="outline" id={'idle-config-'+t.key} data-menu-route={"#config-group-"+t.configTarget} aria-label={"配置"+(t.idleLabel||t.label)}>配置</Button><Switch id={'auto-' + t.key} data-auto-task={t.key} data-setting-control="" className="p-0" disabled /></div>
    </div>)}
  </div>;
  return renderToStaticMarkup(<div className="grid gap-1">
    <div className="bar"><Input id="idle-search" type="search" aria-label="查找功能" placeholder="输入功能名称" className="w-56" /><label htmlFor="idle-filter">显示</label><select id="idle-filter" defaultValue="all"><option value="all">全部</option><option value="enabled">已开启</option><option value="disabled">未开启</option></select><span id="idle-filter-count" role="status" /></div>
    <nav className="config-subtabs segmented-tabs" aria-label="挂机设置分组" role="tablist">
      {categories.map(([id, category],index) => <button type="button" key={id} role="tab" id={'idle-tab-'+index} data-idle-group={index} aria-selected={index===0} aria-controls={'idle-group-'+index}>{category.title}</button>)}
    </nav>
    {categories.map(([id, category],index) => <section key={id} id={'idle-group-'+index} data-idle-panel={index} role="tabpanel" aria-labelledby={'idle-tab-'+index} hidden={index!==0}>
      <Card><CardHeader><CardTitle>{category.title}</CardTitle></CardHeader>
      <CardContent>
        {category.families ? category.families.map(family => {
          const items = modulesFor(family.groups);
          return items.length > 0 && <details className="idle-family" key={family.id} open>
            <summary>{family.title}</summary>
            {rows(items)}
          </details>;
        }) : rows(modulesFor(category.groups ?? []))}
      </CardContent></Card>
    </section>)}
  </div>)
}

export function action(id: string, label: string, variant: React.ComponentProps<typeof Button>["variant"] = "outline", disabled = false) {
  return renderToStaticMarkup(<Button id={id} variant={variant} disabled={disabled}>{label}</Button>)
}

export function stagePanel() {
  return renderToStaticMarkup(
    <div className="grid gap-2">
    <Card id="manual-mainline">
      <CardHeader>
        <CardTitle className="title-with-help">挑战主线关卡<HelpTip title="挑战主线关卡">“次数”指同一关连续战败多少次后停止。手动和挂机的主线、试炼挑战之间至少间隔 5 秒。通关后连续失败次数清零，战果未确认时停止。参考战力取同关已同步战报中最高一波敌方战力。</HelpTip><span id="stage-view" className="heading-status" role="status" aria-live="polite">未同步</span></CardTitle>
      </CardHeader>
      <CardContent>
        <p id="stage-next" className="dim" role="status">下一关未同步</p>
        <div className="bar challenge-lineup-row">
          <label className="challenge-lineup-choice" htmlFor="stage-challenge-lineup">挑战阵容<select id="stage-challenge-lineup"><option value="">当前游戏阵容</option></select></label>
        </div>
        <div className="bar">
          <label htmlFor="stage-failures">次数</label>
          <Input id="stage-failures" aria-label="主线连续失败停止次数" className="w-20" type="number" min="1" defaultValue="3" />
          <Button id="stage-start" disabled>开始手动推关</Button>
          <Button id="stage-stop" variant="outline" disabled>停止推关</Button>
          <Button type="button" size="sm" variant="outline" data-menu-route="#config-group-mainline-auto">配置随挂机挑战</Button>
        </div>
        
      </CardContent>
    </Card>
    <Card id="manual-world-boss">
      <CardHeader className="trial-section-header">
        <CardTitle className="title-with-help">世界 Boss 手动挑战<HelpTip title="世界 Boss 临时阵容">使用预设时，可从空闲舰队借用英雄。先安排互换，再用空闲英雄补位。相关舰队返航后统一恢复出战前阵容。</HelpTip></CardTitle>
        <div className="trial-header-actions">
          <Button id="world-boss-reports-open" variant="outline" size="sm" type="button" aria-haspopup="dialog">战报明细</Button>
          <Button id="world-boss-refresh" variant="outline" size="sm" type="button" aria-label="刷新世界 Boss 状态">刷新</Button>
        </div>
      </CardHeader>
      <CardContent><div id="world-boss-view" className="progression-view" aria-live="polite" /></CardContent>
    </Card>
    <Card id="manual-pirate-hunt">
      <CardHeader className="trial-section-header">
        <CardTitle className="title-with-help">海盗首杀<HelpTip title="海盗首杀">可在挂机的世界分组开启随挂机推进。战果见运行日志。</HelpTip></CardTitle>
      </CardHeader>
      <CardContent>
        <div className="bar">
          <Button type="button" size="sm" variant="outline" data-menu-route="#config-group-pirate-hunt">挂机首杀配置</Button>
          <Button id="pirate-advance-start" disabled>开始连续推进</Button>
          <Button id="pirate-advance-stop" variant="outline" disabled>停止推进</Button>
        </div>
        <p id="pirate-advance-state" role="status" className="dim">连续推进尚未开启</p>
      </CardContent>
    </Card>
    <Card>
      <CardHeader className="trial-section-header"><CardTitle className="title-with-help">限时英雄副本<HelpTip title="限时英雄副本">按服务器推送动态显示当前开放的英雄活动副本（如雾隐千代），同时开放多个时各自一行。进度只在登录或服务器推送时同步；自动挑战逐关推进，同一关连续失败达“次数”上限后停止。挑战结果未知时停止并等待进度同步，不会重发同一关。</HelpTip></CardTitle><Button id="hero-raid-refresh" variant="outline" size="sm" aria-label="刷新限时副本进度">刷新</Button></CardHeader>
      <CardContent>
        <div className="bar"><Button type="button" size="sm" variant="outline" data-menu-route="#config-group-hero-raid-auto">配置限时英雄活动</Button><Button type="button" size="sm" variant="outline" data-menu-route="#activity-hub">活动目录</Button></div>
        <div id="hero-raid-view" className="progression-view" aria-live="polite" />
      </CardContent>
    </Card>
    <Card>
      <CardHeader className="trial-section-header trial-config-header">
        <CardTitle className="title-with-help">试炼副本<HelpTip title="试炼副本">自动挑战逐关推进，次数指同一关连续失败后的停止上限。“挑战一次”只挑战下一关。扫荡掉落和次数规则在各副本说明中。</HelpTip></CardTitle>
        <div className="trial-header-actions">
          <Button type="button" size="sm" variant="outline" data-menu-route="#config-group-trial-auto">配置试炼推关</Button>
          <Button type="button" size="sm" variant="outline" data-menu-route="#config-group-daily-challenges">配置试炼扫荡</Button>
          <Button id="trial-refresh" variant="outline" size="sm" aria-label="刷新试炼进度">刷新</Button>
        </div>
      </CardHeader>
      <CardContent>
        <div id="trial-view" className="progression-view" aria-live="polite" />
      </CardContent>
    </Card>
    </div>
  )
}
export * from "./layout"
export * from "./pages"
export * from "./settings"
