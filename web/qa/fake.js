const {chromium,devices}=require('playwright');
const now=Date.now(), iso=d=>new Date(now-d*864e5).toISOString();
const id=i=>`${String(i).padStart(8,'0')}-0000-4000-8000-000000000000`;
const titles=['Desarrollador backend Python','Técnico de sistemas','Desarrollador Full Stack React y Node.js con experiencia en arquitecturas de microservicios en la nube (AWS)','Administrador de redes','Analista de datos','Soporte IT N2','DevOps Engineer','Programador Java junior'];
const cos=['Acme','Indra','NTT Data','Capgemini','','Telefónica Global Solutions Iberia Sociedad Anónima'];
const srcs=['LinkedIn','InfoJobs','Indeed','Tecnoempleo','Remotive'], locs=['Sevilla','Madrid (Híbrido)','Remoto','Málaga'], st=['Nuevo','Nuevo','Nuevo','Nuevo','Nuevo','Interesado','Aplicado','Entrevista','Oferta','Rechazado'];
function make(n){return Array.from({length:n},(_,i)=>({id:id(i+1),title:titles[i%8],company:cos[i%6],location:locs[i%4],source:srcs[i%5],status:i<40?st[i%10]:'Nuevo',archived:i%23===22,archiveReason:i%23===22?'Archivada a mano':'',createdAt:iso(i%60),score:i%17===16?null:95-(i*7)%70,mode:['Presencial','Híbrido','Remoto','Presencial'][i%4],salary:i%3?0:24000+(i%10)*2000,salaryMax:0,salaryEstimated:i%6===0,hourly:'',tech:['Python','React','Docker','SQL','AWS'].slice(0,1+i%5),experience:i%4===0?null:i%4,closed:false,lastSeen:iso(0),internship:i%29===0}));}
const base={name:'Lucía Muñoz',contact:'lucia@example.com | Sevilla',summary:'Desarrolladora backend con Python.',experience:[{id:'e1',role:'Desarrolladora',company:'Acme',period:'2022 - 2024',bullets:['Desarrollo de APIs en Python','Reduje tiempos']}],education:[{id:'d1',degree:'CFGS ASIR',institution:'IES Sur',year:'2021'}],skills:[{category:'Backend',items:['Python','FastAPI']}],projects:[{id:'p1',name:'Tienda',description:'Tienda web con React'}]};
const desc='Buscamos una persona para el equipo de plataforma. '.repeat(30);
async function fake(page,{n=600}={}){
  const jobs=make(n), log=[], apps={}; let docs=[], cfg={}, tg={configured:true,connected:false,min_score:80,link:'https://t.me/x?start=1'}, run=null;
  for(const j of jobs){ if(j.status==='Aplicado') apps[j.id]={since:iso(10),applied_at:iso(10)}; }
  const dv=(kind,body)=>({id:id(900+docs.length),job_id:id(1),kind,version:docs.filter(d=>d.kind===kind).length+1,origin:body.action==='generate'?'gemini':body.action==='adjust'?'adjust':body.action==='restore'?'restore':'edit',language:body.language||'es',instruction:body.instruction||null,created_at:iso(0),content:body.content||(kind==='cv'?base:{paragraphs:['Hola, me interesa el puesto.','Un saludo.']}),claims:[],missing_skills:['Kubernetes'],outdated:false,untranslated:false});
  await page.route('**/api/**',async route=>{
    const r=route.request(), u=new URL(r.url()), p=u.pathname, m=r.method(); let body={}; try{body=r.postDataJSON()||{}}catch{}
    log.push(m+' '+p+u.search+(m!=='GET'?' '+JSON.stringify(body).slice(0,160):''));
    const ok=(o,s=200)=>route.fulfill({status:s,contentType:'application/json',body:JSON.stringify(o)});
    let x;
    if(p==='/api/jobs'&&m==='GET'){const part=+u.searchParams.get('part');return ok({jobs:jobs.filter((_,i)=>i%4===part)});}
    if(p==='/api/jobs'){const j={...jobs[0],id:id(9999),title:body.title};jobs.push(j);return ok({id:j.id});}
    if(p==='/api/panel') return m==='GET'?ok({workflow:cfg,applications:apps,internships:true,schedule:{next_run_at:iso(-1),enabled:true},runs:[{id:'r1',status:'completed',started_at:iso(1),finished_at:iso(0.98),stats:{found:300,new:12,analyzed:12},errors:[]},{id:'r2',status:'failed',started_at:iso(2),finished_at:iso(1.99),stats:null,errors:['Gemini sin cuota']}],skills:['Python','SQL']}):ok({ok:true});
    if(p==='/api/workflows'){ if(m==='POST'){run={id:'r9',status:'queued',started_at:new Date().toISOString(),finished_at:null,stats:null,errors:null};return ok({run});} return ok({run,schedule:{next_run_at:iso(-1),enabled:true}});}
    if(p==='/api/replies') return ok({statuses:Object.fromEntries(body.mails.map(m=>[m.id,'Entrevista']))});
    if(p==='/api/jobs/check') return ok({states:{},checkedAt:iso(0)});
    if(p==='/api/jobs/refilter') return ok({archived:3,restored:1,reasons:[{name:'Fuera de tus ubicaciones',count:3}]});
    if(p==='/api/telegram'){ if(m==='POST'){ if(body.action==='connect')tg.connected=true; if(body.action==='disconnect')tg.connected=false; if(body.action==='min_score')tg.min_score=body.value;} return ok(tg);}
    if(p==='/api/profile') return ok({workflow:(cfg=body.workflow),schedule:{next_run_at:iso(-1),enabled:body.enabled}});
    if(p==='/api/learn') return ok({hasCv:true,offers:40,learn:[{name:'Docker',count:20,essential:8,only:3,examples:[{title:'DevOps',company:'Acme'}]},{name:'AWS',count:11,essential:0,only:0,examples:[]}],prove:[{name:'SQL',count:9,essential:2,only:0,examples:[]}]});
    if(x=p.match(/^\/api\/jobs\/([^/]+)\/documents$/)){ const j=jobs.find(j=>j.id===x[1])||jobs[0]; if(m==='POST'){const kind=body.kind||'cv'; if(body.action==='confirm_fact') return ok({}); const d=dv(kind,body); docs.unshift(d); return ok({document:d});} return ok({job:{id:j.id,title:j.title,company:j.company,tech:j.tech},base:{content:base,facts:[],hasPhoto:false},versions:docs,offerText:desc+' Envía tu CV a rrhh@acme.es'});}
    if(x=p.match(/^\/api\/jobs\/([^/]+)\/answers$/)) return ok({answers:m==='POST'?[{question:body.question||'¿Por qué nosotros?',answer:'Porque encaja con mi experiencia.',claims:[]}]:[]});
    if(x=p.match(/^\/api\/jobs\/([^/]+)\/interview$/)) return ok(body?.answer?{feedback:{score:7,good:['Clara'],improve:['Pon un ejemplo'],better:'He hecho APIs REST.',claims:[]}}:{interview:{technical_questions:[{question:'¿Qué es REST?',answer:'Un estilo.'}],behavioral_questions:[],key_topics:['APIs'],preparation_tips:['Repasa']}});
    if(x=p.match(/^\/api\/jobs\/([^/]+)\/summary$/)) return ok({summary:'Desarrollarás APIs en el equipo de plataforma. Híbrido en Sevilla, 30.000 €.\nBuscan: alguien con Python, SQL y ganas de aprender.'});
    if(x=p.match(/^\/api\/jobs\/([^/]+)\/company$/)) return ok({research:{name:'Acme',about:'Hace software.',news:[{title:'Acme crece',link:'https://example.com',source:'Diario',date:iso(3)}]}});
    if(x=p.match(/^\/api\/jobs\/([^/]+)$/)){ const j=jobs.find(j=>j.id===x[1]); if(!j) return ok({error:'Esta oferta ya no existe.'},404); if(m==='PATCH'){ if(body.status){j.status=body.status; apps[j.id]={...apps[j.id],since:iso(0)};} if(body.archived!==undefined)j.archived=body.archived; if(body.interview_at!==undefined)apps[j.id]={...apps[j.id],interview_at:body.interview_at}; if(body.followed)apps[j.id]={...apps[j.id],followed_at:iso(0)}; return ok({ok:true,application:apps[j.id]});} return ok({job:{status:j.status,description:desc,canonical_url:'https://example.com/oferta',advice:'Destaca Python.',experience:2,affinity:70,requirements:[{text:'Python',essential:true,met:true,evidence:'APIs en Python'},{text:'Kubernetes',essential:true,met:false}]},hasDocuments:false});}
    if(p.startsWith('/api/documents/')) return route.fulfill({status:200,headers:{'content-type':'application/pdf','content-disposition':'attachment; filename="cv.pdf"'},body:'%PDF-1.4'});
    if(p==='/api/base-cv/github') return ok({username:'demo',repos:[{id:'gh-1',name:'repo',url:'https://github.com/x/repo',description:'Un repo'}],tech:[{name:'TypeScript',repos:['repo']}]});
    if(p.startsWith('/api/base-cv')) return ok(m==='GET'?{confirmed:{content:base,photo_path:null},draft:null,hasStoredCv:true}:{warnings:[]});
    return ok({error:'sin simular '+p},500);
  });
  return {jobs,log};
}
const cookie={name:'sb-localhost-auth-token',value:JSON.stringify({access_token:'a.'+Buffer.from('{"exp":9999999999,"sub":"00000000-0000-4000-8000-000000000001"}').toString('base64url')+'.b',refresh_token:'r',expires_at:9999999999,expires_in:3600,token_type:'bearer',user:{id:'00000000-0000-4000-8000-000000000001',email:'prueba@example.com'}}),domain:'localhost',path:'/'};
async function open(browser,vp,opts={}){
  const ctx=await browser.newContext({...vp,locale:'es-ES',acceptDownloads:true,permissions:['clipboard-write','clipboard-read']}); await ctx.addCookies([cookie]);
  const page=await ctx.newPage(), errors=[];
  page.on('console',m=>m.type()==='error'&&errors.push(m.text().slice(0,200))); page.on('pageerror',e=>errors.push('PAGE '+e.message.slice(0,200)));
  // Google y Gmail falsos: un correo de Acme que convoca a entrevista.
  await page.route('https://accounts.google.com/**',r=>r.fulfill({contentType:'text/javascript',body:'window.google={accounts:{id:{initialize(){},renderButton(){},prompt(){}},oauth2:{initTokenClient:o=>({requestAccessToken:()=>o.callback({access_token:"t"})}),hasGrantedAllScopes:()=>true}}}'}));
  await page.route('https://gmail.googleapis.com/**',r=>r.fulfill({contentType:'application/json',body:JSON.stringify(/messages\/m1/.test(r.request().url())?{internalDate:String(now),payload:{mimeType:'text/plain',body:{data:Buffer.from('Hola, en Acme queremos entrevistarte.').toString('base64url')},headers:[{name:'From',value:'Acme <rrhh@acme.es>'},{name:'Subject',value:'Entrevista en Acme'}]}}:{messages:[{id:'m1'}]})}));
  const f=await fake(page,opts); return {ctx,page,errors,...f};
}
const VPS={movil:{viewport:{width:360,height:740},isMobile:true,hasTouch:true,deviceScaleFactor:2},pc:{viewport:{width:1440,height:900}}};
module.exports={chromium,open,VPS,id};
