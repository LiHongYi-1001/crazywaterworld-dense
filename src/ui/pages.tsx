import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { ChevronRight } from "lucide-react"
import { MessageCircle, Music2, QrCode, RefreshCw, Smartphone } from "lucide-react"
import { Button } from "./button"
import { Card, CardHeader, CardTitle, CardContent } from "./card"
import { Input } from "./input"
import { Switch } from "./switch"
import { HelpTip } from "./help-tip"
import { systemManagementMarkup, systemUsersMarkup, systemAuditMarkup } from "../system-auth-pages.mjs"
import { shopCatalog } from "../shop-types.mjs"

function Panel({title, help, titleAfter, collapseId, children}: {title: string; help?: string; titleAfter?: React.ReactNode; collapseId?: string; children: React.ReactNode}) {
  return <Card><CardHeader><CardTitle className="title-with-help">{title}{help && <HelpTip title={title}>{help}</HelpTip>}{titleAfter}{collapseId && <Button type="button" size="sm" variant="ghost" className="panel-toggle" data-panel-toggle={collapseId} aria-controls={collapseId} aria-expanded="false">展开</Button>}</CardTitle></CardHeader><CardContent id={collapseId} hidden={!!collapseId}>{children}</CardContent></Card>
}

function Option({id, label, checked = false}: {id: string; label: string; checked?: boolean}) {
  return <div className="bar"><Switch id={id} data-local-switch="" defaultChecked={checked} className="p-0" /><label htmlFor={id}>{label}</label></div>
}

export function giftCodesPage() {
  const sections = [['redeem','兑换'], ['library','礼包库'], ['records','兑换记录']];
  return renderToStaticMarkup(<Card>
    <nav className="config-subtabs segmented-tabs gift-section-tabs" role="tablist" aria-label="礼包">
      {sections.map(([id,label], index) => <button key={id} type="button" role="tab" id={'gift-tab-'+id}
        data-gift-section={id} aria-controls={'gift-section-'+id} aria-selected={index===0} tabIndex={index===0?0:-1}>{label}</button>)}
    </nav>
    <CardContent className="gift-card-content">
      <section id="gift-section-redeem" role="tabpanel" aria-labelledby="gift-tab-redeem">
        <CardTitle className="title-with-help">礼包兑换<HelpTip title="礼包兑换">选择账号后核对本轮清单。候选码来自码库，至少有一个所选角色可尝试时才显示。</HelpTip></CardTitle>
        <div className="bar"><Button variant="outline" size="sm" id="gift-select-all">全选</Button><Button variant="outline" size="sm" id="gift-select-none">清空</Button><span id="gift-selected-count" className="dim" role="status" /></div>
        <div id="gift-account-list" className="gift-account-list" role="group" aria-label="兑换账号" />
        <div className="choice-field">
          <label htmlFor="gift-code-input">手填礼包码</label>
          <textarea id="gift-code-input" rows={3} maxLength={12000} className="w-full" placeholder="换行或逗号分隔，每批最多 100 个" />
        </div>
        <div className="bar gift-redeem-controls">
          <Button type="button" variant="outline" size="sm" id="gift-load-candidates" disabled>查看候选码</Button>
          <Button type="button" variant="outline" size="sm" id="gift-check-plan" disabled>核对本轮</Button>
          <Button type="button" id="gift-code-start" size="sm" disabled>开始兑换</Button>
          <span id="gift-draft-count" className="dim" role="status" />
          <Button type="button" variant="ghost" size="sm" id="gift-clear-picks" hidden>清空已加入的码</Button>
        </div>
        <p id="gift-plan-summary" role="status" />
        <ul id="gift-plan-rows" className="gift-plan-rows" hidden />
        <label id="gift-retry-row" className="gift-retry-row" hidden>
          <input type="checkbox" id="gift-retry" /> 条件恢复后重试手填的受限码
        </label>
        <p id="gift-login-warning" className="dim" hidden>开始后会登录本轮所需的未连接账号，可能顶掉该账号的游戏连接。</p>
        <div id="gift-code-state" role="status" />
      </section>

      <section id="gift-section-library" role="tabpanel" aria-labelledby="gift-tab-library" hidden>
        <div className="bar gift-library-heading">
          <CardTitle>礼包码库</CardTitle>
          <Button type="button" variant="outline" size="sm" id="gift-library-refresh">刷新码库</Button>
          <Button type="button" variant="outline" size="sm" id="gift-library-add">批量录入</Button>
          <Button type="button" variant="outline" size="sm" id="gift-library-sources-toggle" aria-controls="gift-library-sources" aria-expanded={false}>渠道列表</Button>
        </div>
        <p id="gift-library-status" className="dim" role="status">每小时整点同步（北京时间）</p>
        <div id="gift-library-sources" hidden />
        <div className="bar gift-library-filters">
          <Input id="gift-library-search" type="search" placeholder="搜索礼包码" aria-label="搜索礼包码" />
          <select id="gift-library-filter" className="config-select" aria-label="筛选礼包码来源" defaultValue="all">
            <option value="all">全部来源</option><option value="public">公共</option><option value="manual">手录</option>
          </select>
          <select id="gift-library-state-filter" className="config-select" aria-label="筛选礼包码状态" defaultValue="all">
            <option value="all">全部状态</option><option value="new">今日新增</option><option value="active">当前在库</option><option value="history">历史或过期</option>
          </select>
        </div>
        <div className="bar"><Button type="button" size="sm" id="gift-library-pick" disabled>加入本轮</Button><span className="dim" id="gift-library-count" role="status" /></div>
        <table className="gift-data-table gift-library-table"><thead><tr>{['礼包码','来源','有效期','同步时间'].map(t=><th key={t} scope="col">{t}</th>)}</tr></thead><tbody id="gift-library-rows" /></table>
        <div className="bar gift-pager" role="group" aria-label="礼包库分页"><Button variant="outline" size="sm" id="gift-library-prev" disabled>上一页</Button><span id="gift-library-page" role="status" /><Button variant="outline" size="sm" id="gift-library-next" disabled>下一页</Button></div>
      </section>

      <section id="gift-section-records" role="tabpanel" aria-labelledby="gift-tab-records" hidden>
        <CardTitle>兑换记录</CardTitle>
        <div className="bar gift-record-controls">
          <select id="gift-record-account" className="config-select" aria-label="筛选账号" />
          <select id="gift-record-filter" className="config-select" aria-label="筛选状态" defaultValue="all">
            <option value="all">全部状态</option><option value="success">兑换成功</option><option value="used">已处理</option><option value="rejected">受限</option><option value="unknown">待确认</option><option value="skipped">未发送</option><option value="pending">待兑换 / 兑换中</option>
          </select>
          <Button id="gift-export" type="button" size="sm" variant="outline" disabled>导出</Button>
        </div>
        <table className="gift-data-table gift-record-table"><thead><tr>{['礼包码','状态','结果','时间'].map(t=><th key={t} scope="col">{t}</th>)}</tr></thead><tbody id="gift-code-history" /></table>
        <div className="bar gift-pager" role="group" aria-label="兑换记录分页"><Button variant="outline" size="sm" id="gift-prev" disabled>上一页</Button><span id="gift-page" role="status" /><Button variant="outline" size="sm" id="gift-next" disabled>下一页</Button></div>
      </section>
    </CardContent>
  </Card>)
}

