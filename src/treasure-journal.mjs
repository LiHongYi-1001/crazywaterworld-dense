const followPhases = { departing: '已出发', defending: '驻守' };

function describeFollow(target, enabled) {
  if (!enabled) return '跟随未开启';
  if (target?.followPhase) return `跟随已匹配 ${target.followName || '指定玩家'}（${followPhases[target.followPhase]}）`;
  if (target?.repeatFollow) return `接续跟随 ${target.repeatFollowName || '指定玩家'}（本轮首次跟随已确认）`;
  return target?.followChecked ? '跟随未匹配' : '跟随待核对';
}

function describeFleet(fleet, target, check, results) {
  const result = results.find(entry => entry.step.buildingId === fleet.buildingId);
  if (result?.step.kind === 'treasureDispatch') {
    if (result.status === 'confirmed') return fleet.name + '已派出（已确认）';
    if (result.status === 'unknown') return fleet.name + (result.sent ? '请求已发，结果待确认' : '派遣结果待确认');
  }
  const planned = check.plan.actions.find(step => step.buildingId === fleet.buildingId);
  const other = planned && planned.targetUid !== target.uid;
  const repairPending = result?.step.kind === 'treasureRepair' && result.status === 'unknown';
  const reason = (result?.checkReason ? '派前复核：' + result.checkReason : '')
    || result?.reason || result?.error || (repairPending ? '维修请求结果待确认' : '')
    || check.fleetBlocks.get(fleet.buildingId)
    || (other ? `本次安排 ${planned.targetUid} 号船` : planned?.kind === 'treasureDispatch'
      ? check.interrupted || '发送前的复核未完成' : fleet.reason || '未安排派遣');
  return fleet.name + '未派（' + reason + '）';
}

export function createTreasureJournal() {
  let wave = '', lastByShip = new Map();
  return check => {
    const { snapshot, plan, results } = check;
    const nextRefresh = [snapshot.nextRefreshTime, snapshot.observedRefreshTime]
      .find(time => Number.isSafeInteger(time) && time > snapshot.now);
    const currentWave = `${snapshot.worldId}:${nextRefresh ?? (Math.floor(snapshot.now / 3600) + 1) * 3600}`;
    if (currentWave !== wave) { wave = currentWave; lastByShip.clear(); }
    const nextByShip = new Map();
    const entries = [];
    for (const target of plan.targets.length ? plan.targets : [null]) {
      const id = Number.isSafeInteger(target?.uid) && target.uid > 0 ? target.uid : null;
      const targetResults = id === null ? [] : results.filter(entry => entry.step.targetUid === id);
      const dispatches = targetResults.filter(entry => entry.step.kind === 'treasureDispatch');
      const sent = dispatches.some(entry => entry.status === 'confirmed');
      const pending = dispatches.some(entry => entry.status === 'unknown');
      const blocked = plan.dispatchBlock || target?.reason || (id === null
        ? snapshot.reason || plan.notes[0] || '当前未确认到货轮' : '');
      const fleets = blocked ? '本次未派遣 · ' + blocked
        : !plan.fleets.length ? '本次未派遣 · 未选择参与舰队'
          : plan.fleets.map(fleet => describeFleet(fleet, target, check, targetResults)).join('，');
      const follow = describeFollow(target, check.followEnabled);
      const reason = (targetResults.some(entry => entry.checkReason) ? '初查' + follow : follow) + ' · ' + fleets;
      const key = `${id ?? 'unconfirmed'}:${target?.gridIdx ?? ''}`;
      const signature = reason.replace(/个人进度已达上限（\d+% \/ \d+%）/g, '个人进度已达上限');
      nextByShip.set(key, signature);
      if (lastByShip.get(key) === signature) continue;
      entries.push({ title: id === null ? '船号待确认' : `${id} 号船检查`, reason, journal: true,
        skipped: !sent && !pending, ...(pending ? { status: 'unknown' } : sent ? { ok: true } : {}) });
    }
    lastByShip = nextByShip;
    return entries;
  };
}
