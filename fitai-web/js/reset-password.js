'use strict';
(async()=>{
  const endpoint='https://cgswbvtkayfboskqorxs.supabase.co/auth/v1/user';
  const apikey='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNnc3didnRrYXlmYm9za3FvcnhzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE5NjcwOTQsImV4cCI6MjEwNzU0MzA5NH0.0cB6uYxp-mw6_CE_RxjD-tdEtqayxbRMkp1HLXIvz5w';
  const el=s=>document.querySelector(s), form=el('form'),first=el('#first'),second=el('#second');
  const tell=s=>{el('#msg').textContent=s};
  const link=new URLSearchParams(location.hash.slice(1));
  history.replaceState(null,'',location.pathname);
  let token=link.get('access_token');
  const recovery=link.get('type')==='recovery';
  for(const k of [...link.keys()])link.delete(k);
  const invalid=()=>{token=null;form.reset();form.hidden=true;tell('此連結無效、已使用或已過期。請回登入頁重新申請重設信。')};
  if(!recovery||!token)return invalid();
  const request=(method,body)=>fetch(endpoint,{method,headers:{apikey,Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined,credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)});
  try{
    const res=await request('GET');
    if(!res.ok)return invalid();
    const user=await res.json();
    if(!user.email)return invalid();
    tell('請確認這是你的帳號：'+user.email);
  }catch{return tell('暫時無法連線。請檢查網路後重新申請重設信。')}
  el('#visible').onchange=e=>{first.type=second.type=e.target.checked?'text':'password'};
  form.onsubmit=async e=>{
    e.preventDefault();
    const btn=el('button');
    if(btn.disabled||!token)return;
    if(first.value.length<8||first.value!==second.value)return tell('請輸入兩次相同的新密碼，至少 8 個字元。');
    btn.disabled=true;
    try{
      const res=await request('PUT',{password:first.value});
      if(res.ok){
        token=null;form.reset();form.hidden=true;
        tell('密碼已更新。請回到登入頁，使用新密碼登入。');return;
      }
      if([401,403].includes(res.status))return invalid();
      const data=await res.json().catch(()=>({}));
      const code=data.error_code||data.code;
      tell(({same_password:'請使用與舊密碼不同的新密碼。',weak_password:'請使用更長且符合密碼規則的密碼。'})[code]||'無法更新密碼，請重新申請重設信。');
    }catch{tell('連線中斷，尚無法確認是否更新成功。請先用新密碼登入確認。')}
    finally{btn.disabled=false}
  };
  form.hidden=false;
})();