export function overviewPage() {
  return renderToStaticMarkup(<div className="grid gap-2">
    <Panel title="运行概览" help="按功能分别查看当前进度与当前条件。这里只读展示；开关仍在挂机页设置。">
      <div className="bar overview-task-filter"><Input id="overview-task-search" className="w-48" type="search" aria-label="查找运行状态" placeholder="功能名称或状态" /><label htmlFor="overview-task-filter">显示</label><select id="overview-task-filter" defaultValue="enabled"><option value="enabled">已开启</option><option value="issues">异常 / 受总控限制</option><option value="all">全部项目</option></select></div>
      <p id="overview-task-summary" className="dim" role="status">等待读取运行状态</p>
      <div id="overview-task-groups" />
      <details id="daily-resource-panel" className="overview-task-group daily-resource-panel">
        <summary>今日统计</summary>
        <p id="daily-resource-status" className="dim" role="status">展开查看今日资源变化</p>
        <div id="daily-resource-groups" />
      </details>
    </Panel>
    <Panel title="活动统计" collapseId="activity-stats-content" help="活动名称取游戏当前期数配置。福利与达标奖励分别核对；“已达成已领”不表示所有档位都已完成，未同步不会记为已领取。时间使用北京时间MM-DD。">
      <div className="bar"><Button id="activity-stats-refresh" variant="outline" size="sm">刷新统计</Button><span id="activity-stats-status" className="dim" role="status">连接后读取</span></div>
      <div id="activity-stats-table" className="activity-statistics-scroll" aria-label="活动统计表格" tabIndex={0} />
    </Panel>
    <Panel title="活动排行榜" collapseId="activity-rank-content" help="只读查看游戏返回的玩家排行，不领取奖励或发起挑战。按页签切换，未开放与未上榜会单独说明。">
      <div className="bar"><Button id="activity-rank-refresh" variant="outline" size="sm">刷新排行</Button><span id="activity-rank-status" className="dim" role="status">连接后读取</span></div>
      <div id="activity-rank-tabs" className="config-subtabs" role="tablist" aria-label="活动排行榜" />
      <div id="activity-rank-panel" role="tabpanel"><p id="activity-rank-mine" className="dim" /><div id="activity-rank-table" className="activity-rank-table" /></div>
      <div className="bar"><Button id="activity-rank-prev" variant="outline" size="sm" disabled>上一页</Button><span id="activity-rank-page" className="dim" /><Button id="activity-rank-next" variant="outline" size="sm" disabled>下一页</Button></div>
    </Panel>
    <Panel title="世界概览" help="点击城市查看驻军及城战操作。移动位置按已同步起终点和行军时间推算。地图刷新间隔可设为5–300秒。" titleAfter={<div className="world-refresh-controls"><Button id="world-map-auto-refresh" size="sm" variant="outline" aria-pressed="true">自动刷新：开</Button><label className="world-refresh-setting">每<input id="world-map-refresh-seconds" aria-label="世界概览刷新秒数" type="number" min="5" max="300" step="1" defaultValue="10" />秒</label></div>}>
      <div id="world-map-fleets" className="fleet-summary" aria-label="我的舰队" />
      <div className="world-map-stats">
        <div className="bar world-map-disclosures">
          <Button type="button" size="sm" variant="ghost" aria-expanded={false} aria-controls="world-map-battle-info"><ChevronRight aria-hidden="true" />城战与货轮详情</Button>
          <Button type="button" size="sm" variant="ghost" aria-expanded={false} aria-controls="world-map-resources"><ChevronRight aria-hidden="true" />汽油用量</Button>
        </div>
        <div id="world-map-battle-info" hidden><div id="world-map-wars" /><div id="world-map-treasures" /></div>
        <div id="world-map-resources" hidden />
      </div>
      <div className="bar world-map-toolbar"><Button id="world-map-refresh" variant="outline" size="sm">刷新地图</Button><Button id="world-map-reset" variant="outline" size="sm">全图</Button><label htmlFor="world-map-zoom">缩放</label><input id="world-map-zoom" type="range" min="1" max="8" step="0.25" defaultValue="1" /><span id="world-map-time" role="status">尚未读取</span></div>
      <div className="bar world-map-speed" role="group" aria-label="城战加速">
        <label><Switch aria-label="去程加速" data-auto-task="cityWar.dispatchSpeedUp" data-map-setting="" className="p-0" disabled />去程加速</label>
        <label><Switch aria-label="回程加速" data-auto-task="cityWar.returnSpeedUp" data-map-setting="" className="p-0" disabled />回程加速</label>
        <label><Switch aria-label="维修加速" data-auto-task="cityWar.repairSpeedUp" data-map-setting="" className="p-0" disabled />维修加速</label>
      </div>
      <div id="world-map-layers" className="bar" />
      <div className="world-map-layout"><div id="world-map-scroll" className="world-map-scroll"><svg id="world-map" role="group" aria-label="世界地图" /></div><div id="world-map-legend" className="world-map-legend" /><div id="world-map-state-legend" className="world-map-state-legend" /><p className="world-map-help">拖动平移 · 双指缩放 · Ctrl+滚轮缩放 · 点击点位查看详情</p><aside id="world-map-detail" className="world-map-detail" hidden /></div>
      <p id="world-map-notes" className="dim" />
    </Panel>
    <Panel title="硅矿概览" titleAfter={<div className="chip-mine-controls">
      <Button id="chip-overview-refresh" size="sm" variant="outline">刷新硅矿</Button>
      <Button id="chip-overview-auto" size="sm" variant="outline" aria-pressed="true">自动刷新：开</Button>
      <label className="world-refresh-setting">每<input id="chip-overview-seconds" aria-label="硅矿刷新秒数" type="number" min="5" max="300" step="1" defaultValue="30" />秒</label>
    </div>}>
      <p id="chip-overview-status" className="dim" role="status">尚未读取</p>
      <div id="chip-overview-body" />
    </Panel>
  </div>)
}

