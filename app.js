(() => {
  // A gallery image can recover when the selected color changes to a working URL.
  document.addEventListener('load',event=>{
    const img=event.target;
    if(!(img instanceof HTMLImageElement))return;
    if(!img.closest('.product-photo,.hero-photo,.collection-photo-card,.pilot-media-front,.product-main-photo'))return;
    if(!img.naturalWidth)return;
    img.style.removeProperty('display');
    img.removeAttribute('data-fallback-done');
    const label=img.parentElement?.querySelector(':scope > .media-unavailable');
    if(label)label.remove();
  },true);
  // Protect product cards from Drive previews that return HTML instead of images.
  document.addEventListener('error',event=>{
    const img=event.target;
    if(!(img instanceof HTMLImageElement) || img.dataset.fallbackDone)return;
    if(!img.closest('.product-photo,.hero-photo,.collection-photo-card,.pilot-media-front,.product-main-photo'))return;
    img.dataset.fallbackDone='1';
    img.style.display='none';
    const frame=img.parentElement;
    if(!frame || frame.querySelector('.media-unavailable'))return;
    const label=document.createElement('span');
    label.className='media-unavailable';
    label.textContent='Фото готуємо';
    frame.appendChild(label);
  },true);

  const measurementId = "G-1RM1S55BZW";
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function gtag(){ window.dataLayer.push(arguments); };
  window.gtag("js", new Date());
  window.gtag("config", measurementId);
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(measurementId);
  document.head.appendChild(script);
})();

