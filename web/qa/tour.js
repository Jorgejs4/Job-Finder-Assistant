const {chromium,open,VPS}=require('./fake');
const TABS=['active','today','applications','unanalyzed','archived','stats','learn','runs','settings'];
(async()=>{const b=await chromium.launch();
for(const [name,vp] of Object.entries(VPS)){ const {page,errors}=await open(b,vp);
  const go=async(url,label)=>{const t=Date.now();await page.goto('http://localhost:3000'+url);await page.waitForLoadState('networkidle');await page.waitForTimeout(500);
    const m=await page.evaluate(()=>{const W=innerWidth,wide=[],small=[];for(const e of document.querySelectorAll('body *')){const r=e.getBoundingClientRect();if(!r.width)continue;if(r.right>W+1&&!e.closest('.board,.table-wrap'))wide.push(e.tagName+'.'+e.className+' '+Math.round(r.right));if(e.matches('button,a,select,input:not([type=file]):not([type=range]),summary')&&(r.height<32)&&getComputedStyle(e).visibility!=='hidden')small.push((e.innerText||e.getAttribute('aria-label')||e.tagName).slice(0,25)+' '+Math.round(r.height));}return{sw:document.documentElement.scrollWidth,W,wide:wide.slice(0,5),small:[...new Set(small)].slice(0,12)}});
    if(m.wide.length||m.sw>m.W){process.exitCode=1;console.log('FALLO',name,label,'se sale de la pantalla',m.sw,JSON.stringify(m.wide));}
    if(name==='movil'&&m.small.length)console.log('aviso',label,'botones pequeños',JSON.stringify(m.small));if(label)await page.screenshot({path:`${__dirname}/out/${name}-${label}.png`});};
  for(const t of TABS) await go(t==='active'?'/':'/?tab='+t,t);
  await go('/mi-cv','micv'); await go('/ofertas/00000001-0000-4000-8000-000000000000/solicitar?crear','solicitar'); await go('/ofertas/00000001-0000-4000-8000-000000000000/cv','studio');
  await go('/'); await page.locator('.offer').first().click(); await page.waitForTimeout(700); await page.screenshot({path:`${__dirname}/out/${name}-detalle.png`});
  if(errors.length){process.exitCode=1;console.log('FALLO',name,'errores',[...new Set(errors)].slice(0,6));}
}
await b.close();})();