export function activityHubPage() {
  return renderToStaticMarkup(<>
    <div className="activity-hub-toolbar">
      <span className="dim" id="activity-hub-status" role="status" />
      <Button id="activity-hub-refresh" type="button" size="sm" variant="outline" disabled><RefreshCw aria-hidden="true" />刷新活动</Button>
    </div>
    <div className="activity-hub-workspace">
      <nav id="activity-hub-list" className="activity-hub-directory" role="tablist" aria-label="选择活动" />
      <section id="activity-hub-detail" className="activity-hub-detail-panel" role="tabpanel" hidden>
        <div className="activity-hub-detail-header">
          <div className="activity-hub-detail-heading">
            <h2 id="activity-hub-title" />
            <span id="activity-hub-phase" className="activity-hub-phase" />
          </div>
          <p id="activity-hub-window" className="activity-hub-window" hidden />
          <p id="activity-hub-reward-end" className="activity-hub-window" hidden />
          <p id="activity-hub-state-note" className="activity-hub-window" hidden />
          <p id="activity-hub-progress" hidden />
          <dl id="activity-hub-reward-status" className="activity-hub-reward-status" hidden />
          <ul id="activity-hub-child-status" className="activity-hub-child-status" hidden />
        </div>
        <div id="activity-hub-actions" className="activity-hub-actions" />
        <div id="activity-hub-data" aria-live="polite" />
        <section id="activity-hub-settings" className="activity-hub-settings" aria-labelledby="activity-hub-settings-title">
          <h3 id="activity-hub-settings-title">挂机设置</h3>
          <div id="activity-hub-fields" />
          <p id="activity-hub-config-message" className="dim" role="status" hidden />
          <div className="activity-hub-settings-footer">
            <span id="activity-hub-config-state" className="dim" role="status" />
            <Button id="activity-hub-save" type="button" size="sm" aria-label="保存本活动设置" disabled>保存</Button>
          </div>
        </section>
      </section>
    </div>
    <details id="activity-history" className="menu-activity-phase"><summary>已结束期次</summary><div id="activity-history-list" aria-live="polite" /></details>
  </>)
}

export function manualPage() {
  return renderToStaticMarkup(<div className="grid gap-2">
    <Panel title="基地一览" help="刷新读取基地状态。展开排产预览可计算当前计划。" titleAfter={<Button id="world-plan" type="button" size="sm" variant="outline">刷新数据</Button>}>
    <div id="world-view" role="status" />
    <details id="production-preview" className="production-preview">
      <summary>排产预览<span id="production-day-summary" className="dim production-preview-summary" /></summary>
      <div className="bar production-preview-toolbar">
        <div className="bar segmented-tabs" role="tablist" aria-label="排产视图">
          <Button id="production-tab-day" type="button" size="sm" variant="outline" role="tab" aria-selected="true" aria-controls="production-panel-day">24 小时排产</Button>
          <Button id="production-tab-joint" type="button" size="sm" variant="outline" role="tab" tabIndex={-1} aria-selected="false" aria-controls="production-panel-joint">本轮计划</Button>
        </div>
        <Button id="production-preview-run" type="button" variant="outline" size="sm">刷新</Button>
        <span id="production-preview-state" className="dim" role="status" />
      </div>
      <div id="production-panel-day" role="tabpanel" aria-labelledby="production-tab-day">
        <select id="production-day-picker" className="config-select" aria-label="选择排产工厂" disabled />
        <div id="production-day-result" />
      </div>
      <div id="production-panel-joint" role="tabpanel" aria-labelledby="production-tab-joint" hidden>
        <div id="production-preview-result" />
      </div>
    </details>
    <div id="world-factories"></div>
    </Panel>
    <Panel title="资源田" help="有空位先补占，名额已满时先放弃待替换的旧田。确认后按顺序执行整份方案，遇到未确认结果或方案变化时暂停。">
      <div id="world-fields" />
      <div className="bar resource-field-upgrade-actions">
        <Button id="resource-field-upgrade-refresh" variant="outline" size="sm" disabled>刷新方案</Button>
        <Button id="resource-field-upgrade-run" variant="default" size="sm" disabled>执行全部方案</Button>
      </div>
      <div id="resource-field-upgrade-plan" role="region" aria-label="资源田更新方案" />
    </Panel>
  </div>)
}

export function inventoryPage() {
  return renderToStaticMarkup(<div className="grid gap-2"><Panel title="仓库">
    <nav id="inventory-sections" className="config-subtabs segmented-tabs" role="tablist" aria-label="仓库类型">
      <button type="button" id="inventory-kind-materials" role="tab" aria-selected="true" aria-controls="inventory-materials" data-gear-kind="materials">材料</button>
      <button type="button" id="inventory-kind-equipment" role="tab" aria-selected="false" aria-controls="gear-warehouse-panel" data-gear-kind="equipment" tabIndex={-1}>装备</button>
      <button type="button" id="inventory-kind-badge" role="tab" aria-selected="false" aria-controls="gear-warehouse-panel" data-gear-kind="badge" tabIndex={-1}>徽章</button>
    </nav>
    <section id="inventory-materials" role="tabpanel" aria-labelledby="inventory-kind-materials">
    <div className="bar"><Button id="inventory-refresh" variant="outline">刷新库存</Button><span id="inventory-status" className="dim" role="status">尚未读取</span></div>
    <div className="bar inventory-search"><label htmlFor="inventory-query">资源名称</label><Input id="inventory-query" type="search" placeholder="搜索资源名称" /><span id="inventory-match-count" className="dim" /></div>
    <details id="world-stock-panel"><summary>展开分类库存</summary>
      <nav id="inventory-categories" className="config-subtabs segmented-tabs inventory-categories" role="tablist" aria-label="库存分类" />
      <div id="world-stock" role="tabpanel" aria-label="库存物品" />
    </details>
    </section>
    <section id="gear-warehouse-panel" role="tabpanel" aria-labelledby="inventory-kind-equipment" hidden>
      <details id="warehouse-forge" hidden><summary>装备厂</summary><div id="warehouse-forge-queues" /></details>
      <div className="bar inventory-search gear-search">
        <Input id="gear-search" type="search" aria-label="搜索物品或英雄" placeholder="搜索物品或英雄" />
        <select id="gear-sort" aria-label="物品排序"><option value="firstSeen">首次发现</option><option value="quality">品质</option><option value="star">星级</option><option value="rank">评级</option><option value="level">等级</option></select>
        <Button id="gear-refresh" variant="outline" size="sm">刷新</Button>
      </div>
      <details id="gear-filter-panel"><summary>筛选</summary><div id="gear-filters" className="gear-filter-grid" /></details>
      <p id="gear-status" className="dim" role="status" />
      <div id="gear-run-panel" className="bar" hidden><span id="gear-run-status" role="status" /><Button id="gear-stop" variant="outline" size="sm">停止洗炼</Button></div>
      <div id="gear-results" />
      <div id="gear-pages" className="bar" />
    </section>
  </Panel></div>)
}