(() => {
  const API_BASE=location.hostname==='staging.magelle.com.ua'?'https://api-staging.magelle.com.ua':'https://api.magelle.com.ua';
  const CART_KEY='magelle_cart_v1';
  const COLORS={
    GRA:{label:'Графіт',swatch:'gra'},
    MLK:{label:'Молочний',swatch:'mlk'},
    WHT:{label:'Білий',swatch:'wht'},
    SND:{label:'Пісочний',swatch:'snd'},
    CHO:{label:'Шоколад',swatch:'cho'}
  };
  const escapeHtml=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let catalogModel=null;
  const body=document.body;
  // Black Friday campaign is only visible during 15–31 Dec (Kyiv time).
  const blackFridayDay=()=>{
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{
      timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'
    }).formatToParts(new Date()).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
    const day=Number(parts.year+parts.month+parts.day);
    return day>=20261215 && day<=20261231;
  };
  const showBlackFridayBanner=()=>{
    // Only advertise crossed-out prices after the live API confirms sale prices.
    if(!blackFridayDay() || !document.querySelector('.site-header') || document.querySelector('.magelle-bf-ribbon'))return;
    const ribbon=document.createElement('aside');
    ribbon.className='magelle-bf-ribbon';
    ribbon.setAttribute('aria-label','Святкові знижки MaGelle');
    ribbon.innerHTML='<a href="/catalog.html"><span class="magelle-holiday-track" aria-hidden="true"><span class="magelle-holiday-runner"><img class="holiday-deer" src="/media/holiday-deer.svg" alt=""><img class="holiday-santa" src="/media/holiday-father.svg" alt=""><img class="holiday-sheep" src="/media/holiday-lamb.svg" alt=""></span></span><span class="magelle-bf-label">СВЯТКОВІ ЗНИЖКИ <i>MaGelle</i></span><span class="magelle-bf-offer"><strong>−15%</strong> на одну композицію <b>·</b> <strong>−20%</strong> від двох</span><span class="magelle-bf-end">До 31 грудня</span><span class="magelle-bf-cta">Обрати →</span></a>';
    const header=document.querySelector('.site-header');
    header.appendChild(ribbon);
    body.classList.add('magelle-bf-fixed');
    const measure=()=>document.documentElement.style.setProperty('--magelle-bf-header-height',Math.ceil(header.getBoundingClientRect().height)+'px');
    measure();
    if(typeof ResizeObserver==='function')new ResizeObserver(measure).observe(header);
    else window.addEventListener('resize',measure);
  };

  // Keep machine identities independent of translated display names.
  const SERIES_ALIASES={'Organic Flare':'Природна гармонія','Architectural Step':'Архітектурний ритм','Sculptural Fold':'Пластика форми'};
  const SERIES_CODES={'Природна гармонія':'OF','Архітектурний ритм':'AS','Пластика форми':'SF'};
  function localizedSeriesText(value){
    if(typeof value!=='string')return value;
    for(const [oldName,newName] of Object.entries(SERIES_ALIASES))value=value.split(oldName).join(newName);
    return value;
  }
  function localizeCatalogRecord(record){
    const result={...record};
    for(const key of ['series','title_ua','description_ua'])if(typeof result[key]==='string')result[key]=localizedSeriesText(result[key]);
    return result;
  }
  const familyCode=el=>el?.dataset?.familyCode||SERIES_CODES[localizedSeriesText(el?.dataset?.family)]||'OF';
  const canonicalSku=(family,sizeCode,color)=>'MG-'+family+'-'+sizeCode+'-'+color;
  const designSku=(family,designCode,sizeCode,color)=>'MG-'+family+'-'+designCode+'-'+sizeCode+'-'+color;

  const menuButton=document.querySelector('.menu-button');
  if(menuButton && !document.querySelector('.mobile-catalog-link')){
    const headerInner=menuButton.closest('.header-inner');
    const catalogLink=document.createElement('a');
    catalogLink.className='mobile-catalog-link';
    catalogLink.href='/catalog.html';
    catalogLink.textContent='Каталог';
    catalogLink.setAttribute('aria-label','Відкрити каталог');
    if(location.pathname==='/catalog.html')catalogLink.setAttribute('aria-current','page');
    headerInner?.insertBefore(catalogLink,menuButton);
  }
  if(menuButton) menuButton.addEventListener('click',()=>{
    const open=body.classList.toggle('nav-open');
    menuButton.setAttribute('aria-expanded',String(open));
  });

  const cartDrawer=document.getElementById('cart-drawer');
  const backdrop=document.getElementById('drawer-backdrop');
  const openButtons=document.querySelectorAll('.cart-button');
  const closeButton=document.querySelector('.close-cart');
  const setCart=open=>{
    if(!cartDrawer||!backdrop)return;
    cartDrawer.classList.toggle('open',open);
    backdrop.classList.toggle('open',open);
    cartDrawer.setAttribute('aria-hidden',String(!open));
  };
  openButtons.forEach(b=>b.addEventListener('click',()=>{renderCart();setCart(true)}));
  if(closeButton) closeButton.addEventListener('click',()=>setCart(false));
  if(backdrop) backdrop.addEventListener('click',()=>setCart(false));

  const mobileFilterToggle=document.querySelector('.mobile-filter-toggle');
  mobileFilterToggle?.addEventListener('click',()=>{
    const expanded=mobileFilterToggle.getAttribute('aria-expanded')==='true';
    mobileFilterToggle.setAttribute('aria-expanded',String(!expanded));
    mobileFilterToggle.querySelector('span').textContent=expanded?'Показати ▾':'Сховати ▴';
  });
  const catalogItems=[...document.querySelectorAll('.filter-item')];
  if(catalogItems.length){
    const size=document.getElementById('filter-size');
    const color=document.getElementById('filter-color');
    const collection=document.getElementById('filter-collection');
    const search=document.getElementById('catalog-search');
    const count=document.getElementById('catalog-count');
    const apply=()=>{
      let shown=0;
      const q=(search?.value||'').trim().toLowerCase();
      document.querySelectorAll('.filter-item').forEach(item=>{
        const colorOk=!color?.value || (item.classList.contains('design-variant-card') ? (item.dataset.availableColors||'GRA,MLK,WHT,SND,CHO').split(',').includes(color.value) : item.dataset.color===color.value);
        const ok=(!size?.value||item.dataset.size===size.value)
          && colorOk
          &&(!collection?.value||item.dataset.collection===collection.value)
          &&(!q||(item.dataset.name||'').toLowerCase().includes(q));
        item.hidden=!ok;
        if(ok) shown++;
      });
      document.querySelectorAll('.family-block').forEach(section=>{
        section.hidden=![...section.querySelectorAll('.filter-item')].some(x=>!x.hidden);
      });
      if(count){const form=new Intl.PluralRules('uk').select(shown);count.textContent=shown+' '+(form==='one'?'позиція':form==='few'?'позиції':'позицій');}
    };
    [size,color,collection].forEach(el=>{
      if(!el)return;
      el.addEventListener('change',apply);
      el.addEventListener('input',apply);
    });
    search?.addEventListener('input',apply);
    document.addEventListener('magelle:catalog-refresh',apply);
    document.getElementById('reset-filters')?.addEventListener('click',()=>{
      [size,color,collection].forEach(el=>{if(el)el.value=''});
      if(search)search.value='';
      apply();
    });
    apply();
  }

  const allGalleryButtons=gallery=>[...gallery.querySelectorAll('[data-gallery-src],[data-catalog-photo]')];
  const galleryButtons=gallery=>{
    const thumbs=gallery.querySelector('.thumbs');
    if(thumbs&&(thumbs.hidden||thumbs.style.display==='none'))return [];
    return allGalleryButtons(gallery);
  };
  const galleryButtonSrc=btn=>btn?.dataset?.gallerySrc||btn?.dataset?.catalogPhoto||'';
  const setGalleryButton=(gallery,btn)=>{
    const main=gallery?.querySelector('#product-main-image')||document.getElementById('product-main-image');
    const src=galleryButtonSrc(btn);
    if(!gallery||!btn||!main||!src)return;
    const buttons=allGalleryButtons(gallery);
    buttons.forEach(x=>x.classList.toggle('active',x===btn));
    applyResponsiveImage(main,src,pdpImageSizes());
    gallery.dataset.galleryIndex=String(Math.max(0,buttons.indexOf(btn)));
  };
  const moveGallery=(gallery,delta)=>{
    const buttons=galleryButtons(gallery);
    if(buttons.length<2)return;
    let current=buttons.findIndex(x=>x.classList.contains('active'));
    if(current<0)current=Number(gallery.dataset.galleryIndex)||0;
    setGalleryButton(gallery,buttons[(current+delta+buttons.length)%buttons.length]);
  };
  const refreshGalleryNav=gallery=>{
    const mainPhoto=gallery?.querySelector('.product-main-photo');
    if(!mainPhoto)return;
    let nav=mainPhoto.querySelector('.gallery-nav');
    if(!nav){
      nav=document.createElement('div');
      nav.className='gallery-nav';
      nav.innerHTML='<button type="button" class="gallery-arrow gallery-prev" aria-label="Попереднє фото">‹</button><button type="button" class="gallery-arrow gallery-next" aria-label="Наступне фото">›</button>';
      mainPhoto.appendChild(nav);
      nav.querySelector('.gallery-prev')?.addEventListener('click',event=>{event.stopPropagation();moveGallery(gallery,-1)});
      nav.querySelector('.gallery-next')?.addEventListener('click',event=>{event.stopPropagation();moveGallery(gallery,1)});
      let startX=null,startY=null;
      mainPhoto.addEventListener('touchstart',event=>{
        if(event.touches.length!==1)return;
        startX=event.touches[0].clientX;
        startY=event.touches[0].clientY;
      },{passive:true});
      mainPhoto.addEventListener('touchend',event=>{
        if(startX===null||startY===null||event.changedTouches.length!==1)return;
        const dx=event.changedTouches[0].clientX-startX;
        const dy=event.changedTouches[0].clientY-startY;
        startX=null;startY=null;
        if(Math.abs(dx)>48&&Math.abs(dx)>Math.abs(dy)*1.25)moveGallery(gallery,dx<0?1:-1);
      },{passive:true});
    }
    const multi=galleryButtons(gallery).length>1;
    nav.hidden=!multi;
    gallery.classList.toggle('has-multiple-photos',multi);
  };

  document.querySelectorAll('[data-gallery]').forEach(gallery=>{
    gallery.addEventListener('click',event=>{
      const target=event.target instanceof Element?event.target.closest('[data-gallery-src],[data-catalog-photo]'):null;
      if(target&&gallery.contains(target))setGalleryButton(gallery,target);
    });
    const first=allGalleryButtons(gallery).find(x=>x.classList.contains('active'))||allGalleryButtons(gallery)[0];
    if(first)setGalleryButton(gallery,first);
    refreshGalleryNav(gallery);
  });

  const getCart=()=>{
    try{return JSON.parse(localStorage.getItem(CART_KEY)||'[]')}catch{return[]}
  };
  const saveCart=cart=>{
    localStorage.setItem(CART_KEY,JSON.stringify(cart));
    updateCartCount();
  };
  const updateCartCount=()=>{
    const n=getCart().reduce((s,x)=>s+Number(x.qty||0),0);
    document.querySelectorAll('#cart-count').forEach(el=>el.textContent=String(n));
  };
  const money=v=>new Intl.NumberFormat('uk-UA').format(Number(v||0))+' грн';
  // Never simulate an API price change. Apply only when the server flags promo pricing.
  const promoEligible=p=>!!(p?.bf_promo && Number(p.old_price_uah)>Number(p.price_uah));
  const eligibleQty=cart=>(cart||[]).reduce((sum,item)=>sum+(promoEligible(activeProducts.get(item.sku))?Number(item.qty||0):0),0);
  const cartUnitPrice=(p,cart)=>promoEligible(p)&&eligibleQty(cart)>=2
    ?Math.round(Number(p.old_price_uah)*0.80)
    :Number(p?.price_uah||0);
  // Display-only outage fallback. It never populates activeProducts or enables checkout.
  let backupPrices=new Map(),backupMode=false,liveCatalogReady=false;
  const showPrice=(el,p)=>{
    if(!el)return;
    if(!p || !(Number(p.price_uah)>0)){
      const owner=el.closest('.design-variant-card,.design-variant-pdp,.product-card,.sku-card');
      const sku=owner?.dataset.selectedSku||owner?.dataset.sku;
      const cached=backupMode&&!liveCatalogReady?backupPrices.get(sku):null;
      el.textContent=cached?'Орієнтовно '+money(cached)+' · уточніть ціну':'Ціну уточнюємо';
      el.classList.add('price-pending');el.classList.remove('magelle-promo-price');
      return;
    }
    el.classList.remove('price-pending');
    if(promoEligible(p)){
      el.classList.add('magelle-promo-price');
      el.innerHTML='<del class="magelle-price-before">'+money(p.old_price_uah)+'</del><span class="magelle-price-after">'+money(p.price_uah)+'</span><span class="magelle-price-rebate">−15%</span>';
    }else{el.classList.remove('magelle-promo-price');el.textContent=money(p.price_uah)}
  };
  let activeProducts=new Map();
  // Exact Admin 2.0 SKU analytics, never buyer names/phones or email.
  const GA_MEASUREMENT_ID='G-1RM1S55BZW';
  const analyticsItem=(p,qty=1)=>({
    item_id:p.sku,item_name:p.title_ua||p.sku,
    item_brand:'MaGelle',item_category:p.series||'Інтер’єрні композиції',
    item_variant:p.color||'',price:Number(p.price_uah),quantity:Number(qty)
  });
  const gaEvent=(name,params)=>{
    if(typeof window.gtag==='function')window.gtag('event',name,{send_to:GA_MEASUREMENT_ID,...params});
  };
  let lastViewedSku='';
  const trackViewItem=p=>{
    if(!p||!p.sku||!(Number(p.price_uah)>0)||p.sku===lastViewedSku)return;
    lastViewedSku=p.sku;
    gaEvent('view_item',{currency:'UAH',value:Number(p.price_uah),items:[analyticsItem(p)]});
  };
  const trackBeginCheckout=cart=>{
    const lines=(cart||[]).map(x=>({p:activeProducts.get(x.sku),qty:Number(x.qty)}));
    if(!lines.length||lines.some(x=>!x.p||!(Number(x.p.price_uah)>0)||!Number.isInteger(x.qty)||x.qty<1))return false;
    const items=lines.map(x=>({...analyticsItem(x.p,x.qty),price:cartUnitPrice(x.p,cart)}));
    gaEvent('begin_checkout',{currency:'UAH',value:items.reduce((sum,x)=>sum+x.price*x.quantity,0),items});
    return true;
  };
  const getAnalyticsClientId=()=>{
    // _ga is a first-party GA4 pseudonymous client identifier; never send PII.
    const cookie=document.cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith('_ga='));
    if(!cookie)return '';
    const match=decodeURIComponent(cookie.split('=').slice(1).join('=')).match(/(?:^|\.)([0-9]{1,30}\.[0-9]{1,30})$/);
    return match?match[1]:'';
  };
  const trackOrderRequest=(response,cart)=>{
    // The server returns status=new, payment_status=unpaid. It is an accepted
    // order *request*, not a sale. The checkout MUST NEVER fire purchase.
    if(response?.ok!==true||!Number.isSafeInteger(Number(response.order_id))||Number(response.order_id)<1)return false;
    const items=(cart||[]).map(x=>({p:activeProducts.get(x.sku),qty:Number(x.qty)})).filter(x=>x.p&&x.qty>0).map(x=>analyticsItem(x.p,x.qty));
    gaEvent('generate_lead',{currency:'UAH',value:Number(response.subtotal_uah??response.total_uah)||0,lead_source:'website_checkout',items});
    return true;
  };


  const productForItem=item=>activeProducts.get(item.sku)||(!catalogModel?.enabled?activeProducts.get(item.base_sku||item.sku):null);

  const setQty=(sku,qty)=>{
    const cart=getCart(),item=cart.find(x=>x.sku===sku);
    if(!item)return;
    if(qty<=0) saveCart(cart.filter(x=>x.sku!==sku));
    else {item.qty=Math.min(20,Math.max(1,Number(qty)||1));saveCart(cart)}
    renderCart();
    document.dispatchEvent(new CustomEvent('magelle:cart-change'));
  };

  function addToCart(itemSku,baseSku,meta={}){
    const p=activeProducts.get(itemSku)||(!catalogModel?.enabled?activeProducts.get(baseSku||itemSku):null);
    if(!p||p.price_uah==null||!['stock','preorder'].includes(p.status))return;
    const cart=getCart();
    const item=cart.find(x=>x.sku===itemSku);
    if(item){item.qty=Math.min(20,item.qty+1);Object.assign(item,{base_sku:baseSku||itemSku},meta)}
    else cart.push({sku:itemSku,base_sku:baseSku||itemSku,qty:1,...meta});
    saveCart(cart);renderCart();setCart(true);
    gaEvent('add_to_cart',{currency:'UAH',value:Number(p.price_uah),items:[analyticsItem(p,1)]});
  }

  function itemTitle(item,p){
    if(p?.design_id)return p.title_ua;
    if(item.design)return localizedSeriesText(item.family||p?.series||'')+' «'+item.design+'» — '+(item.size||p?.size_name||'');
    return p?.title_ua||item.sku;
  }
  function itemDetails(item){
    const parts=[];
    if(item.vase_color)parts.push('Ваза: '+item.vase_color);
    parts.push(item.sku);
    return parts.join(' · ');
  }
  function renderCart(){
    if(!cartDrawer)return;
    const host=cartDrawer.querySelector('.cart-empty');
    if(!host)return;
    const cart=getCart();
    if(!cart.length){
      host.innerHTML='<p>Кошик порожній.</p><a class="text-link" href="/catalog.html">Перейти до каталогу →</a>';
      return;
    }
    let total=0;
    const rows=cart.map(item=>{
      const p=productForItem(item);
      if(!p)return '<div class="cart-line"><div><b>'+escapeHtml(itemTitle(item,p))+'</b><small>'+escapeHtml(itemDetails(item))+' · Тимчасово недоступно</small></div><button type="button" data-cart-remove="'+escapeHtml(item.sku)+'">×</button></div>';
      const unit=cartUnitPrice(p,cart);
      total+=unit*item.qty;
      return '<div class="cart-line"><div class="cart-line-main"><b>'+escapeHtml(itemTitle(item,p))+'</b><small>'+escapeHtml((p.color?'Ваза: '+p.color+' · ':'')+item.sku)+' · '+money(unit)+'</small><div class="cart-qty"><button type="button" data-cart-dec="'+escapeHtml(item.sku)+'">−</button><span>'+escapeHtml(item.qty)+'</span><button type="button" data-cart-inc="'+escapeHtml(item.sku)+'">+</button></div></div><div class="cart-line-side"><b>'+money(unit*item.qty)+'</b><button type="button" data-cart-remove="'+escapeHtml(item.sku)+'">×</button></div></div>';
    }).join('');
    const saleNote=eligibleQty(cart)>=2?'<p class="magelle-cart-sale-note">Святкова пропозиція · знижка 20% на готові композиції врахована</p>':'';
    host.innerHTML=rows+saleNote+'<div class="cart-total"><span>Товари</span><b>'+money(total)+'</b></div><p class="checkout-note">Нова пошта — оплата доставки при отриманні за тарифами перевізника. Самовивіз — безкоштовно.</p><a class="btn dark wide cart-checkout" href="/checkout.html">Оформити замовлення</a>';
    host.querySelectorAll('[data-cart-remove]').forEach(btn=>btn.onclick=()=>setQty(btn.dataset.cartRemove,0));
    host.querySelectorAll('[data-cart-dec]').forEach(btn=>btn.onclick=()=>{const item=getCart().find(x=>x.sku===btn.dataset.cartDec);if(item)setQty(item.sku,item.qty-1)});
    host.querySelectorAll('[data-cart-inc]').forEach(btn=>btn.onclick=()=>{const item=getCart().find(x=>x.sku===btn.dataset.cartInc);if(item)setQty(item.sku,item.qty+1)});
  }

  const variantPhotoLoads=new Map();
  function preloadVariantPhoto(src){
    if(!src)return Promise.resolve();
    if(!variantPhotoLoads.has(src)){
      variantPhotoLoads.set(src,new Promise(resolve=>{
        const image=new Image();
        image.onload=()=>resolve(true);
        image.onerror=()=>resolve(false);
        image.src=src;
        if(image.complete)resolve(true);
      }));
    }
    return variantPhotoLoads.get(src);
  }

  function renderDesignCard(card,code,temporary=false,forceSource=false){
    const color=COLORS[code]||COLORS.GRA;
    const photoColor=card.dataset.photoColor||'';
    const photoSrc=card.dataset.photoSrc||'';
    const stage=card.querySelector('.pilot-media-stage');
    const backLabel=card.querySelector('.pilot-media-back strong');
    const link=card.querySelector('.pilot-hero-link');
    const exactVariant=catalogModel?.enabled?catalogModel.products.find(p=>p.design_id===card.dataset.catalogDesignId&&p.color_code===code):null;
    const isSourceColor=!!photoSrc&&code===photoColor;
    const rawVariantSrc=isSourceColor?photoSrc:(card.dataset['variant'+code[0]+code.slice(1).toLowerCase()]||exactVariant?.photo_urls?.[0]||'');
    const variantSrc=optimizedImageSrc(rawVariantSrc,900);
    const img=card.querySelector('.pilot-media-front img');
    const showPhoto=!!variantSrc || (!!photoSrc && code===photoColor);
    const media=card.querySelector('.pilot-hero-media');
    const applyVisual=()=>{
      if(img){
        const targetSrc=variantSrc || (showPhoto ? photoSrc : '');
        if(targetSrc)applyResponsiveImage(img,targetSrc,cardImageSizes());
        img.hidden=!showPhoto;
      }
      if(backLabel)backLabel.textContent=color.label;
      if(stage)stage.classList.toggle('is-flipped',!showPhoto);
    };
    if(media){
      media._colorTurnToken=(media._colorTurnToken||0)+1;
      const token=media._colorTurnToken;
      const previous=media.dataset.previewColor;
      media.dataset.previewColor=code;
      media.getAnimations().forEach(a=>a.cancel());
      if(previous && previous!==code && !window.matchMedia('(prefers-reduced-motion: reduce)').matches){
        const nextSrc=variantSrc || (showPhoto ? photoSrc : '');
        if(isSourceColor){
          applyVisual();
        }else{
        const ready=nextSrc ? preloadVariantPhoto(nextSrc) : Promise.resolve();
        ready.then(()=>{
          if(media._colorTurnToken!==token)return;
          const first=media.animate([
            {transform:'perspective(950px) rotateY(0deg)',opacity:1},
            {transform:'perspective(950px) rotateY(-90deg)',opacity:.75}
          ],{duration:175,easing:'ease-in',fill:'forwards'});
          first.finished.then(()=>{
            if(media._colorTurnToken!==token)return;
            applyVisual();
            first.cancel();
            const second=media.animate([
              {transform:'perspective(950px) rotateY(-90deg)',opacity:.75},
              {transform:'perspective(950px) rotateY(-360deg)',opacity:1}
            ],{duration:475,easing:'ease-out'});
            second.finished.then(()=>{if(media._colorTurnToken===token)second.cancel()}).catch(()=>{});
          }).catch(()=>{});
        });
        }
      }else{
        // Let native image lazy-loading handle the initial catalog render.
        applyVisual();
      }
    }else applyVisual();
    if(!temporary){
      const sizeCode=card.dataset.sizeCode;
      const designCode=card.dataset.designCode;
      const family=familyCode(card);
      const variant=catalogModel?.enabled?catalogModel.products.find(p=>p.design_id===card.dataset.catalogDesignId&&p.color_code===code):null;
      const itemSku=variant?.sku||designSku(family,designCode,sizeCode,code);
      const baseSku=catalogModel?.enabled?itemSku:canonicalSku(family,sizeCode,code);
      card.dataset.color=code;
      card.dataset.sku=itemSku;
      card.dataset.baseSku=baseSku;
      card.querySelectorAll('.pilot-color').forEach(b=>b.classList.toggle('active',b.dataset.variantColor===code));
      const label=card.querySelector('.pilot-selected-color');if(label)label.textContent=color.label;
      if(link){const url=new URL(card.dataset.pdpUrl||'#',location.origin);url.searchParams.set('color',code);link.href=url.href;}
      const p=activeProducts.get(itemSku)||(!catalogModel?.enabled?activeProducts.get(baseSku):null),price=card.querySelector('.product-meta>b');
      if(price){
        showPrice(price,p)
      }
    }
  }

  function initDesignCards(){
    document.querySelectorAll('.design-variant-card').forEach(card=>{
      let selected=card.dataset.defaultColor||'GRA';
      card.dataset.sourcePreview='1';
      // Do not preload all vase colors on entry. Load other colors on interaction only.
      card.querySelectorAll('.pilot-color').forEach(btn=>{
        btn.addEventListener('mouseenter',()=>renderDesignCard(card,btn.dataset.variantColor,true,false));
        btn.addEventListener('mouseleave',()=>renderDesignCard(card,card.dataset.color||selected,true,card.dataset.sourcePreview==='1'));
        btn.addEventListener('focus',()=>renderDesignCard(card,btn.dataset.variantColor,true,false));
        btn.addEventListener('blur',()=>renderDesignCard(card,card.dataset.color||selected,true,card.dataset.sourcePreview==='1'));
        btn.addEventListener('click',e=>{
          e.preventDefault();e.stopPropagation();
          selected=btn.dataset.variantColor;
          card.dataset.sourcePreview='0';
          renderDesignCard(card,selected,false,false);
        });
      });
      renderDesignCard(card,selected,false,true);
    });
  }

  function applyPdpProduct(info,itemSku,baseSku){
    if(!info)return;
    const p=activeProducts.get(itemSku)||(!catalogModel?.enabled?activeProducts.get(baseSku):null);
    let price=info.querySelector('.price-placeholder');
    if(!price){
      price=document.createElement('div');
      price.className='price-placeholder';
      const anchor=info.querySelector('.sku-identity')||info.querySelector('.product-subtitle')||info.querySelector('h1');
      anchor?.after(price);
    }
    showPrice(price,p);
    price.classList.toggle('real-price',Number(p?.price_uah)>0);
    let badge=info.querySelector('.api-availability');
    if(!badge){badge=document.createElement('p');badge.className='api-availability';price.after(badge)}
    badge.textContent=p?.status==='stock'?'В наявності':(p?.status==='preorder'?'Під замовлення'+(p.lead_time_days?' · '+p.lead_time_days+' дн.':''):(backupMode?'Наявність уточнюється':'Недоступно'));
    const cta=info.querySelector('.disabled-buy,[data-add-sku]');
    if(cta){
      if(p?.price_uah>0&&['stock','preorder'].includes(p.status)){
        cta.disabled=false;cta.classList.remove('disabled-buy');cta.dataset.addSku=itemSku;
        cta.textContent=p.status==='stock'?'Додати в кошик':'Замовити';
        cta.onclick=()=>addToCart(itemSku,baseSku,{
          family:info.dataset.family||'Природна гармонія',
          design:info.dataset.design||'',
          size:info.dataset.variantSize||'',
          vase_color:info.dataset.selectedColor||''
        });
      }else{
        cta.disabled=true;cta.classList.add('disabled-buy');cta.textContent='Доступність уточнюється';cta.onclick=null;
      }
    }
    let contact=info.querySelector('.outage-order-contact');
    if(backupMode&&!liveCatalogReady){
      if(!contact&&cta){
        contact=document.createElement('p');contact.className='outage-order-contact';
        const link=document.createElement('a');link.href='tel:+380770179770';
        link.textContent='Уточнити ціну та замовити: +380 77 017 97 70';
        contact.append(link);cta.after(contact);
      }
    }else contact?.remove();
  }

  // Color URLs select a real variant on one canonical product-group page.
  function pdpColor(info,requested){
    const allowed=[...info.querySelectorAll('.design-pdp-color')].map(b=>b.dataset.variantColor);
    return allowed.includes(requested)?requested:(allowed.includes(info.dataset.defaultColor)?info.dataset.defaultColor:allowed[0]);
  }

  // Keep every real variant in one ProductGroup, using reviewed media and live prices.
  function updateExactSchema(p,code,info){
    const existing=document.getElementById('merchant-static-schema')||document.getElementById('magelle-product-schema');
    if(!info._reviewedSchema){
      try{info._reviewedSchema=JSON.parse(existing?.textContent||'{}')}catch(_){info._reviewedSchema={}}
    }
    const reviewed=info._reviewedSchema;
    const canonical=document.querySelector('link[rel="canonical"]');
    const groupUrl=new URL(canonical?.href||location.pathname,location.origin);
    groupUrl.search='';groupUrl.hash='';
    const groupId=groupUrl.href+'#product-group';
    const reviewedVariants=reviewed.hasVariant||[];
    const products=catalogModel.products.filter(v=>v.design_id===info.dataset.catalogDesignId);
    const variants=products.flatMap(v=>{
      const colorCode=v.color_code;
      const staticExact=info.dataset['variant'+colorCode[0]+colorCode.slice(1).toLowerCase()]||'';
      const saved=reviewedVariants.find(item=>item.sku===v.sku);
      const validImage=u=>/^https:\/\/(?:api\.)?magelle\.com\.ua\/(?:media|uploads)\//.test(u);
      const images=validImage(staticExact)?[staticExact]:(saved?.image||v.photo_urls||[]).filter(validImage);
      if(!images.length||!(Number(v.price_uah)>0)||!['stock','preorder','hidden'].includes(v.status))return [];
      const url=new URL(groupUrl);
      if(colorCode!==info.dataset.defaultColor)url.searchParams.set('color',colorCode);
      return [{'@type':'Product','@id':url.href+'#product',
        name:'MaGelle '+v.title_ua,sku:v.sku,
        description:v.description_ua||saved?.description||'Інтер’єрна композиція MaGelle з сухоцвітів та стабілізованих рослин.',
        image:images,brand:{'@type':'Brand',name:'MaGelle'},color:v.color,url:url.href,
        isVariantOf:{'@id':groupId},
        offers:{'@type':'Offer',price:v.price_uah,priceCurrency:'UAH',
          availability:'https://schema.org/'+({stock:'InStock',preorder:'PreOrder',hidden:'OutOfStock'}[v.status]),
          itemCondition:'https://schema.org/NewCondition',url:url.href}}];
    });
    if(!variants.length){existing?.remove();return;}
    document.querySelectorAll('script[type="application/ld+json"]').forEach(n=>{
      if(n===existing)return;
      try{if(['Product','ProductGroup'].includes(JSON.parse(n.textContent)['@type']))n.remove()}catch(_){}
    });
    const data={'@context':'https://schema.org','@type':'ProductGroup','@id':groupId,
      name:'MaGelle '+info.dataset.family+' «'+info.dataset.design+'» — '+info.dataset.variantSize,
      description:reviewed.description||info.querySelector('.product-description')?.textContent||'',
      brand:{'@type':'Brand',name:'MaGelle'},productGroupID:info.dataset.catalogDesignId,
      variesBy:['https://schema.org/color'],url:groupUrl.href,hasVariant:variants};
    const node=existing||document.createElement('script');
    node.id='merchant-static-schema';node.type='application/ld+json';
    node.textContent=JSON.stringify(data);
    if(!existing)document.head.appendChild(node);
  }

  function pdpImageSizes(){return '(max-width: 980px) calc(100vw - 28px), 58vw'}
  function cardImageSizes(){return '(max-width: 640px) calc(100vw - 28px), (max-width: 980px) calc(50vw - 24px), 30vw'}

  // Use one first-party WebP family for desktop/mobile instead of downloading w1600 everywhere.
  function localResponsiveSources(src){
    if(!src)return null;
    const local=src.match(/^(.*-w)(1600|900|360)(\.webp)$/);
    if(!local)return null;
    return {
      w360:local[1]+'360'+local[3],
      w900:local[1]+'900'+local[3],
      w1600:local[1]+'1600'+local[3]
    };
  }
  function applyResponsiveImage(img,src,sizes=pdpImageSizes()){
    if(!img||!src)return;
    const local=localResponsiveSources(src);
    if(local){
      img.srcset=local.w360+' 360w, '+local.w900+' 900w, '+local.w1600+' 1600w';
      img.sizes=sizes;
    }else{
      img.removeAttribute('srcset');
      img.removeAttribute('sizes');
    }
    if(img.getAttribute('src')!==src)img.src=src;
  }

  // Keep the full-resolution identity, but request only the rendition the browser actually needs.
  function optimizedImageSrc(src,width=1600){
    if(!src)return src;
    try{
      const u=new URL(src,location.origin);
      if(u.hostname==='drive.google.com'&&u.pathname==='/thumbnail'){
        const id=u.searchParams.get('id');
        return window.MaGelleOptimizedImageMap?.[id]?.[String(width)]||src;
      }
    }catch(_){}
    return src;
  }
  function galleryThumbSrc(src){
    if(!src)return src;
    const local=localResponsiveSources(src);
    if(local)return local.w360;
    const cached=optimizedImageSrc(src,360);
    if(cached!==src)return cached;
    try{
      const u=new URL(src,location.origin);
      if(u.hostname==='drive.google.com'&&u.pathname==='/thumbnail'){
        u.searchParams.set('sz','w360');
        return u.href;
      }
    }catch(_){}
    return src;
  }

  function selectDesignPdp(code,updateUrl=true,forceSource=false){
    const info=document.querySelector('.design-variant-pdp');
    if(!info)return;
    code=pdpColor(info,code);if(!code)return;
    const color=COLORS[code]||COLORS.GRA;
    const sizeCode=info.dataset.sizeCode;
    const designCode=info.dataset.designCode;
    const family=familyCode(info);
    const variant=catalogModel?.enabled?catalogModel.products.find(p=>p.design_id===info.dataset.catalogDesignId&&p.color_code===code):null;
    const itemSku=variant?.sku||designSku(family,designCode,sizeCode,code);
    const baseSku=catalogModel?.enabled?itemSku:canonicalSku(family,sizeCode,code);
    info.dataset.selectedSku=itemSku;
    info.dataset.selectedBaseSku=baseSku;
    info.dataset.selectedColor=color.label;

    const sku=document.getElementById('design-selected-sku');if(sku)sku.textContent=itemSku;
    const label=document.getElementById('design-pdp-color-label');if(label)label.textContent=color.label;
    const colorEl=document.getElementById('design-pdp-color');if(colorEl)colorEl.innerHTML='<i class="swatch swatch-'+escapeHtml(color.swatch)+'" '+(color.hex?'style="background:'+escapeHtml(color.hex)+'"':'')+'></i><span>'+escapeHtml(color.label)+'</span>';
    const spec=document.getElementById('design-spec-color');if(spec)spec.textContent=color.label;
    const mainImage=document.getElementById('product-main-image');
    if(mainImage)mainImage.alt=info.dataset.family+' «'+info.dataset.design+'» — '+info.dataset.variantSize+', '+color.label+' — MaGelle';
    info.querySelectorAll('.design-pdp-color').forEach(b=>b.classList.toggle('active',b.dataset.variantColor===code));
    document.querySelectorAll('.mobile-photo-colors button').forEach(b=>{
      b.classList.toggle('active',b.dataset.mobileColor===code);
      b.setAttribute('aria-pressed',String(b.dataset.mobileColor===code));
    });

    const gallery=document.querySelector('[data-design-gallery]');
    if(gallery&&!gallery._staticSourcePhotos){
      gallery._staticSourcePhotos=[...gallery.querySelectorAll('[data-gallery-src]')].map(n=>n.dataset.gallerySrc).filter(Boolean);
    }
    const modelDesign=gallery&&catalogModel?.enabled?catalogModel.designs.find(d=>d.id===info.dataset.catalogDesignId):null;
    if(gallery&&catalogModel?.enabled&&modelDesign){
      const d=modelDesign;
      const staticVariantSrc=info.dataset['variant'+code[0]+code.slice(1).toLowerCase()]||'';
      const staticSourcePhotos=(code===gallery.dataset.photoColor)?(gallery._staticSourcePhotos||[]):[];
      const sourcePhotos=(d?.source_color===code&&d?.source_photo_urls?.length)?d.source_photo_urls:staticSourcePhotos;
      const apiPhotos=sourcePhotos.length?sourcePhotos:(variant?.photo_urls?.length?variant.photo_urls:[]);
      const rawPhotos=((info.dataset.designCode==="KAR" || (familyCode(info)==="SF" && info.dataset.designCode==="BUR")) && staticVariantSrc && code!=="CHO")?[staticVariantSrc]:(apiPhotos.length?[...apiPhotos]:staticVariantSrc?[staticVariantSrc]:[]);
      const dimensionPhoto=gallery.dataset.dimensionPhoto||'';
      const photos=[...new Set(rawPhotos.map(u=>optimizedImageSrc(u,1600)))];
      if(photos.length&&dimensionPhoto&&!photos.includes(dimensionPhoto))photos.push(dimensionPhoto);
      const main=document.getElementById('product-main-image'),ph=document.getElementById('design-photo-placeholder');
      if(main){main.hidden=!photos.length;if(photos.length)applyResponsiveImage(main,photos[0],pdpImageSizes());}
      if(ph){ph.hidden=!!photos.length;const label=ph.querySelector('strong');if(label)label.textContent=color.label;}
      const thumbs=gallery.querySelector('.thumbs');
      gallery.classList.toggle('single-photo',photos.length<=1);
      if(thumbs){
        thumbs.hidden=false;
        thumbs.innerHTML=photos.map((src,i)=>`<button type="button" class="photo-thumb ${i===0?'active':''}" data-catalog-photo="${escapeHtml(src)}"><img src="${escapeHtml(galleryThumbSrc(src))}" loading="lazy" decoding="async" alt="${escapeHtml(src===dimensionPhoto?(gallery.dataset.dimensionLabel||'Габарити композиції'):(color.label+' · фото '+(i+1)))}"></button>`).join('');
        thumbs.style.display=photos.length>1?'':'none';
        const first=thumbs.querySelector('[data-catalog-photo]');
        if(first)setGalleryButton(gallery,first);
      }
      refreshGalleryNav(gallery);
      const desc=info.querySelector('.product-description');if(desc)desc.textContent=variant?.description_ua||d?.description_ua||'';
      let specs=document.querySelector('.catalog2-specs');if(!specs){specs=document.createElement('div');specs.className='catalog2-specs';info.append(specs);}
      const values=[['Габарити',info.querySelector('.product-dimensions')?'':(variant?.dimensions||d?.dimensions)],['Склад',variant?.composition||d?.composition]];
      specs.innerHTML='<dl>'+values.filter(([,v])=>v).map(([k,v])=>`<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`).join('')+'</dl>';
      const oldSpecs=document.querySelector('.specs-section');if(oldSpecs)oldSpecs.hidden=true;
    }else if(gallery){
      const photoColor=gallery.dataset.photoColor||'';
      const main=document.getElementById('product-main-image');
      const ph=document.getElementById('design-photo-placeholder');
      const phLabel=document.getElementById('design-photo-placeholder-label');
      const thumbs=gallery.querySelector('.thumbs');
      const variantSrc=info.dataset['variant'+code[0]+code.slice(1).toLowerCase()]||'';
      const showPhoto=!!main && (!!variantSrc || (forceSource && code===photoColor) || code===photoColor);
      if(main && variantSrc)applyResponsiveImage(main,variantSrc,pdpImageSizes());
      if(main)main.hidden=!showPhoto;
      if(ph){ph.hidden=showPhoto;if(phLabel)phLabel.textContent=color.label}
      if(thumbs)thumbs.style.display=(showPhoto&&code===photoColor)?'':'none';
    }

    if(updateUrl){
      const url=new URL(location.href);url.searchParams.set('color',code);history.replaceState({},'',url);
    }
    applyPdpProduct(info,itemSku,baseSku);
    trackViewItem(activeProducts.get(itemSku)||(!catalogModel?.enabled?activeProducts.get(baseSku):null));
    if(catalogModel?.enabled)updateExactSchema(variant,code,info);
  }

  function initDesignPdp(){
    const info=document.querySelector('.design-variant-pdp');if(!info)return;
    const requested=new URL(location.href).searchParams.get('color')||info.dataset.defaultColor||'GRA';
    const initial=pdpColor(info,requested);
    info.dataset.sourcePreview='1';
    const gallery=document.querySelector('[data-design-gallery]');
    const mainPhoto=gallery?.querySelector('.product-main-photo');
    if(gallery && mainPhoto && !gallery.querySelector('.mobile-photo-colors')){
      const panel=document.createElement('div');
      panel.className='mobile-photo-colors';
      panel.setAttribute('aria-label','Колір вази');
      info.querySelectorAll('.design-pdp-color').forEach(original=>{
        const code=original.dataset.variantColor;
        const color=COLORS[code];if(!color)return;
        const btn=document.createElement('button');
        btn.type='button';btn.dataset.mobileColor=code;
        btn.setAttribute('aria-label',color.label);
        btn.title=color.label;
        btn.innerHTML='<i class="swatch swatch-'+color.swatch+'"></i><span>'+color.label+'</span>';
        btn.addEventListener('click',()=>original.click());
        panel.appendChild(btn);
      });
      mainPhoto.insertAdjacentElement('afterend',panel);
    }
    info.querySelectorAll('.design-pdp-color').forEach(btn=>btn.addEventListener('click',()=>{
      info.dataset.sourcePreview='0';
      selectDesignPdp(btn.dataset.variantColor,true,false);
    }));
    selectDesignPdp(initial,false,initial===(document.querySelector('[data-design-gallery]')?.dataset.photoColor||''));
  }

  function skuFromPdp(){
    const info=document.querySelector('.sku-pdp');
    if(info?.dataset.selectedBaseSku)return info.dataset.selectedBaseSku;
    const values=[...document.querySelectorAll('.sku-identity strong')];
    return values.map(x=>x.textContent.trim()).find(x=>/^MG-[A-Z0-9-]+$/.test(x))||'';
  }

  // Prefer an exact-color multi-photo gallery for the initial storefront view.
  // Respect explicit buyer choice and the static Merchant pilot landing identity.
  function preferredGalleryColor(d){
    if(!d || !catalogModel?.enabled)return d?.default_color||'GRA';
    const variants=catalogModel.products.filter(p=>p.design_id===d.id);
    const count=(code)=>{
      const variant=variants.find(p=>p.color_code===code);
      return Math.max(variant?.photo_urls?.length||0,d.source_color===code?(d.source_photo_urls?.length||0):0);
    };
    if(count(d.default_color)>=2)return d.default_color;
    if(d.source_color&&count(d.source_color)>=2)return d.source_color;
    return variants.find(p=>count(p.color_code)>=2)?.color_code||d.default_color||'GRA';
  }

  function annotateGalleryChoices(){
    if(!catalogModel?.enabled)return;
    const designFor=el=>{
      const id=el?.dataset?.catalogDesignId;
      return (id&&catalogModel.designs.find(d=>d.id===id))
        ||catalogModel.designs.find(d=>d.family_code===familyCode(el)&&d.code===el?.dataset?.designCode&&d.size_code===el?.dataset?.sizeCode);
    };
    const mark=(btn,count)=>{
      if(!btn||count<2)return;
      btn.classList.add('gallery-source-color');
      btn.dataset.galleryCount=String(count);
      let badge=btn.querySelector('.gallery-photo-count');
      if(!badge){badge=document.createElement('small');badge.className='gallery-photo-count';btn.appendChild(badge);}
      badge.innerHTML='<span class="gallery-photo-label">Галерея · </span>'+count+' фото';
      const colorLabel=btn.querySelector(':scope > span')?.textContent?.trim()||btn.getAttribute('aria-label')||'';
      btn.setAttribute('aria-label',colorLabel+' · Галерея, '+count+' фото');
      btn.title='Базовий колір · Галерея · '+count+' фото';
    };
    document.querySelectorAll('.design-variant-card').forEach(card=>{
      const d=designFor(card),count=[...new Set(d?.source_photo_urls||[])].length;
      if(!d?.source_color||count<2)return;
      mark(card.querySelector('.pilot-color[data-variant-color="'+d.source_color+'"]'),count);
    });
    const info=document.querySelector('.design-variant-pdp');
    if(info){
      const d=designFor(info);
      const gallery=document.querySelector('[data-design-gallery]');
      const staticColor=gallery?.dataset.photoColor||'';
      const staticSources=(gallery?._staticSourcePhotos?.length)
        ?gallery._staticSourcePhotos
        :[...gallery?.querySelectorAll('[data-gallery-src]')||[]].map(n=>n.dataset.gallerySrc).filter(Boolean);
      const staticCount=[...new Set(staticSources)].length;
      if(staticColor&&staticCount>=2){
        mark(info.querySelector('.design-pdp-color[data-variant-color="'+staticColor+'"]'),staticCount);
        mark(document.querySelector('.mobile-photo-colors button[data-mobile-color="'+staticColor+'"]'),staticCount);
      }
      const apiCount=[...new Set(d?.source_photo_urls||[])].length;
      if(d?.source_color&&apiCount>=2&&d.source_color!==staticColor){
        mark(info.querySelector('.design-pdp-color[data-variant-color="'+d.source_color+'"]'),apiCount);
        mark(document.querySelector('.mobile-photo-colors button[data-mobile-color="'+d.source_color+'"]'),apiCount);
      }
    }
  }
  function applyProductData(products){
    activeProducts=new Map(products.map(p=>[p.sku,p]));
    if(products.some(p=>p?.bf_promo))showBlackFridayBanner();
    products.forEach(p=>(p.aliases||[]).forEach(alias=>activeProducts.set(alias,p)));
    document.querySelectorAll('.product-card[data-sku]:not(.sku-card)').forEach(card=>{
      showPrice(card.querySelector('.product-meta>b'),activeProducts.get(card.dataset.sku));
    });
    document.querySelectorAll('.sku-card:not(.design-variant-card)').forEach(card=>{
      const sku=card.dataset.sku||card.dataset.name?.match(/MG-[A-Z0-9-]+/)?.[0];
      const p=activeProducts.get(sku);
      const meta=card.querySelector('.product-meta');if(!meta)return;
      let price=meta.querySelector(':scope > b');if(!price){price=document.createElement('b');price.className='api-price';meta.append(price)}
      showPrice(price,p);
      card.classList.toggle('api-active-product',!!(p&&Number(p.price_uah)>0));
    });
    document.querySelectorAll('.design-variant-card').forEach(card=>{
      if(catalogModel?.enabled && card.dataset.sourcePreview==='1'){
        const d=catalogModel.designs.find(d=>d.family_code===familyCode(card)&&d.code===card.dataset.designCode&&d.size_code===card.dataset.sizeCode);
        if(d){
          card.dataset.catalogDesignId=d.id;
          // Existing catalog cards are static HTML. Hydrate exact color photos from Admin 2.0
          // without overwriting already-approved static images for other designs.
          catalogModel.products.filter(p=>p.design_id===d.id).forEach(p=>{
            const key='variant'+p.color_code[0]+p.color_code.slice(1).toLowerCase();
            if(!card.dataset[key]&&p.photo_urls?.[0])card.dataset[key]=p.photo_urls[0];
          });
        }
        const preferred=preferredGalleryColor(d);
        if(preferred && card.querySelector('.pilot-color[data-variant-color="'+preferred+'"]')){
          card.dataset.defaultColor=preferred;
          card.dataset.color=preferred;
          if(d?.source_color===preferred && d.source_photo_urls?.length){
            card.dataset.photoColor=preferred;
            if(!card.dataset.photoSrc)card.dataset.photoSrc=d.source_photo_urls[0];
          }
        }
      }
      renderDesignCard(card,card.dataset.color||card.dataset.defaultColor||'GRA',false,card.dataset.sourcePreview==='1');
    });
    const designInfo=document.querySelector('.design-variant-pdp');
    if(designInfo){
      const code=new URL(location.href).searchParams.get('color')||designInfo.dataset.defaultColor||'GRA';
      selectDesignPdp(pdpColor(designInfo,code),false,designInfo.dataset.sourcePreview==='1');
    }else{
      const info=document.querySelector('.sku-pdp'),sku=skuFromPdp();
      if(sku&&info){
        const p=activeProducts.get(sku);
        if(p){
          let price=info.querySelector('.price-placeholder');
          if(!price){price=document.createElement('div');price.className='price-placeholder';(info.querySelector('.sku-identity')||info.querySelector('.product-subtitle')||info.querySelector('h1'))?.after(price)}
          showPrice(price,p);
          trackViewItem(p);
        }
      }
    }
    renderCart();
    // Notify checkout when the public product API snapshot is available.
    document.dispatchEvent(new CustomEvent('magelle:cart-change'));
  }

  function refreshBackupPrices(){
    document.querySelectorAll('.product-card[data-sku]:not(.design-variant-card),.sku-card:not(.design-variant-card)')
      .forEach(card=>showPrice(card.querySelector('.product-meta>b'),null));
    document.querySelectorAll('.design-variant-card').forEach(card=>
      renderDesignCard(card,card.dataset.color||card.dataset.defaultColor||'GRA',false,card.dataset.sourcePreview==='1'));
    const info=document.querySelector('.design-variant-pdp');
    if(info)applyPdpProduct(info,info.dataset.selectedSku,info.dataset.selectedBaseSku);
  }

  async function prepareBackupPrices(){
    // The dated snapshot is intentionally short-lived; never treat it as current stock.
    if(Date.now()>=Date.parse('2026-12-23T05:09:00Z'))return;
    try{
      const response=await fetch('/merchant.xml',{cache:'no-store'});
      if(!response.ok)return;
      const xml=new DOMParser().parseFromString(await response.text(),'application/xml');
      if(xml.querySelector('parsererror'))return;
      const ns='http://base.google.com/ns/1.0',prices=new Map();
      for(const item of xml.querySelectorAll('item')){
        const sku=item.getElementsByTagNameNS(ns,'id')[0]?.textContent?.trim();
        const amount=item.getElementsByTagNameNS(ns,'price')[0]?.textContent?.trim();
        if(sku&&/^\d+(?:\.\d{1,2})? UAH$/.test(amount||'')&&Number.parseFloat(amount)>0)
          prices.set(sku,Number.parseFloat(amount));
      }
      if(!prices.size)return;
      backupPrices=prices;
      setTimeout(()=>{
        if(liveCatalogReady)return;
        backupMode=true;
        const banner=document.createElement('p');
        banner.className='outage-price-notice';
        banner.style.cssText='margin:1rem auto;padding:12px 18px;max-width:1100px;background:#f6f0e8;text-align:center;';
        banner.textContent='Тимчасовий збій: ціни орієнтовні, наявність і замовлення уточнюйте за телефоном +380 77 017 97 70.';
        (document.querySelector('.site-header')||document.body.firstElementChild)?.after(banner);
        refreshBackupPrices();
      },4000);
    }catch(_){}
  }
  function useLiveCatalog(){
    liveCatalogReady=true;backupMode=false;
    document.querySelector('.outage-price-notice')?.remove();
  }

  let loadingProducts=false;
  async function loadProducts(){
    if(loadingProducts||liveCatalogReady)return;
    loadingProducts=true;
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    try{
      const modelResponse=await fetch(API_BASE+'/api/catalog',{headers:{Accept:'application/json'},signal:controller.signal});
      if(modelResponse.ok){
        const model=await modelResponse.json();
        if(Array.isArray(model.designs))model.designs=model.designs.map(localizeCatalogRecord);
        if(Array.isArray(model.products))model.products=model.products.map(localizeCatalogRecord);
        if(model.enabled){useLiveCatalog();catalogModel=model;hydrateCatalog(model);annotateGalleryChoices();applyProductData(model.products);document.dispatchEvent(new CustomEvent('magelle:cart-change'));return;}
      }
      const r=await fetch(API_BASE+'/api/products',{headers:{Accept:'application/json'},signal:controller.signal});
      if(!r.ok)return;
      const products=await r.json();
      if(!Array.isArray(products))return;
      useLiveCatalog();applyProductData(products.map(localizeCatalogRecord));
    }catch(_){}finally{clearTimeout(timer);loadingProducts=false;}
  }

  function variantButtons(variants,kind){
    return variants.map(p=>{const c=COLORS[p.color_code];if(!c)return '';return `<button type="button" class="${kind}" data-variant-color="${escapeHtml(p.color_code)}" aria-label="${escapeHtml(c.label)}"><i class="swatch" style="background:${escapeHtml(c.hex||'#777')}"></i><span>${escapeHtml(c.label)}</span></button>`;}).join('');
  }
  function hydrateCatalog(model){
    model.colors.forEach(c=>{COLORS[c.code]={label:c.title_ua,swatch:c.code.toLowerCase(),hex:c.hex};});
    // Approved storefront media is authoritative. The catalog API may lag behind
    // the reviewed 2 bouquets × 5 colors. Never recreate their hero/photo DOM
    // from that API response; use API data for pricing and SKU status only.
    if(document.querySelector('.design-variant-card'))return;
    const reviewedMedia=new Map([...document.querySelectorAll('.design-variant-card')].map(card=>{
      const key=[familyCode(card),card.dataset.designCode,card.dataset.sizeCode].join('|');
      const media={};
      for(const code of Object.keys(COLORS)){
        const value=card.dataset['variant'+code[0]+code.slice(1).toLowerCase()];
        if(value)media[code]=value;
      }
      if(card.dataset.photoColor&&card.dataset.photoSrc&&!media[card.dataset.photoColor])media[card.dataset.photoColor]=card.dataset.photoSrc;
      return [key,media];
    }));
    const variantsFor=d=>model.products.filter(p=>p.design_id===d.id);
    const cardFor=d=>{
      const variants=variantsFor(d),selected=variants.some(p=>p.color_code===d.default_color)?d.default_color:(variants[0]?.color_code||d.default_color||'GRA');
      const url=d.pdp_url||('/product.html?design='+encodeURIComponent(d.id));
      const link=url+(url.includes('?')?'&':'?')+'color='+selected;
      const fallback=reviewedMedia.get([d.family_code,d.code,d.size_code].join('|'))||{};
      const photos=Object.fromEntries(variants.map(p=>['data-variant-'+p.color_code.toLowerCase(),fallback[p.color_code]||p.photo_urls?.[0]||'']));
      const attr=Object.entries(photos).map(([k,v])=>k+'="'+escapeHtml(v)+'"').join(' ');
      const selectedVariant=variants.find(p=>p.color_code===selected);
      const src=fallback[selected]||selectedVariant?.photo_urls?.[0]||d.source_photo_urls?.[0]||'';
      return `<article class="product-card sku-card filter-item design-variant-card" data-catalog-design-id="${escapeHtml(d.id)}" data-size="${d.size_code==='DEL'?'S':d.size_code==='VYR'?'M':escapeHtml(d.size_code)}" data-size-code="${escapeHtml(d.size_code)}" data-collection="${escapeHtml(d.collection)}" data-name="${escapeHtml(d.series+' '+d.title_ua+' '+d.size_name+' '+variants.map(p=>p.color).join(' '))}" data-family="${escapeHtml(d.series)}" data-family-code="${escapeHtml(d.family_code)}" data-design="${escapeHtml(d.title_ua)}" data-design-code="${escapeHtml(d.code)}" data-variant-size="${escapeHtml(d.size_name)}" data-default-color="${escapeHtml(selected)}" data-photo-color="${escapeHtml(d.source_color)}" data-photo-src="${escapeHtml(d.source_photo_urls?.[0]||'')}" data-available-colors="${escapeHtml(variants.map(p=>p.color_code).join(','))}" data-pdp-url="${escapeHtml(url)}" ${attr}>
      <a href="${escapeHtml(link)}" class="product-photo sku-photo pilot-hero-link"><div class="pilot-hero-media"><div class="pilot-media-stage"><div class="pilot-media-face pilot-media-front"><img src="${escapeHtml(src)}" alt="${escapeHtml(d.series+' «'+d.title_ua+'»')}" loading="lazy" ${src?'':'hidden'}></div><div class="pilot-media-face pilot-media-back pilot-card-placeholder"><div><strong>${escapeHtml(COLORS[selected]?.label)}</strong><small>Фото готуємо</small></div></div></div></div></a>
      <div class="pilot-variant-picker" aria-label="Колір вази">${variantButtons(variants,'pilot-color')}</div><div class="product-meta"><div><small>${escapeHtml(d.size_name)}</small><h3><span class="catalog-title-name">${escapeHtml(d.series)} «${escapeHtml(d.title_ua)}» —</span><span class="catalog-title-size">${escapeHtml(d.size_name)}</span></h3><span class="pilot-selected-color"></span></div><b class="api-price price-pending">Ціну уточнюємо</b></div></article>`;
    };
    const catalogMain=document.querySelector('.catalog-main');
    if(catalogMain){
      catalogMain.querySelectorAll('.family-block').forEach(n=>n.remove());
      let section=null,last=null;
      model.designs.forEach(d=>{if(last!==d.collection){section=document.createElement('section');section.className='family-block';section.innerHTML=`<div class="family-heading"><h2>${escapeHtml(d.series)}</h2></div><div class="product-grid catalog-grid paired-grid"></div>`;catalogMain.append(section);last=d.collection;}section.querySelector('.product-grid').insertAdjacentHTML('beforeend',cardFor(d));});
    }else{
      const cards=document.querySelectorAll('.design-variant-card');
      if(cards.length){const collection=cards[0].dataset.collection,grid=cards[0].parentElement;grid.innerHTML=model.designs.filter(d=>d.collection===collection).map(cardFor).join('');}
    }
    initDesignCards();
    const colors=document.getElementById('filter-color');if(colors)colors.innerHTML='<option value="">Усі</option>'+model.colors.map(c=>`<option value="${escapeHtml(c.code)}">${escapeHtml(c.title_ua)}</option>`).join('');
    const collections=document.getElementById('filter-collection');if(collections){const seen=new Map(model.designs.map(d=>[d.collection,d.series]));collections.innerHTML='<option value="">Усі</option>'+[...seen].map(([k,v])=>`<option value="${escapeHtml(k)}">${escapeHtml(v)}</option>`).join('');}
    const sizes=document.getElementById('filter-size');if(sizes){const seen=new Map(model.designs.map(d=>[d.size_code==='DEL'?'S':d.size_code==='VYR'?'M':d.size_code,d.size_name]));sizes.innerHTML='<option value="">Усі</option>'+[...seen].map(([k,v])=>`<option value="${escapeHtml(k)}">${escapeHtml(v)}</option>`).join('');}
    const info=document.querySelector('.design-variant-pdp');
    if(info){
      const requested=new URL(location.href).searchParams.get('design');
      const d=model.designs.find(d=>requested?d.id===requested:d.code===info.dataset.designCode&&d.family_code===familyCode(info)&&d.size_code===info.dataset.sizeCode);
      if(d){
        Object.assign(info.dataset,{catalogDesignId:d.id,family:d.series,familyCode:d.family_code,design:d.title_ua,designCode:d.code,sizeCode:d.size_code,variantSize:d.size_name,defaultColor:document.getElementById('merchant-static-schema')?(info.dataset.defaultColor||d.default_color):preferredGalleryColor(d)});
        const h1=info.querySelector('h1');if(h1)h1.textContent=d.series+' «'+d.title_ua+'» — '+d.size_name;
        document.title=d.series+' «'+d.title_ua+'» — '+d.size_name+' — MaGelle';
        const picker=info.querySelector('.design-pdp-colors .color-options');if(picker)picker.innerHTML=variantButtons(variantsFor(d),'color-option design-pdp-color');
        document.querySelector('.mobile-photo-colors')?.remove();initDesignPdp();
      }
    }
    document.dispatchEvent(new CustomEvent('magelle:catalog-refresh'));
  }

  window.MaGelleStore={getCart,saveCart,setQty,money,cartUnitPrice,eligibleQty,API_BASE,escapeHtml,productForItem,getProducts:()=>activeProducts,trackBeginCheckout,trackOrderRequest,getAnalyticsClientId};
  initDesignCards();
  initDesignPdp();
  updateCartCount();
  renderCart();
  prepareBackupPrices();
  loadProducts();
  setInterval(()=>{if(!liveCatalogReady)loadProducts()},60000);
})();
