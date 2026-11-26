export const APPOINTMENT_PRIORITIES = [
  {id:'生产时间',label:'生产时间减少'}, {id:'训练产量',label:'训练营产量提高'},
  {id:'贸易时间',label:'贸易时间减少'}, {id:'建造速度',label:'建造速度提高'},
  {id:'种田时间',label:'种田时间减少'}, {id:'宠物培育速度',label:'海兽培育速度提高'},
  {id:'锻造时间',label:'锻造时间减少'},
];
export const DEFAULT_APPOINTMENT_PRIORITIES = APPOINTMENT_PRIORITIES.map(row=>row.id);
export function normalizeAppointmentPriorities(value) {
  return [...new Set([...(Array.isArray(value)?value:[]).filter(id=>DEFAULT_APPOINTMENT_PRIORITIES.includes(id)),...DEFAULT_APPOINTMENT_PRIORITIES])];
}