export function heroesPage() {
  return renderToStaticMarkup(<div className="grid gap-2">
    <Card>
      <CardHeader className="flex items-center justify-between hero-panel-header">
        <CardTitle className="whitespace-nowrap">阵容</CardTitle>
      </CardHeader>
      <CardContent className="lineup-panel-content">
        <div className="lineup-source-toolbar">
          <div className="config-subtabs segmented-tabs" role="group" aria-label="阵容来源">
            <button type="button" id="lineup-game-tab" aria-pressed="false" aria-controls="lineup-game-panel">游戏阵容</button>
            <button type="button" id="lineup-preset-tab" aria-pressed="true" aria-current="page" aria-controls="lineup-preset-panel">我的预设</button>
          </div>
          <div className="hero-panel-actions" role="group" aria-label="预设阵容操作" id="lineup-preset-actions">
            <Button id="lineup-new" size="sm" disabled>新建阵容</Button>
            <Button id="lineup-recommend" size="sm" variant="outline" disabled>推荐阵容</Button>
            <Button id="lineup-refresh" size="sm" variant="outline">刷新</Button>
          </div>
          <Button id="lineup-game-refresh" type="button" size="sm" variant="outline" hidden>刷新</Button>
        </div>
        <p id="lineup-status" className="dim" role="status" />
        <div id="lineup-recovery" />
        <section id="lineup-game-panel" aria-label="游戏阵容" hidden>
          <p id="lineup-game-status" className="dim" role="status" />
          <div id="lineup-game-view" />
        </section>
        <div id="lineup-preset-panel">
        <div id="lineup-list" />
        <details id="league-order-panel">
          <summary>积分赛出战顺序</summary>
          <div className="bar"><Button id="league-order-read" size="sm" variant="outline">读取队序</Button><span id="league-order-status" className="dim" role="status" /></div>
          <div id="league-order-list" />
        </details>
        </div>
        <dialog id="lineup-dialog" aria-labelledby="lineup-editor-title"><form id="lineup-form" /></dialog>
      </CardContent>
    </Card>
    <Panel title="英雄养成" help="升级、升星、升技能的条件取自游戏客户端的红点逻辑；执行前会先算一遍计划。" titleAfter={<div className="hero-panel-actions" role="group" aria-label="英雄养成操作">
      <Button id="hero-plan" size="sm" variant="outline">计算计划</Button>
      <Button id="hero-run" size="sm" variant="default">执行养成</Button>
      <Button type="button" size="sm" variant="outline" data-menu-route="#config-group-heroes">配置英雄养成</Button>
    </div>}>
    <pre id="hero-view">尚未计算</pre>
    <div id="hero-table"></div>
    </Panel>
    <Panel title="英雄任命" help="按游戏内的职位优先顺序自动分配英雄，已有任命可能调整。">
    <div className="bar"><label htmlFor="appointments-enabled">常驻自动委任</label><Switch id="appointments-enabled" className="p-0" disabled /><span id="appointments-state" className="dim" role="status">尚未载入</span></div>
    <details className="appointments-settings"><summary id="appointments-priority-title">委任优先级</summary>
      <p id="appointments-help" className="dim">拖动手柄或上下移动，修改后自动保存。活动委任接管期间常驻委任让位。</p>
      <ol id="appointments-priorities" className="appointments-priorities" aria-labelledby="appointments-priority-title" aria-describedby="appointments-help" />
      <div className="bar"><Button id="appointments-retry" variant="outline" size="sm" hidden>重试保存</Button><Button id="appointments-reload" variant="outline" size="sm" hidden>重新载入</Button><span id="appointments-feedback" className="sr-only" aria-live="polite" /></div>
    </details>
    <div className="bar">
      <Button id="appoint-view" variant="outline">查看职位</Button>
      <Button id="appoint-run" variant="default">一键任命</Button>
      <Button type="button" size="sm" variant="outline" data-menu-route="#config-group-appoint-activity">配置活动委任</Button>
    </div>
    <div id="appoint-table" className="dim">尚未查看职位</div></Panel>
    <Panel title="英雄详细" titleAfter={<div className="hero-panel-actions"><Button type="button" size="sm" variant="outline" data-menu-route="#config-group-hero-extra">配置英雄专项养成</Button></div>}>
      <div id="equipment-view" className="progression-view" aria-live="polite" />
    </Panel>
    <Panel title="海兽战备室" titleAfter={<Button id="pet-reroll-refresh" size="sm" variant="outline">刷新战备室</Button>}>
      <p id="pet-reroll-status" className="dim" role="status">等待读取战备室</p>
      <div id="pet-reroll-run-panel" className="bar" hidden>
        <span id="pet-reroll-run-status" className="dim" role="status" />
        <Button id="pet-reroll-stop" size="sm" variant="outline" hidden>停止洗炼</Button>
      </div>
      <div id="pet-reroll-results" role="group" aria-label="海兽战备室位置" />
    </Panel>
  </div>)
}

