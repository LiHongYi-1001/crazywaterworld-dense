import { automationTasks } from './automation.mjs';
import { automationControls } from './automation-controls.mjs';

const features = new Map(automationTasks.map(({ key, label }) => [key, { key, label }]));
for (const { key, label, taskKey } of automationControls) {
  const feature = features.get(taskKey) ?? features.get(key) ?? { key: taskKey ?? key, label };
  features.set(key, feature);
  if (!features.has(feature.key)) features.set(feature.key, feature);
}

// 使用任务自身的标识。旧记录和无明确任务的消息仍使用原分类。
export function resolveLogFeature(taskKey) {
  if (typeof taskKey !== 'string') return undefined;
  return features.get(taskKey) ?? features.get(taskKey.split(':')[0]);
}
