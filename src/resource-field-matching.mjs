// 先最小化三类田与整数目标的偏差，再最大化总等级，最后最少替换。
export function matchResourceFieldSlots(owned, candidates, vacant, targets, canReplace) {
  const total = owned.length + vacant;
  if (!total || !candidates.length) return [];
  const grade = field => Number.isSafeInteger(field.level) && field.level > 0 ? field.level : 0;
  const top = [0, 0, 0];
  const used = new Set(owned.map(field => field.grid));
  // 同类更高等级且可占的候选总是可替代较低等级候选，最多使用总格数个。
  const fields = candidates.filter(field => {
    const type = field.type - 1;
    if (!(top[type] < total) || used.has(field.grid)) return false;
    used.add(field.grid);
    top[type]++;
    return true;
  });
  if (!fields.length) return [];
  // 三项都相同时优先少换类型，减少执行中途的配比波动。
  const count = BigInt(total);
  const moveWeight = count + 1n;
  const levelFactor = count * (moveWeight + 1n) + 1n;
  const maxGrade = [...owned, ...fields].reduce((max, field) => Math.max(max, grade(field)), 0);
  const ratioWeight = count * (BigInt(maxGrade) * levelFactor + moveWeight + 1n) + 1n;
  const gradeCost = field => -BigInt(grade(field)) * levelFactor;

  const graph = [[], []], start = 0, end = 1;
  const node = () => graph.push([]) - 1;
  const link = (from, to, cap, cost) => {
    const edge = { to, cap, cost, back:graph[to].length };
    graph[to].push({ to:from, cap:0, cost:-cost, back:graph[from].length });
    graph[from].push(edge);
    return edge;
  };
  const types = targets.map(quota => {
    const id = node();
    if (quota) link(id, end, quota, -ratioWeight);
    if (quota < total) link(id, end, total - quota, ratioWeight);
    return id;
  });
  const destinations = fields.map(field => {
    const id = node();
    link(id, types[field.type - 1], 1, gradeCost(field));
    return { id, field };
  });
  const steps = [];
  for (const from of owned) {
    const slot = node();
    link(start, slot, 1, 0n);
    link(slot, types[from.type - 1] ?? end, 1, gradeCost(from));
    for (const { id, field:to } of destinations) if (canReplace(from, to))
      steps.push({ from, to, edge:link(slot, id, 1, moveWeight + (from.type === to.type ? 0n : 1n)) });
  }
  if (vacant) {
    const slot = node();
    link(start, slot, vacant, 0n);
    link(slot, end, vacant, 0n);
    for (const { id, field:to } of destinations) steps.push({ from:null, to, edge:link(slot, id, 1, 0n) });
  }

  // 每次取残量网络中的最短路，允许后续路径撤销前面占用的候选并重新配对。
  for (let flow = 0; flow < total;) {
    const distance = graph.map(() => null), parent = [], pending = new Set([start]), queue = [start];
    distance[start] = 0n;
    for (let index = 0; index < queue.length; index++) {
      const from = queue[index];
      pending.delete(from);
      for (const edge of graph[from]) {
        if (!edge.cap) continue;
        const next = distance[from] + edge.cost;
        if (distance[edge.to] !== null && next >= distance[edge.to]) continue;
        distance[edge.to] = next;
        parent[edge.to] = { from, edge };
        if (!pending.has(edge.to)) {
          pending.add(edge.to);
          queue.push(edge.to);
        }
      }
    }
    // 每块旧田都可保持，空位都可留空，正常总有合法指派。
    if (!parent[end]) return [];
    let amount = total - flow;
    for (let at = end; at !== start; at = parent[at].from) amount = Math.min(amount, parent[at].edge.cap);
    for (let at = end; at !== start; at = parent[at].from) {
      const { edge } = parent[at];
      edge.cap -= amount;
      graph[at][edge.back].cap += amount;
    }
    flow += amount;
  }
  return steps.filter(({edge}) => edge.cap === 0).map(({from,to}) => ({from,to}));
}