export function homelandPage() {
  return renderToStaticMarkup(<Card>
    <CardHeader>
      <div className="bar" role="group" aria-label="家园入口">
        <CardTitle id="homeland-title">家园</CardTitle>
        <Button id="homeland-refresh" size="xs" variant="outline"><RefreshCw aria-hidden="true" />刷新家园</Button>
        <Button id="homeland-buy-stamina" type="button" size="xs" variant="outline" disabled>钻石购买体力</Button>
        <Button type="button" size="xs" variant="outline" data-menu-route="#config-group-homeland">挂机设置</Button>
      </div>
    </CardHeader>
    <CardContent>
      <p id="homeland-status" className="dim" role="status">尚未读取家园</p>
      <div id="homeland-content" />
      <template id="homeland-action-template"><Button type="button" size="xs" variant="outline" /></template>
    </CardContent>
  </Card>)
}

export function dailiesPage() {
  return renderToStaticMarkup(<div className="grid gap-2">
    <Panel title="每日任务" help="先“探测”查看当前能做哪些任务及不能执行的原因。折扣购买在商店处理。日常花钻石需勾选授权。">
<div className="bar">
      <Button id="dailies-plan" variant="outline">探测</Button>
      <Button id="dailies-run" variant="default">一键完成</Button>
      <Option id="dailies-paid" label="允许花钻石（默认关闭）" />
      <span id="dailies-hint" className="warn"></span>
    </div>

    <div id="dailies-table"></div></Panel>
    <Panel title="商店" collapseId="shops-catalog-content">
      <nav id="shop-catalog-tabs" className="config-subtabs segmented-tabs" role="tablist" aria-label="商店分类">
        {shopCatalog.map(({ id, name }, index) => <button key={id} type="button" data-shop-catalog={id} role="tab" aria-selected={index === 0}>{name}</button>)}
      </nav>
      <div className="bar"><Button id="shop-catalog-read" size="sm" variant="outline">读取商品</Button><Button id="shop-catalog-settings" size="sm" variant="outline" data-menu-route="#config-group-discount-shop">扫货规则</Button><span id="shop-catalog-summary" className="dim" aria-live="polite" /><span id="shop-catalog-status" className="dim" role="status" /></div>
      <div id="shop-catalog-results" aria-live="polite" />
    </Panel>
    <Panel title="居民订单"><div className="bar"><Button id="resident-orders-refresh" variant="outline">刷新订单</Button></div>
      <div id="world-orders" aria-live="polite">等待同步</div>
    </Panel>
    <Panel title="不差钱商人">
      <div className="bar"><Button id="activities-refresh" variant="outline">刷新材料需求</Button><Button type="button" size="sm" variant="outline" data-menu-route="#config-group-week-merchant">配置不差钱商人</Button><Button type="button" size="sm" variant="outline" data-menu-route="#activity-hub">活动目录</Button></div>
      <div id="activities-order" aria-live="polite">等待同步</div>
    </Panel>
  </div>)
}

