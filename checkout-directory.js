/* Accessible read-only branch picker. Never sends buyer details to Nova Poshta. */
window.MaGelleDirectory = function(form, apiBase) {
  const box=document.getElementById('np-directory');
  const manual=document.getElementById('np-manual');
  const search=document.getElementById('np-city-search');
  const cities=document.getElementById('np-cities');
  const number=document.getElementById('np-branch-number');
  const branches=document.getElementById('np-branches');
  const cityMore=document.getElementById('np-more-cities');
  const branchMore=document.getElementById('np-more-branches');
  const status=document.getElementById('np-status');
  const cityRef=form.elements.delivery_city_ref, branchRef=form.elements.delivery_branch_ref;
  const deliveryMode=form.elements.delivery_mode, delivery=form.elements.delivery;
  const deliveryDetails=document.getElementById('delivery-details');
  let enabled=false,cityPage=1,branchPage=1,citySeq=0,branchSeq=0,cityTimer,branchTimer;
  const current=()=>enabled&&form.elements.delivery_method.value==='nova_poshta'&&!manual.checked;
  const clearSelect=(select, label)=>{
    select.replaceChildren(new Option(label,''));
    select.value='';
  };
  function clearBranches() {
    branchSeq++; branchPage=1; branchRef.value='';
    clearSelect(branches,'Оберіть відділення');
    branchMore.hidden=true; branches.disabled=true;
  }
  function apply() {
    const pickup=form.elements.delivery_method.value==='pickup';
    const active=current();
    box.hidden=!enabled||pickup; box.style.display=box.hidden?'none':'';
    for(const el of [search,cities,number,branches,cityMore,branchMore])el.disabled=!active;
    if(active)branches.disabled=!cities.value;
    manual.disabled=!enabled||pickup;
    cities.required=active; branches.required=active;
    cityRef.disabled=!active; branchRef.disabled=!active;
    deliveryMode.disabled=pickup; deliveryMode.value=active?'branch':'manual';
    deliveryDetails.hidden=pickup||active; deliveryDetails.style.display=deliveryDetails.hidden?'none':'';
    delivery.disabled=pickup||active; delivery.required=!pickup&&!active;
  }
  async function read(path, params) {
    const res=await fetch(apiBase+path+'?'+new URLSearchParams(params),{cache:'no-store'});
    if(!res.ok)throw Error('directory');
    const j=await res.json();
    if(!Array.isArray(j.items))throw Error('directory');
    return j;
  }
  async function loadCities(append=false) {
    if(!current())return;
    const query=search.value.trim(); const seq=++citySeq;
    if(!append){cityPage=1;cityRef.value='';clearSelect(cities,'Оберіть населений пункт');clearBranches();}
    if(query.length<2){status.textContent='Введіть щонайменше 2 літери.';cityMore.hidden=true;apply();return;}
    status.textContent='Шукаємо населений пункт…';
    try{
      const j=await read('/api/delivery/cities',{q:query,page:cityPage});
      if(seq!==citySeq||!current())return;
      for(const x of j.items)if(![...cities.options].some(o=>o.value===x.ref))
        cities.add(new Option([x.name,x.region].filter(Boolean).join(', '),x.ref));
      cityMore.hidden=!j.has_more;
      status.textContent=cities.options.length===1?'Нічого не знайдено. Уточніть назву або оберіть введення вручну.':'Оберіть потрібний населений пункт.';
    }catch(_){if(seq===citySeq)status.textContent='Довідник тимчасово недоступний. Ви можете вказати дані вручну.';}
    apply();
  }
  async function loadBranches(append=false) {
    if(!current()||!cities.value)return;
    if(!append)clearBranches();
    const seq=++branchSeq, c=cities.value;
    branches.disabled=false; status.textContent='Шукаємо відділення…';
    try{
      const j=await read('/api/delivery/branches',{city_ref:c,number:number.value.trim(),page:branchPage});
      if(seq!==branchSeq||!current()||cities.value!==c)return;
      for(const x of j.items)if(![...branches.options].some(o=>o.value===x.ref))
        branches.add(new Option(x.label,x.ref));
      branchMore.hidden=!j.has_more;
      status.textContent=branches.options.length===1?'Відділення не знайдено на цій сторінці. Уточніть номер, перегляньте наступні або введіть дані вручну.':'Оберіть відділення. Можливість доставки габаритної композиції підтвердимо окремо.';
    }catch(_){if(seq===branchSeq)status.textContent='Довідник тимчасово недоступний. Ви можете вказати дані вручну.';}
    apply();
  }
  manual.addEventListener('change',()=>{citySeq++;branchSeq++;apply();if(current()&&search.value.trim().length>=2)loadCities();});
  search.addEventListener('input',()=>{citySeq++;cityRef.value='';clearSelect(cities,'Оберіть населений пункт');cityMore.hidden=true;clearBranches();clearTimeout(cityTimer);cityTimer=setTimeout(()=>loadCities(),300);});
  cities.addEventListener('change',()=>{cityRef.value=cities.value;number.value='';clearBranches();apply();if(cities.value)loadBranches();});
  number.addEventListener('input',()=>{clearBranches();clearTimeout(branchTimer);branchTimer=setTimeout(()=>loadBranches(),300);});
  branches.addEventListener('change',()=>{branchRef.value=branches.value;});
  cityMore.addEventListener('click',()=>{cityPage++;loadCities(true);});
  branchMore.addEventListener('click',()=>{branchPage++;loadBranches(true);});
  return {setEnabled(value){enabled=Boolean(value);apply();},update(){citySeq++;branchSeq++;apply();}};
};
