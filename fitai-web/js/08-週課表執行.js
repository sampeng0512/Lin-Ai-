/* 週課表的執行、紀錄與回顧。由課表同步模組分帳號保存。 */
const fitaiWeeklyTraining = (() => {
  const dayNames = '一二三四五六日';


  function readLog(){
    try{return trainingSync.read().log || {}}
    catch{return {}}
  }

  function writeLog(log,record){
    try{trainingSync.saveLog(log,record); return true}
    catch{return false}
  }

  function dayKey(plan, day){
    return plan.weekStart + ':' + day.weekday;
  }

  function element(tag, text, className){
    const node = document.createElement(tag);
    if(text)node.textContent = text;
    if(className)node.className = className;
    return node;
  }

  function button(text, action){
    const node = element('button', text, 'btn ghost');
    node.type = 'button';
    node.onclick = action;
    return node;
  }

  function field(parent, title, input){
    const label = element('label', title, 'stack');
    label.append(input);
    parent.append(label);
    return input;
  }

  function effectiveDay(plan, day, log){
    const change = log.changes?.[dayKey(plan, day)+':'+(day.changeVersion??plan.version)] || {};
    const minutes = change.minutes ?? day.minutes;
    const exercises = day.exercises.map(exercise => change.swaps?.[exercise.id] || exercise);
    return {...day, minutes, exercises: exercises.slice(0, Math.max(0, Math.floor((minutes - 8) / 6)))};
  }

  function isTrainingToday(plan, day){
    return workoutDate(plan.weekStart,day.weekday)===localDateKey(new Date());
  }

  function latestRecord(log, exercise, equipment){
    return (log.records || []).find(record =>
      record.id === exercise.id && record.equipment === equipment && record.feel !== 'pain'
    );
  }

  function instruction(exercise){
    return [
      `從較輕的重量開始，試做 ${exercise.min} ${exercise.countUnit}。`,
      '如果動作穩、做完覺得還能再做約 2～3 下，可把它當起始重量。明顯太輕時先休息，再試最小一級。做不到下限或動作不穩時降低重量。',
      '不確定還能做幾下時，先用「太輕／剛好／太重」記錄。若動作引起疼痛，先停止這個動作。'
    ].join(' ');
  }

  function addFeelOptions(feel){
    for(const [value, title] of [['ok','剛好、動作穩定'],['light','太輕、動作穩定'],['heavy','太重或動作不穩'],['pain','有疼痛或不適']]){
      const option = element('option', title);
      option.value = value;
      feel.append(option);
    }
  }

  // 只更新原本那筆紀錄。日期、動作、器材、試重標記和同步時間戳由原紀錄保留。
  function recordEditor(plan,day,original,move,onSave,onCancel){
    const form=element('form','','stack');
    form.dataset.recordEditor='true';
    form.style.cssText='padding:14px;border-radius:14px;background:var(--card);border:1px solid var(--teal);min-width:0';
    const weight=original.weight==null?null:field(form,'重量（'+(move?.weightUnit||'公斤')+'）',element('input'));
    if(weight)Object.assign(weight,{type:'number',inputMode:'decimal',min:'0',max:'99999.999',step:'0.001',required:true,value:String(original.weight)});
    const counts=field(form,'各組'+(original.countUnit||move?.countUnit||'下')+'（每組用逗號分隔）',element('input'));
    Object.assign(counts,{value:original.counts.join('、'),required:true,maxLength:64});
    const feel=field(form,'訓練感受',element('select'));
    addFeelOptions(feel);
    feel.value=original.feel||'ok';
    const status=element('div','','small');
    status.setAttribute('role','alert');
    const actions=element('div','','row');
    const save=element('button','儲存修改','btn teal');
    save.type='submit';
    actions.append(save,button('取消',onCancel));
    form.append(status,actions);
    form.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();onCancel()}};
    form.onsubmit=e=>{
      e.preventDefault();
      if(!isTrainingToday(plan,day)){
        status.textContent='已跨日，這筆紀錄只能查看。';return;
      }
      const values=counts.value.trim().split(/[、，,\s]+/);
      if(!values.every(x=>/^\d+$/.test(x)&&Number(x)>0&&Number(x)<=2147483647)){
        status.textContent='每組請填正整數，例如 12、10、8。';return;
      }
      if(!form.reportValidity())return;
      const log=readLog();
      const index=(log.records||[]).findIndex(r=>r.day===original.day&&r.id===original.id&&r.equipment===original.equipment);
      const current=log.records?.[index];
      if(!current||current.weight!==original.weight||current.feel!==original.feel||String(current.counts)!==String(original.counts)){
        status.textContent='紀錄已變動，請取消並重新開啟紀錄。';return;
      }
      const updated={...current,weight:weight?Number(weight.value):null,counts:values.map(Number),feel:feel.value};
      log.records[index]=updated;
      if(!writeLog(log,updated)){status.textContent='未能保存修改，請稍後再試。';return}
      onSave(updated);
    };
    return form;
  }

  function exerciseCard(plan, day, exercise, refreshSummary){
    const card = element('details', '', 'card stack');
    const count = exercise.min === exercise.max ? exercise.min : `${exercise.min}～${exercise.max}`;
    card.append(element('summary',
      `${exercise.name}｜${exercise.sets} 組 × ${count} ${exercise.countUnit}｜休息 ${exercise.rest} 秒`));
    card.append(element('p', `器材：${exercise.equipment}。${exercise.cues.join('')}`, 'small'));
    card.append(element('p', exercise.source, 'small mute'));

    const form = element('form', '', 'stack');
    const equipment = field(form, '實際器材（換一台時請用不同名稱）', element('input'));
    equipment.required = true;
    equipment.maxLength = 64;
    const todayRecords=()=>(readLog().records||[]).filter(item=>item.day===dayKey(plan,day) && item.id===exercise.id);
    equipment.value = todayRecords()[0]?.equipment || exercise.equipment;
    const previous = element('p', '', 'small');
    const refreshRecord = () => {
      const record = latestRecord(readLog(), exercise, equipment.value.trim());
      const advice = exercise.weighted && plan.guidance?.[exercise.id] && record?.equipment === plan.guidance[exercise.id].equipment
        ? `　${plan.guidance[exercise.id].message}` : '';
      previous.textContent = record
        ? `上次紀錄：${exercise.weighted ? record.weight + ' ' + exercise.weightUnit + '｜' : ''}${record.counts.join('、')} ${exercise.countUnit}${advice}`
        : exercise.weighted ? '起始重量待確認' : '徒手練習';
    };

    refreshRecord();
    form.append(previous);
    if(exercise.weighted)form.append(element('p', instruction(exercise), 'small'));

    let weight = null;
    if(exercise.weighted){
      weight = field(form, `實際重量（${exercise.weightUnit}）`, element('input'));
      Object.assign(weight, {type:'number', min:'0', step:'any', required:true});
    }
    const counts = field(form, `各組實際${exercise.countUnit}（例如 10、8）`, element('input'));
    counts.required = true;
    counts.maxLength = 64;
    const feel = field(form, '這次的感覺', element('select'));
    addFeelOptions(feel);
    function restoreInputs(){
      const saved=todayRecords().find(item=>item.equipment===equipment.value.trim());
      if(weight)weight.value=saved?.weight??'';
      counts.value=saved?saved.counts.join('、'):'';
      feel.value=saved?.feel||'ok';
      refreshRecord();
    }
    restoreInputs();
    equipment.oninput=restoreInputs;
    card.refreshSavedRecord=r=>{
      if(exercise.id===r.id && equipment.value.trim()===r.equipment)restoreInputs();
    };
    if(!isTrainingToday(plan,day)){
      if(exercise.weighted)card.append(element('p', instruction(exercise), 'small'));
      return card;
    }
    const submit = element('button', '保存訓練紀錄', 'btn teal');
    submit.type = 'submit';
    const status = element('p', '', 'small');
    status.setAttribute('role', 'status');
    form.append(submit, status);
    form.onsubmit = event => {
      event.preventDefault();
      if(!isTrainingToday(plan,day)){
        status.textContent='僅能在訓練當天保存。';
        return;
      }
      const values = counts.value.trim().split(/[、，,\s]+/).map(Number);
      const equipmentName = equipment.value.trim();
      if(!equipmentName || !counts.value.trim() || !values.every(value=>Number.isInteger(value)&&value>0)){
        status.textContent = '請填器材名稱和各組的實際數字。';
        return;
      }
      const log = readLog();
      const key = dayKey(plan, day);
      const prior=(log.records||[]).find(r=>r.day===key&&r.id===exercise.id&&r.equipment===equipmentName);
      const record = {
        stamp:prior?.stamp,trial:prior?.trial??(exercise.weighted && !latestRecord(log,exercise,equipmentName)),
        day:key, id:exercise.id, name:exercise.name, countUnit:exercise.countUnit, equipment:equipmentName, counts:values,
        weight:weight ? Number(weight.value) : null, feel:feel.value
      };
      log.records = [record, ...(log.records||[]).filter(item=>
        item.day!==key || item.id!==exercise.id || item.equipment!==equipmentName
      )].slice(0, 500);
      if(!writeLog(log,record)){
        status.textContent = '目前無法保存紀錄。';
        return;
      }
      status.textContent = record.feel === 'pain'
        ? '已記錄不適。請先停止該動作，週回顧會保留此提醒。'
        : '已保存至本機。請查看課表同步狀態。';

      refreshSummary();
      refreshRecord();
    };
    card.append(form);
    return card;
  }

  function progressionHint(records, exercise){
    const latest = records[0];
    if(!latest || records.some(record=>record.feel==='pain'))return null;
    if(latest.feel==='heavy'){
      return {equipment:latest.equipment, message:'上次偏重或動作不穩，這次先用較輕重量重試。'};
    }
    const reached = records.filter(record=>
      record.equipment===latest.equipment && record.weight===latest.weight
      && ['ok','light'].includes(record.feel) && record.counts.length>=exercise.sets
      && record.counts.slice(0,exercise.sets).every(count=>count>=exercise.max)
    );
    if(!reached.includes(latest) || new Set(reached.map(record=>record.day)).size<2)return null;
    return {equipment:latest.equipment, message:'同重量達標兩次，下一次可考慮試器材最小加重級距。'};
  }

  function regionProgress(plan, region){
    const log = readLog();
    const firstDate = new Date(plan.weekStart+'T00:00:00');
    firstDate.setDate(firstDate.getDate()-14);
    const cutoff = localDateKey(firstDate);
    const sessions = plan.days.filter(day=>region.weekday==null || day.weekday===region.weekday)
      .map(day=>effectiveDay(plan,day,log));
    const targets = new Set(region.ids);
    const targetDay = sessions.find(day=>day.exercises.some(exercise=>exercise.weighted&&targets.has(exercise.id)));
    const moves = new Map(sessions.flatMap(day=>day.exercises)
      .filter(exercise=>exercise.weighted&&targets.has(exercise.id))
      .map(exercise=>[exercise.id,exercise]));
    const records = (log.records||[]).filter(record=>record.day.slice(0,10)>=cutoff);
    const guidance = {};
    const lines = [];
    for(const [id, exercise] of moves){
      const matching = records.filter(record=>record.id===id);
      const suggestion = progressionHint(matching,exercise);
      if(suggestion)guidance[id]=suggestion;
      const message = matching.some(record=>record.feel==='pain')
        ? '有不適紀錄，先停止這個動作。'
        : suggestion?.message || (matching.length
          ? `先沿用能穩定控制的重量。若有一組還沒到 ${exercise.max} ${exercise.countUnit}，下次可先嘗試讓那組多做 1 ${exercise.countUnit}，再記下結果。`
          : '還沒有同動作的紀錄。先用動作卡的試重步驟找到起始重量。');
      lines.push(`${exercise.name}：${message}`);
    }
    return {
      guidance, focusDay:targetDay?.weekday, ids:[...moves.keys()],
      message:lines.length?lines.join('\n'):`指定的訓練安排目前沒有排到對應的${region.label}負重動作。`
    };
  }

  function revisionGuide(plan, log, issue){
    const records = (log.records||[]).filter(record=>record.day.startsWith(plan.weekStart+':'));
    const guidance = {};
    const unique = new Map(plan.days.flatMap(day=>day.exercises).map(exercise=>[exercise.id, exercise]));
    for(const [id, exercise] of unique){
      if(!exercise.weighted)continue;
      const suggestion = progressionHint(records.filter(record=>record.id===id), exercise);
      if(suggestion)guidance[id] = suggestion;
    }
    const painIds = new Set(records.filter(record=>record.feel==='pain').map(record=>record.id));
    const days = plan.days.map(day=>{
      const swaps = issue==='equipment' ? log.changes?.[dayKey(plan, day)+':'+(day.changeVersion??plan.version)]?.swaps : null;
      const usable = day.exercises.map(exercise=>{
        const replacement = swaps?.[exercise.id];
        return replacement ? {...replacement, alternatives:[exercise, ...(exercise.alternatives||[]).filter(option=>option.id!==replacement.id)]} : exercise;
      }).filter(exercise=>!painIds.has(exercise.id));
      const exercises = issue==='time' && usable.length>1 ? usable.slice(0,-1) : usable;
      return {...day, exercises};
    });
    const avoided = [...unique.values()].filter(exercise=>painIds.has(exercise.id)).map(exercise=>exercise.name);
    return {days, guidance, avoided, records};
  }

  function reviewPanel(plan, onSave){
    const review = element('details', '', 'card stack');
    review.append(element('summary', '一週回顧與下週調整'));
    const completion = field(review, '這週完成幾天？', element('input'));
    Object.assign(completion, {type:'number', min:'0', max:String(plan.days.length), step:'1'});
    const issue = field(review, '主要卡點', element('select'));
    for(const [value, label] of [['none','沒有特別問題'],['time','時間不夠'],['weight','重量或動作難度'],['equipment','器材問題'],['pain','有疼痛或不適']]){
      const option = element('option', label);
      option.value = value;
      issue.append(option);
    }
    const notes = field(review, '想記下的問題或心得', element('textarea'));
    notes.maxLength = 500;
    const preview = element('div', '', 'stack');
    review.append(button('查看下週調整', ()=>{
      preview.replaceChildren();
      if(completion.value==='' || !completion.checkValidity()){
        preview.append(element('p', '請先填完成天數。'));
        return;
      }
      const log = readLog();
      const {days, guidance, avoided, records} = revisionGuide(plan, log, issue.value);
      const summary = [
        `完成 ${completion.value}／${plan.days.length} 天，已記錄 ${records.length} 筆動作。`,
        issue.value==='time' ? '各天優先動作保留，縮減排在最後的動作。'
          : issue.value==='equipment' ? '沿用這週已選並保存的器材替代。如果還沒選過，先回當天的課表挑選替代。'
          : '保留原本的訓練日和主要動作，依訓練紀錄提供重量提示。',
        ...Object.entries(guidance).map(([id, guide])=>
          `${plan.days.flatMap(day=>day.exercises).find(exercise=>exercise.id===id).name}：${guide.message}`),
        ...(avoided.length ? [`先移除回報不適的動作：${avoided.join('、')}。`] : [])
      ];
      for(const line of summary)preview.append(element('p', line, 'small'));
      if(issue.value==='pain' && !avoided.length){
        preview.append(element('p', '請先在對應動作選「有疼痛或不適」並保存紀錄，再預覽下週。'));
        return;
      }
      const nextPlan = {
        ...plan, weekStart:nextMonday(),
        version:plan.version+1, days, guidance,
        review:{completed:Number(completion.value), issue:issue.value, notes:notes.value.trim()}
      };
      preview.append(button('確認保存下週課表', ()=>{
        if(!onSave(nextPlan))preview.append(element('p', '目前無法保存下週課表。'));
      }));
    }), preview);
    return review;
  }

  function render(host, plan, onSave, onRenew){
    host.replaceChildren();
    host.hidden = false;
    host.append(element('h3', `週課表｜${workoutRange(plan)}`));
    if(!Array.isArray(plan.days) || !plan.days.length){
      host.append(
        element('p', '這份舊課表只存了文字。按下方按鈕後輸入「開啟試重與紀錄」，就能用原來的課表記錄重量。'),
        button('更新這份課表以記錄重量', onRenew)
      );
      return;
    }
    if(!weekEnded(plan)){
      host.append(element('p', '僅訓練當天可填寫或修改；其他日期可查看已保存紀錄。先展開訓練日，再點動作。第一次照試重提示找重量，做完填寫實際重量與各組次數，最後按「保存訓練紀錄」。', 'small'));
    }
    if(plan.review?.notes)host.append(element('p', `上週回顧：${plan.review.notes}`, 'small'));
    for(const day of plan.days){
      const log = readLog();
      const effective = effectiveDay(plan, day, log);
      const card = element('details', '', 'card stack');
      card.dataset.trainingDay=String(day.weekday);
      card.append(element('summary', `${workoutDate(plan.weekStart,day.weekday).slice(5).replace('-','/')}（週${dayNames[day.weekday]}）｜${day.label}｜${effective.minutes} 分鐘`));
      const editable=isTrainingToday(plan,day);
      card.open=editable;
      card.append(element('p', '先留時間熱身、試重和換器材。', 'small mute'));
      const controls = element('div', '', 'row');
      controls.append(button('今天時間不夠', ()=>{
        const value = window.prompt(`週${dayNames[day.weekday]} 今天剩幾分鐘？（14～${day.minutes}）`, String(effective.minutes));
        if(value===null)return;
        const minutes = Number(value);
        if(!Number.isInteger(minutes)||minutes<14||minutes>day.minutes){
          window.alert(`請輸入 14～${day.minutes} 的整數分鐘。`);
          return;
        }
        updateDay(day, change=>({...change, minutes}));
      }));
      controls.append(button('恢復當天原課表', ()=>updateDay(day, ()=>({}))));
      if(editable)card.append(controls);
      const summary=element('div','','stack');
      function refreshSummary(){
        summary.closeEditor=null;
        summary.replaceChildren();
        const actual=(readLog().records||[]).filter(record=>record.day===dayKey(plan,day));
        if(actual.length){
          summary.append(element('p','當天已保存紀錄','small'));
          const exercises=day.exercises.flatMap(item=>[item,...(item.alternatives||[])]);
          for(const record of actual){
            const move=exercises.find(item=>item.id===record.id);
            const load=record.weight==null?'':record.weight+' '+(move?.weightUnit||'kg')+'｜';
            const feeling={light:'太輕',ok:'剛好',heavy:'太重',pain:'有不適'}[record.feel]||'';
            const row=element('div','','row');
            row.style.cssText='flex-wrap:wrap;gap:8px;align-items:center';
            const title=move?.name||record.name||record.id;
            const label=element('p',title+'（'+record.equipment+'）｜'+load+record.counts.join('、')+' '+(record.countUnit||move?.countUnit||'下')+'｜'+feeling,'small');
            label.style.cssText='flex:1 1 190px;overflow-wrap:anywhere;margin:0';
            row.append(label);
            summary.append(row);
            if(isTrainingToday(plan,day)){
              const edit=button('修改',()=>{
                if(!isTrainingToday(plan,day)){refreshSummary();return}
                summary.closeEditor?.();
                edit.hidden=true;
                const close=()=>{form.remove();edit.hidden=false;summary.closeEditor=null;edit.focus()};
                const form=recordEditor(plan,day,record,move,updated=>{
                  for(const detail of card.querySelectorAll('details'))detail.refreshSavedRecord?.(updated);
                  refreshSummary();
                  const message=element('p',title+' 已儲存至本機。'+(updated.feel==='pain'?'已記錄不適，請先停止這個動作。':''),'small');
                  message.setAttribute('role','status');
                  const syncNote=element('p',$('#trainingStatus').textContent,'small mute');
                  syncNote.dataset.logSync='true';
                  syncNote.setAttribute('role','status');
                  summary.prepend(message,syncNote);
                },close);
                summary.closeEditor=close;
                row.after(form);
                form.querySelector('input').focus();
              });
              edit.dataset.recordEdit='true';
              edit.setAttribute('aria-label','修改'+title+'（'+record.equipment+'）');
              row.append(edit);
            }
          }
        }else if(!editable)summary.append(element('p','這天尚無訓練紀錄。','small mute'));
      }
      refreshSummary();
      card.append(summary);
      for(const exercise of effective.exercises)card.append(exerciseCard(plan, day, exercise, refreshSummary));
      if(!effective.exercises.length)card.append(element('p', '這一天目前沒有已排定的動作。'));
      for(const original of editable?day.exercises.slice(0,effective.exercises.length):[]){
        const options = (original.alternatives||[]).filter(option=>!effective.exercises.some(item=>item.id===option.id));
        if(!options.length)continue;
        const choice = element('select');
        const placeholder = element('option', '選擇替代動作');
        placeholder.value = '';
        choice.append(placeholder);
        for(const option of options){
          const entry = element('option', `${option.name}（${option.equipment}）`);
          entry.value = option.id;
          choice.append(entry);
        }
        const swapTitle = `今天器材不能用：${original.name}`;
        field(card, swapTitle, choice);
        card.append(button('只替換這一天', ()=>{
          const replacement = options.find(option=>option.id===choice.value);
          if(replacement)updateDay(day, change=>({...change, swaps:{...change.swaps, [original.id]:replacement}}));
        }));
      }
      host.append(card);
    }
    if(onSave && localDateKey(new Date())>=plan.weekStart)host.append(reviewPanel(plan, onSave));

    function updateDay(day, update){
      if(!isTrainingToday(plan,day)){window.alert('僅能在訓練當天修改。');return}
      const latest = readLog();
      const key = dayKey(plan, day)+':'+(day.changeVersion??plan.version);
      latest.changes = {...latest.changes, [key]:update(latest.changes?.[key]||{})};
      if(!writeLog(latest)){
        window.alert('目前無法保存當天調整。');
        return;
      }
      showWorkoutPanel(plan);
      host.querySelectorAll('details.card')[plan.days.indexOf(day)]?.setAttribute('open','');
    }
  }

  function reviewHint(plan){
    const records=(readLog().records||[]).filter(record=>record.day.startsWith(plan.weekStart+':'));
    if(!records.length)return '這週還沒有訓練紀錄。想評估重量，可以先記一個動作的實際重量、次數與難度。';
    const pain=records.filter(record=>record.feel==='pain').length;
    const heavy=records.filter(record=>record.feel==='heavy').length;
    return `這週已有 ${records.length} 筆紀錄。${pain?'有回報不適的動作先停止。':''}${heavy?'偏重或動作不穩的項目，下次先降低重量試做。':'先照原計畫記錄各組完成情況。'}`;
  }

  function coachSummary(plan){
    const log=readLog();
    const days=(plan?.days||[]).map(day=>{
      const current=effectiveDay(plan,day,log);
      return {weekday:day.weekday, minutes:current.minutes, exercises:current.exercises.map(e=>({
        id:e.id, name:e.name, equipment:e.equipment, sets:e.sets, min:e.min, max:e.max,
        alternatives:(e.alternatives||[]).slice(0,3).map(a=>({name:a.name,equipment:a.equipment,cues:a.cues}))
      }))};
    });
    const ids=new Set(days.flatMap(d=>d.exercises.map(e=>e.id)));
    const records=(log.records||[]).filter(r=>ids.has(r.id)).slice(0,24);
    return {days, records, weekStart:plan?.weekStart, profile:plan?.profile, today:localDateKey(new Date())};
  }
  return {render, reviewHint, regionProgress, coachSummary, effectiveForCoach:(plan,day)=>effectiveDay(plan,day,readLog())};
})();