export function accountPage() {
  return renderToStaticMarkup(<div className="grid gap-2">
    <dialog id="account-add-dialog" aria-labelledby="login-channel-title">
    <Card className="login-wizard-card">
      <CardHeader className="login-channel-header">
        <CardTitle id="login-channel-title" role="heading" aria-level={3} tabIndex={-1}>添加账号</CardTitle>
        <Button id="login-wizard-close" type="button" variant="outline" size="sm" aria-label="关闭添加账号">关闭</Button>
      </CardHeader>
      <CardContent id="login-channel-body" className="login-channel-body">
      <div id="login-channel-choices" className="login-channel-choices" role="group" aria-label="选择登录渠道">
        <Button type="button" variant="outline" className="login-channel-choice" data-login-channel="wechat" aria-label="微信小游戏登录" aria-describedby="login-wechat-choice-help">
          <MessageCircle aria-hidden="true" /><span><strong>微信小游戏</strong><small id="login-wechat-choice-help">扫码后选区服角色</small></span>
        </Button>
        <Button type="button" variant="outline" className="login-channel-choice" data-login-channel="douyin" aria-label="抖音小游戏登录" aria-describedby="login-douyin-choice-help">
          <Music2 aria-hidden="true" /><span><strong>抖音小游戏</strong><small id="login-douyin-choice-help">扫码后选区服角色</small></span>
        </Button>
        <Button type="button" variant="outline" className="login-channel-choice" data-login-channel="alipay" aria-label="支付宝扫码登录" aria-describedby="login-alipay-choice-help">
          <QrCode aria-hidden="true" /><span><strong>支付宝</strong><small id="login-alipay-choice-help">扫码后选区服角色</small></span>
        </Button>
        <Button type="button" variant="outline" className="login-channel-choice" data-login-channel="phone" aria-label="手机号／账号登录" aria-describedby="login-phone-choice-help">
          <Smartphone aria-hidden="true" /><span><strong>益世界 APP</strong><small id="login-phone-choice-help">密码或短信验证码</small></span>
        </Button>
      </div>
      <div id="login-channel-step" hidden>
        <div id="login-wechat" className="login-scan-view" hidden>
          <p className="dim" id="wechat-hint" role="status">用手机微信授权后选择区服角色。</p>
          <img id="wechat-qr" className="alipay-qr" alt="微信扫码登录二维码" width="224" height="224" hidden />
          <div id="wechat-roles" hidden>
            <div id="wechat-role" className="config-option-list" role="group" aria-label="微信区服角色" />
          </div>
          <div className="bar login-action-row login-scan-controls">
            <Button id="wechat-start" type="button">生成二维码</Button>
            <Button id="wechat-cancel" type="button" variant="outline" hidden>取消扫码</Button>
          </div>
          <div className="bar login-action-row login-role-actions" id="wechat-actions" hidden>
            <Button id="wechat-save" type="button" disabled>保存所选角色</Button>
            <Button id="wechat-retry" type="button" variant="outline" hidden>重新读取角色</Button>
          </div>
        </div>
        <div id="login-douyin" className="login-scan-view" hidden>
          <p className="dim" id="douyin-hint" role="status">使用对应的抖音账号扫码，读取角色可能使同账号的游戏客户端下线。</p>
          <img id="douyin-qr" className="alipay-qr" alt="抖音扫码登录二维码" width="224" height="224" hidden />
          <div id="douyin-roles" hidden>
            <div id="douyin-role" className="config-option-list" role="group" aria-label="抖音区服角色" />
          </div>
          <div className="bar login-action-row login-scan-controls">
            <Button id="douyin-start" type="button">生成二维码</Button>
            <Button id="douyin-cancel" type="button" variant="outline" hidden>取消扫码</Button>
          </div>
          <div id="douyin-browser-verification" className="bar login-action-row" hidden>
            <Button id="douyin-open-verification" type="button" variant="outline" aria-describedby="douyin-open-verification-help">打开验证窗口</Button>
            <span id="douyin-open-verification-help" className="dim">将在抖音网页重新生成二维码。</span>
          </div>
          <div className="bar login-action-row login-role-actions" id="douyin-actions" hidden>
            <Button id="douyin-save" type="button" disabled>保存所选角色</Button>
            <Button id="douyin-retry" type="button" variant="outline" hidden>重新读取角色</Button>
          </div>
        </div>
        <div id="login-alipay" className="login-scan-view" hidden>
          <p className="dim" id="alipay-hint" role="status">扫码后选择要保存的区服角色。</p>
          <img id="alipay-qr" className="alipay-qr" alt="支付宝扫码登录二维码" width="224" height="224" hidden />
          <div id="alipay-devices" hidden>
            <div id="alipay-device-list" className="config-option-list" role="group" aria-label="支付宝旧登录设备" />
            <p className="dim">所选设备将退出电脑网页端，当前扫码会继续登录。</p>
            <div className="bar login-action-row">
              <Button id="alipay-remove-devices" type="button" disabled>确认移除并登录</Button>
            </div>
          </div>
          <div id="alipay-roles" hidden>
            <div id="alipay-role" className="config-option-list" role="group" aria-label="支付宝区服角色" />
          </div>
          <div className="bar login-action-row login-scan-controls">
            <Button id="alipay-start" type="button">生成二维码</Button>
            <Button id="alipay-cancel" type="button" variant="outline" hidden>取消扫码</Button>
          </div>
          <div className="bar login-action-row login-role-actions" id="alipay-actions" hidden>
            <Button id="alipay-save" type="button" disabled>保存所选角色</Button>
            <Button id="alipay-retry" type="button" variant="outline" hidden>重新读取角色</Button>
          </div>
        </div>
        <div id="login-phone" hidden>
          <div className="bar login-phone-account">
            <label htmlFor="phone-account">手机号或账号</label>
            <Input id="phone-account" className="w-48" placeholder="手机号 / 益世界账号" autoComplete="username" />
          </div>
          <fieldset>
            <legend>登录并读取区服角色</legend>
            <div className="bar login-phone-password">
              <label htmlFor="phone-password">账号密码</label>
              <Input id="phone-password" type="password" className="w-40" placeholder="登录密码" autoComplete="current-password" />
              <Button id="phone-login">账号登录</Button>
            </div>
            <div className="bar login-phone-sms">
              <label htmlFor="phone-code">短信验证码</label>
              <Input id="phone-code" className="w-28" placeholder="验证码" inputMode="numeric" autoComplete="one-time-code" />
              <Button id="phone-send-code" variant="outline">发送验证码</Button>
              <Button id="phone-sms-login">验证码登录</Button>
            </div>
          </fieldset>
          <p id="phone-hint" role="status">读取角色需要连接游戏服务器。登录后可选择要保存的角色。</p>
          <div id="phone-result"></div>
          <div className="bar login-action-row">
            <Button id="phone-save" disabled>保存所选角色</Button>
          </div>
        </div>
      </div>
      <div id="login-capture-status" hidden>
        <div className="bar">
          <Button id="cap-recover" variant="outline" type="button" hidden>恢复采集环境</Button>
          <span id="cap-hint" className="warn" role="status"></span>
        </div>
      </div>
      </CardContent>
      <CardContent className="login-channel-footer" id="login-channel-footer" hidden>
        <Button id="login-channel-back" type="button" size="sm" variant="outline">返回选择渠道</Button>
      </CardContent>
    </Card>
    </dialog>
    <Panel title="账号" help="导出的账号备份含登录凭证，请妥善保管。账号切换与暂停状态分别保存。" titleAfter={
      <div className="account-panel-actions" role="group" aria-label="账号操作">
        <Button id="account-add" type="button" aria-label="添加账号" aria-haspopup="dialog" aria-controls="account-add-dialog"><span>添加<span className="account-action-suffix">账号</span></span></Button>
        <Button id="export-accounts" variant="outline" aria-label="导出账号"><span>导出<span className="account-action-suffix">账号</span></span></Button>
        <Button id="import-accounts" variant="outline" aria-label="导入账号"><span>导入<span className="account-action-suffix">账号</span></span></Button>
        <input id="import-accounts-file" type="file" accept=".json,application/json" hidden />
        <span className="dim">备份含登录凭证</span>
      </div>
    }>
    <p id="login-capture-notice" className="dim" role="status" hidden>旧采集环境待恢复，可打开「添加账号」查看。</p>
    <div id="accounts"></div>
    <dialog id="account-login-settings" aria-labelledby="account-login-settings-title">
      <form id="account-login-settings-form" className="account-login-settings-form">
        <h3 id="account-login-settings-title">登录设置</h3>
        <div id="account-login-settings-fields" className="config-section" />
        <p id="account-login-settings-status" role="status" />
        <div className="bar dialog-actions">
          <Button id="account-login-settings-save" type="submit" size="sm" disabled>保存</Button>
          <Button id="account-login-settings-close" type="button" size="sm" variant="outline">关闭</Button>
        </div>
      </form>
    </dialog>

    <div id="account-detail-home" hidden><details id="account-details" className="account-card-disclosure">
      <summary>角色概况</summary><div className="who" id="who">等待连接</div>
      <div className="account-tools">
        <div className="bar" role="group" aria-label="凭证">
          <strong>凭证</strong>
          <Button id="cred-show" variant="outline">显示凭证</Button>
          <Button id="cred-hide" variant="outline">收起</Button>
        </div>
        <div className="bar" role="group" aria-label="区服">
          <strong>区服</strong>
          <Button id="load-worlds" variant="outline">加载区服</Button>
          <Input id="world-input" aria-label="区服 ID" placeholder="区服 ID" className="w-32" />
          <Button id="enter-world" variant="outline">进入该区服</Button>
        </div>
      </div>
      <div id="cred"></div>
      <div id="worlds"></div>
    </details></div></Panel>
  </div>)
}

