// 只存放週課表及訓練紀錄。登入沿用 19 的 session，不複製金鑰或 token。
const trainingSync=(()=>{
  const owner=activeUserId;
  const oldPlan='fitai_beginner_weekly_plan_v1', oldLog='fitai_weekly_training_records_v1';
  const key='fitai_training_v2:'+owner;
  const status=$('#trainingStatus'), retry=$('#trainingRetry'), importBtn=$('#trainingImport');
  const parse=k=>JSON.parse(localStorage.getItem(k)||'null');
  const current=()=>owner===activeUserId && (localStorage.getItem(ACTIVE_KEY)||'')===owner;
  const read=()=>owner?(parse(key)||{plan:null,log:{},queue:[]}):{plan:parse(oldPlan),log:parse(oldLog)||{},queue:[]};
  const store=s=>{
    if(!owner||!current())throw Error('帳號已切換，請重新整理');
    localStorage.setItem(key,JSON.stringify(s));
  };
  const show=text=>{
    status.textContent=text;
    document.querySelectorAll('[data-log-sync]').forEach(el=>{el.textContent=text});
  };
  const planTable='fitai_weekly_plans', logTable='fitai_training_logs';
  const id=r=>JSON.stringify([r.day,r.id,r.equipment]);
  function dateFor(day){
    const [week,n]=day.split(':');
    const d=new Date(week+'T00:00:00Z');
    d.setUTCDate(d.getUTCDate()+Number(n));
    return d.toISOString().slice(0,10);
  }
  function fromRow(r){
    const d=new Date(r.training_date+'T00:00:00Z'),n=(d.getUTCDay()+6)%7;
    d.setUTCDate(d.getUTCDate()-n);
    return {day:d.toISOString().slice(0,10)+':'+n,id:r.exercise_id,name:r.exercise_name,
      equipment:r.equipment,counts:r.counts,countUnit:r.count_unit,weight:r.weight_kg,
      feel:r.feel,trial:r.is_trial,stamp:r.updated_at};
  }
  function toRow(r){
    return {training_date:dateFor(r.day),exercise_id:r.id,exercise_name:r.name,
      equipment:r.equipment,counts:r.counts,count_unit:r.countUnit||'下',weight_kg:r.weight,
      feel:r.feel,is_trial:!!r.trial};
  }
  function savePlan(plan){
    if(!current())throw Error('帳號已切換');
    if(!owner)return localStorage.setItem(oldPlan,JSON.stringify(plan));
    const s=read(),{history,previous,...single}=plan;
    s.plan=plan;
    s.queue.push({type:'plan',uuid:crypto.randomUUID(),data:single});
    store(s);sync();
  }
  function saveLog(log,r){
    if(!current())throw Error('帳號已切換');
    if(!owner)return localStorage.setItem(oldLog,JSON.stringify(log));
    const s=read();
    s.log=log;
    if(r){
      s.queue.push({type:'record',uuid:crypto.randomUUID(),data:r});
    }
    store(s);
    if(r)sync();
  }
  async function api(table,query,method='GET',body){
    const session=await freshAccountSession();
    if(!current()||session.user.id!==owner)throw Error('帳號已切換');
    const res=await fetch(sbCfg().url+'/rest/v1/'+table+'?'+query,{
      method,headers:accountRestHeaders(session,method==='GET'?{}:{Prefer:'return=representation'}),
      cache:'no-store',body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)
    });
    if(!current())throw Error('帳號已切換');
    if(!res.ok){
      const err=await res.json().catch(()=>({}));
      const code=String(err?.code||'');
      const detail=/^[A-Z0-9_]{3,16}$/.test(code)?' '+code:'';
      throw Error(table+' '+method+' HTTP '+res.status+detail+'：'+({404:'課表資料表尚未就緒',401:'請重新登入',403:'請檢查資料權限與訓練日期',409:'資料有衝突，請重新同步'})[res.status]||'請重新同步');
    }
    return res.json();
  }
  const own='user_id=eq.'+encodeURIComponent(owner);
  // eq. 後直接放編碼過的值，避免把引號當成器材或動作名稱的一部分。
  const eq=(k,v)=>'&'+k+'=eq.'+encodeURIComponent(String(v));
  const matches=(row,remote)=>Object.keys(row).every(k=>JSON.stringify(row[k])===JSON.stringify(remote[k]));
  async function upload(item){
    if(item.type==='plan'){
      const q=own+'&client_id=eq.'+item.uuid;
      if(!(await api(planTable,q+'&select=revision')).length)
        await api(planTable,'select=revision','POST',{week_start:item.data.weekStart,plan:item.data,client_id:item.uuid});
      return;
    }
    const r=item.data,row=toRow(r);
    const q=own+'&training_date=eq.'+row.training_date+eq('exercise_id',r.id)+eq('equipment',r.equipment);
    const [remote]=await api(logTable,q);
    if(remote && matches(row,remote))return remote.updated_at;
    if(!remote && r.stamp)throw Error('雲端找不到原紀錄，未重複新增。請確認帳號及讀取權限。');
    if(remote && remote.updated_at!==r.stamp)throw Error('同一筆紀錄已在其他裝置修改，保留本機版本待處理');
    const {training_date,exercise_id,equipment,...update}=row;
    const result=remote?await api(logTable,q+'&updated_at=eq.'+encodeURIComponent(remote.updated_at),'PATCH',update)
      :await api(logTable,'select=*','POST',row);
    if(!result.length)throw Error('紀錄已變更或已過可修改日期');
    if(result.length!==1||!result[0].updated_at||!matches(row,result[0]))throw Error('雲端回傳值與本機不符，暫時保留修改。');
    return result[0].updated_at;
  }
  let running=null, again=false;
  async function round(){
    show('課表同步中…');
    const [plans,logs]=await Promise.all([
      api(planTable,own+'&select=plan,revision&order=revision.desc&limit=200'),
      api(logTable,own+'&order=training_date.desc,updated_at.desc&limit=500')
    ]);
    let s=read();
    const weeks={...s.plan?.history};
    if(s.plan){const {history,previous,...single}=s.plan;weeks[single.weekStart]=single}
    for(const row of plans.slice().reverse())weeks[row.plan.weekStart]=row.plan;
    for(const item of s.queue)if(item.type==='plan')weeks[item.data.weekStart]=item.data;
    // 依最新儲存版本決定重新登入時開啟哪一週，避免下週蓋過新建的本週。
    const pending=s.queue.filter(item=>item.type==='plan').at(-1);
    const newest=pending?.data.weekStart||plans[0]?.plan.weekStart||s.plan?.weekStart;
    if(newest){
      const plan=weeks[newest];delete weeks[newest];
      s.plan={...plan,history:weeks,previous:s.plan?.previous||null};
    }
    const rows=new Map((s.log.records||[]).map(r=>[id(r),r]));
    for(const row of logs){const r=fromRow(row);rows.set(id(r),r)}
    for(const item of s.queue)if(item.type==='record')rows.set(id(item.data),item.data);
    s.log.records=[...rows.values()].sort((a,b)=>b.day.localeCompare(a.day)||(b.stamp||'').localeCompare(a.stamp||'')).slice(0,500);
    store(s);
    savedWorkout=s.plan;
    refreshWorkoutButtons();
    importBtn.hidden=!!s.plan||!parse(oldPlan)?.days?.length;
    const errors=new Set(),blocked=new Set();
    for(const item of s.queue){
      const k=item.type==='plan'?'plan':id(item.data);
      if(blocked.has(k))continue;
      const live=read().queue.find(x=>x.uuid===item.uuid);
      if(!live)continue;
      try{
        const stamp=await upload(live);
        const latest=read();
        latest.queue=latest.queue.filter(x=>x.uuid!==item.uuid);
        if(stamp){
          for(const r of latest.log.records||[])if(id(r)===k)r.stamp=stamp;
          for(const x of latest.queue)if(x.type==='record'&&id(x.data)===k)x.data.stamp=stamp;
        }
        store(latest);
      }catch(e){
        if(e instanceof TypeError||!current())throw e;
        blocked.add(k);errors.add(e.message);
      }
    }
    const count=read().queue.length;
    show(count?'本機已保存，'+count+' 筆待同步。'+[...errors].join('。'):'週課表與訓練紀錄已同步。當天臨時換動作與縮時只保存在此裝置。');
  }
  function sync(){
    if(!owner||!current())return Promise.resolve();
    if(running){again=true;return running}
    retry.disabled=true;
    running=(async()=>{
      do{
        again=false;
        try{await round()}
        catch(e){show('課表尚未同步，本機資料保留。'+(e instanceof TypeError?'請檢查網路連線。':e.message))}
      }while(again&&current());
    })().finally(()=>{running=null;retry.disabled=false});
    return running;
  }
  retry.onclick=async()=>{
    await sync();
    if(savedWorkout&&!$('#weeklyTraining').hidden && confirm('重新顯示最新課表？尚未送出的表單內容將清空。'))showWorkoutPanel(savedWorkout);
  };
  importBtn.onclick=()=>{
    const plan=parse(oldPlan);
    if(!owner||!plan?.days?.length||read().plan||!current())return;
    if(!confirm('將這台裝置 '+plan.weekStart+' 的訪客課表複製到目前帳號？只匯入這一週，不含舊紀錄。請確認是你自己的課表。'))return;
    try{
      savePlan({...plan,history:{},previous:null});
      savedWorkout=read().plan;refreshWorkoutButtons();importBtn.hidden=true;
    }catch{show('匯入失敗，原始課表已保留。')}
  };
  retry.hidden=!owner;importBtn.hidden=true;
  show(owner?'準備讀取個人課表…':'訪客模式，課表及紀錄只存在此瀏覽器。');
  addEventListener('online',()=>sync());
  addEventListener('storage',event=>{if(event.key===ACTIVE_KEY&&!current())location.reload()});
  return {read,savePlan,saveLog,sync};
})();
