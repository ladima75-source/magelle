'use strict';
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const states={draft:'Чернетка',active:'Активний',hidden:'Приховано',archived:'Архів',deleted:'Видалено'};
const statuses={hidden:'Недоступний',stock:'В наявності',preorder:'Під замовлення'};
const money=v=>v==null?'Без ціни':new Intl.NumberFormat('uk-UA').format(v)+' грн';
let data={designs:[],products:[],colors:[]},session=null,tab='catalog',editing=null,dirty=false,confirmation=null,dragId=null,orders=[];
let pointerDrag=null;
document.addEventListener('pointermove',e=>{if(!pointerDrag)return;if(Math.hypot(e.clientX-pointerDrag.x,e.clientY-pointerDrag.y)<6&&!dragId)return;dragId=pointerDrag.id;const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('.design-card');$$('.design-card').forEach(c=>c.classList.toggle('drop-target',c===target));pointerDrag.button.closest('.design-card')?.classList.add('dragging');});
document.addEventListener('pointerup',e=>{if(!pointerDrag)return;const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('.design-card'),id=dragId;pointerDrag.button.draggable=true;pointerDrag=null;dragId=null;$$('.design-card').forEach(c=>c.classList.remove('dragging','drop-target'));if(!id||!target)return;const ids=data.designs.map(d=>d.id),from=ids.indexOf(id),to=ids.indexOf(target.dataset.designId);if(from<0||to<0||from===to)return;ids.splice(to,0,ids.splice(from,1)[0]);reorder(ids);});
document.addEventListener('pointercancel',()=>{pointerDrag=null;dragId=null;$$('.design-card').forEach(c=>c.classList.remove('dragging','drop-target'));});
const messages={invalid_phone:'Вкажіть український номер: +380XXXXXXXXX або 0XXXXXXXXX.',conflict_reload:'Дані вже змінились. Оновіть список і повторіть правку.',csrf_required:'Сесію потрібно оновити. Перезавантажте сторінку.',forbidden:'Ця дія недоступна для вашої ролі.',duplicate_sku_or_variant:'Такий SKU або варіант уже існує.',sku_reserved:'Цей SKU збережений в історії. Виберіть новий код.',archive_required_has_history_or_variants:'Є замовлення або варіанти. Скористайтесь архівуванням.',publish_price_required:'Для продажу вкажіть ціну більше нуля.',old_price_below_price:'Стара ціна не може бути нижчою за поточну.',media_https_required:'Для медіа використовуйте HTTPS-посилання.',invalid_credentials:'Невірний користувач або пароль.',try_later:'Забагато спроб. Спробуйте через 5 хвилин.',unavailable_product:'Товар недоступний.',design_identity_has_variants:'Серію та формат дизайну з варіантами змінювати не можна. Створіть окремий дизайн.'};
const errorText=e=>e.message==='Failed to fetch'?'Сервер тимчасово недоступний. Оновіть сторінку та повторіть дію.':messages[e.message]||('Не вдалося зберегти: '+e.message);
function notice(message,error=false){$('#notice').textContent=message;$('#notice').className=error?'error':'';}
async function api(path,opt={}){
 const r=await fetch(path,{credentials:'include',...opt,headers:{'Content-Type':'application/json',...(session?{'X-CSRF-Token':session.csrf}:{}),...opt.headers}});
 const j=await r.json();if(!r.ok){if(r.status===401){$('#app').hidden=true;$('#login').hidden=false;}throw Error(j.error||'server_error');}return j;
}
async function refresh(){data=await api('/api/admin/catalog');render();}
async function boot(){try{session=await api('/api/admin/session');await refresh();$('#login').hidden=true;$('#app').hidden=false;$('#user-role').textContent=session.user+' · '+({owner:'Власник',editor:'Редактор',viewer:'Перегляд'}[session.role]);$('#audit-nav').hidden=session.role!=='owner';$('#add-design').disabled=$('#add-product').disabled=$('#add-color').disabled=session.role==='viewer';}catch(e){$('#login').hidden=false;$('#app').hidden=true;if(e.message!=='unauthorized')$('#login-error').textContent=errorText(e);}}
$('#login-form').onsubmit=async e=>{e.preventDefault();try{await api('/api/admin/login',{method:'POST',body:JSON.stringify({username:$('#username').value,password:$('#password').value})});$('#password').value='';await boot();}catch(x){$('#login-error').textContent=errorText(x);}};
$('#logout').onclick=async()=>{try{await api('/api/admin/logout',{method:'POST'});session=null;$('#app').hidden=true;$('#login').hidden=false;}catch(e){notice(errorText(e),true);}};
$$('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;$$('.tab').forEach(t=>t.hidden=t.id!==tab+'-tab');$$('[data-tab]').forEach(n=>n.classList.toggle('active',n===b));$('#page-title').textContent=b.textContent;render();if(tab==='orders')loadOrders();if(tab==='audit')loadAudit();});
$('#search').oninput=$('#filter').onchange=()=>render();$('#refresh').onclick=()=>refresh().catch(e=>notice(errorText(e),true));
function matches(p){const q=$('#search').value.trim().toLowerCase(),s=$('#filter').value;return (!s||p.lifecycle===s)&&(!q||[p.title_ua,p.sku,p.series,p.color].join(' ').toLowerCase().includes(q));}
function badge(p){return `<span class="badge ${esc(p.lifecycle)}">${esc(states[p.lifecycle])}</span>`;}
function photo(src,label){if(!src)return '<div class="photo"><span>Фото готуємо</span></div>';return `<button class="photo" data-photo="${esc(src)}" data-caption="${esc(label)}" aria-label="Збільшити фото: ${esc(label)}"><img src="${esc(src)}" alt="${esc(label)}" loading="lazy"><img class="hover-photo" src="${esc(src)}" alt=""></button>`;}
function actionButtons(kind,p){const id=kind==='products'?p.product_id:p.id;const can=session?.role!=='viewer';if(!can)return '';return `<button data-edit="${kind}" data-id="${esc(id)}">Редагувати</button>${p.lifecycle==='active'?`<button class="secondary" data-state="hidden" data-kind="${kind}" data-id="${esc(id)}">Сховати</button>`:`<button class="secondary" data-state="active" data-kind="${kind}" data-id="${esc(id)}">Відновити</button>`}${p.lifecycle!=='archived'&&p.lifecycle!=='deleted'?`<button class="secondary" data-state="archived" data-kind="${kind}" data-id="${esc(id)}">Архів</button>`:''}${session?.role==='owner'&&p.lifecycle!=='deleted'?`<button class="secondary" data-delete="${kind}" data-id="${esc(id)}">Видалити</button>`:''}`;}
function productRow(p){return `<article class="product-row" data-product="${esc(p.product_id)}">${photo((p.display_photo_urls||p.photo_urls)?.[0],p.title_ua)}<div class="product-body"><strong>${esc(p.title_ua)}</strong><div class="variant-facts"><span><small>SKU</small><b>${esc(p.sku)}</b></span><span><small>Колір</small><b>${esc(p.color||'—')}</b></span><span><small>Ціна</small><b>${money(p.price_uah)}</b></span><span><small>Наявність</small><b>${esc(statuses[p.status])}</b></span><span><small>Термін</small><b>${p.status==='stock'?'Готово до відправлення':p.lead_time_days?esc(p.lead_time_days)+' дн.':'—'}</b></span></div><div class="row-meta">${badge(p)}</div></div><div class="actions">${actionButtons('products',p)}</div></article>`;}
function designSummary(all){
 const prices=all.filter(p=>p.price_uah!=null).map(p=>p.price_uah),min=prices.length?Math.min(...prices):null,max=prices.length?Math.max(...prices):null;
 const stock=all.filter(p=>p.lifecycle==='active'&&p.status==='stock').length,preorder=all.filter(p=>p.lifecycle==='active'&&p.status==='preorder').length,sale=stock+preorder;
 const colors=[...new Set(all.map(p=>p.color_code).filter(Boolean))],price=min==null?'Без ціни':min===max?money(min):money(min)+'–'+money(max);
 return `<div class="design-summary"><span><small>Ціна</small><b>${price}</b></span><span><small>Доступно</small><b>${sale} з ${all.length} SKU</b></span><span><small>Наявність</small><b>${stock} в наявності · ${preorder} під замовлення</b></span><span><small>Кольори</small><b class="color-summary">${colors.map(code=>{const c=data.colors.find(x=>x.code===code);return `<i title="${esc(c?.title_ua||code)}" style="background:${esc(c?.hex||'#777')}"></i>`}).join('')||'—'}</b></span></div>`;
}
function render(){
 $('#stats').textContent=`${data.designs.length} дизайнів · ${data.products.filter(p=>p.design_id).length} варіантів · ${data.products.filter(p=>!p.design_id).length} початкових SKU`;
 const expanded=new Set($$('details[open]').map(x=>x.dataset.design));
 $('#designs').innerHTML=data.designs.filter(d=>matches(d)||data.products.some(p=>p.design_id===d.id&&matches(p)&&$('#search').value)).map(d=>{
  const all=data.products.filter(p=>p.design_id===d.id),variants=all.filter(matches),chosen=all.find(p=>p.color_code===d.default_color),defaultPhoto=(chosen?.display_photo_urls||chosen?.photo_urls)?.[0];
  const src=defaultPhoto||(d.display_source_photo_urls||d.source_photo_urls)?.[0];return `<article class="design-card" data-design-id="${esc(d.id)}"><div class="design-head"><button class="drag" draggable="${session?.role!=='viewer'&&!$('#search').value&&!$('#filter').value}" data-drag="${esc(d.id)}" aria-label="Перетягнути дизайн ${esc(d.title_ua)}">⋮⋮</button>${photo(src,d.series+' «'+d.title_ua+'»'+(defaultPhoto?'':' · фото дизайну'))}<div class="design-body"><strong>${esc(d.series)} «${esc(d.title_ua)}»</strong><div class="row-meta"><span>${esc(d.size_name)}</span>${badge(d)}</div>${designSummary(all)}</div><div class="actions">${session?.role!=='viewer'?`<button class="secondary" data-move="-1" data-id="${esc(d.id)}" aria-label="Перемістити ${esc(d.title_ua)} вище">↑</button><button class="secondary" data-move="1" data-id="${esc(d.id)}" aria-label="Перемістити ${esc(d.title_ua)} нижче">↓</button>`:''}${actionButtons('designs',d)}<button class="secondary" data-add-variant="${esc(d.id)}" ${session?.role==='viewer'?'disabled':''}>+ Варіант</button></div></div><details data-design="${esc(d.id)}" ${expanded.has(d.id)||$('#search').value||$('#filter').value?'open':''}><summary>Усі SKU, ціни та медіа (${all.length})</summary><div class="variant-list">${variants.map(productRow).join('')||'<p class="empty">Немає варіантів за цим фільтром.</p>'}</div></details></article>`;
 }).join('')||'<p class="empty">Немає дизайнів. Додайте перший дизайн.</p>';
 $('#legacy').innerHTML=data.products.filter(p=>!p.design_id&&matches(p)).map(productRow).join('');
 $('#colors').innerHTML=data.colors.map(c=>`<article class="color-row"><span class="color-dot" style="background:${esc(c.hex)}"></span><div><strong>${esc(c.title_ua)}</strong><div class="row-meta">${esc(c.code)} · ${esc(c.hex)}</div></div><button class="secondary" data-color="${esc(c.code)}" ${session?.role==='viewer'?'disabled':''}>Редагувати</button></article>`).join('');
 bind();
}
function entity(kind,id){return kind==='products'?data.products.find(p=>p.product_id===id):data.designs.find(d=>d.id===id);}
function bind(){
 $$('[data-photo]').forEach(b=>b.onclick=()=>{$('#preview-image').src=b.dataset.photo;$('#preview-image').alt=b.dataset.caption;$('#preview-caption').textContent=b.dataset.caption;$('#preview').showModal();});
 $$('[data-edit]').forEach(b=>b.onclick=()=>openEditor(b.dataset.edit,entity(b.dataset.edit,b.dataset.id)));
 $$('[data-color]').forEach(b=>b.onclick=()=>openEditor('colors',data.colors.find(c=>c.code===b.dataset.color)));
 $$('[data-add-variant]').forEach(b=>b.onclick=()=>openProduct(b.dataset.addVariant));
 $$('[data-state]').forEach(b=>b.onclick=()=>{const p=entity(b.dataset.kind,b.dataset.id);if(b.dataset.state==='active'&&b.dataset.kind==='products'){openEditor('products',{...p,lifecycle:'active',status:p.status==='hidden'?'stock':p.status});return;}if(b.dataset.state==='archived'){confirmAction('Архівувати',p,b.dataset.kind,()=>setState(b.dataset.kind,p,'archived'));}else setState(b.dataset.kind,p,b.dataset.state);});
 $$('[data-delete]').forEach(b=>b.onclick=()=>{const p=entity(b.dataset.delete,b.dataset.id);confirmAction('Безпечно видалити',p,b.dataset.delete,()=>api('/api/admin/'+b.dataset.delete+'/'+encodeURIComponent(b.dataset.id),{method:'DELETE',body:JSON.stringify({version:p.version,confirm:p.sku||p.title_ua})}));});
 $$('[data-move]').forEach(b=>b.onclick=()=>{const ids=data.designs.map(d=>d.id),i=ids.indexOf(b.dataset.id),j=i+Number(b.dataset.move);if(j<0||j>=ids.length)return;[ids[i],ids[j]]=[ids[j],ids[i]];reorder(ids);});
 $$('[data-drag]').forEach(b=>{b.onpointerdown=e=>{if(b.draggable!==true||e.button!==0)return;e.preventDefault();pointerDrag={id:b.dataset.drag,x:e.clientX,y:e.clientY,button:b};b.draggable=false;b.setPointerCapture(e.pointerId);};b.ondragstart=e=>{if(b.draggable!==true){e.preventDefault();return;}dragId=b.dataset.drag;e.dataTransfer.setData('text/plain',dragId);b.closest('.design-card').classList.add('dragging');};b.ondragend=()=>{$$('.design-card').forEach(x=>x.classList.remove('dragging','drop-target'));dragId=null;};});
 $$('.design-card').forEach(c=>{c.ondragover=e=>{if(dragId){e.preventDefault();c.classList.add('drop-target');}};c.ondragleave=()=>c.classList.remove('drop-target');c.ondrop=e=>{e.preventDefault();if(!dragId)return;const ids=data.designs.map(d=>d.id),from=ids.indexOf(dragId),to=ids.indexOf(c.dataset.designId);if(from<0||to<0||from===to)return;ids.splice(to,0,ids.splice(from,1)[0]);dragId=null;reorder(ids);};});
}
async function reorder(ids){try{await api('/api/admin/reorder',{method:'PUT',body:JSON.stringify({version:data.version,ids})});await refresh();notice('Порядок у вітрині збережено.');}catch(e){notice(errorText(e),true);await refresh();}}
async function setState(kind,p,state){try{await api('/api/admin/'+kind+'/'+encodeURIComponent(p.product_id||p.id),{method:'PUT',body:JSON.stringify({version:p.version,lifecycle:state})});await refresh();notice('Статус збережено.');}catch(e){notice(errorText(e),true);throw e;}}
function confirmAction(title,p,kind,run){confirmation={expected:p.sku||p.title_ua,run};$('#confirm-title').textContent=title;$('#confirm-description').textContent=title==='Безпечно видалити'?'Запис зберігається для відновлення. Товари з історією замовлень можна лише архівувати.':'Архівний запис залишається в адмінці та історії замовлень, але не доступний у вітрині.';$('#confirm-input').value='';$('#confirm-input').placeholder=confirmation.expected;$('#confirm-error').textContent='';$('#confirmation').showModal();}
$('#confirm-form').onsubmit=async e=>{e.preventDefault();if($('#confirm-input').value!==confirmation.expected){$('#confirm-error').textContent='Назва або SKU не збігається.';return;}$('#confirm-submit').disabled=true;try{await confirmation.run();$('#confirmation').close();await refresh();notice('Зміну збережено.');}catch(x){$('#confirm-error').textContent=errorText(x);}finally{$('#confirm-submit').disabled=false;}};
$('#confirm-cancel').onclick=()=>$('#confirmation').close();$('#close-preview').onclick=()=>$('#preview').close();
const lifecycleOptions=Object.entries(states).filter(([k])=>k!=='deleted');
const defs={products:[['sku','SKU','text',true],['design_id','Дизайн','design'],['series','Серія','text',true],['size_name','Назва формату','text',true],['size_code','Код формату','text',true],['color_code','Колір','color'],['color','Назва кольору (початкові SKU)','text'],['title_ua','Назва товару','text',true],['price_uah','Ціна, грн','number'],['old_price_uah','Стара ціна','number'],['lifecycle','Публікація','lifecycle'],['status','Доступність','status'],['lead_time_days','Строк, днів','number'],['sort_order','Порядок варіанта','number'],['dimensions','Габарити','text'],['composition','Склад','textarea'],['description_ua','Опис','textarea'],['photo_urls','Медіа цього SKU — HTTPS, по одному в рядку. Перше фото головне.','media']],designs:[['title_ua','Назва дизайну','text',true],['code','Код дизайну','text',true],['series','Серія','text',true],['family_code','Код серії (OF, AS, SF…)','text',true],['size_name','Назва формату','text',true],['size_code','Код формату (VYR, DEL…)','text',true],['collection','URL-код колекції','text',true],['pdp_url','Адреса сторінки (можна порожню)','text'],['lifecycle','Публікація','lifecycle'],['default_color','Колір за замовчуванням','color'],['source_color','Колір вихідного фотосету','color'],['sort_order','Порядок','number'],['dimensions','Габарити дизайну','text'],['composition','Склад дизайну','textarea'],['description_ua','Опис дизайну','textarea'],['source_photo_urls','Вихідна галерея дизайну — по одному HTTPS URL в рядку','media']],colors:[['code','Код кольору','text',true],['title_ua','Назва','text',true],['hex','Колір HEX (#RRGGBB)','text',true]]};
function field([key,label,type,required],p){let options=[];if(type==='lifecycle')options=lifecycleOptions;if(type==='status')options=Object.entries(statuses);if(type==='color')options=[['','—'],...data.colors.map(c=>[c.code,c.title_ua])];if(type==='design')options=[['','Початковий SKU'],...data.designs.filter(d=>d.lifecycle!=='deleted').map(d=>[d.id,d.series+' «'+d.title_ua+'» '+d.size_name])];const value=type==='media'?(p[key]||[]).join('\n'):(p[key]??'');const id='field-'+key;const control=options.length?`<select name="${key}" id="${id}">${options.map(([v,t])=>`<option value="${esc(v)}" ${v===value?'selected':''}>${esc(t)}</option>`).join('')}</select>`:['textarea','media'].includes(type)?`<textarea id="${id}" name="${key}" rows="${type==='media'?5:3}">${esc(value)}</textarea>`:`<input id="${id}" name="${key}" type="${type}" value="${esc(value)}" ${required?'required':''} ${type==='number'?'min="0" step="1"':''} ${editing.kind==='colors'&&p.version&&key==='code'?'readonly':''}>`;return `<label class="${['textarea','media'].includes(type)?'span2':''}" for="${id}">${esc(label)}${control}</label>`;}
function openEditor(kind,p={}){editing={kind,p:{...p}};dirty=false;$('#edit-heading').textContent=(p.version?'Редагувати':'Додати')+' '+({products:'SKU',designs:'дизайн',colors:'колір'}[kind]);$('#edit-identity').textContent=p.sku||p.id||'';$('#fields').innerHTML=defs[kind].map(d=>field(d,p)).join('');$('#form-error').textContent='';$('#media-preview').innerHTML='';$('#editor').showModal();$('#fields').oninput=()=>{dirty=true;renderMedia();};const designSelect=$('#field-design_id');if(designSelect)designSelect.onchange=()=>fillDesign();const colorSelect=$('#field-color_code');if(colorSelect)colorSelect.onchange=()=>suggestSku();renderMedia();}
function fillDesign(){const d=data.designs.find(d=>d.id===$('#field-design_id').value);if(!d)return;for(const k of ['series','size_name','size_code'])$('#field-'+k).value=d[k];suggestSku();}
function suggestSku(){if(editing.p.version)return;const d=data.designs.find(d=>d.id===$('#field-design_id')?.value),c=data.colors.find(c=>c.code===$('#field-color_code')?.value);if(d&&c){$('#field-sku').value='MG-'+d.family_code+'-'+d.code+'-'+d.size_code+'-'+c.code;$('#field-title_ua').value=d.series+' «'+d.title_ua+'» — '+d.size_name+', '+c.title_ua;$('#field-color').value=c.title_ua;}}
function openProduct(designId){const d=data.designs.find(d=>d.id===designId);openEditor('products',{design_id:designId||'',series:d?.series||'',size_code:d?.size_code||'VYR',size_name:d?.size_name||'Виразний',lifecycle:'draft',status:'hidden',sort_order:data.products.length,color_code:d?.default_color||'GRA',photo_urls:[]});if(d){fillDesign();}}
$('#add-design').onclick=()=>openEditor('designs',{lifecycle:'draft',sort_order:data.designs.length,source_photo_urls:[],size_code:'VYR',size_name:'Виразний'});$('#add-product').onclick=()=>openProduct();$('#add-color').onclick=()=>openEditor('colors',{hex:'#808080'});
function renderMedia(){const t=$('#field-photo_urls')||$('#field-source_photo_urls');if(!t)return;$('#media-preview').innerHTML=t.value.split('\n').filter(u=>/^https:\/\//.test(u)).map(u=>`<img src="${esc(u.trim())}" alt="Превью медіа">`).join('')+'<label>Додати фото (JPG, PNG, WebP; до 12 MB)<input type="file" id="upload-media" accept="image/jpeg,image/png,image/webp" multiple></label>';$('#upload-media').onchange=async e=>{try{for(const file of e.target.files){if(file.size>12*1024*1024)throw Error('media_max_12mb');const result=await api('/api/admin/media',{method:'POST',headers:{'Content-Type':file.type},body:file});t.value+=(t.value?'\n':'')+result.url;dirty=true;}renderMedia();}catch(x){$('#form-error').textContent=errorText(x);}};}
function closeEditor(){if(dirty&&!window.confirm('Закрити без збереження змін?'))return;$('#editor').close();dirty=false;}
$$('[data-close]').forEach(b=>b.onclick=closeEditor);$('#editor').addEventListener('cancel',e=>{e.preventDefault();closeEditor();});window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
$('#editor-form').onsubmit=async e=>{
 e.preventDefault();$('#save').disabled=true;$('#form-error').textContent='';
 try{const payload={};for(const [k,,type] of defs[editing.kind]){const v=$('#field-'+k).value.trim();payload[k]=type==='number'?(v===''?null:Number(v)):type==='media'?v.split('\n').map(x=>x.trim()).filter(Boolean):v;}
  if(payload.sort_order===null)payload.sort_order=0;
  const p=editing.p,id=editing.kind==='products'?p.product_id:editing.kind==='designs'?p.id:p.code;
  if(p.version){payload.version=p.version;if(editing.kind==='colors')delete payload.code;}
  if(editing.kind==='products'&&p.version&&payload.sku!==p.sku&&!window.confirm('Змінити SKU? Старий код залишиться доступним як посилання, історія замовлень збережеться.'))return;
  await api('/api/admin/'+editing.kind+(p.version?'/'+encodeURIComponent(id):''),{method:p.version?'PUT':'POST',body:JSON.stringify(payload)});
  dirty=false;$('#editor').close();await refresh();notice('Збережено.');
 }catch(x){$('#form-error').textContent=errorText(x);}finally{$('#save').disabled=false;}
};
const orderValue=v=>v?esc(v):'<span class="muted">Не вказано</span>';
function orderItem(i){const s=i.snapshot||{},src=i.display_photo_urls?.[0]||s.photo_urls?.[0],title=s.title_ua||[i.family,i.design].filter(Boolean).join(' · ')||i.sku;return `<div class="order-item">${photo(src,title)}<div class="order-item-main"><strong>${esc(title)}</strong><div class="row-meta"><span>${esc(i.sku)}</span><span>${esc(i.size||s.size_name||'')}</span><span>${esc(i.vase_color||s.color||'')}</span></div></div><div class="order-quantity"><small>Кількість</small><b>${esc(i.qty)} шт.</b></div><div class="order-price"><small>Ціна за одиницю</small><b>${money(i.price_uah)}</b><small>Сума</small><b>${money(Number(i.price_uah)*Number(i.qty))}</b></div></div>`;}

// Customer-facing order numbers are deliberately offset; SQLite IDs are unchanged.
function customerOrderNumber(o){return o.crm_payment_code?o.crm_payment_code:o.crm_number?Number(o.crm_number.split('-').at(-1)):(o.payment_method?'':Number(o.order_number)||(Number(o.id)+200));}
function ukrainianPhone(v){
  let digits=String(v||'').replace(/[\s().-]/g,'');
  if(/^00380[0-9]{9}$/.test(digits))digits=digits.slice(2);
  if(/^0[0-9]{9}$/.test(digits))digits='38'+digits;
  if(/^\+380[0-9]{9}$/.test(digits))digits=digits.slice(1);
  return /^380[0-9]{9}$/.test(digits)?digits:'';
}
function contactChannelLabel(code){
  return ({viber:'Viber',telegram:'Telegram',whatsapp:'WhatsApp',sms:'SMS',phone:'Телефонний дзвінок'})[code]||'Не вказано';
}
function paymentMethodLabel(v){return ({bank_transfer_prepayment:"100% передоплата",cod:"Післяплата при отриманні",pay_on_pickup:"Оплата під час самовивозу"})[v]||"Не вказано (старе замовлення)"}
function paymentRequestText(o){
  const n=customerOrderNumber(o);
  const lines=['Доброго дня! 🌿','Дякуємо за Ваше замовлення на сайті MaGelle! 🤍',
    'Підтверджуємо замовлення'+(n?' №'+n:'')+':'];
  for(const i of o.items||[]){
    const title=(i.snapshot?.title_ua||[i.family,i.design,i.size,i.vase_color].filter(Boolean).join(' — ')||i.sku).trim();
    lines.push('Композиція: '+title);
    lines.push('Кількість: '+i.qty+' шт.');
    lines.push('Вартість: '+money(Number(i.price_uah)*Number(i.qty)));
  }
  if(o.shipping_uah!=null)lines.push('Вартість доставки: '+money(o.shipping_uah));
  lines.push('Разом до сплати: '+money(o.total_uah));
  if(o.delivery)lines.push('Доставка: '+o.delivery+(o.shipping_uah==null?'. Доставку оплачуєте окремо при отриманні за тарифами перевізника.':'.'));
  if(['cod','pay_on_pickup'].includes(o.payment_method)){lines.push(o.payment_method==='cod'?'Оплата повної вартості товарів при отриманні. Доставка та комісія за післяплату — окремо за тарифами перевізника.':'Оплата повної вартості товарів під час самовивозу.');lines.push('Попередня оплата не потрібна. Після підтвердження підготуємо Ваше замовлення. 🌿');return lines.join('\n');}
  if(!o.payment_method)lines.push('Якщо Вам зручно оплатити на рахунок, надсилаємо реквізити:');else lines.push('Реквізити для оплати:');
  lines.push('Отримувач: ФОП Лахно Марина Анатоліївна');
  lines.push('РНОКПП: 2560502404');
  lines.push('IBAN: UA763052990000026009050638932');
  lines.push('Призначення платежу: Оплата за товар'+(o.crm_payment_code?' '+o.crm_payment_code:''));
  if(!o.payment_method)lines.push('Також доступна оплата при отриманні.');else lines.push('Передоплата за товари — 100%.');
  lines.push('Дякуємо, що обрали MaGelle! 🌿');
  return lines.join('\n');
}
function orderContactActions(o){
  const n=ukrainianPhone(o.phone);
  if(o.payment_method&&!o.crm_number)return '<p class="order-outreach-note">Очікуємо єдиний номер CRM. Після синхронізації буде доступно повідомлення для клієнта.</p>';
  if(o.payment_status!=='unpaid'||o.status==='cancelled')return '<p class="order-outreach-note">Платіжне повідомлення недоступне: замовлення оплачене або скасоване.</p>';
  const draft=encodeURIComponent(paymentRequestText(o));
  const wa=n?'https://wa.me/'+n+'?text='+draft:'';
  const sms=n?'sms:+'+n+';?&body='+draft:'';
  // Telegram's documented phone deep links accept a draft, but may be blocked
  // by the recipient's "find by phone" privacy setting.
  const tg=n?'https://t.me/+'+n+'?text='+draft:'';
  // Viber personal-account links are not equivalent to Business/Chatbot links;
  // they open the chat without reliably pre-filling the message on iOS.
  const viber=n?'viber://chat?number=%2B'+n:'';
  const channels=[['whatsapp','WhatsApp',wa],['telegram','Telegram',tg],['viber','Viber',viber],['sms','SMS',sms]];
  if(o.contact_channel==='phone')channels.unshift(['phone','Телефонний дзвінок','tel:+'+n]);
  channels.sort((a,b)=>Number(b[0]===o.contact_channel)-Number(a[0]===o.contact_channel));
  const links=channels.map(([code,label,href])=>'<a class="order-contact-link'+(code===o.contact_channel?' order-contact-preferred':'')+'" href="'+esc(href)+'"'+(['whatsapp','telegram'].includes(code)?' target="_blank" rel="noopener noreferrer"':code==='viber'?' data-order-viber="'+o.id+'"':'')+'>'+esc(label)+'</a>').join('');
  return '<div class="order-contact-actions"><b>Підтвердження та оплата · №'+customerOrderNumber(o)+'</b><div class="order-contact-buttons">'+
    '<button type="button" class="secondary" data-order-copy="'+o.id+'">Скопіювати повідомлення</button>'+
    (n?links:
      '<span class="order-outreach-note">Телефон потрібно перевірити для відкриття месенджера.</span>')+
    '</div><small>WhatsApp і Telegram можуть відкрити чат із чернеткою. Telegram працює лише якщо приватність номера покупця це дозволяє. Кнопка Viber копіює той самий текст та відкриває чат. Вставте його (Ctrl+V) і надішліть. SMS може не підставити текст автоматично. Контакти зберігати не потрібно. Жоден канал не надсилає повідомлення автоматично.</small></div>';
}
async function copyOrderDraft(o){
  const message=paymentRequestText(o);
  try{await navigator.clipboard.writeText(message);return true;}
  catch(e){
    const ta=document.createElement('textarea');ta.value=message;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.focus();ta.select();
    try{return document.execCommand('copy')}catch(_){return false}finally{ta.remove()}
  }
}
async function loadOrders(){try{orders=await api('/api/admin/orders');$('#orders').innerHTML=orders.map(o=>`<article class="order"><div class="order-title"><div><span class="eyebrow">Замовлення</span><strong>${o.crm_number?'№'+customerOrderNumber(o):'Очікує номеру CRM'}</strong><small>Внутрішній № сайту: ${Number(o.order_number)||Number(o.id)+200}</small><small>${esc(o.created_at)} UTC</small></div><div class="order-total"><small>${o.shipping_uah==null?'Сума за товари':'Загальна сума'}</small><strong>${money(o.total_uah)}</strong>${o.shipping_uah!=null?'<small>Доставка: '+money(o.shipping_uah)+'</small>':(o.delivery_method==='nova_poshta'?'<small>Доставка: оплата при отриманні</small>':'')}</div><div class="order-statuses">${orderSelect(o,'status',{new:'Нове',confirmed:'Підтверджено',production:'У виробництві',shipped:'Відправлено',done:'Завершено',cancelled:'Скасовано'})}${orderSelect(o,'payment_status',{unpaid:'Не оплачено',paid:'Оплачено',refunded:'Повернення'})}</div></div><div class="order-customer"><div><small>Покупець</small><strong>${orderValue(o.customer_name)}</strong></div><div><small>Телефон</small><strong>${orderValue(o.phone)}</strong>${session.role==='viewer'?'':`<button type="button" class="secondary order-phone-edit" data-edit-phone="${o.id}">Змінити телефон</button><form class="order-phone-form" data-phone-form="${o.id}" hidden><label>Новий телефон<input type="tel" inputmode="tel" autocomplete="off" maxlength="40" required value="${esc(o.phone)}" aria-label="Новий телефон"></label><div class="order-phone-buttons"><button type="submit">Зберегти</button><button type="button" class="secondary" data-cancel-phone>Скасувати</button></div><small class="order-phone-error" role="alert"></small></form>`}</div><div><small>Email</small><strong>${orderValue(o.email)}</strong></div><div><small>Спосіб зв’язку</small><strong class="order-channel-label">${esc(contactChannelLabel(o.contact_channel))}</strong></div><div><small>Спосіб оплати</small><strong>${esc(paymentMethodLabel(o.payment_method))}</strong></div><div class="wide"><small>Доставка</small><strong>${orderValue(o.delivery)}</strong></div><div class="wide"><small>Коментар</small><strong>${orderValue(o.comment)}</strong></div></div><div class="order-items"><h3>Склад замовлення · ${o.items.reduce((n,i)=>n+Number(i.qty),0)} шт.</h3>${o.items.map(orderItem).join('')}</div>${orderContactActions(o)}</article>`).join('')||'<p class="empty">Замовлень ще немає.</p>';bind();$$('[data-order-copy]').forEach(b=>b.onclick=async()=>{
  const o=orders.find(x=>String(x.id)===b.dataset.orderCopy);
  if(!o)return;
  const copied=await copyOrderDraft(o);notice(copied?'Повідомлення для замовлення №'+customerOrderNumber(o)+' скопійовано. Не відправлено.':'Копіювання недоступне. Відкрийте WhatsApp або SMS.',!copied);
});
  $$('[data-order-viber]').forEach(link=>link.onclick=async ev=>{
    ev.preventDefault();
    const o=orders.find(x=>String(x.id)===link.dataset.orderViber);if(!o)return;
    const copied=await copyOrderDraft(o);
    if(!copied){notice('Не вдалося скопіювати. Скористайтеся кнопкою «Скопіювати повідомлення».',true);return}
    notice('Повідомлення скопійовано. У Viber натисніть Ctrl+V. Не відправлено.');
    window.location.href=link.href;
  });
  $$('[data-edit-phone]').forEach(b=>b.onclick=()=>{
    const form=b.nextElementSibling;
    form.hidden=false;b.hidden=true;form.querySelector('input').focus();
  });
  $$('[data-phone-form]').forEach(form=>{
    const input=form.querySelector('input'),error=form.querySelector('.order-phone-error'),save=form.querySelector('[type=submit]'),edit=form.previousElementSibling;
    form.querySelector('[data-cancel-phone]').onclick=()=>{form.reset();error.textContent='';form.hidden=true;edit.hidden=false;};
    input.oninput=()=>{error.textContent='';};
    form.onsubmit=async e=>{
      e.preventDefault();
      const o=orders.find(x=>String(x.id)===form.dataset.phoneForm);
      if(!o)return;
      const digits=ukrainianPhone(input.value);
      if(!digits){error.textContent='Перевірте код +380 та кількість цифр.';input.focus();return;}
      save.disabled=true;
      try{await api('/api/admin/orders/'+o.id+'/phone',{method:'PATCH',body:JSON.stringify({phone:'+'+digits,expected:o.phone})});await loadOrders();notice('Телефон збережено.');}
      catch(e){error.textContent=errorText(e);save.disabled=false;}
    };
});$$('[data-order-field]').forEach(s=>s.onchange=async()=>{const o=orders.find(o=>String(o.id)===s.dataset.id),f=s.dataset.orderField;try{await api('/api/admin/orders/'+o.id,{method:'PUT',body:JSON.stringify({[f]:s.value,expected:{[f]:o[f]}})});await loadOrders();notice('Статус замовлення збережено.');}catch(e){notice(errorText(e),true);await loadOrders();}});}catch(e){notice(errorText(e),true);}}
function orderSelect(o,k,options){return `<select aria-label="${k==='status'?'Статус замовлення':'Оплата'} #${customerOrderNumber(o)}" data-order-field="${k}" data-id="${o.id}" ${session.role==='viewer'?'disabled':''}>${Object.entries(options).map(([v,t])=>`<option value="${v}" ${o[k]===v?'selected':''}>${t}</option>`).join('')}</select>`;}
async function loadAudit(){try{const rows=await api('/api/admin/audit');$('#audit').innerHTML=rows.map(r=>`<article class="audit-entry"><strong>${esc(r.action)} · ${esc(r.entity)}</strong><p class="row-meta">${esc(r.created_at)} UTC · ${esc(r.actor)}</p><details><summary>Порівняти значення</summary><b>До</b><pre>${esc(JSON.stringify(JSON.parse(r.before_json),null,2))}</pre><b>Після</b><pre>${esc(JSON.stringify(JSON.parse(r.after_json),null,2))}</pre></details></article>`).join('')||'<p class="empty">Змін поки немає.</p>';}catch(e){notice(errorText(e),true);}}
boot();