export function generalPage() {
  return renderToStaticMarkup(<div className="grid gap-1">
    <nav className="resource-tabs segmented-tabs" id="general-tabs" role="tablist" aria-label="通用二级菜单">
      {[['system','系统管理'],['users','用户管理'],['logs','用户日志']].map(([key,label]) => <button key={key} id={'general-tab-'+key} type="button" role="tab" data-general-tab={key} aria-controls={'general-'+key} aria-selected={key==='system'} aria-current={key==='system'?'page':'false'} tabIndex={key==='system'?0:-1}>{label}</button>)}
    </nav>
    <div id="general-system" data-general-panel="system" role="tabpanel" aria-labelledby="general-tab-system" className="grid gap-2">
    <Panel title="系统管理" help="系统用户与游戏账号独立。首次在本机页面创建管理员；登录保护关闭时，用户管理仍需管理员登录。">
      <div className="system-management" dangerouslySetInnerHTML={{__html: systemManagementMarkup}} />
    </Panel>
    <div id="admin-resource-panel" hidden>
    <Panel title="资源版本" collapseId="general-resource-content" help="配置与地图全部校验通过后一起启用，失败时继续使用旧资源。指定配置文件仍优先。">
      <div id="resource-version">
        <div className="bar">
          <Button id="resource-version-refresh" type="button" size="sm">刷新版本状态</Button>
          <Button id="resource-wxapkg-upload" type="button" size="sm" variant="outline"
            aria-describedby="resource-wxapkg-help">上传 wxapkg</Button>
          <Button id="resource-version-sync" type="button" size="sm" variant="outline">手动同步配置与地图</Button>
          <Button id="resource-art-sync" type="button" size="sm" variant="outline" disabled>同步本机图片</Button>
          <Button id="resource-art-fetch" type="button" size="sm" variant="outline" disabled>从 CDN 补图</Button>
        </div>
        <input id="resource-wxapkg-files" type="file" accept=".wxapkg" multiple hidden />
        <p id="resource-wxapkg-help" className="dim">上传时同时选择同版 <code>__APP__.wxapkg</code> 和 <code>_src_chunks_.wxapkg</code>。</p>
        <div id="resource-version-status" role="status">等待读取</div>
        <div id="resource-art-status" role="status">等待读取图片状态</div>
        <div className="config-row" data-kind="switch">
          <label className="config-label" htmlFor="resource-auto-update">配置与地图自动更新</label>
          <div className="config-control"><Switch id="resource-auto-update" className="p-0" disabled /></div>
        </div>
        <p className="dim">也可在控制台项目目录运行 <code>npm run sync-resources</code></p>
      </div>
    </Panel>
    </div>
    </div>
    <div id="general-users" data-general-panel="users" role="tabpanel" aria-labelledby="general-tab-users" hidden>
      <Panel title="系统用户管理" titleAfter={
        <div id="sys-users-actions" className="system-title-actions" hidden>
          <Button id="sys-show-defaults" type="button" size="sm" variant="outline" aria-haspopup="dialog" aria-controls="sys-defaults-dialog" disabled>默认资源限制</Button>
          <Button id="sys-show-create" type="button" size="sm" variant="outline" aria-haspopup="dialog" aria-controls="sys-create-dialog">新增用户</Button>
        </div>
      }>
        <div className="system-management" dangerouslySetInnerHTML={{__html: systemUsersMarkup}} />
      </Panel>
    </div>
    <div id="general-logs" data-general-panel="logs" role="tabpanel" aria-labelledby="general-tab-logs" hidden>
      <Panel title="用户日志" titleAfter={
        <div id="sys-logs-actions" className="system-title-actions" hidden>
          <Button id="sys-clear-audit" type="button" size="sm" variant="destructive" aria-haspopup="dialog" aria-controls="sys-clear-audit-dialog" disabled>清理日志</Button>
        </div>
      }>
        <div className="system-management" dangerouslySetInnerHTML={{__html: systemAuditMarkup}} />
      </Panel>
    </div>
  </div>)
}


export function guildPage() {
  return renderToStaticMarkup(<div className="grid gap-2">
    <Panel title="联盟福利">
      <div className="bar"><Button id="guild-refresh" variant="outline">刷新联盟</Button><span id="guild-welfare-action" hidden /></div>
      <div id="guild-view" className="progression-view" aria-live="polite" />
    </Panel>
    <Panel title="联盟商船" help="只读总览，每分钟自动刷新。船型分紫小船、橙中船、红大船；占舱后需备齐该舱货物，全部备齐或倒计时结束后开船发奖。自动坐船在「配置 → 活动 → 周期性活动 → 联盟商船」设置。">
      <div className="bar"><Button id="guild-ship-refresh" variant="outline" size="sm">刷新商船</Button><Button type="button" size="sm" variant="outline" data-menu-route="#config-group-guild-ship">配置联盟商船</Button><span className="warn">60 秒自动刷新</span><span id="guild-ship-updated" className="dim" role="status"></span></div>
      <div id="guild-ship-view" className="progression-view" aria-live="polite" />
    </Panel>
    <Panel title="联盟求助">
      <div className="menu-status-row"><Button type="button" size="sm" variant="outline" data-menu-route="#config-group-guild-mutual">配置常驻联盟互助</Button><span className="dim" data-menu-status="guild-mutual">状态未同步</span></div>
      <div id="guild-aid-view" className="progression-view" />
    </Panel>
    <div className="bar menu-inline-links" id="guild-cooperation-links"><Button type="button" size="sm" variant="outline" data-menu-route="#config-group-guild-recruit">配置联盟自助募兵</Button><Button type="button" size="sm" variant="outline" data-menu-route="#config-group-guild-fort">配置联盟工事捐料</Button><Button type="button" size="sm" variant="outline" data-menu-route="#config-group-cityWar">配置城战接续</Button></div>
    <Panel title="联盟科技" help="当前角色的科技等级与加成。升级只执行一级，扣除对应科技点；发送前重新核对等级、阶段、前置科技和费用。"><div className="bar"><Button id="guild-tech-refresh" variant="outline" size="sm">刷新科技</Button><Button type="button" size="sm" variant="outline" data-menu-route="#config-group-guild-tech">研究设置</Button></div><div id="guild-tech-view" className="progression-view" aria-live="polite" /></Panel>
  </div>)
}

