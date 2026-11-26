import { resourceReserve } from './automation-policy.mjs';
import { makeCollectionRule } from './building-collection.mjs';
import { factoryRecipeAvailability } from './world.mjs';

const rows=(config,name)=>config?.tables?.[name]?.data??[];
const positive=n=>Number.isSafeInteger(n)&&n>0;

// 本批上游任务按现货、订单预留和仍会进入仓库的产物逐层扣减。
export function planManualProductionSupply(config,settings,survey,held,recipe,count) {
  if(!held||!positive(count)||count>survey.stockCap)return null;
  const recipes=rows(config,'BuildingProduceCfg'), crops=rows(config,'FarmlandPlantCfg');
  const canCollect=makeCollectionRule(config,settings.factory.blockedCollectionTypes);
  const farms=survey.buildings.filter(row=>row.type==='农田'&&row.level>0);
  const canPlant=settings.farm.enabled&&(settings.farm.autoPlant||settings.farm.customPlant);
  const incoming=new Map(), free=new Map(), jobs=new Map(), active=new Set();
  const add=(id,num)=>incoming.set(id,(incoming.get(id)??0)+num);
  for(const b of survey.buildings.filter(canCollect)){
    for(const row of b.factory?.factoryQ??[])if(row.productId)add(row.productId,1);
    for(const row of b.factory?.finishedProducts??[])if(positive(row.num))add(row.id,row.num);
    const crop=crops.find(row=>row.id===b.farm?.productId);
    if(positive(crop?.produceNum)&&settings.farm.harvest)add(crop.id,crop.produceNum);
  }
  const available=id=>free.has(id)?free.get(id):Math.max(0,survey.have(id)-resourceReserve(settings,id)-(held.get(id)??0));
  function consume(id,num) {
    if(typeof id!=='string'||!positive(num)||active.has(id)||jobs.size>=30)return false;
    const present=available(id),future=incoming.get(id)??0;
    const fromStock=Math.min(num,present);
    free.set(id,present-fromStock);
    num-=fromStock;
    const inQueue=Math.min(num,future);
    incoming.set(id,future-inQueue);
    num-=inQueue;
    if(!num)return true;
    const factoryRecipe=recipes.find(row=>row.itemId===id && factoryRecipeAvailability(row,survey.festivals,survey.serverNow).allowed &&
      survey.factories.some(f=>f.type===row.buildType&&f.level>=row.unlockLevel&&canCollect(f)&&
        !settings.factory.disabledTypes.includes(f.type)&&!settings.factory.disabledTypes.includes(f.buildingId)));
    const factory=survey.factories.filter(f=>factoryRecipe&&f.type===factoryRecipe.buildType&&f.level>=factoryRecipe.unlockLevel&&canCollect(f)&&
      !settings.factory.disabledTypes.includes(f.type)&&!settings.factory.disabledTypes.includes(f.buildingId))
      .sort((a,b)=>(a.factory.factoryQ?.length??999)-(b.factory.factoryQ?.length??999))[0];
    const crop=canPlant&&!survey.autoFarming&&settings.farm.harvest?crops.find(row=>row.id===id&&positive(row.produceNum)&&
      (!settings.farm.customPlant||settings.farm.crops.some(c=>c.id===id&&survey.have(id)<c.target))&&
      farms.some(f=>f.level>0&&canCollect(f))):null;
    const usingFarm=!factory&&crop;
    if(!factory&&!usingFarm)return false;
    const location=factory?.buildingId??'农田';
    const output=usingFarm?crop.produceNum:1, batches=Math.ceil(num/output);
    const prior=jobs.get(id)?.count??0;
    if(prior+batches>(usingFarm?Math.max(farms.length,1)*5:survey.stockCap))return false;
    const ingredients=usingFarm?[crop.material]:factoryRecipe.costItem;
    if(!Array.isArray(ingredients)||!ingredients.length)return false;
    active.add(id);
    const ok=ingredients.every(row=>Array.isArray(row)&&consume(row[0],row[1]*batches));
    active.delete(id);
    if(!ok)return false;
    jobs.set(id,{id,location,count:prior+batches,crop:!!usingFarm,seconds:factoryRecipe?.produceTime??crop?.time??0});
    incoming.set(id,(incoming.get(id)??0)+batches*output-num);
    return true;
  }
  active.add(recipe.itemId);
  if(!Array.isArray(recipe.costItem)||!recipe.costItem.every(([id,num])=>num===0||consume(id,num*count)))return null;
  return [...jobs.values()];
}
