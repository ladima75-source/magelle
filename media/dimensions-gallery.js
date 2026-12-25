/* Pendant dimension card: preserve the ordinary gallery during cached app.js refreshes. */
(() => {
  const gallery=document.querySelector('[data-design-gallery][data-dimension-photo]');
  const thumbs=gallery?.querySelector('.thumbs');
  const photo=gallery?.dataset.dimensionPhoto;
  if(!thumbs||!photo)return;
  const label=gallery.dataset.dimensionLabel||'Габарити композиції';
  const ensure=()=>{
    const buttons=[...thumbs.querySelectorAll('[data-gallery-src],[data-catalog-photo]')];
    const source=b=>b.dataset.catalogPhoto||b.dataset.gallerySrc;
    if(!buttons.some(b=>source(b)!==photo))return;
    if(!buttons.some(b=>source(b)===photo)){
      const btn=document.createElement('button');
      btn.type='button';btn.className='photo-thumb';btn.dataset.catalogPhoto=photo;btn.setAttribute('aria-label',label);
      const image=document.createElement('img');image.src=photo;image.alt=label;image.loading='lazy';image.decoding='async';
      btn.append(image);thumbs.append(btn);
    }
    thumbs.hidden=false;
    if(thumbs.style.display==='none')thumbs.style.display='';
    gallery.classList.remove('single-photo');
    gallery.classList.add('has-multiple-photos');
    const nav=gallery.querySelector('.gallery-nav');if(nav)nav.hidden=false;
  };
  new MutationObserver(ensure).observe(thumbs,{childList:true});
  ensure();
})();