export function seasonPage() {
  const tabs = [['overview','概览'],['merit','功勋榜'],['tech','科技榜'],['mail','邮件功勋'],['team','赛季组队']];
  return renderToStaticMarkup(
    <Panel title="赛季总览" titleAfter={<Button id="season-refresh" size="sm" variant="outline">刷新</Button>}>
      <nav className="segmented-tabs" role="tablist" aria-label="赛季总览">
        {tabs.map(([id,label],index) => <button key={id} type="button" id={'season-tab-' + id} data-season-view={id}
          role="tab" aria-controls="season-result" aria-selected={index === 0} tabIndex={index === 0 ? 0 : -1}>{label}</button>)}
      </nav>
      <p id="season-status" className="dim" role="status" />
      <div id="season-result" role="tabpanel" aria-labelledby="season-tab-overview" />
    </Panel>
  );
}

export function chatPage() {
  return renderToStaticMarkup(<>
    <Card>
      <CardHeader className="chat-page-heading">
        <CardTitle>聊天</CardTitle>
        <Button id="chat-refresh" type="button" size="sm" variant="outline" disabled>刷新消息</Button>
      </CardHeader>
      <CardContent className="chat-page-content">
        <div className="segmented-tabs chat-channels" role="group" aria-label="聊天频道">
          <button type="button" className="chat-channel-button" data-chat-channel="world" aria-current="page">世界</button>
          <button type="button" className="chat-channel-button" data-chat-channel="system">系统</button>
          <button type="button" className="chat-channel-button" data-chat-channel="guild">联盟</button>
          <button type="button" className="chat-channel-button" data-chat-channel="private">私聊</button>
        </div>
        <div id="chat-thread" className="bar" hidden>
          <Button id="chat-back" type="button" size="sm" variant="outline">返回会话</Button>
          <strong id="chat-thread-name" />
        </div>
        <p id="chat-status" className="dim" role="status">请选择账号</p>
        <div id="chat-scroll" aria-label="聊天消息" role="region" tabIndex={0} hidden>
          <ul id="chat-messages" />
        </div>
        <form id="chat-compose" aria-label="发送聊天消息" hidden>
          <div id="chat-emoji-panel" hidden>
            <div id="chat-emoji-groups" className="segmented-tabs" role="group" aria-label="表情分组" />
            <div id="chat-emoji-items" role="group" aria-label="选择表情" />
            <p id="chat-emoji-status" className="dim chat-feedback" role="status" />
          </div>
          <div className="chat-compose-row">
            <Button id="chat-emoji-toggle" type="button" size="sm" variant="outline" aria-controls="chat-emoji-panel" aria-expanded="false">表情</Button>
            <Input id="chat-text" type="text" maxLength={150} autoComplete="off" aria-label="聊天消息" placeholder="输入消息" />
            <Button id="chat-send" type="submit" size="sm" disabled>发送</Button>
          </div>
          <p id="chat-send-status" className="dim chat-feedback" role="status" />
        </form>
      </CardContent>
    </Card>
    <dialog id="chat-profile-dialog" aria-labelledby="chat-profile-title">
      <Card>
        <CardHeader className="chat-page-heading">
          <CardTitle id="chat-profile-title">玩家资料</CardTitle>
          <form method="dialog"><Button type="submit" size="sm" variant="outline" autoFocus>关闭</Button></form>
        </CardHeader>
        <CardContent id="chat-profile-body" />
      </Card>
    </dialog>
  </>)
}

export function snowballPage() {
  return renderToStaticMarkup(<div className="grid gap-2">
    <Panel title="走江踏浪" help="读当前棋局盘面并自动求解：男伙伴连射打各列最前敌人、女伙伴整列伤害，同力量合并翻倍；小怪/大怪每回合前进一步，最贴近一排没打死即失败；冰冻符跳过推进、火焰符清整列。求解引擎移植自第三方走江盘面求解器，每步以服务器回包为准。自动挂机在「配置 → 活动 → 限时活动 → 走江踏浪」设置。">
      <div className="bar">
        <Button type="button" size="sm" variant="outline" data-menu-route="#activity-hub">活动目录</Button>
        <Button id="snowball-refresh" variant="outline" size="sm">刷新盘面</Button>
        <Input id="snowball-multiplier" type="number" placeholder="倍率" className="w-24" defaultValue="1" aria-label="开局倍率" />
        <Button id="snowball-start" variant="outline" size="sm">开新局</Button>
        <Button id="snowball-step" variant="default" size="sm">执行一步</Button>
        <Button id="snowball-solve" variant="default" size="sm">自动求解本局</Button>
        <Button id="snowball-claim" variant="outline" size="sm">领取积分档</Button>
        <Button type="button" size="sm" variant="outline" data-menu-route="#config-group-snowball">配置走江踏浪</Button>
        <span id="snowball-updated" className="dim" role="status"></span>
      </div>
      <div id="snowball-view" className="progression-view" aria-live="polite" />
    </Panel>
  </div>)
}


export function snapPage() {
  return renderToStaticMarkup(<div className="grid gap-2">
    <Panel title="水世界牌" help="读取人机盘面和真人匹配进度。人机建议按基础战力估值，不模拟未知触发效果；真人对局使用游戏内置托管。单步始终受已保存的总开关、次数、保留量与资源预算约束。">
      <div className="bar">
        <Button type="button" size="sm" variant="outline" data-menu-route="#activity-hub">活动目录</Button>
        <Button id="snap-refresh" variant="outline" size="sm">刷新盘面</Button>
        <Button id="snap-step" variant="default" size="sm" disabled>按保存策略执行一步</Button>
        <Button type="button" size="sm" variant="outline" data-menu-route="#config-group-snap">调整水世界牌策略</Button>
        <span id="snap-updated" className="dim" role="status" />
      </div>
      <p id="snap-status" className="dim" role="status">连接账号后刷新盘面。读取不会开新局或匹配。</p>
      <div id="snap-board" className="snap-fields" aria-label="水世界牌战场" />
      <div id="snap-hand" className="snap-hand" aria-label="当前手牌" />
      <div id="snap-plan" className="progression-view" aria-live="polite" />
    </Panel>
  </div>)
}
