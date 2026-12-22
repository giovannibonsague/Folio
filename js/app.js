/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
pdfjsLib.GlobalWorkerOptions.workerSrc='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

// ═══ STATE ═══
let allFiles=[],allFolders=[];
let currentFolderId=null;
let navCollapsed=false;
let curPage=document.body.dataset.page;
const PAGE_URLS={dashboard:'index.html',files:'files.html',history:'history.html',account:'account.html',ai:'ai.html',highlights:'highlights.html',review:'review.html'};
let pdfDoc=null,pdfPage=1,pdfTotal=0,pdfScale=1.5,pdfDataUrl=null,pdfNativeW=0,pdfNativeH=0;
let activeFileId=null,activeFileType=null,activeFileObj=null;
let activeTool=null,drawColor=(()=>{try{return localStorage.getItem('fabliau_color')||'#ffd632'}catch(e){return '#ffd632'}})(),penSize=3,opacity=1;
let isDrawing=false,lastX=0,lastY=0,shapeSnap=null;
let drawCtx=null,pptxDrawCtx=null;
let annotations={};
let pptxSlides=[],pptxCurrent=0,pptxCanvases=[],pptxTexts=[];
let searchResults=[],globalSearchIdx=0,allTextItems={};
let vSidebarOpen=true;
let folderColor='#5599e0';
let selectedAnno=null;
let textStyles={bold:false,italic:false,underline:false};
let loadedFonts=new Set();
let ctxTarget=null,ctxItemType='file';
let dragFileId=null;
let onboardJob='';
let scrollThrottle=null;
let renderingPage=false;
let zoomPercent=100; // base = 100% -> pdfScale computed from this

// DPI-aware rendering: use devicePixelRatio
const DPR=()=>window.devicePixelRatio||1;

const FONTS=[
  'Source Sans 3','Playfair Display','Times New Roman','Georgia','JetBrains Mono',
  'Roboto Slab','Merriweather','Lora','Crimson Text','EB Garamond','Josefin Sans','Raleway',
  'Nunito','Poppins','Montserrat','Open Sans','Libre Baskerville','Cormorant Garamond',
  'DM Serif Display','Bitter','IBM Plex Serif','IBM Plex Mono','Space Mono','Fira Code',
  'Inconsolata','Anton','Bebas Neue','Fjalla One','Oswald','Barlow Condensed','Abril Fatface',
  'Alfa Slab One','Righteous','Patua One','Pacifico','Dancing Script','Sacramento',
  'Great Vibes','Caveat','Kalam','Patrick Hand','Indie Flower','Gochi Hand','Lobster',
  'Lobster Two','Satisfy','Parisienne','Allura','Cinzel','IM Fell English','Permanent Marker',
  'Rock Salt','Special Elite','Courier Prime','Cutive Mono','Bangers','Lilita One','Bowlby One',
  'Passion One','Squada One','Arvo','Cardo','Domine','Poly','Yanone Kaffeesatz','Exo 2',
  'Titillium Web','Varela Round','Quicksand','Spectral','Fraunces','Gloock','Young Serif',
  'Syne','DM Sans','Lexend','Plus Jakarta Sans','Noto Serif','Noto Sans','Literata',
  'Source Serif 4','Libre Franklin','Hind','Mukta','Rozha One','Pirata One','Forum',
  'Philosopher','Martel','Tinos','Neuton','Jost','Manrope','Urbanist','Zodiak','Archivo',
  'Familjen Grotesk','Onest','Be Vietnam Pro','Hanken Grotesk','Bricolage Grotesque',
  'Fredoka','Comfortaa','Nunito Sans','Rubik','Karla','Commissioner','Epilogue','Outfit',
  'Sora','Readex Pro','Calistoga','Rethink Sans','Atkinson Hyperlegible'
];

function populateFonts(){
  const s=document.getElementById('font-sel');
  s.innerHTML=FONTS.map(f=>`<option value="${f}">${f}</option>`).join('');
  s.value='Source Sans 3';
}
populateFonts();

// ═══ NAV ═══
function toggleNav(){if(window.innerWidth<=768){openMobileNav();return}navCollapsed=!navCollapsed;document.getElementById('nav').classList.toggle('collapsed',navCollapsed);toggleNavSaved()}
function openMobileNav(){document.getElementById('nav').classList.add('mobile-open');document.getElementById('nav-overlay').classList.add('open')}
function closeMobileNav(){document.getElementById('nav').classList.remove('mobile-open');document.getElementById('nav-overlay').classList.remove('open')}
function showPage(n){
  closeMobileNav();
  if(n!==curPage){location.href=PAGE_URLS[n];return}
  if(n==='files'){currentFolderId=null;document.getElementById('f-filter').value='all';history.replaceState(null,'','files.html');renderFiles()}
}
function markActiveNav(){
  document.querySelectorAll('.nav-item[data-page],.mob-nav-item[data-page]').forEach(el=>el.classList.toggle('active',el.dataset.page===curPage));
}
function toggleNavSaved(){try{localStorage.setItem('folio_nav_collapsed',navCollapsed?'1':'')}catch(e){}}

// ═══ ACCOUNT ═══
async function doSignOut(){await _FB.signOut(_FB.auth)}
async function updateProfile(){
  const n=document.getElementById('a-name-inp').value.trim();if(!n)return;
  await _FB.updateProfile(_FB.auth.currentUser,{displayName:n});
  updateAcctUI(_FB.auth.currentUser);toast('Profile updated');
}
function updateAcctUI(u){
  if(!u||curPage!=='account')return;
  const n=u.displayName||u.email?.split('@')[0]||'User';
  document.getElementById('a-name').textContent=n;
  document.getElementById('a-email').textContent=u.email;
  document.getElementById('a-name-inp').value=n;
  document.getElementById('a-av').textContent=n[0].toUpperCase();
}

// ═══ ONBOARDING ═══
let obCurrentStep=1;
function showOnboard(){
  document.getElementById('onboard-overlay').classList.add('open');
  // Pre-fill name from auth
  const u=_FB.auth.currentUser;
  if(u?.displayName)document.getElementById('ob-name').value=u.displayName;
  showObStep(1);
}
function showObStep(n){
  obCurrentStep=n;
  document.querySelectorAll('.onboard-step').forEach((el,i)=>el.classList.toggle('active',i+1===n));
  document.querySelectorAll('.onboard-dot').forEach((el,i)=>el.classList.toggle('done',i+1<=n));
}
async function obNext(next){
  if(obCurrentStep===1){
    const name=document.getElementById('ob-name').value.trim();
    if(name&&_FB.auth.currentUser){await _FB.updateProfile(_FB.auth.currentUser,{displayName:name});updateAcctUI(_FB.auth.currentUser)}
  }
  if(obCurrentStep===2&&!onboardJob){toast('Please pick your role');return}
  if(next===3)return finishOnboard();
  showObStep(next);
}
function selectJob(j){
  onboardJob=j;
  document.querySelectorAll('.job-option').forEach(el=>el.classList.toggle('selected',el.dataset.job===j));
  if(uid())dbSet(`users/${uid()}/profile/job`,j);
  const el=document.getElementById('a-job');if(el)el.textContent=`Role: ${j.charAt(0).toUpperCase()+j.slice(1)}`;
}
async function finishOnboard(){
  document.getElementById('onboard-overlay').classList.remove('open');
  toast('Welcome to Fabliau!');
  if(curPage==='dashboard')startTour();
}

// ═══ FIREBASE ═══
function uid(){return window._FB?.auth.currentUser?.uid}
async function dbSet(path,data){const{db,ref,set}=_FB;await set(ref(db,path),data)}
async function dbGet(path){const{db,ref,get}=_FB;const s=await get(ref(db,path));return s.val()}
async function dbPush(path,data){const{db,ref,push,set}=_FB;const r=push(ref(db,path));await set(r,data);return r.key}
async function dbDel(path){const{db,ref,remove}=_FB;await remove(ref(db,path))}

async function loadData(){
  if(!uid())return;
  const{db,ref,onValue}=_FB;
  onValue(ref(db,`users/${uid()}/files`),s=>{
    const d=s.val()||{};
    allFiles=Object.entries(d).map(([id,f])=>({id,...f})).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
    renderDash();updateCounts();
    if(curPage==='files')renderFiles();
    updateStorage();
  });
  onValue(ref(db,`users/${uid()}/folders`),s=>{
    const d=s.val()||{};
    allFolders=Object.entries(d).map(([id,f])=>({id,...f}));
    renderDash();updateCounts();
    if(curPage==='files')renderFiles();
  });
  // Load job for account page
  const job=await dbGet(`users/${uid()}/profile/job`);
  if(job){onboardJob=job;const el=document.getElementById('a-job');if(el)el.textContent=`Role: ${job.charAt(0).toUpperCase()+job.slice(1)}`}
}

// ═══ UPLOAD ═══
let uploadType='pdf';
function openUpload(t){
  uploadType=t;
  document.getElementById('up-title').textContent={pdf:'Add PDF',epub:'Add EPUB',docx:'Add Word document',any:'Add a file'}[t]||'Add PPTX';
  document.getElementById('up-hint').textContent={pdf:'Accepts PDF files',epub:'Accepts EPUB books',docx:'Accepts Word (.docx) files',any:'Accepts PDF, PPTX, Word and EPUB files'}[t]||'Accepts PPTX / PPT files';
  document.getElementById('fi').accept={pdf:'.pdf',epub:'.epub',docx:'.docx',any:'.pdf,.pptx,.ppt,.docx,.epub'}[t]||'.pptx,.ppt';
  document.getElementById('up-prog-wrap').style.display='none';
  document.getElementById('upload-modal').classList.add('open');
}
function closeUpload(){document.getElementById('upload-modal').classList.remove('open')}
function dzOver(e){e.preventDefault();document.getElementById('dz').classList.add('drag')}
function dzLeave(){document.getElementById('dz').classList.remove('drag')}
function dzDrop(e){e.preventDefault();dzLeave();const f=e.dataTransfer.files[0];if(f)processUpload(f)}
function handleFile(e){const f=e.target.files[0];if(f)processUpload(f);e.target.value=''}

async function processUpload(file){
  const ext=file.name.split('.').pop().toLowerCase();
  const type=uploadType!=='any'?uploadType:ext==='pdf'?'pdf':ext==='epub'?'epub':ext==='docx'?'docx':['pptx','ppt'].includes(ext)?'pptx':null;
  if(!type){toast('Choose a PDF, PPTX, Word or EPUB file');return}
  if(uploadType==='pdf'&&ext!=='pdf'){toast('Please select a PDF file');return}
  if(uploadType==='pptx'&&!['pptx','ppt'].includes(ext)){toast('Please select a PPTX file');return}
  if(uploadType==='epub'&&ext!=='epub'){toast('Please select an EPUB file');return}
  if(uploadType==='docx'&&ext!=='docx'){toast('Please select a .docx file');return}

  if(!await FolioPlan.room(file.size))return;

  const pw=document.getElementById('up-prog-wrap');
  const fill=document.getElementById('up-fill');
  const lbl=document.getElementById('up-lbl');
  const mb=document.getElementById('up-mb');
  const pgStatus=document.getElementById('up-pages');
  pw.style.display='block';fill.style.width='2%';lbl.textContent='Reading file…';mb.textContent='';pgStatus.textContent='';

  const totalMB=(file.size/1024/1024).toFixed(2);

  // Use streaming read approach to avoid blocking main thread
  const CHUNK_READ=2*1024*1024; // 2MB read chunks
  let base64='';

  // Read with progress
  await new Promise((res,rej)=>{
    const reader=new FileReader();
    reader.onprogress=ev=>{
      if(ev.lengthComputable){
        const loaded=(ev.loaded/1024/1024).toFixed(2);
        fill.style.width=(2+ev.loaded/ev.total*40)+'%';
        mb.textContent=`${loaded} / ${totalMB} MB`;
        lbl.textContent='Reading file…';
      }
    };
    reader.onload=ev=>{base64=ev.target.result;res()};
    reader.onerror=rej;
    reader.readAsDataURL(file);
  });

  fill.style.width='44%';lbl.textContent='Processing…';mb.textContent=`${totalMB} MB`;
  let pages=0;

  // Count pages for PDF (fast - just get numPages from doc without rendering)
  if(type==='pdf'){
    try{
      const b64raw=base64.split(',')[1]||'';
      const b64=(b64raw+'===').slice(0,Math.ceil(b64raw.length/4)*4);
      const bin=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
      lbl.textContent='Analysing pages…';fill.style.width='50%';
      const doc=await pdfjsLib.getDocument({data:bin,disableFontFace:true,disableRange:true,isEvalSupported:false}).promise;
      pages=doc.numPages;pgStatus.textContent=`${pages} pages total`;
      doc.destroy();
      fill.style.width='60%';
    }catch(e){pgStatus.textContent=''}
  }

  fill.style.width='65%';lbl.textContent='Uploading to cloud…';
  try{
    const id=await FolioPlan.storeFile({name:file.name,type,size:file.size,folderId:currentFolderId||null,...(pages?{pages}:{})},file,(done,total)=>{
      fill.style.width=(65+done/total*34)+'%';lbl.textContent=`Saving… ${Math.round(done/total*100)}%`;
    });
    addHistory(id,file.name,type,'added').catch(()=>{});
  }catch(e){closeUpload();toast(e.message||'Upload failed');return}

  fill.style.width='100%';lbl.textContent='Done!';mb.textContent='';
  pgStatus.textContent='Upload complete';
  setTimeout(()=>closeUpload(),800);
  toast(`${file.name} uploaded`);
}

// ═══ FOLDERS ═══
function openFolderModal(){document.getElementById('folder-name').value='';document.getElementById('folder-modal').classList.add('open');setTimeout(()=>document.getElementById('folder-name').focus(),100)}
function selectFolderColor(el){document.querySelectorAll('.fc-swatch').forEach(s=>s.classList.remove('active'));el.classList.add('active');folderColor=el.dataset.c}
async function createFolder(){
  const n=document.getElementById('folder-name').value.trim();if(!n){toast('Enter a name');return}
  await dbPush(`users/${uid()}/folders`,{name:n,color:folderColor,createdAt:Date.now()});
  document.getElementById('folder-modal').classList.remove('open');toast(`Folder "${n}" created`);
}
async function deleteFolder(id){
  if(!confirm('Delete this folder? Files inside will move to root.'))return;
  await dbDel(`users/${uid()}/folders/${id}`);
  for(const f of allFiles.filter(f=>f.folderId===id))await dbSet(`users/${uid()}/files/${f.id}/folderId`,null);
  toast('Folder deleted');
}
function openFolder(id){
  if(curPage!=='files'){location.href='files.html?folder='+encodeURIComponent(id);return}
  history.replaceState(null,'','files.html?folder='+encodeURIComponent(id));
  document.getElementById('f-filter').value='all';
  currentFolderId=id;
  renderFiles();
}
function updateCounts(){
  const n=document.getElementById('nav-count');
  if(n)n.textContent=allFiles.length+allFolders.length||'';
}

// ═══ DASHBOARD ═══
// Drawn by js/dashboard.js, which only the dashboard page loads.
function renderDash(){if(curPage==='dashboard')window.FolioDash?.render()}

// Long lists load a screenful at a time and fetch more as you scroll.
let filesLimit=30,filesSig='';
function moreOnScroll(host,more){
  host.querySelector('.load-more')?.remove();
  const s=document.createElement('div');s.className='load-more';s.style.cssText='grid-column:1/-1;height:2px';host.append(s);
  const io=new IntersectionObserver(e=>{if(e[0].isIntersecting){io.disconnect();more()}},{rootMargin:'500px'});io.observe(s);
}
const keepShown=(host,count)=>[...host.children].slice(0,count).forEach(c=>{c.style.animation='none'});

// How far into each document you are.
let readProgress={},progressAsked=false;
function loadProgress(then){
  if(progressAsked||!uid())return;
  progressAsked=true;
  dbGet(`users/${uid()}/progress`).then(v=>{readProgress=v||{};then()}).catch(()=>{progressAsked=false});
}
const pagesOf=f=>readProgress[f.id]?.total||f.pages||0;

// ═══ FILES PAGE ═══
function starButton(on,label,run){
  return FolioUI.el('button',{type:'button',class:'star'+(on?' on':''),title:label,'aria-label':label,'aria-pressed':String(!!on),onclick:e=>{e.stopPropagation();run()}},FolioUI.icon('star'));
}
function libraryCard(item,i){
  const {el,icon,day,percent,plural,TYPE_NAMES,typeIcon}=FolioUI;
  const folder=item._type==='folder',type=folder?'folder':item.type;
  const menu=el('button',{type:'button',class:'dots',title:'Options','aria-label':'Options for '+item.name,onclick:e=>{e.stopPropagation();folder?showFolderMenu(e,item.id):showCtxMenu(e,item.id,'file')}},icon('dots'));
  const inside=folder?allFiles.filter(f=>f.folderId===item.id).length:0;
  const pages=folder?0:pagesOf(item);
  const detail=[folder?plural(inside,'item'):pages?plural(pages,(FolioUI.UNITS[item.type]||'Page').toLowerCase()):'',day(item.createdAt)].filter(Boolean).join(' · ');
  const read=folder?0:percent(readProgress[item.id]);
  const bar=el('i');bar.style.width=read+'%';
  const card=el('div',{class:folder?'folder-card':'file-card',tabindex:'0',draggable:folder?null:'true'},
    el('div',{class:'lc-top'},icon(typeIcon(type)),el('span',{class:'chip'},TYPE_NAMES[type]||type),el('span',{class:'spacer'}),
      el('div',{class:'lc-actions'},menu,starButton(item.fav,item.fav?'Remove from favorites':'Add to favorites',()=>folder?toggleFolderFav(item.id):toggleFav(item.id)))),
    el('div',{class:'lc-name',title:item.name},item.name),
    el('div',{class:'lc-meta'},el('span',{class:'m'},(TYPE_NAMES[type]||type).toUpperCase()+' · '),detail),
    folder?el('div',{class:'lc-foot open'},'Open folder →'):el('div',{class:'lc-foot'},el('div',{class:'bar'},bar),el('span',{},read+'%')));
  card.style.setProperty('--i',Math.min(i,12));
  card.onclick=e=>{if(!e.target.closest('button'))folder?openFolder(item.id):openFileById(item.id)};
  card.onkeydown=e=>{if(e.key==='Enter'&&e.target===card)card.click()};
  if(folder){
    card.ondragover=e=>{e.preventDefault();card.classList.add('drag-over')};
    card.ondragleave=()=>card.classList.remove('drag-over');
    card.ondrop=e=>{folderDrop(e,item.id);card.classList.remove('drag-over')};
  }else{
    card.ondragstart=e=>fileDragStart(e,item.id);
    card.oncontextmenu=e=>{e.preventDefault();showCtxMenu(e,item.id,'file')};
  }
  return card;
}
function renderFiles(){
  if(curPage!=='files')return;
  loadProgress(renderFiles);
  const {el,plural}=FolioUI;
  const search=document.getElementById('f-search').value.trim().toLowerCase();
  const filter=document.getElementById('f-filter').value;
  const sort=document.getElementById('f-sort').value;
  const folder=currentFolderId?allFolders.find(f=>f.id===currentFolderId):null;
  const favView=filter==='fav'&&!currentFolderId;
  const title=favView?'Favorites':'All Files';
  document.querySelector('#page-files h1').textContent=title;
  document.getElementById('nav-favs').classList.toggle('active',favView);
  document.querySelector('.nav-item[data-page="files"]').classList.toggle('active',!favView);
  document.getElementById('pg-sub').textContent=plural(allFiles.length,'document')+' · '+plural(allFolders.length,'folder');
  document.getElementById('breadcrumb').replaceChildren(el('button',{type:'button',onclick:()=>{document.getElementById('f-filter').value='all';exitFolder()}},'Library'),el('span',{},'/'),el('span',{},currentFolderId?folder?.name||'Folder':title));

  const grid=document.getElementById('files-grid');
  const folders=!currentFolderId&&['all','folder','fav'].includes(filter)?allFolders.filter(f=>filter!=='fav'||f.fav).map(f=>({...f,_type:'folder'})):[];
  const files=filter==='folder'?[]:allFiles.filter(f=>{
    if(currentFolderId&&f.folderId!==currentFolderId)return false;
    if(filter==='fav')return f.fav;
    return filter==='all'||f.type===filter;
  });
  const items=[...folders,...files].filter(x=>!search||x.name.toLowerCase().includes(search));
  if(sort==='oldest')items.sort((a,b)=>(a.createdAt||0)-(b.createdAt||0));
  else if(sort==='name')items.sort((a,b)=>a.name.localeCompare(b.name));
  else items.sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
  document.getElementById('item-count').textContent=plural(items.length,'item');
  const sig=[search,filter,sort,currentFolderId].join('|');
  if(sig!==filesSig){filesSig=sig;filesLimit=30}
  if(!items.length){
    const [head,text]=search?['No results','Try a different search.']:favView?['No favorites yet','Tap the star on a file or folder to keep it here.']:currentFolderId?['This folder is empty','Add a file here, or drag one onto the folder.']:['No files yet','Add a PDF, PPTX, Word document or EPUB to get started.'];
    grid.replaceChildren(el('div',{class:'empty-state'},el('h3',{},head),el('p',{},text)));
    return;
  }
  const drawn=grid.querySelectorAll('.file-card,.folder-card').length;
  grid.replaceChildren(...items.slice(0,filesLimit).map(libraryCard));
  // A redraw for new data shouldn't replay the entrance.
  if(drawn&&grid.dataset.sig===sig)keepShown(grid,drawn);
  grid.dataset.sig=sig;
  if(items.length>filesLimit)moreOnScroll(grid,()=>{filesLimit+=30;renderFiles()});
}
function exitFolder(){
  history.replaceState(null,'','files.html');
  currentFolderId=null;
  renderFiles();
}
function showFavs(){if(curPage!=='files'){location.href='files.html?view=favorites';return}history.replaceState(null,'','files.html?view=favorites');currentFolderId=null;document.getElementById('f-filter').value='fav';document.getElementById('f-search').value='';renderFiles()}
async function toggleFav(id){const f=allFiles.find(x=>x.id===id);if(!f)return;await dbSet(`users/${uid()}/files/${id}/fav`,!f.fav);toast(!f.fav?'Added to favorites':'Removed from favorites')}
async function toggleFolderFav(id){const f=allFolders.find(x=>x.id===id);if(!f)return;await dbSet(`users/${uid()}/folders/${id}/fav`,!f.fav);toast(!f.fav?'Added to favorites':'Removed from favorites')}

// Drag & Drop
function fileDragStart(e,id){dragFileId=id;e.dataTransfer.setData('text/plain',id);setTimeout(()=>e.target.closest('.file-card,.file-row')?.classList.add('dragging-file'),0)}
function folderDrop(e,fid){e.preventDefault();e.stopPropagation();const id=e.dataTransfer.getData('text/plain')||dragFileId;if(!id)return;dbSet(`users/${uid()}/files/${id}/folderId`,fid);toast('Moved to folder');dragFileId=null}
function gridDragOver(e){e.preventDefault();document.getElementById('files-grid').classList.add('drag-over')}
function gridDragLeave(e){if(!e.relatedTarget||!e.currentTarget.contains(e.relatedTarget))document.getElementById('files-grid').classList.remove('drag-over')}
function gridDrop(e){e.preventDefault();document.getElementById('files-grid').classList.remove('drag-over');const id=e.dataTransfer.getData('text/plain')||dragFileId;if(id&&currentFolderId){dbSet(`users/${uid()}/files/${id}/folderId`,null);toast('Moved to root')}dragFileId=null}

function showFolderMenu(e,id){
  e.stopPropagation();
  ctxTarget=id;ctxItemType='folder';
  const m=document.getElementById('ctx-menu');
  m.classList.add('open');
  m.style.left=Math.min(e.clientX,window.innerWidth-180)+'px';
  m.style.top=Math.min(e.clientY,window.innerHeight-200)+'px';
  document.getElementById('ctx-fav').style.display='none';
  document.getElementById('ctx-move').style.display='none';
}

// Context menu
function showCtxMenu(e,id,type='file'){e.stopPropagation();ctxTarget=id;ctxItemType=type;const m=document.getElementById('ctx-menu');m.classList.add('open');m.style.left=Math.min(e.clientX,window.innerWidth-180)+'px';m.style.top=Math.min(e.clientY,window.innerHeight-200)+'px';document.getElementById('ctx-fav').style.display=type==='folder'?'none':'flex';document.getElementById('ctx-move').style.display=type==='folder'?'none':'flex'}
document.addEventListener('click',()=>document.getElementById('ctx-menu').classList.remove('open'));
async function ctxAction(act){
  document.getElementById('ctx-menu').classList.remove('open');if(!ctxTarget)return;
  if(act==='open')ctxItemType==='folder'?openFolder(ctxTarget):openFileById(ctxTarget);
  else if(act==='fav')toggleFav(ctxTarget);
  else if(act==='rename'){const cur=allFiles.find(f=>f.id===ctxTarget)||allFolders.find(f=>f.id===ctxTarget);const n=prompt('New name:',cur?.name||'');if(!n)return;if(ctxItemType==='folder')await dbSet(`users/${uid()}/folders/${ctxTarget}/name`,n);else await dbSet(`users/${uid()}/files/${ctxTarget}/name`,n);toast('Renamed')}
  else if(act==='move'){if(!allFolders.length){toast('No folders yet');return}const names=allFolders.map((f,i)=>`${i+1}. ${f.name}`).join('\n');const c=prompt(`Move to:\n${names}\n\n(0=root):`);const idx=parseInt(c);if(isNaN(idx))return;await dbSet(`users/${uid()}/files/${ctxTarget}/folderId`,idx===0?null:allFolders[idx-1]?.id||null);toast('Moved')}
  else if(act==='delete'){
    if(!confirm('Delete?'))return;
    if(ctxItemType==='folder'){
      await deleteFolder(ctxTarget);
    } else {
      const id=ctxTarget;
      try{await FolioPlan.removeFile(id);toast('File deleted')}catch(e){toast("Couldn't delete that file")}
    }
  }
}

// History
async function addHistory(fid,fname,ftype,action){await dbPush(`users/${uid()}/history`,{fileId:fid,fileName:fname,fileType:ftype,ts:Date.now(),...(action?{action}:{})})}
// One line per document per day, newest first.
function historyRows(data){
  const rows=new Map();
  for(const [key,v] of Object.entries(data).sort((a,b)=>b[1].ts-a[1].ts)){
    const id=new Date(v.ts).toDateString()+'|'+v.fileId;
    rows.has(id)?rows.get(id).keys.push(key):rows.set(id,{...v,keys:[key]});
  }
  return [...rows.values()].slice(0,80);
}
async function renderHistory(){
  if(curPage!=='history')return;
  loadProgress(renderHistory);
  const {el,icon,day,percent,plural,typeIcon,UNITS}=FolioUI;
  const items=historyRows(await dbGet(`users/${uid()}/history`)||{});
  const c=document.getElementById('history-content');
  document.getElementById('pg-sub').textContent=plural(items.length,'recent session');
  if(!items.length){c.replaceChildren(el('div',{class:'empty-state'},el('h3',{},'No history'),el('p',{},'Files you open appear here.')));return}
  const groups=new Map();
  items.forEach(i=>{const k=day(i.ts);groups.has(k)?groups.get(k).push(i):groups.set(k,[i])});
  let n=0;
  c.replaceChildren(...[...groups].map(([label,rows])=>el('section',{class:'history-group'},el('h2',{class:'history-date'},label),rows.map(i=>{
    const file=allFiles.find(f=>f.id===i.fileId),at=readProgress[i.fileId],read=percent(at);
    const unit=UNITS[i.fileType]||'Page',total=at?.total||file?.pages;
    const detail=!file?'No longer in your library':i.action==='added'?['Added to library',total?plural(total,unit.toLowerCase()):''].filter(Boolean).join(' · '):read>=100?`Finished reading · ${at.page} of ${at.total}`:at?.total?`At ${unit.toLowerCase()} ${at.page} of ${at.total} · ${read}% read`:'Opened';
    const open=()=>file?openFileById(i.fileId):toast('That file was deleted');
    const row=el('div',{class:'history-row'},el('span',{class:'hico'},icon(typeIcon(i.fileType))),
      el('div',{class:'hmain'},el('strong',{},i.fileName),el('span',{},detail)),
      el('span',{class:'mono'},new Date(i.ts).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})),
      file?el('button',{type:'button',class:'btn btn-ghost'},read>0&&read<100?'Resume':'Open'):null,
      el('button',{type:'button',class:'dots',title:'Remove from history','aria-label':'Remove from history',onclick:async e=>{
        e.stopPropagation();
        await Promise.all(i.keys.map(k=>dbDel(`users/${uid()}/history/${k}`)));
        renderHistory();
      }},icon('x')));
    row.style.setProperty('--i',Math.min(n++,12));
    row.onclick=e=>{if(!e.target.closest('.dots'))open()};
    return row;
  }))));
}
async function clearHistory(){if(!confirm('Clear all history?'))return;await dbDel(`users/${uid()}/history`);renderHistory();toast('History cleared')}

// The whole document as a data URL, from the cloud store or from the older database pieces.
async function fileDataUrl(f){
  if(f.store==='r2'){
    try{
      if(f.size>5*1024*1024)toast('Downloading…');
      return await FolioFiles.toDataUrl(await FolioFiles.download(f.id),f.type);
    }catch(e){toast(e.message||'Could not load this file');return ''}
  }
  if(f.data)return f.data;
  let chunkData=await dbGet(`users/${uid()}/chunks/${f.id}`);
  if(!chunkData&&f.chunks)chunkData=f.chunks;
  let rawB64='';
  if(chunkData)rawB64=Array.isArray(chunkData)?chunkData.join(''):Object.keys(chunkData).sort((a,b)=>+a-+b).map(k=>chunkData[k]).join('');
  if(!rawB64){toast('File data missing — please re-upload');return ''}
  if(f.mimePrefix)return f.mimePrefix+rawB64;
  if(rawB64.startsWith('data:'))return rawB64;
  const mime={pdf:'application/pdf',epub:'application/epub+zip',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}[f.type]||'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  return `data:${mime};base64,${rawB64}`;
}
// Open
async function openFileById(id){
  const f=allFiles.find(x=>x.id===id);if(!f){toast('File not found');return}
  addHistory(id,f.name,f.type);

  let data=await fileDataUrl(f);

  if(!data)return;

  // Validate & pad base64
  try{
    const b64part=data.split(',')[1]||'';
    if(b64part.length<100){toast('File appears empty');return}
    if(b64part.length%4!==0){
      data=data.slice(0,data.indexOf(',')+1)+(b64part+'===').slice(0,Math.ceil(b64part.length/4)*4);
    }
  }catch(e){toast('Could not validate file');return}

  activeFileId=id;activeFileType=f.type;activeFileObj=f;
  if(f.type==='pdf')openPDF(f,data);else if(f.type==='epub'||f.type==='docx')openEPUB(f,data);else openPPTX(f,data);
}

// Storage info
const STORAGE_LIMITS={free:40*1024**2,pro:1024**3,ultra:5*1024**3};
const fmtSize=b=>b>=1024**3?`${+(b/1024**3).toFixed(2)} GB`:`${+(b/1024**2).toFixed(b<10*1024**2?2:1)} MB`;
const fileBytes=f=>f.size||(f.chunkCount?f.chunkCount*540000:Math.round((f.data?.length||0)*.75));
function updateStorage(){
  const label=document.getElementById('s-lbl');if(!label)return;
  const used=allFiles.reduce((sum,f)=>sum+fileBytes(f),0);
  const limit=STORAGE_LIMITS[window.folioTier]||STORAGE_LIMITS.free;
  label.textContent=`${fmtSize(used)} of ${fmtSize(limit)} used`;
  document.getElementById('s-bar').style.width=Math.min(used/limit*100,100)+'%';
}

// ═══ ZOOM ═══
function fitScale(){
  const area=document.getElementById('vca');
  const aw=area.clientWidth-40;
  if(!pdfNativeW)return 1.5;
  return aw/pdfNativeW;
}
function setScaleFit(){pdfScale=fitScale();rerenderAllPages()}
function applyZoomPreset(v){
  const sel=document.getElementById('zoom-sel');
  const customInp=document.getElementById('zoom-custom');
  if(v==='custom'){sel.style.display='none';customInp.style.display='block';customInp.value=zoomPercent||100;customInp.focus();return}
  customInp.style.display='none';sel.style.display='';
  if(v==='fit'){zoomPercent=0;pdfScale=fitScale();rerenderAllPages()}
  else{zoomPercent=parseInt(v);pdfScale=zoomPercent/100*fitScale()||1.5;rerenderAllPages()}
}
function applyCustomZoom(pct){
  const fit=fitScale();zoomPercent=Math.max(10,Math.min(1000,pct||100));pdfScale=zoomPercent/100*fit;
  document.getElementById('zoom-custom').style.display='none';
  document.getElementById('zoom-sel').style.display='';
  rerenderAllPages();
}
function changeZoom(delta){
  const fit=fitScale();
  if(!zoomPercent)zoomPercent=Math.round(pdfScale/fit*100);
  zoomPercent=Math.max(10,Math.min(1000,zoomPercent+delta));
  pdfScale=zoomPercent/100*fit;
  document.getElementById('zoom-sel').value='custom';
  rerenderAllPages();
}

// ═══ PDF VIEWER — MULTI-PAGE VERTICAL SCROLL ═══
let pageCanvases={}; // pageNum -> {wrap, canvas, drawCanvas, annoLayer, shlLayer, drawCtx}
let intersectObserver=null;
let renderedPages=new Set();
let renderQueue=[];
let isRenderingQueue=false;
const MAX_SIMULTANEOUS_RENDERS=3;

async function openPDF(file,dataUrl){
  const viewer=document.getElementById('viewer');
  viewer.classList.add('open');
  // Hide mobile bottom nav while in viewer
  document.getElementById('mobile-bottom-nav').style.display='none';
  document.getElementById('pptx-area').classList.remove('show');
  document.getElementById('vca').style.display='flex';
  document.getElementById('vloading').style.display='flex';
  document.getElementById('loading-detail').textContent='';
  document.getElementById('v-pg-ctrl').style.display='flex';
  document.getElementById('v-title').textContent=file.name;
  searchResults=[];allTextItems={};globalSearchIdx=0;
  pageCanvases={};renderedPages=new Set();renderQueue=[];

  try{
    const b64raw=dataUrl.split(',')[1];
    if(!b64raw)throw new Error('No base64 payload in data URL');

    // Ensure base64 length is divisible by 4 (pad if needed)
    const b64=(b64raw+'===').slice(0,Math.ceil(b64raw.length/4)*4);

    let bin;
    try{
      bin=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
    }catch(decErr){
      throw new Error('Base64 decode failed — file may be corrupted. Please re-upload.');
    }

    pdfDoc=await pdfjsLib.getDocument({data:bin,isEvalSupported:false}).promise;
    pdfTotal=pdfDoc.numPages;

    // Restore saved page number for this file
    const savedPage=parseInt(localStorage.getItem('folio_page_'+activeFileId))||1;
    pdfPage=Math.min(savedPage,pdfTotal);

    document.getElementById('pg-tot').textContent='/ '+pdfTotal;
    document.getElementById('pg-in').max=pdfTotal;
    document.getElementById('pg-in').value=pdfPage;
    pdfDataUrl=dataUrl;

    // Get native dims from first page
    const pg1=await pdfDoc.getPage(1);
    const vp1=pg1.getViewport({scale:1});
    pdfNativeW=vp1.width;pdfNativeH=vp1.height;

    document.getElementById('zoom-sel').value='fit';
    pdfScale=fitScale();zoomPercent=0;

    annotations=await dbGet(`users/${uid()}/annotations/${activeFileId}`)||{};
    await loadDrawings();

    // Build all page placeholder divs
    buildPagePlaceholders();

    document.getElementById('vloading').style.display='none';

    // Render first few pages immediately, rest lazy
    await renderPage(pdfPage);
    // Render neighbors
    for(let n=Math.max(1,pdfPage-1);n<=Math.min(pdfTotal,pdfPage+3);n++){
      if(!renderedPages.has(n))renderPage(n);
    }

    // Scroll to saved page
    scrollToPage(pdfPage,false);
    startScrollObserver();
    renderThumbs();
  }catch(e){
    document.getElementById('vloading').innerHTML=`<span style="color:var(--danger)">Error loading: ${e.message}</span>`;
  }
}

function buildPagePlaceholders(){
  const area=document.getElementById('vca');
  // Clear old page wraps but keep loading div
  [...area.children].forEach(c=>{if(!c.id||c.id!=='vloading')c.remove()});

  const dpr=DPR();
  for(let n=1;n<=pdfTotal;n++){
    const wrap=document.createElement('div');
    wrap.className='pdf-page-wrap';
    wrap.id='page-wrap-'+n;
    wrap.dataset.page=n;
    // Placeholder size (will be updated on render)
    const cssW=Math.round(pdfNativeW*pdfScale);
    const cssH=Math.round(pdfNativeH*pdfScale);
    wrap.style.cssText=`width:${cssW}px;height:${cssH}px;background:#2a2a2e;`;

    const canvas=document.createElement('canvas');
    canvas.className='pdf-page-canvas';
    canvas.style='display:block';
    wrap.appendChild(canvas);

    // Text layer for selectable text
    const textLayer=document.createElement('div');
    textLayer.className='pdf-text-layer';
    textLayer.id='tl-'+n;
    wrap.appendChild(textLayer);

    const drawCanvas=document.createElement('canvas');
    drawCanvas.className='pdf-page-draw';
    drawCanvas.id='dc-'+n;
    drawCanvas.style.cssText=`position:absolute;top:0;left:0;pointer-events:${activeTool&&['pen','pencil','marker','chalk','eraser'].includes(activeTool)?'all':'none'};cursor:crosshair;`;
    wrap.appendChild(drawCanvas);

    const shlLayer=document.createElementNS('http://www.w3.org/2000/svg','svg');
    shlLayer.setAttribute('class','pdf-page-shl');
    shlLayer.style.cssText='position:absolute;top:0;left:0;pointer-events:none;overflow:visible;';
    shlLayer.id='shl-'+n;
    wrap.appendChild(shlLayer);

    const annoLayer=document.createElement('div');
    annoLayer.className='pdf-page-anno';
    annoLayer.id='al-'+n;
    annoLayer.style.cssText='position:absolute;top:0;left:0;overflow:visible;pointer-events:none;';
    wrap.appendChild(annoLayer);

    area.appendChild(wrap);
    pageCanvases[n]={wrap,canvas,drawCanvas,shlLayer,annoLayer,drawCtx:null};
  }
}

async function renderPage(n){
  if(!pdfDoc||renderedPages.has(n))return;
  renderedPages.add(n);
  const pc=pageCanvases[n];if(!pc)return;

  try{
    const page=await pdfDoc.getPage(n);
    const dpr=DPR();
    const vp=page.getViewport({scale:pdfScale*dpr});
    const cssW=vp.width/dpr, cssH=vp.height/dpr;

    pc.wrap.style.width=cssW+'px';pc.wrap.style.height=cssH+'px';pc.wrap.style.background='';

    pc.canvas.width=vp.width;pc.canvas.height=vp.height;
    pc.canvas.style.width=cssW+'px';pc.canvas.style.height=cssH+'px';
    await page.render({canvasContext:pc.canvas.getContext('2d'),viewport:vp}).promise;

    // Text layer
    const tc=await page.getTextContent();
    allTextItems[n]=tc.items;
    await buildTextLayer(n,page,tc);

    // Draw canvas
    pc.drawCanvas.width=vp.width;pc.drawCanvas.height=vp.height;
    pc.drawCanvas.style.width=cssW+'px';pc.drawCanvas.style.height=cssH+'px';
    pc.drawCtx=pc.drawCanvas.getContext('2d');

    // Restore drawings
    if(annotations[n]?.drawing){
      const img=new Image();
      img.onload=()=>pc.drawCtx.drawImage(img,0,0,pc.drawCanvas.width,pc.drawCanvas.height);
      img.src=annotations[n].drawing;
    }

    // SVG/anno layer size
    pc.shlLayer.style.width=cssW+'px';pc.shlLayer.style.height=cssH+'px';
    pc.annoLayer.style.width=cssW+'px';pc.annoLayer.style.height=cssH+'px';

    // Restore annotation elements
    if(annotations[n]?.elements){
      annotations[n].elements.forEach(d=>restoreAnnoEl(d,n));
    }

    // Re-render search highlights if search is active
    if(allTextItems[n])renderSearchHighlightsForPage(n);
    window.onPageRendered?.(n);

  }catch(e){console.warn('Page',n,'render error:',e)}
}

async function rerenderAllPages(){
  if(!pdfDoc)return;
  // Clear rendered set so pages re-render at new scale
  renderedPages.clear();
  const area=document.getElementById('vca');
  [...area.children].forEach(c=>{if(!c.id||c.id!=='vloading')c.remove()});
  pageCanvases={};
  buildPagePlaceholders();

  // Re-render visible pages
  const visible=getVisiblePages();
  for(const n of visible)renderPage(n);
  // Then the rest lazily
  for(let n=1;n<=pdfTotal;n++){
    if(!visible.includes(n))setTimeout(()=>renderPage(n),500+n*10);
  }
  scrollToPage(pdfPage,false);
}

async function buildTextLayer(n,page,textContent){
  const tl=document.getElementById('tl-'+n);
  if(!tl)return;
  tl.replaceChildren();
  const viewport=page.getViewport({scale:pdfScale});
  tl.style.setProperty('--scale-factor',pdfScale);
  if(pageCanvases[n])pageCanvases[n].viewport=viewport;
  await pdfjsLib.renderTextLayer({textContentSource:textContent,container:tl,viewport,textDivs:[]}).promise;
  // Keeps a drag that leaves the text from selecting the whole page.
  const end=document.createElement('div');end.className='endOfContent';tl.append(end);
  tl.onmousedown=()=>{end.classList.add('active');addEventListener('mouseup',()=>end.classList.remove('active'),{once:true})};
}
// While a drag is on, keep the end-of-text marker right after the text being selected. Left at the end of the
// page, a drag that lands in a gap between lines selects everything down to the bottom of the page.
document.addEventListener('selectionchange',()=>{
  const end=document.querySelector('.pdf-text-layer .endOfContent.active');
  const sel=getSelection();
  if(!end||!sel||!sel.rangeCount)return;
  const tl=end.parentElement,r=sel.getRangeAt(0);
  const near=n=>(n?.nodeType===1?n:n?.parentElement)?.closest?.('.pdf-text-layer>span');
  const backwards=sel.anchorNode&&sel.focusNode&&(sel.anchorNode===sel.focusNode?sel.anchorOffset>sel.focusOffset:!!(sel.anchorNode.compareDocumentPosition(sel.focusNode)&Node.DOCUMENT_POSITION_PRECEDING));
  const span=near(backwards?r.startContainer:r.endContainer);
  if(!span||span.parentElement!==tl)return;
  tl.insertBefore(end,backwards?span:span.nextSibling);
});

function startScrollObserver(){
  if(intersectObserver)intersectObserver.disconnect();
  const area=document.getElementById('vca');
  intersectObserver=new IntersectionObserver((entries)=>{
    entries.forEach(entry=>{
      if(entry.isIntersecting){
        const n=parseInt(entry.target.dataset.page);
        if(n&&!isNaN(n)){
          // Update current page indicator
          pdfPage=n;
          document.getElementById('pg-in').value=n;
          document.getElementById('anno-pg-lbl').textContent=n;
          updateThumbActive();
          // Save page position
          if(activeFileId)localStorage.setItem('folio_page_'+activeFileId,n);
          // Render if not yet rendered
          if(!renderedPages.has(n))renderPage(n);
          // Pre-render neighbors
          if(!renderedPages.has(n+1)&&n<pdfTotal)renderPage(n+1);
          if(!renderedPages.has(n-1)&&n>1)renderPage(n-1);
        }
      }
    });
  },{root:area,threshold:0.3});

  document.querySelectorAll('.pdf-page-wrap').forEach(el=>intersectObserver.observe(el));
}

function scrollToPage(n,smooth=true){
  const wrap=document.getElementById('page-wrap-'+n);
  if(wrap)wrap.scrollIntoView({behavior:smooth?'smooth':'instant',block:'start'});
}

function getVisiblePages(){
  const area=document.getElementById('vca');
  const aTop=area.scrollTop,aBot=aTop+area.clientHeight;
  const pages=[];
  for(let n=1;n<=pdfTotal;n++){
    const w=document.getElementById('page-wrap-'+n);
    if(!w)continue;
    const wTop=w.offsetTop,wBot=wTop+w.offsetHeight;
    if(wBot>aTop&&wTop<aBot)pages.push(n);
  }
  return pages;
}

function closeViewer(){
  document.getElementById('viewer').classList.remove('open');
  updateReadingProgressBar();
  if(intersectObserver){intersectObserver.disconnect();intersectObserver=null;}
  pdfDoc=null;pptxSlides=[];searchResults=[];allTextItems={};ttsPageTexts={};pageCanvases={};renderedPages=new Set();
  activeTool=null;resetToolUI();
  const area=document.getElementById('vca');
  [...area.children].forEach(c=>{if(!c.id||c.id!=='vloading')c.remove()});
  // Restore mobile bottom nav visibility
  if(window.innerWidth<=768)document.getElementById('mobile-bottom-nav').style.display='flex';
}

async function prevPg(){
  if(activeFileType==='pptx'){if(pptxCurrent>0)showPPTXSlide(pptxCurrent-1);return}
  if(pdfPage>1){pdfPage--;scrollToPage(pdfPage)}
}
async function nextPg(){
  if(activeFileType==='pptx'){if(pptxCurrent<pptxSlides.length-1)showPPTXSlide(pptxCurrent+1);return}
  if(pdfPage<pdfTotal){pdfPage++;scrollToPage(pdfPage)}
}
async function jumpPage(n){
  if(activeFileType==='pptx'){showPPTXSlide(Math.max(0,Math.min(pptxSlides.length-1,(n||1)-1)));return}
  n=Math.max(1,Math.min(pdfTotal,n||1));
  pdfPage=n;scrollToPage(n);
}

// Thumbnails
let thumbObserver=null;
function renderThumbs(){
  const list=document.getElementById('thumb-list');list.innerHTML='';
  thumbObserver?.disconnect();
  const doc=pdfDoc;
  thumbObserver=new IntersectionObserver(entries=>entries.forEach(async en=>{
    if(!en.isIntersecting)return;
    thumbObserver.unobserve(en.target);
    try{
      const page=await doc.getPage(+en.target.dataset.thumb);const v=page.getViewport({scale:.18});
      const c=en.target.querySelector('canvas');c.width=v.width;c.height=v.height;
      await page.render({canvasContext:c.getContext('2d'),viewport:v}).promise;
    }catch(e){}
  }),{rootMargin:'300px'});
  for(let i=1;i<=pdfTotal;i++){
    const item=document.createElement('div');
    item.className='thumb-item'+(i===pdfPage?' active':'');item.dataset.thumb=i;
    item.onclick=()=>openThumbPage(i);
    const c=document.createElement('canvas');c.width=Math.round(pdfNativeW*.18);c.height=Math.round(pdfNativeH*.18);
    const lbl=document.createElement('div');lbl.className='thumb-lbl';lbl.textContent=i;
    item.append(c,lbl);list.appendChild(item);thumbObserver.observe(item);
  }
}
async function openThumbPage(n){
  pdfPage=n;document.getElementById('pg-in').value=n;
  renderPage(n);scrollToPage(n,false);updateThumbActive();
}
function updateThumbActive(){document.querySelectorAll('#thumb-list .thumb-item').forEach(el=>el.classList.toggle('active',+el.dataset.thumb===pdfPage))}

// ═══ DOWNLOAD WITH EDITS ═══
async function downloadEditedFile(){
  if(activeFileType==='pptx'){
    const f=activeFileObj;
    const url=await fileDataUrl(f);
    if(!url)return;
    const a=document.createElement('a');a.href=url;a.download=f.name;a.click();return;
  }
  const pc=pageCanvases[pdfPage];if(!pc)return;
  toast('Preparing download of current page…');
  const dpr=DPR();
  const merged=document.createElement('canvas');
  merged.width=pc.canvas.width;merged.height=pc.canvas.height;
  const mctx=merged.getContext('2d');
  mctx.drawImage(pc.canvas,0,0);
  if(pc.drawCanvas)mctx.drawImage(pc.drawCanvas,0,0);
  // Bake text annotations
  [...(pc.annoLayer?.children||[])].forEach(el=>{
    if(!el.classList.contains('text-anno'))return;
    const r=el.getBoundingClientRect();
    const wr=pc.wrap.getBoundingClientRect();
    const x=(r.left-wr.left)*dpr;const y=(r.top-wr.top)*dpr;
    const fsize=(parseFloat(el.style.fontSize)||14)*dpr;
    mctx.font=`${el.style.fontWeight||''} ${el.style.fontStyle||''} ${fsize}px ${el.style.fontFamily||'sans-serif'}`;
    mctx.fillStyle=el.style.color||'#000';
    mctx.fillText(el.textContent,x,y+fsize);
  });
  const a=document.createElement('a');
  a.href=merged.toDataURL('image/png');
  a.download=(activeFileObj?.name?.replace('.pdf','')||'doc')+'-page'+pdfPage+'.png';
  a.click();toast('Downloaded page '+pdfPage+' with edits');
}

// ═══ SEARCH ═══
// Snippets are text out of the document, so every piece is escaped; only the <mark> tags are ours.
function markSnippet(text,terms,cs){
  const found=new RegExp('('+[...terms].filter(Boolean).sort((a,b)=>b.length-a.length).map(reEsc).join('|')+')',cs?'g':'gi');
  return text.split(found).map((part,i)=>i%2?`<mark>${esc(part)}</mark>`:esc(part)).join('');
}
async function runSearch(){
  if(!pdfDoc)return;
  const raw=document.getElementById('pdf-sq').value.trim();if(!raw)return;
  const cs=document.getElementById('opt-cs').checked,ww=document.getElementById('opt-ww').checked,mw=document.getElementById('opt-mw').checked;
  const terms=mw?raw.split(/\s+/).filter(Boolean):[raw];
  searchResults=[];globalSearchIdx=0;
  document.getElementById('s-nav').style.display='none';
  document.getElementById('s-results').innerHTML='<div style="padding:10px;font-size:12px;color:var(--text3)">Searching…</div>';

  for(let pg=1;pg<=pdfTotal;pg++){
    // Ensure page text is loaded
    if(!allTextItems[pg]){
      const page=await pdfDoc.getPage(pg);
      const tc=await page.getTextContent();
      allTextItems[pg]=tc.items;
    }
    const txt=allTextItems[pg].map(i=>i.str).join(' ');
    const chk=cs?txt:txt.toLowerCase();
    let hits=[];
    if(mw){
      const allT=cs?terms:terms.map(t=>t.toLowerCase());
      if(allT.every(t=>chk.includes(t))){
        const idx=chk.indexOf(allT[0]);const s=Math.max(0,idx-80),e=Math.min(txt.length,idx+180);
        hits.push({snip:markSnippet(txt.slice(s,e),allT,cs)});
      }
    } else {
      const term=cs?raw:raw.toLowerCase();const pat=new RegExp(ww?`\\b${reEsc(term)}\\b`:reEsc(term),cs?'g':'gi');
      const matches=[...chk.matchAll(pat)];
      matches.forEach(m=>{
        const idx=m.index;const s=Math.max(0,idx-60);const e=Math.min(txt.length,idx+raw.length+60);
        hits.push({snip:markSnippet(txt.slice(s,e),[raw],cs)});
      });
    }
    if(hits.length)searchResults.push({page:pg,hits});
  }

  // Draw highlights on all rendered pages
  for(let pg=1;pg<=pdfTotal;pg++)renderSearchHighlightsForPage(pg);

  const total=searchResults.reduce((s,r)=>s+r.hits.length,0);
  if(total>0){document.getElementById('s-nav').style.display='flex';document.getElementById('s-count').textContent=`1 of ${total}`}
  const container=document.getElementById('s-results');
  if(!searchResults.length){container.innerHTML='<div style="padding:10px;font-size:12px;color:var(--text3)">No results</div>';return}
  container.innerHTML=searchResults.map((r,ri)=>r.hits.map((h,hi)=>`
    <div class="sres-item${ri===0&&hi===0?' active':''}" id="sr-${ri}-${hi}" onclick="goToResult(${ri},${hi})">
      <div class="sres-pg">Page ${r.page}</div>
      <div class="sres-txt">…${h.snip}…</div>
    </div>`).join('')).join('');
  goToResult(0,0);
}

function renderSearchHighlightsForPage(pageNum){
  const pc=pageCanvases[pageNum];if(!pc)return;
  const layer=pc.shlLayer;if(!layer)return;
  layer.innerHTML='';
  const raw=document.getElementById('pdf-sq')?.value?.trim();if(!raw||!allTextItems[pageNum])return;
  const cs=document.getElementById('opt-cs').checked;
  const vp=pc.viewport;if(!vp)return;
  allTextItems[pageNum].forEach((item,idx)=>{
    const str=cs?item.str:item.str.toLowerCase();const q=cs?raw:raw.toLowerCase();
    if(!str.includes(q))return;
    const tx=item.transform,size=Math.hypot(tx[2],tx[3])||12;
    const [x1,y1,x2,y2]=vp.convertToViewportRectangle([tx[4],tx[5]-size*.22,tx[4]+(item.width||40),tx[5]+size*.85]);
    // Narrow the box to the matching letters within this piece of text.
    const full=Math.abs(x2-x1),start=str.indexOf(q);
    const x=Math.min(x1,x2)+full*start/str.length,y=Math.min(y1,y2),w=full*q.length/str.length,h=Math.abs(y2-y1);
    const rect=document.createElementNS('http://www.w3.org/2000/svg','rect');
    rect.setAttribute('x',x);rect.setAttribute('y',y);
    rect.setAttribute('width',Math.max(w,8));rect.setAttribute('height',Math.max(h,10));
    rect.setAttribute('rx','2');rect.setAttribute('fill','rgba(255,220,50,.4)');
    rect.setAttribute('stroke','rgba(255,190,0,.8)');rect.setAttribute('stroke-width','0.5');
    layer.appendChild(rect);
  });
}

// Stub kept for compat
function renderSearchHighlights(){}

function nextResult(){
  const total=searchResults.reduce((s,r)=>s+r.hits.length,0);if(!total)return;
  globalSearchIdx=(globalSearchIdx+1)%total;navigateResult(globalSearchIdx);
}
function prevResult(){
  const total=searchResults.reduce((s,r)=>s+r.hits.length,0);if(!total)return;
  globalSearchIdx=(globalSearchIdx-1+total)%total;navigateResult(globalSearchIdx);
}
function navigateResult(flatIdx){
  let cnt=0;for(let ri=0;ri<searchResults.length;ri++){for(let hi=0;hi<searchResults[ri].hits.length;hi++){if(cnt===flatIdx){goToResult(ri,hi,false);return}cnt++}}
}
async function goToResult(ri,hi,updateIdx=true){
  document.querySelectorAll('.sres-item').forEach(el=>el.classList.remove('active'));
  const el=document.getElementById(`sr-${ri}-${hi}`);if(el){el.classList.add('active');el.scrollIntoView({behavior:'smooth',block:'nearest'})}
  const r=searchResults[ri];if(!r)return;
  // Ensure page rendered
  if(!renderedPages.has(r.page))await renderPage(r.page);
  scrollToPage(r.page);
  if(updateIdx){let cnt=0;for(let a=0;a<ri;a++)cnt+=searchResults[a].hits.length;cnt+=hi;globalSearchIdx=cnt}
  const total=searchResults.reduce((s,r)=>s+r.hits.length,0);
  document.getElementById('s-count').textContent=`${globalSearchIdx+1} of ${total}`;
}
function handleSearchKey(e){if(e.key==='Enter'){e.shiftKey?prevResult():runSearch()}}

// ═══ SIDEBAR ═══
function toggleVSidebar(){vSidebarOpen=!vSidebarOpen;document.getElementById('vsidebar').classList.toggle('closed',!vSidebarOpen)}
function switchSTab(t){
  ['search','thumbs','edit','read','bm','trans'].forEach(s=>{
    const el=document.getElementById('st-'+s);
    if(el)el.style.display=s===t?(s==='search'?'flex':'block'):'none';
  });
  document.querySelectorAll('.stab').forEach((el,i)=>el.classList.toggle('active',['search','thumbs','edit','read','bm','trans'][i]===t));
  if(t==='read')initTTSPanel();
}

// ═══ TOOLS ═══
function selTool(t){
  if(activeTool===t&&!['text','image'].includes(t)){activeTool=null;resetToolUI();return}
  activeTool=t;resetToolUI();
  const el=document.getElementById('tb-'+t);if(el)el.classList.add('active');

  if(activeFileType==='pptx'){
    const pdc=document.getElementById('pptx-draw-canvas');
    const pwr=document.getElementById('pptx-wrap');
    if(['pen','pencil','marker','chalk','eraser'].includes(t)){
      if(pdc){pdc.style.pointerEvents='all';pdc.style.cursor=t==='eraser'?'cell':'crosshair';setupDrawing(pdc,t,true,0)}
    } else if(t==='text'){if(pwr){pwr.onclick=placePptxText;pwr.style.cursor='text'}}
    else if(t==='highlight'){if(pwr){pwr.onclick=placePptxHighlight;pwr.style.cursor='crosshair'}}
    else if(['rect','rounded','circle','arrow','line','diamond'].includes(t)){
      if(pdc){pdc.style.pointerEvents='all';pdc.style.cursor='crosshair';setupShapeDrawing(pdc,t,true,0)}
    }
    const hint=document.getElementById('tool-hint');hint.classList.add('show');setTimeout(()=>hint.classList.remove('show'),2500);
    return;
  }

  // PDF — wire up all existing page canvases
  if(['pen','pencil','marker','chalk','eraser'].includes(t)){
    Object.entries(pageCanvases).forEach(([n,pc])=>{
      if(!pc.drawCanvas)return;
      pc.drawCanvas.style.pointerEvents='all';
      pc.drawCanvas.style.cursor=t==='eraser'?'cell':'crosshair';
      setupDrawing(pc.drawCanvas,t,false,parseInt(n));
    });
  } else if(t==='text'){
    document.querySelectorAll('.pdf-page-wrap').forEach(wrap=>{
      wrap.style.cursor='text';
      wrap.onclick=(e)=>{
        if(e.target.closest('.anno-el'))return;
        placeTextOnPage(e,parseInt(wrap.dataset.page));
      };
    });
  } else if(t==='highlight'){
    document.querySelectorAll('.pdf-page-wrap').forEach(wrap=>{
      wrap.style.cursor='text';
      wrap.onclick=(e)=>{
        // Scanned pages have no text to snap to, so they keep the movable box.
        const n=parseInt(wrap.dataset.page);
        if(allTextItems[n]&&!allTextItems[n].some(i=>i.str.trim()))placeHighlightOnPage(e,n);
      };
    });
  } else if(t==='image'){
    document.getElementById('img-inp').click();activeTool=null;resetToolUI();return;
  } else if(['rect','rounded','circle','arrow','line','diamond'].includes(t)){
    Object.entries(pageCanvases).forEach(([n,pc])=>{
      if(!pc.drawCanvas)return;
      pc.drawCanvas.style.pointerEvents='all';
      pc.drawCanvas.style.cursor='crosshair';
      setupShapeDrawing(pc.drawCanvas,t,false,parseInt(n));
    });
  }
  const hint=document.getElementById('tool-hint');hint.classList.add('show');setTimeout(()=>hint.classList.remove('show'),2500);
}

function resetToolUI(){
  document.querySelectorAll('.tbtn').forEach(b=>b.classList.remove('active'));
  Object.values(pageCanvases).forEach(pc=>{
    if(!pc.drawCanvas)return;
    pc.drawCanvas.style.pointerEvents='none';
    pc.drawCanvas.onmousedown=pc.drawCanvas.onmousemove=pc.drawCanvas.onmouseup=null;
  });
  document.querySelectorAll('.pdf-page-wrap').forEach(w=>{w.onclick=null;w.style.cursor='default'});
  const pdc=document.getElementById('pptx-draw-canvas');if(pdc)pdc.style.pointerEvents='none';
  const pwr=document.getElementById('pptx-wrap');if(pwr){pwr.onclick=null;pwr.style.cursor='default'}
}
function selColor(c){drawColor=c;document.querySelectorAll('.cswatch').forEach(s=>s.classList.toggle('active',s.dataset.c===c));document.getElementById('custom-color').value=c;if(selectedAnno&&selectedAnno.contentEditable==='true')selectedAnno.style.color=c}

// ═══ DRAWING ═══
function setupDrawing(dc,tool,isPptx,pageNum){
  const getCtx=()=>{
    if(isPptx)return pptxDrawCtx;
    return pageCanvases[pageNum]?.drawCtx||null;
  };
  const getPos=(e)=>{const r=dc.getBoundingClientRect();const s=e.touches?e.touches[0]:e;const dpr=DPR();return{x:(s.clientX-r.left)*dpr,y:(s.clientY-r.top)*dpr}};
  dc.onmousedown=dc.ontouchstart=(e)=>{isDrawing=true;const p=getPos(e);lastX=p.x;lastY=p.y;if(e.cancelable)e.preventDefault()};
  dc.onmousemove=dc.ontouchmove=(e)=>{
    if(!isDrawing)return;const p=getPos(e);const ctx=getCtx();if(!ctx)return;
    const sz=parseInt(document.getElementById('pen-size').value)||3;const op=parseInt(document.getElementById('opacity-sl').value)/100;
    const dpr=DPR();
    if(tool==='eraser'){ctx.save();ctx.globalCompositeOperation='destination-out';ctx.beginPath();ctx.arc(p.x,p.y,sz*dpr*1.5,0,Math.PI*2);ctx.fill();ctx.restore()}
    else{
      ctx.save();ctx.globalCompositeOperation='source-over';
      ctx.globalAlpha=tool==='marker'?.45:tool==='chalk'?.6:op;
      ctx.strokeStyle=drawColor;ctx.lineWidth=tool==='marker'?sz*dpr*2.5:tool==='chalk'?sz*dpr*1.2:sz*dpr;
      ctx.lineCap=tool==='chalk'?'square':'round';ctx.lineJoin='round';
      ctx.setLineDash(tool==='pencil'?[dpr,dpr]:[]);
      if(tool==='chalk'){for(let i=0;i<3;i++){ctx.globalAlpha=Math.random()*.45+.15;ctx.beginPath();ctx.moveTo(lastX+(Math.random()-.5)*sz*dpr,lastY+(Math.random()-.5)*sz*dpr);ctx.lineTo(p.x+(Math.random()-.5)*sz*dpr,p.y+(Math.random()-.5)*sz*dpr);ctx.stroke()}}
      else{ctx.beginPath();ctx.moveTo(lastX,lastY);ctx.lineTo(p.x,p.y);ctx.stroke()}
      ctx.restore();
    }
    lastX=p.x;lastY=p.y;if(e.cancelable)e.preventDefault();
  };
  dc.onmouseup=dc.ontouchend=()=>{isDrawing=false};
}

// Shape drawing
function setupShapeDrawing(dc,tool,isPptx,pageNum){
  const getCtx=()=>isPptx?pptxDrawCtx:(pageCanvases[pageNum]?.drawCtx||null);
  const getPos=(e)=>{const r=dc.getBoundingClientRect();const s=e.touches?e.touches[0]:e;const dpr=DPR();return{x:(s.clientX-r.left)*dpr,y:(s.clientY-r.top)*dpr}};
  let snapData=null;let startPt=null;
  dc.onmousedown=dc.ontouchstart=(e)=>{startPt=getPos(e);const ctx=getCtx();if(ctx)snapData=ctx.getImageData(0,0,dc.width,dc.height);if(e.cancelable)e.preventDefault()};
  dc.onmousemove=dc.ontouchmove=(e)=>{
    if(!startPt)return;const p=getPos(e);const ctx=getCtx();if(!ctx)return;
    if(snapData)ctx.putImageData(snapData,0,0);
    let ex=p.x,ey=p.y;
    if(e.ctrlKey||e.metaKey){const dx=p.x-startPt.x;const dy=p.y-startPt.y;const side=Math.max(Math.abs(dx),Math.abs(dy));ex=startPt.x+Math.sign(dx)*side;ey=startPt.y+Math.sign(dy)*side}
    const op=parseInt(document.getElementById('opacity-sl').value)/100;const fill=document.getElementById('shape-fill').checked;
    drawShape(ctx,tool,startPt.x,startPt.y,ex,ey,drawColor,op,fill,parseInt(document.getElementById('pen-size').value)||2,DPR());
    if(e.cancelable)e.preventDefault();
  };
  dc.onmouseup=dc.ontouchend=(e)=>{
    if(!startPt)return;const p=getPos(e||{clientX:lastX,clientY:lastY});const ctx=getCtx();if(!ctx){startPt=null;return}
    if(snapData)ctx.putImageData(snapData,0,0);
    let ex=p.x,ey=p.y;
    if(e?.ctrlKey||e?.metaKey){const dx=p.x-startPt.x;const dy=p.y-startPt.y;const side=Math.max(Math.abs(dx),Math.abs(dy));ex=startPt.x+Math.sign(dx)*side;ey=startPt.y+Math.sign(dy)*side}
    const op=parseInt(document.getElementById('opacity-sl').value)/100;const fill=document.getElementById('shape-fill').checked;
    drawShape(ctx,tool,startPt.x,startPt.y,ex,ey,drawColor,op,fill,parseInt(document.getElementById('pen-size').value)||2,DPR());
    startPt=null;snapData=null;
  };
}

function drawShape(ctx,tool,x1,y1,x2,y2,color,op,fill,lw,dpr=1){
  ctx.save();ctx.globalAlpha=op;ctx.strokeStyle=color;ctx.fillStyle=color+'55';ctx.lineWidth=lw*dpr;
  ctx.beginPath();
  if(tool==='rect')ctx.rect(x1,y1,x2-x1,y2-y1);
  else if(tool==='rounded'){if(ctx.roundRect)ctx.roundRect(x1,y1,x2-x1,y2-y1,Math.min(Math.abs(x2-x1),Math.abs(y2-y1))*.12);else ctx.rect(x1,y1,x2-x1,y2-y1)}
  else if(tool==='circle')ctx.ellipse((x1+x2)/2,(y1+y2)/2,Math.abs(x2-x1)/2,Math.abs(y2-y1)/2,0,0,Math.PI*2);
  else if(tool==='diamond'){ctx.moveTo((x1+x2)/2,y1);ctx.lineTo(x2,(y1+y2)/2);ctx.lineTo((x1+x2)/2,y2);ctx.lineTo(x1,(y1+y2)/2);ctx.closePath()}
  else if(tool==='line'){ctx.moveTo(x1,y1);ctx.lineTo(x2,y2)}
  else if(tool==='arrow'){ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);const a=Math.atan2(y2-y1,x2-x1);const hs=14*dpr;ctx.moveTo(x2,y2);ctx.lineTo(x2-hs*Math.cos(a-Math.PI/6),y2-hs*Math.sin(a-Math.PI/6));ctx.moveTo(x2,y2);ctx.lineTo(x2-hs*Math.cos(a+Math.PI/6),y2-hs*Math.sin(a+Math.PI/6))}
  if(fill&&!['line','arrow'].includes(tool))ctx.fill();
  ctx.stroke();ctx.restore();
}

// ═══ ANNOTATIONS ═══
function getSnapSize(){
  const v=document.getElementById('snap-sel').value;
  if(v==='custom')return parseInt(document.getElementById('snap-custom-val').value)||20;
  return parseInt(v)||0;
}
function snapVal(v,s){return s?Math.round(v/s)*s:v}
let selectedAnnoPage=null;

function placeTextOnPage(e,pageNum){
  const pc=pageCanvases[pageNum];if(!pc)return;
  const r=pc.wrap.getBoundingClientRect();const snap=getSnapSize();
  const font=document.getElementById('font-sel').value;const size=parseInt(document.getElementById('font-size-inp').value)||14;
  const el=document.createElement('div');
  el.className='anno-el text-anno';el.contentEditable=true;el.spellcheck=false;
  el.style.cssText=`left:${snapVal(e.clientX-r.left,snap)}px;top:${snapVal(e.clientY-r.top,snap)}px;font-family:"${font}";font-size:${size}px;color:${drawColor};position:absolute;min-width:80px;border:1px dashed ${drawColor}66;padding:3px 6px;pointer-events:all;`;
  if(textStyles.bold)el.style.fontWeight='bold';if(textStyles.italic)el.style.fontStyle='italic';if(textStyles.underline)el.style.textDecoration='underline';
  el.onclick=ev=>{selectedAnno=el;selectedAnnoPage=pageNum;ev.stopPropagation()};
  makeDraggable(el,pc.wrap);makeResizable(el);
  pc.annoLayer.appendChild(el);el.focus();loadFont(font);renderAnnoList();
}
function placeHighlightOnPage(e,pageNum){
  const pc=pageCanvases[pageNum];if(!pc)return;
  const r=pc.wrap.getBoundingClientRect();const snap=getSnapSize();
  const el=document.createElement('div');el.className='anno-el';
  el.style.cssText=`left:${snapVal(e.clientX-r.left,snap)}px;top:${snapVal(e.clientY-r.top-12,snap)}px;width:160px;height:22px;background:${drawColor}44;border:1px solid ${drawColor}99;border-radius:3px;position:absolute;pointer-events:all;`;
  el.onclick=ev=>{selectedAnno=el;selectedAnnoPage=pageNum;ev.stopPropagation()};
  makeDraggable(el,pc.wrap);makeResizable(el);pc.annoLayer.appendChild(el);renderAnnoList();
}
function placePptxText(e){
  const pwr=document.getElementById('pptx-wrap');if(!pwr)return;
  const r=pwr.getBoundingClientRect();const snap=getSnapSize();
  const font=document.getElementById('font-sel').value;const size=parseInt(document.getElementById('font-size-inp').value)||14;
  const el=document.createElement('div');el.className='anno-el text-anno';el.contentEditable=true;el.spellcheck=false;
  el.style.cssText=`left:${snapVal(e.clientX-r.left,snap)}px;top:${snapVal(e.clientY-r.top,snap)}px;font-family:"${font}";font-size:${size}px;color:${drawColor};position:absolute;min-width:80px;border:1px dashed ${drawColor}66;padding:3px 6px;pointer-events:all;`;
  if(textStyles.bold)el.style.fontWeight='bold';if(textStyles.italic)el.style.fontStyle='italic';if(textStyles.underline)el.style.textDecoration='underline';
  el.onclick=ev=>{selectedAnno=el;ev.stopPropagation()};
  makeDraggable(el,pwr);makeResizable(el);
  document.getElementById('pptx-anno-layer').appendChild(el);el.focus();loadFont(font);renderAnnoList();
}
function placePptxHighlight(e){
  const pwr=document.getElementById('pptx-wrap');if(!pwr)return;
  const r=pwr.getBoundingClientRect();const snap=getSnapSize();
  const el=document.createElement('div');el.className='anno-el';
  el.style.cssText=`left:${snapVal(e.clientX-r.left,snap)}px;top:${snapVal(e.clientY-r.top-12,snap)}px;width:160px;height:22px;background:${drawColor}44;border:1px solid ${drawColor}99;border-radius:3px;position:absolute;pointer-events:all;`;
  el.onclick=ev=>{selectedAnno=el;ev.stopPropagation()};
  makeDraggable(el,pwr);makeResizable(el);document.getElementById('pptx-anno-layer').appendChild(el);renderAnnoList();
}
function placeText(e){placeTextOnPage(e,pdfPage)}
function placeHighlight(e){placeHighlightOnPage(e,pdfPage)}

function insertImage(e){
  const file=e.target.files[0];if(!file)return;
  const reader=new FileReader();
  reader.onload=ev=>{
    const pageNum=activeFileType==='pptx'?null:pdfPage;
    const layer=activeFileType==='pptx'?document.getElementById('pptx-anno-layer'):(pageCanvases[pageNum]?.annoLayer);
    const wrap=activeFileType==='pptx'?document.getElementById('pptx-wrap'):(pageCanvases[pageNum]?.wrap);
    if(!layer||!wrap)return;
    const el=document.createElement('div');el.className='anno-el';el.style.cssText='left:60px;top:60px;width:200px;height:150px;position:absolute;pointer-events:all;';
    const img=document.createElement('img');img.src=ev.target.result;img.style='width:100%;height:100%;object-fit:contain;display:block;';
    el.appendChild(img);makeDraggable(el,wrap);makeResizableImg(el);
    el.onclick=ev2=>{selectedAnno=el;selectedAnnoPage=pageNum;el.classList.add('anno-selected');ev2.stopPropagation()};
    layer.appendChild(el);toast('Image added');renderAnnoList();
  };reader.readAsDataURL(file);e.target.value='';
}

function restoreAnnoEl(data,pageNum){
  const pc=pageCanvases[pageNum];
  const layer=pc?pc.annoLayer:null;
  const wrap=pc?pc.wrap:null;
  if(!layer)return;
  const el=document.createElement('div');el.className='anno-el';
  if(data.kind==='text'){
    el.className+=' text-anno';el.contentEditable=true;el.textContent=data.text||'';
    const col=data.color||'#ffd632';
    el.style.cssText=`left:${data.x};top:${data.y};font-family:"${(data.font||'').replace(/['"]/g,'')||'Source Sans 3'}";font-size:${data.size||'14px'};color:${col};position:absolute;min-width:60px;border:1px dashed ${col}55;padding:3px 6px;pointer-events:all;`;
    loadFont((data.font||'').replace(/['"]/g,''));
  } else if(data.kind==='hl'){
    el.style.cssText=`left:${data.x};top:${data.y};width:${data.w};height:${data.h};background:${data.color||'rgba(255,220,50,.4)'};border-radius:3px;position:absolute;pointer-events:all;`;
  } else if(data.kind==='img'){
    el.style.cssText=`left:${data.x};top:${data.y};width:${data.w};height:${data.h};position:absolute;pointer-events:all;`;
    const img=document.createElement('img');img.src=data.src;img.style='width:100%;height:100%;object-fit:contain;';el.appendChild(img);
    makeResizableImg(el);
  }
  if(data.kind!=='img')makeResizable(el);
  if(wrap)makeDraggable(el,wrap);
  el.onclick=ev=>{selectedAnno=el;selectedAnnoPage=pageNum;el.classList.add('anno-selected');ev.stopPropagation()};
  layer.appendChild(el);
}

function makeDraggable(el,container){
  el.addEventListener('mousedown',e=>{
    if(e.target.classList.contains('resize-handle')||e.target.classList.contains('resize-handle-r'))return;
    let ox=parseInt(el.style.left)||0,oy=parseInt(el.style.top)||0,sx=e.clientX,sy=e.clientY;el.style.zIndex=200;
    const mv=(ev)=>{const s=getSnapSize();let nx=ox+ev.clientX-sx,ny=oy+ev.clientY-sy;if(s){nx=Math.round(nx/s)*s;ny=Math.round(ny/s)*s}el.style.left=nx+'px';el.style.top=ny+'px'};
    const up=()=>{document.removeEventListener('mousemove',mv);document.removeEventListener('mouseup',up)};
    document.addEventListener('mousemove',mv);document.addEventListener('mouseup',up);e.preventDefault();
  });
  el.addEventListener('touchstart',e=>{
    const t=e.touches[0];let ox=parseInt(el.style.left)||0,oy=parseInt(el.style.top)||0,sx=t.clientX,sy=t.clientY;
    const mv=(ev)=>{const tc=ev.touches[0];const s=getSnapSize();let nx=ox+tc.clientX-sx,ny=oy+tc.clientY-sy;if(s){nx=Math.round(nx/s)*s;ny=Math.round(ny/s)*s}el.style.left=nx+'px';el.style.top=ny+'px'};
    const up=()=>{el.removeEventListener('touchmove',mv);el.removeEventListener('touchend',up)};
    el.addEventListener('touchmove',mv,{passive:false});el.addEventListener('touchend',up);e.preventDefault();
  },{passive:false});
}
function makeResizable(el){
  const h=document.createElement('div');h.className='resize-handle';el.appendChild(h);
  h.addEventListener('mousedown',e=>{
    e.stopPropagation();e.preventDefault();
    const sw=el.offsetWidth,sh=el.offsetHeight,sx=e.clientX,sy=e.clientY;
    const isText=el.classList.contains('text-anno');
    const origFontSize=parseFloat(el.style.fontSize)||14;
    const mv=(ev)=>{
      const ctrl=ev.ctrlKey||ev.metaKey;
      let nw=Math.max(40,sw+ev.clientX-sx);
      let nh=Math.max(20,sh+ev.clientY-sy);
      if(ctrl){const ratio=sw/sh;nh=nw/ratio}
      el.style.width=nw+'px';el.style.height=nh+'px';
      // Scale font proportionally with box width
      if(isText){
        const fsize=Math.max(6,Math.round(origFontSize*(nw/sw)));
        el.style.fontSize=fsize+'px';
        document.getElementById('font-size-inp').value=fsize;
        document.getElementById('font-size-slider').value=Math.min(fsize,144);
      }
    };
    const up=()=>{document.removeEventListener('mousemove',mv);document.removeEventListener('mouseup',up)};
    document.addEventListener('mousemove',mv);document.addEventListener('mouseup',up);
  });
}
function makeResizableImg(el){
  const h=document.createElement('div');h.className='resize-handle';el.appendChild(h);
  const hl=document.createElement('div');hl.className='resize-handle-r';el.appendChild(hl);
  [h,hl].forEach(handle=>{
    handle.addEventListener('mousedown',e=>{
      e.stopPropagation();e.preventDefault();
      const sw=el.offsetWidth,sh=el.offsetHeight,sx=e.clientX,sy=e.clientY;const isLeft=handle===hl;
      const mv=(ev)=>{
        const ctrl=ev.ctrlKey||ev.metaKey;
        let nw=Math.max(30,sw+(isLeft?-(ev.clientX-sx):(ev.clientX-sx)));
        let nh=Math.max(30,sh+(ev.clientY-sy));
        if(ctrl){const ratio=sw/sh;nh=nw/ratio}
        el.style.width=nw+'px';el.style.height=nh+'px';
        if(isLeft)el.style.left=(parseInt(el.style.left)||0)+(sw-nw)+'px';
      };
      const up=()=>{document.removeEventListener('mousemove',mv);document.removeEventListener('mouseup',up)};
      document.addEventListener('mousemove',mv);document.addEventListener('mouseup',up);
    });
  });
}

function updateTextProp(){
  const font=document.getElementById('font-sel').value;
  const size=document.getElementById('font-size-inp').value;
  document.getElementById('font-size-slider').value=Math.min(+size,144);
  if(selectedAnno&&selectedAnno.contentEditable==='true'){
    selectedAnno.style.fontFamily=`"${font}"`;
    selectedAnno.style.fontSize=size+'px';
  }
  loadFont(font);
}
function toggleStyle(s){
  textStyles[s]=!textStyles[s];
  const key=s==='underline'?'unde':s.slice(0,4);
  document.getElementById('tb-'+key).classList.toggle('active',textStyles[s]);
  if(selectedAnno&&selectedAnno.contentEditable==='true'){
    if(s==='bold')selectedAnno.style.fontWeight=textStyles.bold?'bold':'normal';
    if(s==='italic')selectedAnno.style.fontStyle=textStyles.italic?'italic':'normal';
    if(s==='underline')selectedAnno.style.textDecoration=textStyles.underline?'underline':'none';
  }
}
async function addCustomFont(){
  const inp=document.getElementById('custom-font-inp');const name=inp.value.trim();if(!name)return;
  await loadFont(name);if(!FONTS.includes(name))FONTS.push(name);
  document.getElementById('font-sel').innerHTML=FONTS.map(f=>`<option value="${f}">${f}</option>`).join('');
  document.getElementById('font-sel').value=name;inp.value='';toast(`Font "${name}" loaded`);
}
async function loadFont(name){
  if(!name||loadedFonts.has(name))return;loadedFonts.add(name);
  const link=document.createElement('link');link.rel='stylesheet';
  link.href=`https://fonts.googleapis.com/css2?family=${encodeURIComponent(name)}:wght@400;700&display=swap`;
  document.head.appendChild(link);
}

function renderAnnoList(){
  const list=document.getElementById('anno-list');
  // Show annotations for current page
  const layer=activeFileType==='pptx'?document.getElementById('pptx-anno-layer'):(pageCanvases[pdfPage]?.annoLayer);
  if(!layer||!layer.children.length){list.innerHTML='<div style="font-size:12px;color:var(--text3);padding:4px 0">None on this page</div>';return}
  list.innerHTML=[...layer.children].map((el,i)=>`<div class="anno-item"><span>${el.contentEditable==='true'?'<svg width="12" height="12" viewBox="0 0 17 17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 5V3.5h10V5M8.5 3.5v10M6.5 13.5h4"/></svg> ':'<svg width="12" height="12" viewBox="0 0 17 17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 3.5h10v10h-10z"/></svg> '}${el.contentEditable==='true'?(esc(el.textContent.slice(0,16))||'text'):'element'} ${i+1}</span><button class="icon-btn" style="width:22px;height:22px" onclick="removeAnno(${i})" aria-label="Remove"><svg width="13" height="13" viewBox="0 0 17 17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4l9 9M13 4l-9 9"/></svg></button></div>`).join('');
}
function removeAnno(i){
  const layer=activeFileType==='pptx'?document.getElementById('pptx-anno-layer'):(pageCanvases[pdfPage]?.annoLayer);
  if(layer)[...layer.children][i]?.remove();renderAnnoList();
}

async function saveAnnotations(){
  if(!pdfDoc&&activeFileType!=='pptx')return;
  const pg=pdfPage;const pc=pageCanvases[pg];
  // Save drawing
  let drawingUrl='';
  if(pc?.drawCanvas){
    const dpr=DPR();const c=pc.drawCanvas;
    const sc=document.createElement('canvas');sc.width=c.width/dpr;sc.height=c.height/dpr;
    sc.getContext('2d').drawImage(c,0,0,sc.width,sc.height);
    drawingUrl=sc.toDataURL();
  }
  const layer=pc?.annoLayer;
  const elements=layer?[...layer.children].map(el=>{
    if(el.contentEditable==='true')return{kind:'text',x:el.style.left,y:el.style.top,text:el.textContent,font:el.style.fontFamily||'',size:el.style.fontSize||'14px',color:el.style.color||'#000'};
    if(el.querySelector('img'))return{kind:'img',x:el.style.left,y:el.style.top,w:el.style.width,h:el.style.height,src:el.querySelector('img').src};
    return{kind:'hl',x:el.style.left,y:el.style.top,w:el.style.width,h:el.style.height,color:el.style.background||'rgba(255,220,50,.4)'};
  }):[];
  if(!annotations[pg])annotations[pg]={};
  const highlights=annotations[pg].highlights;
  annotations[pg]={drawing:drawingUrl,elements,...(highlights?{highlights}:{})};
  await putPage(pg);
  toast('Annotations saved for page '+pg);
}
// Pen drawings are large, so they live apart from the small highlight and text data and only load for the open file.
async function putPage(pg){
  const file=activeFileId,u=uid(),a=annotations[pg];
  if(!a)return Promise.all([dbDel(`users/${u}/annotations/${file}/${pg}`),dbDel(`users/${u}/drawings/${file}/${pg}`)]);
  const{drawing,...rest}=a;
  return Promise.all([
    drawing?dbSet(`users/${u}/drawings/${file}/${pg}`,drawing):dbDel(`users/${u}/drawings/${file}/${pg}`),
    Object.keys(rest).length?dbSet(`users/${u}/annotations/${file}/${pg}`,rest):dbDel(`users/${u}/annotations/${file}/${pg}`)]);
}
async function loadDrawings(){
  const file=activeFileId,drawn=await dbGet(`users/${uid()}/drawings/${file}`)||{},old=[];
  for(const[n,url]of Object.entries(drawn))(annotations[n]??={}).drawing=url;
  for(const n of Object.keys(annotations))if(annotations[n]?.drawing&&!drawn[n])old.push(n); // saved before drawings had their own place
  for(const n of old)await putPage(n).catch(()=>{});
}
async function clearAnnos(){
  const pg=pdfPage;const pc=pageCanvases[pg];
  if(pc?.annoLayer)pc.annoLayer.innerHTML='';
  if(pc?.drawCtx)pc.drawCtx.clearRect(0,0,pc.drawCanvas.width,pc.drawCanvas.height)
  delete annotations[pg];
  if(activeFileId)await putPage(pg);
  renderAnnoList();toast('Cleared page '+pg);
}

// Fix snap-custom-row - remove the conflicting HTML attribute issue by wiring here
document.addEventListener('DOMContentLoaded',()=>{
  const snapSel=document.getElementById('snap-sel');
  if(snapSel)snapSel.addEventListener('change',function(){
    const row=document.getElementById('snap-custom-row');
    if(row)row.style.display=this.value==='custom'?'flex':'none';
  });
});
document.getElementById('pen-size')?.addEventListener('input',function(){document.getElementById('pen-sz-val').textContent=this.value+'px'});
document.getElementById('opacity-sl')?.addEventListener('input',function(){document.getElementById('opacity-val').textContent=this.value+'%'});

// ═══ PPTX VIEWER ═══
async function openPPTX(file,dataUrl){
  const viewer=document.getElementById('viewer');viewer.classList.add('open');
  document.getElementById('mobile-bottom-nav').style.display='none';
  document.getElementById('vca').style.display='none';
  document.getElementById('pptx-area').classList.add('show');
  document.getElementById('v-title').textContent=file.name;
  document.getElementById('v-pg-ctrl').style.display='flex';
  document.getElementById('pptx-loading').style.display='flex';
  document.getElementById('pptx-loading-detail').textContent='';
  pptxSlides=[];pptxCanvases=[];pptxCurrent=0;pptxTexts=[];

  try{
    const b64raw=dataUrl.split(',')[1];
    if(!b64raw)throw new Error('No base64 payload');
    const b64=(b64raw+'===').slice(0,Math.ceil(b64raw.length/4)*4);
    const bin=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
    const blob=new Blob([bin],{type:'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
    const zip=await JSZip.loadAsync(blob);

    const slideFiles=Object.keys(zip.files).filter(k=>/^ppt\/slides\/slide\d+\.xml$/.test(k)&&!k.includes('_rels')).sort((a,b)=>{const na=+a.match(/slide(\d+)/)[1],nb=+b.match(/slide(\d+)/)[1];return na-nb});

    for(let si=0;si<slideFiles.length;si++){
      document.getElementById('pptx-loading-detail').textContent=`Slide ${si+1} / ${slideFiles.length}`;
      const xml=await zip.files[slideFiles[si]].async('string');
      const canvas=await renderPPTXSlide(zip,xml,slideFiles[si]);
      pptxSlides.push(canvas);
      pptxTexts.push(slideText(xml));
    }

    document.getElementById('pptx-loading').style.display='none';
    document.getElementById('pg-in').value=1;document.getElementById('pg-tot').textContent='/ '+pptxSlides.length;
    pdfTotal=pptxSlides.length;
    renderPPTXThumbs();showPPTXSlide(0);

    // Setup PPTX draw canvas
    const mainCanvas=document.getElementById('pptx-canvas');
    const pdc=document.getElementById('pptx-draw-canvas');
    pdc.width=mainCanvas.width;pdc.height=mainCanvas.height;
    pdc.style.width=mainCanvas.style.width;pdc.style.height=mainCanvas.style.height;
    pptxDrawCtx=pdc.getContext('2d');
  }catch(e){
    document.getElementById('pptx-loading').innerHTML=`<span style="color:var(--danger)">Error: ${e.message}</span><br><button class="btn btn-ghost" style="margin-top:12px" onclick="downloadEditedFile()">Download original</button>`;
  }
}

// Plain text of one slide, one line per paragraph (includes tables and grouped shapes).
function slideText(xml){
  const d=new DOMParser().parseFromString(xml,'text/xml');
  return [...d.getElementsByTagName('a:p')].map(p=>[...p.getElementsByTagName('a:t')].map(t=>t.textContent).join('')).filter(t=>t.trim()).join('\n');
}

async function renderPPTXSlide(zip,slideXml,slidePath){
  const W=960,H=540;
  const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,W,H);

  // Load relationships
  const relPath='ppt/slides/_rels/'+slidePath.split('/').pop()+'.rels';
  let rels={};
  if(zip.files[relPath]){const rx=await zip.files[relPath].async('string');const rd=new DOMParser().parseFromString(rx,'text/xml');rd.querySelectorAll('Relationship').forEach(r=>{rels[r.getAttribute('Id')]=r.getAttribute('Target')})}

  const doc=new DOMParser().parseFromString(slideXml,'text/xml');

  // Background
  const bg=doc.querySelector('bg,p\\:bg');
  if(bg){const bgRef=bg.querySelector('bgRef,a\\:bgRef');const bgClr=bgRef?.querySelector('srgbClr,a\\:srgbClr');if(bgClr){ctx.fillStyle='#'+bgClr.getAttribute('val');ctx.fillRect(0,0,W,H)}}

  const spTree=doc.querySelector('spTree');
  if(spTree){for(const shape of [...spTree.children])await drawPPTXElement(ctx,shape,zip,rels,W,H)}
  return canvas;
}

function emuToPx(emu,dim){return emu/914400*96*(dim===W?W/10:H/7.5)||0}
const W=960,H=540;
function emuX(v){return v/9144000*W}
function emuY(v){return v/6858000*H}

async function drawPPTXElement(ctx,shape,zip,rels,W,H){
  const tag=shape.tagName||'';
  const getOff=el=>{const xf=el.querySelector('xfrm,a\\:xfrm');const off=xf?.querySelector('off,a\\:off');const ext=xf?.querySelector('ext,a\\:ext');return{x:emuX(parseInt(off?.getAttribute('x')||0)),y:emuY(parseInt(off?.getAttribute('y')||0)),w:emuX(parseInt(ext?.getAttribute('cx')||9144000)),h:emuY(parseInt(ext?.getAttribute('cy')||6858000))}};

  if(tag.includes('pic')||tag==='p:pic'){
    const blip=shape.querySelector('blip,a\\:blip');const rId=blip?.getAttributeNS?.('http://schemas.openxmlformats.org/officeDocument/2006/relationships','embed')||blip?.getAttribute('r:embed');
    const {x,y,w,h}=getOff(shape);
    if(rId&&rels[rId]){const t=rels[rId];const candidates=['ppt/slides/'+t.replace('../',''),'ppt/'+t.replace('../',''),'ppt/media/'+t.split('/').pop()];
      for(const p of candidates){if(zip.files[p]){const b64=await zip.files[p].async('base64');const ext=p.split('.').pop().toLowerCase();const mime=ext==='png'?'image/png':ext==='gif'?'image/gif':'image/jpeg';await drawImg(ctx,`data:${mime};base64,${b64}`,x,y,w,h);break}}}
    return;
  }

  const {x,y,w,h}=getOff(shape);
  // Fill
  const solid=shape.querySelector('solidFill,a\\:solidFill');const clr=solid?.querySelector('srgbClr,a\\:srgbClr');
  if(clr&&w>0&&h>0){ctx.save();ctx.fillStyle='#'+clr.getAttribute('val');const prst=shape.querySelector('prstGeom,a\\:prstGeom')?.getAttribute('prst');ctx.beginPath();if(prst==='ellipse')ctx.ellipse(x+w/2,y+h/2,w/2,h/2,0,0,Math.PI*2);else if(prst==='roundRect')ctx.roundRect?ctx.roundRect(x,y,w,h,Math.min(w,h)*.1):ctx.rect(x,y,w,h);else ctx.rect(x,y,w,h);ctx.fill();ctx.restore()}

  // Text
  const txBody=shape.querySelector('txBody,p\\:txBody');
  if(txBody){
    let ty=y+4;
    txBody.querySelectorAll('p,a\\:p').forEach(para=>{
      let lineText='',fs=18,bold=false,clrTxt='#222',align='left';
      const pPr=para.querySelector('pPr,a\\:pPr');if(pPr?.getAttribute('algn')==='ctr')align='center';else if(pPr?.getAttribute('algn')==='r')align='right';
      para.querySelectorAll('r,a\\:r').forEach(run=>{
        const rPr=run.querySelector('rPr,a\\:rPr');const sz=rPr?.getAttribute('sz');if(sz)fs=parseInt(sz)/100;if(rPr?.getAttribute('b')==='1')bold=true;
        const rc=run.querySelector('srgbClr,a\\:srgbClr');if(rc)clrTxt='#'+rc.getAttribute('val');
        const t=run.querySelector('t,a\\:t');if(t)lineText+=t.textContent;
      });
      if(lineText.trim()){const fsClamped=Math.min(Math.max(fs,7),80);ctx.save();ctx.fillStyle=clrTxt;ctx.font=`${bold?'bold ':' '}${fsClamped}px sans-serif`;ctx.textAlign=align;const tx=align==='center'?x+w/2:align==='right'?x+w:x+5;ctx.fillText(lineText.slice(0,120),tx,ty+fsClamped,w-8);ty+=fsClamped*1.35;ctx.restore()}
      else ty+=8;
    });
  }
}

function drawImg(ctx,src,x,y,w,h){return new Promise(res=>{const img=new Image();img.crossOrigin='anonymous';img.onload=()=>{ctx.drawImage(img,x,y,w,h);res()};img.onerror=()=>res();img.src=src})}

function renderPPTXThumbs(){
  const c=document.getElementById('pptx-thumbs');c.innerHTML='';
  pptxSlides.forEach((slide,i)=>{
    const wrap=document.createElement('div');wrap.className='thumb-item'+(i===0?' active':'');wrap.style='margin-bottom:8px';wrap.onclick=()=>showPPTXSlide(i);
    const sc=document.createElement('canvas');sc.width=slide.width;sc.height=slide.height;sc.getContext('2d').drawImage(slide,0,0);sc.style='display:block;width:100%;border-radius:5px';
    const lbl=document.createElement('div');lbl.className='thumb-lbl';lbl.textContent=i+1;
    wrap.appendChild(sc);wrap.appendChild(lbl);c.appendChild(wrap);
  });
}

function showPPTXSlide(i){
  pptxCurrent=i;
  document.querySelectorAll('#pptx-thumbs .thumb-item').forEach((el,j)=>el.classList.toggle('active',j===i));
  const target=document.getElementById('pptx-canvas');const slide=pptxSlides[i];if(!slide)return;
  const dpr=DPR();target.width=slide.width*dpr;target.height=slide.height*dpr;
  target.style.width=slide.width+'px';target.style.height=slide.height+'px';
  target.getContext('2d').scale(dpr,dpr);target.getContext('2d').drawImage(slide,0,0,slide.width,slide.height);
  // Resize draw canvas
  const pdc=document.getElementById('pptx-draw-canvas');
  pdc.width=slide.width*dpr;pdc.height=slide.height*dpr;pdc.style.width=slide.width+'px';pdc.style.height=slide.height+'px';
  pptxDrawCtx=pdc.getContext('2d');
  document.getElementById('pg-in').value=i+1;
  // Restore pptx annotations
  const layer=document.getElementById('pptx-anno-layer');layer.innerHTML='';layer.style.width=slide.width+'px';layer.style.height=slide.height+'px';
  renderAnnoList();
}

// ═══ UTILS ═══
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
function reEsc(s){return s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}
function fmtDate(ts){if(!ts)return'';return new Date(ts).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}
function fIcon(t,s=18){if(t==='docx')return`<svg width="${s}" height="${s}" fill="none" viewBox="0 0 18 18" stroke="#5b9bd5" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"><path d="M10.5 2H5a1 1 0 00-1 1v12a1 1 0 001 1h8a1 1 0 001-1V5.5zM10.5 2v3.5H14M6 9l1.2 4L9 9.5l1.8 3.5L12 9"/></svg>`;if(t==='epub')return`<svg width="${s}" height="${s}" fill="none" viewBox="0 0 18 18" stroke="#6cbf7a" stroke-width="1.4" stroke-linejoin="round"><path d="M9 4.5C7.5 3.3 5 3 2.5 3.4v10.4c2.5-.4 5-.1 6.5 1.1 1.5-1.2 4-1.5 6.5-1.1V3.4C13 3 10.5 3.3 9 4.5zM9 4.5v10.4"/></svg>`;if(t==='pdf')return`<svg width="${s}" height="${s}" fill="none" viewBox="0 0 18 18"><path d="M4 2h7l4 4v10a1 1 0 01-1 1H4a1 1 0 01-1-1V3a1 1 0 011-1z" stroke="#e07070" stroke-width="1.4"/><path d="M11 2v4h4" stroke="#e07070" stroke-width="1.2"/><path d="M6 9h6M6 12h4" stroke="#e07070" stroke-width="1.2" stroke-linecap="round"/></svg>`;return`<svg width="${s}" height="${s}" fill="none" viewBox="0 0 18 18"><rect x="2" y="3" width="14" height="11" rx="1.5" stroke="#c8a96e" stroke-width="1.4"/><path d="M5 11.5h8" stroke="#c8a96e" stroke-width="1.3" stroke-linecap="round"/><path d="M9 14.5v1.5" stroke="#c8a96e" stroke-width="1.3" stroke-linecap="round"/><path d="M6 14.5h6" stroke="#c8a96e" stroke-width="1.3" stroke-linecap="round"/></svg>`}
function fThumb(t){if(t==='docx')return`<svg width="44" height="44" fill="none" viewBox="0 0 18 18" stroke="rgba(91,155,213,.65)" stroke-width="1" stroke-linejoin="round" stroke-linecap="round"><path d="M10.5 2H5a1 1 0 00-1 1v12a1 1 0 001 1h8a1 1 0 001-1V5.5zM10.5 2v3.5H14M6 9l1.2 4L9 9.5l1.8 3.5L12 9"/></svg>`;if(t==='epub')return`<svg width="44" height="44" fill="none" viewBox="0 0 44 44" stroke="rgba(108,191,122,.6)" stroke-width="1.8" stroke-linejoin="round"><path d="M22 12c-3.5-3-9-3.7-15-2.8v24c6-.9 11.500-.2 15 2.8 3.5-3 9-3.7 15-2.8v-24c-6-.9-11.500-.2-15 2.8zM22 12v24" fill="rgba(108,191,122,.1)"/></svg>`;if(t==='pdf')return`<svg width="44" height="44" fill="none" viewBox="0 0 44 44"><rect x="8" y="4" width="22" height="30" rx="4" fill="rgba(224,85,85,.1)" stroke="rgba(224,85,85,.45)" stroke-width="1.8"/><path d="M24 4v8h7" stroke="rgba(224,85,85,.45)" stroke-width="1.5"/><path d="M12 16h16M12 21h12M12 26h8" stroke="rgba(224,85,85,.45)" stroke-width="1.5" stroke-linecap="round"/></svg>`;return`<svg width="44" height="44" fill="none" viewBox="0 0 44 44"><rect x="4" y="8" width="36" height="24" rx="3" fill="rgba(200,169,110,.1)" stroke="rgba(200,169,110,.45)" stroke-width="1.8"/><path d="M12 34h20" stroke="rgba(200,169,110,.45)" stroke-width="1.5" stroke-linecap="round"/><path d="M22 32v2" stroke="rgba(200,169,110,.45)" stroke-width="1.5" stroke-linecap="round"/><path d="M10 28l5-10 4 6 3-4 5 8" stroke="rgba(200,169,110,.5)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`}

let toastT;function toast(m){const el=document.getElementById('toast');el.textContent=m;el.classList.add('show');clearTimeout(toastT);toastT=setTimeout(()=>el.classList.remove('show'),2800)}

// ═══════════════════════════════════════════════════
// TTS ENGINE — Natural, un-robotic text-to-speech
// ═══════════════════════════════════════════════════

// 12 carefully curated voice profiles
// Each maps to real Web Speech API voice names across platforms
// and includes prosody tweaks to sound more human
const TTS_CATALOG=[
  {id:'aria',    name:'Aria',     desc:'Natural American',    tag:'clear',      gender:'f', rate:1.0,  pitch:1.05, platform:{win:'Microsoft Aria',    mac:'Samantha',  other:'Google US English'}},
  {id:'jenny',   name:'Jenny',    desc:'Warm & friendly',     tag:'warm',       gender:'f', rate:0.97, pitch:1.1,  platform:{win:'Microsoft Jenny',   mac:'Karen',     other:'Google US English'}},
  {id:'guy',     name:'Guy',      desc:'Clear American male', tag:'clear',      gender:'m', rate:1.0,  pitch:0.95, platform:{win:'Microsoft Guy',     mac:'Tom',       other:'Google US English'}},
  {id:'davis',   name:'Davis',    desc:'Deep & authoritative',tag:'deep',       gender:'m', rate:0.95, pitch:0.88, platform:{win:'Microsoft Davis',   mac:'Alex',      other:'Google UK English Male'}},
  {id:'emma',    name:'Emma',     desc:'British female',      tag:'clear',      gender:'f', rate:0.96, pitch:1.08, platform:{win:'Microsoft Libby',   mac:'Daniel',    other:'Google UK English Female'}},
  {id:'ryan',    name:'Ryan',     desc:'British male',        tag:'warm',       gender:'m', rate:0.98, pitch:0.96, platform:{win:'Microsoft Ryan',    mac:'Daniel',    other:'Google UK English Male'}},
  {id:'sonia',   name:'Sonia',    desc:'Expressive UK',       tag:'expressive', gender:'f', rate:0.95, pitch:1.12, platform:{win:'Microsoft Sonia',   mac:'Moira',     other:'Google UK English Female'}},
  {id:'clara',   name:'Clara',    desc:'Calm Canadian',       tag:'warm',       gender:'f', rate:0.94, pitch:1.02, platform:{win:'Microsoft Clara',   mac:'Samantha',  other:'Google US English'}},
  {id:'liam',    name:'Liam',     desc:'Conversational CA',   tag:'expressive', gender:'m', rate:1.0,  pitch:0.97, platform:{win:'Microsoft Liam',    mac:'Alex',      other:'Google US English'}},
  {id:'natasha', name:'Natasha',  desc:'Warm Australian',     tag:'warm',       gender:'f', rate:0.97, pitch:1.05, platform:{win:'Microsoft Natasha', mac:'Karen',     other:'Google US English'}},
  {id:'william', name:'William',  desc:'Deep Australian',     tag:'deep',       gender:'m', rate:0.93, pitch:0.85, platform:{win:'Microsoft William', mac:'Alex',      other:'Google UK English Male'}},
  {id:'ava',     name:'Ava',      desc:'Storyteller warm',    tag:'expressive', gender:'f', rate:0.96, pitch:1.0,  platform:{win:'Microsoft Ava',     mac:'Samantha',  other:'Google US English'}},
  {id:'andrew',  name:'Andrew',   desc:'Steady & trustworthy',tag:'clear',      gender:'m', rate:0.97, pitch:0.92, platform:{win:'Microsoft Andrew',  mac:'Tom',       other:'Google US English'}},
  {id:'mia',     name:'Mia',      desc:'Energetic Mexican',   tag:'expressive', gender:'f', rate:1.02, pitch:1.1,  platform:{win:'Microsoft Mia',     mac:'Paulina',   other:'Google US English'}},
  {id:'thiago',  name:'Thiago',   desc:'Smooth Brazilian',    tag:'warm',       gender:'m', rate:0.96, pitch:0.9,  platform:{win:'Microsoft Antonio', mac:'Alex',      other:'Google US English'}},
  {id:'luna',    name:'Luna',     desc:'Gentle & meditative', tag:'warm',       gender:'f', rate:0.9,  pitch:1.05, platform:{win:'Microsoft Aria',    mac:'Samantha',  other:'Google US English'}},
  {id:'cole',    name:'Cole',     desc:'Young & casual',      tag:'expressive', gender:'m', rate:1.05, pitch:1.0,  platform:{win:'Microsoft Guy',     mac:'Alex',      other:'Google US English'}},
  {id:'grace',   name:'Grace',    desc:'Soft Irish lilt',     tag:'warm',       gender:'f', rate:0.94, pitch:1.08, platform:{win:'Microsoft Emily',   mac:'Moira',     other:'Google UK English Female'}},
  {id:'ethan',   name:'Ethan',    desc:'Crisp & precise',     tag:'clear',      gender:'m', rate:1.0,  pitch:0.93, platform:{win:'Microsoft Ryan',    mac:'Daniel',    other:'Google UK English Male'}},
  {id:'zara',    name:'Zara',     desc:'Vibrant South African',tag:'expressive',gender:'f', rate:1.0,  pitch:1.1,  platform:{win:'Microsoft Leah',    mac:'Karen',     other:'Google US English'}},
];

let ttsActiveVoiceId='aria';
let ttsSpeaking=false;
let allNotes=[];
let notesLoaded=false;
let notesUnsubscribe=null;
let ttsPaused=false;
let ttsQueue=[];       // array of sentence strings
let ttsQueueIdx=0;
let ttsUtterance=null;
let ttsPageTexts={};   // cached page text
let ttsInitialized=false;
let availableVoices=[];

// Only voices that really exist on this device are shown, so every card works.
// Popular named voices come first, then the device's own English voices, up to 10.
const TTS_POPULAR=['aria','jenny','guy','andrew','ava','emma','ryan','davis','sonia','natasha','liam','clara','william','mia','thiago','luna','cole','grace','ethan','zara'];
let TTS_VOICES=[];
function ttsBuildVoices(){
  const all=(window.speechSynthesis?speechSynthesis.getVoices():[]);
  availableVoices=all;
  const used=new Set(),list=[];
  const take=(p,v)=>{if(v&&!used.has(v.name)){used.add(v.name);list.push({...p,_voice:v})}};
  TTS_POPULAR.forEach(id=>{
    if(list.length>=10)return;
    const p=TTS_CATALOG.find(x=>x.id===id);
    const keys=[p.name,p.platform.win.split(' ').pop()];
    for(const k of keys){
      const v=all.find(v=>!used.has(v.name)&&new RegExp('\\b'+k+'\\b','i').test(v.name));
      if(v){take(p,v);break}
    }
  });
  if(list.length<10){
    const clean=n=>n.replace(/^(Microsoft|Google)\s+/,'').replace(/\s*(Online\s*)?\(Natural\)/i,'').replace(/\s+-\s+.*$/,'').replace(/\s+Online$/,'').trim();
    const rank=v=>/natural|online/i.test(v.name)?0:/google/i.test(v.name)?1:2;
    all.filter(v=>/^en/i.test(v.lang)&&!used.has(v.name)).sort((x,y)=>rank(x)-rank(y)).forEach(v=>{
      if(list.length>=10)return;
      const reg=({'en-US':'American','en-GB':'British','en-AU':'Australian','en-CA':'Canadian','en-IE':'Irish','en-IN':'Indian','en-ZA':'South African'})[v.lang.replace('_','-')]||v.lang;
      take({id:'sys-'+list.length,name:clean(v.name)||v.name,desc:reg+' voice',tag:'clear',gender:'f',rate:1,pitch:1},v);
    });
  }
  TTS_VOICES=list;
  let saved='';try{saved=localStorage.getItem('fabliau_voice')||''}catch(e){}
  if(TTS_VOICES.some(v=>v.id===saved))ttsActiveVoiceId=saved;
  else if(!TTS_VOICES.some(v=>v.id===ttsActiveVoiceId))ttsActiveVoiceId=TTS_VOICES[0]?.id||'';
  const grid=document.getElementById('tts-voice-grid');
  if(!grid)return;
  grid.innerHTML=TTS_VOICES.length?TTS_VOICES.map(v=>`
    <div class="tts-voice-card${v.id===ttsActiveVoiceId?' active':''}" data-voice="${v.id}" onclick="ttsSelectVoice('${v.id}')">
      <div class="tts-voice-name">${v.name}</div>
      <div class="tts-voice-desc">${v.desc}</div>
      <div class="tts-voice-tag tts-tag-${v.tag}">${v.tag}</div>
    </div>`).join(''):'<div style="grid-column:1/-1;font-size:12.5px;color:var(--text3);padding:6px 2px">This browser has no voices installed. Try Chrome or Edge.</div>';
}
function initTTSPanel(){
  if(ttsInitialized)return;
  ttsInitialized=true;
  ttsBuildVoices();
  // Voices often arrive a moment after the page loads
  if(window.speechSynthesis)speechSynthesis.addEventListener('voiceschanged',ttsBuildVoices);
}

function ttsSelectVoice(id){
  ttsActiveVoiceId=id;
  try{localStorage.setItem('fabliau_voice',id)}catch(e){}
  document.querySelectorAll('.tts-voice-card').forEach(c=>c.classList.toggle('active',c.dataset.voice===id));
  // Preview: speak the voice name briefly
  const v=TTS_VOICES.find(x=>x.id===id);
  if(v){
    speechSynthesis.cancel();
    const u=new SpeechSynthesisUtterance(`Hi, I'm ${v.name}.`);
    u.voice=resolveTTSVoice(v);u.rate=v.rate;u.pitch=v.pitch;u.volume=0.8;
    speechSynthesis.speak(u);
  }
}

function resolveTTSVoice(profile){
  if(profile&&profile._voice)return profile._voice;
  if(!availableVoices.length)availableVoices=speechSynthesis.getVoices();
  const isWin=navigator.platform.toLowerCase().includes('win');
  const isMac=navigator.platform.toLowerCase().includes('mac');
  const preferred=isWin?profile.platform.win:isMac?profile.platform.mac:profile.platform.other;

  // Try exact match first
  let voice=availableVoices.find(v=>v.name===preferred);
  if(voice)return voice;
  // Try partial match
  voice=availableVoices.find(v=>v.name.includes(preferred.split(' ').pop()));
  if(voice)return voice;
  // Fallback: gender match
  const genderKeywords=profile.gender==='f'?['female','woman','girl','samantha','karen','moira','victoria','allison']:['male','man','guy','alex','daniel','tom','james'];
  voice=availableVoices.find(v=>genderKeywords.some(k=>v.name.toLowerCase().includes(k)));
  if(voice)return voice;
  // Final fallback: first available
  return availableVoices[0]||null;
}

async function ttsGetPageText(pg){
  if(activeFileType!=='pdf')return pptxTexts[pg-1]||'';
  if(ttsPageTexts[pg])return ttsPageTexts[pg];
  if(!pdfDoc)return '';
  if(!allTextItems[pg]){
    const page=await pdfDoc.getPage(pg);
    const tc=await page.getTextContent();
    allTextItems[pg]=tc.items;
  }
  // Join with smart spacing — items with no trailing space get one added
  let text='';
  allTextItems[pg].forEach((item,i)=>{
    text+=item.str;
    if(item.str&&!item.str.endsWith(' '))text+=' ';
  });
  ttsPageTexts[pg]=text.trim();
  return ttsPageTexts[pg];
}

// Split text into natural sentences for queue-based reading
function ttsTokenize(text){
  // Split on sentence boundaries, keeping punctuation
  const raw=text
    .replace(/\n+/g,' ')
    .replace(/\s+/g,' ')
    .trim();

  // Split on . ! ? followed by space + capital, or end of string
  const sentences=[];
  let buf='';
  const words=raw.split(' ');
  for(let i=0;i<words.length;i++){
    buf+=(buf?' ':'')+words[i];
    const endsWithPunct=/[.!?:;]$/.test(words[i]);
    const nextStartsCap=i+1<words.length&&/^[A-Z"]/.test(words[i+1]);
    const longEnough=buf.length>60;
    if((endsWithPunct&&(nextStartsCap||longEnough))||buf.length>200){
      if(buf.trim())sentences.push(buf.trim());
      buf='';
    }
  }
  if(buf.trim())sentences.push(buf.trim());
  return sentences.filter(s=>s.length>2);
}

// Add natural pauses, fix abbreviations, improve prosody
function ttsPreprocess(sentence){
  return sentence
    // Expand common abbreviations so they sound natural
    .replace(/\bDr\./g,'Doctor').replace(/\bMr\./g,'Mister').replace(/\bMrs\./g,'Misses')
    .replace(/\bMs\./g,'Ms').replace(/\bProf\./g,'Professor').replace(/\betc\./gi,'et cetera')
    .replace(/\bvs\./gi,'versus').replace(/\be\.g\./gi,'for example').replace(/\bi\.e\./gi,'that is')
    // Numbers — add slight separation hint
    .replace(/(\d+),(\d+)/g,'$1 $2')
    // Remove page headers/footers artifacts (common in PDFs)
    .replace(/^\d+\s*$/,'')
    .replace(/^(Page|PAGE)\s+\d+/,'')
    .trim();
}

async function ttsPlay(){
  if(!pdfDoc&&!pptxSlides.length){toast('No document open');return}
  if(ttsPaused&&ttsSpeaking){ttsPause();return}
  ttsHalt();
  ttsSpeaking=false;ttsPaused=false;ttsQueue=[];ttsQueueIdx=0;

  const scope=document.querySelector('input[name="tts-scope"]:checked')?.value||'page';
  let fullText='';

  if(scope==='selection'){
    fullText=window.getSelection()?.toString()||'';
    if(!fullText){toast('Select some text first');return}
  } else if(scope==='page'){
    fullText=await ttsGetPageText(activeFileType!=='pdf'?pptxCurrent+1:pdfPage);
  } else if(scope==='doc'){
    const first=activeFileType!=='pdf'?pptxCurrent+1:pdfPage;
    const total=activeFileType!=='pdf'?pptxSlides.length:pdfTotal;
    for(let pg=first;pg<=Math.min(total,first+50);pg++){
      fullText+=(await ttsGetPageText(pg))+'\n\n';
    }
  }

  if(!fullText.trim()){toast('No readable text on this page');return}

  ttsQueue=ttsTokenize(fullText);
  if(!ttsQueue.length){toast('No sentences found');return}

  ttsQueueIdx=0;
  ttsSpeaking=true;
  ttsSetPlayingState(true);
  ttsShowPlayer();
  ttsReadNext();
}

// Each sentence gets a number, so events from one that was cut off are ignored.
let ttsRun=0;
// Cancel, then resume: some browsers stay stuck on "paused" after you leave the page, and then play nothing.
function ttsHalt(){ttsRun++;speechSynthesis.cancel();speechSynthesis.resume()}
function ttsReadNext(){
  ttsHalt();
  const run=ttsRun;
  if(!ttsSpeaking||ttsQueueIdx>=ttsQueue.length){ttsEnd();return}
  const sentence=ttsPreprocess(ttsQueue[ttsQueueIdx]);
  if(!sentence){ttsQueueIdx++;ttsReadNext();return}

  const profile=TTS_VOICES.find(v=>v.id===ttsActiveVoiceId)||TTS_VOICES[0]||{rate:1,pitch:1};
  const rate=parseFloat(document.getElementById('tts-rate').value)||profile.rate;
  const pitch=parseFloat(document.getElementById('tts-pitch').value)||profile.pitch;

  // Micro-randomization to break robotic rhythm (±2% rate, ±1% pitch)
  const rateJitter=1+(Math.random()-.5)*.04;
  const pitchJitter=1+(Math.random()-.5)*.02;

  ttsUtterance=new SpeechSynthesisUtterance(sentence);
  ttsUtterance.voice=resolveTTSVoice(profile);
  ttsUtterance.rate=Math.min(2,Math.max(0.5,rate*rateJitter));
  ttsUtterance.pitch=Math.min(2,Math.max(0.5,pitch*pitchJitter));
  ttsUtterance.volume=1;

  // Update UI
  const pct=Math.round((ttsQueueIdx/ttsQueue.length)*100);
  document.getElementById('tts-prog').style.width=pct+'%';
  document.getElementById('tts-current-text').textContent=sentence;
  document.getElementById('tts-status-section').style.display='block';
  document.getElementById('tts-pg-label').textContent='Sentence '+(ttsQueueIdx+1)+' / '+ttsQueue.length;
  document.getElementById('tts-player-text').textContent=sentence;
  document.getElementById('tts-player-voice').textContent=profile.name;
  document.getElementById('tts-word-count').textContent=sentence.split(' ').length+' words';

  const advance=wait=>{
    if(run!==ttsRun||!ttsSpeaking||ttsPaused)return;
    ttsQueueIdx++;
    setTimeout(()=>{if(run===ttsRun)ttsReadNext()},wait);
  };
  ttsUtterance.onend=()=>advance(80+Math.random()*80);
  ttsUtterance.onerror=e=>{if(e.error!=='interrupted'&&e.error!=='canceled')advance(100)};

  speechSynthesis.speak(ttsUtterance);
}

function ttsPause(){
  if(!ttsSpeaking)return;
  // Pausing stops the voice and playing again restarts the sentence, which works on every browser.
  ttsPaused=!ttsPaused;
  ttsSetPlayingState(!ttsPaused);
  if(ttsPaused)ttsHalt();else ttsReadNext();
}
function ttsMiniToggle(){ttsPaused?ttsPause():ttsPause()}
function ttsStop(){
  ttsHalt();ttsSpeaking=false;ttsPaused=false;ttsQueue=[];ttsQueueIdx=0;
  ttsSetPlayingState(false);ttsHidePlayer();
  document.getElementById('tts-status-section').style.display='none';
  document.getElementById('tts-prog').style.width='0%';
}
function ttsJump(to){if(!ttsSpeaking||to<0||to>=ttsQueue.length)return;ttsQueueIdx=to;ttsPaused=false;ttsSetPlayingState(true);ttsReadNext()}
function ttsPrev(){ttsJump(ttsQueueIdx-1)}
function ttsNext(){ttsJump(ttsQueueIdx+1)}
// Desktop Chrome cuts long sentences off after about 15 seconds without a nudge. Phones treat pause as stop, so not there.
if(!/Android|iPhone|iPad/i.test(navigator.userAgent))setInterval(()=>{if(ttsSpeaking&&!ttsPaused&&speechSynthesis.speaking){speechSynthesis.pause();speechSynthesis.resume()}},10000);
// Browsers can silently drop speech while you're away. If it didn't move on, say the sentence again when you're back.
let ttsLeftAt=-1;
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){ttsLeftAt=ttsQueueIdx;return}
  if(ttsSpeaking&&!ttsPaused&&ttsQueueIdx===ttsLeftAt)ttsReadNext();
});
addEventListener('pagehide',()=>window.speechSynthesis?.cancel());
function ttsEnd(){ttsSpeaking=false;ttsSetPlayingState(false);ttsHidePlayer();document.getElementById('tts-prog').style.width='100%';toast('Finished reading')}

function ttsSetPlayingState(playing){
  const waveform=document.getElementById('tts-waveform');
  const miniIcon=document.getElementById('tts-mini-icon');
  if(waveform)waveform.classList.toggle('paused',!playing||ttsPaused);
  if(miniIcon){
    miniIcon.innerHTML=playing&&!ttsPaused
      ?'<rect x="2.5" y="2" width="3" height="9" rx="1" fill="currentColor"/><rect x="7.5" y="2" width="3" height="9" rx="1" fill="currentColor"/>'
      :'<path d="M3 2l8 4.5-8 4.5V2z" fill="currentColor"/>';
  }
}
function ttsShowPlayer(){document.getElementById('tts-player').style.display='block'}
function ttsHidePlayer(){document.getElementById('tts-player').style.display='none'}

// Stop TTS when viewer closes
const _origCloseViewer=closeViewer;
closeViewer=function(){ttsStop();_origCloseViewer()};

// ═══ FOLDER EXPLORER IMPORT ═══
let folderImportQueue=[];
let folderImportDone=0;
let folderImportTotal=0;
let folderImportFolderId=null;

function openFolderExplorer(){
  // webkitdirectory is supported on Chrome, Edge, Firefox 50+
  // Safari on iOS/macOS doesn't support it — fall back to multi-file picker
  const inp=document.getElementById('folder-explorer-input');
  const supports=('webkitdirectory' in inp||'mozdirectory' in inp);
  if(supports){
    inp.value='';inp.click();
  } else {
    // Fallback: let them pick multiple files; prompt for a folder name
    const fallback=document.getElementById('folder-explorer-fallback');
    fallback.value='';fallback.click();
  }
}

async function handleFolderExplorer(e){
  const files=[...e.target.files];
  if(!files.length)return;

  // Filter to supported formats
  const supported=files.filter(f=>['pdf','pptx','ppt','docx','epub'].includes(f.name.split('.').pop().toLowerCase()));

  if(!supported.length){
    toast('No PDF, PPTX, Word or EPUB files found. Please select supported files.');
    return;
  }

  // Derive folder name
  let folderName='Imported Folder';
  const hasRelativePath=supported[0].webkitRelativePath&&supported[0].webkitRelativePath.includes('/');
  if(hasRelativePath){
    // Use the top-level directory name from the OS path
    folderName=supported[0].webkitRelativePath.split('/')[0]||folderName;
  } else {
    // Fallback: prompt the user for a name
    const prompted=prompt('Name for this folder:','My Folder');
    if(prompted===null)return; // user cancelled
    folderName=prompted.trim()||'Imported Folder';
  }

  // Show progress modal
  document.getElementById('folder-import-modal').classList.add('open');
  document.getElementById('fi-folder-name').textContent=folderName;
  document.getElementById('fi-total').textContent=supported.length;
  document.getElementById('fi-done').textContent='0';
  document.getElementById('fi-current').textContent='Creating folder…';
  document.getElementById('fi-prog-fill').style.width='0%';
  document.getElementById('fi-err-list').innerHTML='';

  // Create the Fabliau folder in Firebase
  const fid=await dbPush(`users/${uid()}/folders`,{
    name:folderName,
    color:folderColor||'#5599e0',
    createdAt:Date.now()
  });
  folderImportFolderId=fid;
  folderImportTotal=supported.length;
  folderImportDone=0;

  const errors=[];

  for(let i=0;i<supported.length;i++){
    const file=supported[i];
    document.getElementById('fi-current').textContent=`Reading: ${file.name}`;
    document.getElementById('fi-done').textContent=i;
    document.getElementById('fi-prog-fill').style.width=Math.round(i/supported.length*95)+'%';

    try{
      await importSingleFile(file,fid);
    }catch(err){
      errors.push(`${file.name}: ${err.message}`);
    }
    folderImportDone=i+1;
  }

  document.getElementById('fi-prog-fill').style.width='100%';
  document.getElementById('fi-done').textContent=supported.length;
  document.getElementById('fi-current').textContent=errors.length
    ?`Done — ${errors.length} file${errors.length!==1?'s':''} failed`
    :`All ${supported.length} files imported successfully!`;

  if(errors.length){
    document.getElementById('fi-err-list').innerHTML=
      `<div style="font-size:11.5px;color:var(--text3);margin-bottom:4px">Failed files:</div>`+
      errors.map(e=>`<div style="font-size:11.5px;color:var(--danger);padding:2px 0">• ${esc(e)}</div>`).join('');
  }

  renderDash();
  if(curPage==='files')renderFiles();
  toast(`Imported ${supported.length-errors.length} of ${supported.length} files into "${folderName}"`);
}

async function importSingleFile(file,folderId){
  const ext=file.name.split('.').pop().toLowerCase();
  const type=ext==='pdf'?'pdf':ext==='epub'?'epub':ext==='docx'?'docx':'pptx';

  if(!await FolioPlan.room(file.size))throw new Error('Not enough storage left');

  await FolioPlan.storeFile({name:file.name,type,size:file.size,folderId},file,(done,total)=>{
    document.getElementById('fi-current').textContent=`${file.name} — ${Math.min(100,Math.round(done/total*100))}%`;
  });
}

// ═══════════════════════════════════════════════════
// THEMES
// ═══════════════════════════════════════════════════
let currentTheme=localStorage.getItem('folio_theme')||'dark';
function setTheme(t){
  currentTheme=t;
  document.body.className=document.body.className.replace(/theme-\w+/g,'');
  if(t!=='dark')document.body.classList.add('theme-'+t);
  document.querySelectorAll('.theme-btn').forEach(b=>b.classList.toggle('active',b.id==='theme-'+t));
  localStorage.setItem('folio_theme',t);
}
setTheme(currentTheme);

// Settings kept on this device that apply to every page.
function applyDevice(){
  let still,color,rate;
  try{still=localStorage.getItem('fabliau_still');color=localStorage.getItem('fabliau_color');rate=localStorage.getItem('fabliau_rate')}catch(e){return}
  document.documentElement.classList.toggle('still',still==='1');
  if(color)drawColor=color;
  const slider=document.getElementById('tts-rate');
  if(slider&&rate){slider.value=rate;document.getElementById('tts-rate-val').textContent=rate+'×'}
}
applyDevice();
addEventListener('folio-device',applyDevice);
document.addEventListener('change',e=>{if(e.target.id==='tts-rate')try{localStorage.setItem('fabliau_rate',e.target.value)}catch(err){}});

// ═══════════════════════════════════════════════════
// FULLSCREEN READING MODE
// ═══════════════════════════════════════════════════
let isFullscreen=false;
function toggleFullscreen(){
  isFullscreen=!isFullscreen;
  document.getElementById('viewer').classList.toggle('fullscreen',isFullscreen);
  const hint=document.getElementById('fullscreen-hint');
  if(isFullscreen){hint.classList.add('show');setTimeout(()=>hint.classList.remove('show'),2500)}
}

// ═══════════════════════════════════════════════════
// READING PROGRESS TRACKER
// ═══════════════════════════════════════════════════
let readPages={};
function markPageRead(n){
  if(!activeFileId)return;
  const key='folio_read_'+activeFileId;
  const data=JSON.parse(localStorage.getItem(key)||'{}');
  data[n]=true;
  localStorage.setItem(key,JSON.stringify(data));
  readPages=data;
  updateReadingProgressBar();
}
function getReadProgress(){
  if(!activeFileId||!pdfTotal)return 0;
  const key='folio_read_'+activeFileId;
  const data=JSON.parse(localStorage.getItem(key)||'{}');
  readPages=data;
  return Math.round(Object.keys(data).length/pdfTotal*100);
}
function updateReadingProgressBar(){
  const open=document.getElementById('viewer').classList.contains('open');
  document.getElementById('reading-progress-bar').style.width=(open?getReadProgress():0)+'%';
}

// ═══════════════════════════════════════════════════
// BOOKMARKS & TABLE OF CONTENTS
// ═══════════════════════════════════════════════════
let bookmarks=[];
async function loadBookmarks(){
  if(!activeFileId)return;
  const data=await dbGet(`users/${uid()}/bookmarks/${activeFileId}`)||{};
  bookmarks=Object.entries(data).map(([id,b])=>({id,...b})).sort((a,b)=>a.page-b.page);
  renderBookmarks();
}
async function addBookmark(){
  if(!activeFileId)return;
  const label=prompt('Bookmark label:',`Page ${pdfPage}`)||`Page ${pdfPage}`;
  const bm={page:pdfPage,label,createdAt:Date.now()};
  await dbPush(`users/${uid()}/bookmarks/${activeFileId}`,bm);
  await loadBookmarks();
  toast('Bookmark added');
}
function renderBookmarks(){
  const el=document.getElementById('bm-list');
  if(!el)return;
  if(!bookmarks.length){el.innerHTML='<div style="padding:16px;text-align:center;font-size:12.5px;color:var(--text3)">No bookmarks yet</div>';return}
  el.innerHTML=bookmarks.map(b=>`
    <div class="bookmark-item" onclick="jumpPage(${b.page})">
      <svg width="13" height="13" fill="none" viewBox="0 0 13 13"><path d="M2 1h9v12l-4.5-3L2 13V1z" stroke="var(--accent)" stroke-width="1.3" stroke-linejoin="round"/></svg>
      <div style="flex:1;min-width:0">
        <div style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(b.label)}</div>
        <div style="font-size:11px;color:var(--text3)">Page ${b.page}</div>
      </div>
      <button class="bm-del" onclick="event.stopPropagation();deleteBookmark('${b.id}')" aria-label="Remove"><svg width="13" height="13" viewBox="0 0 17 17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4l9 9M13 4l-9 9"/></svg></button>
    </div>`).join('');
}
async function deleteBookmark(id){
  await dbDel(`users/${uid()}/bookmarks/${activeFileId}/${id}`);
  await loadBookmarks();
}
function bmSwitch(tab){
  document.getElementById('bm-toc-panel').style.display=tab==='toc'?'block':'none';
  document.getElementById('bm-manual-panel').style.display=tab==='manual'?'flex':'none';
  document.getElementById('bm-tab-toc').classList.toggle('active',tab==='toc');
  document.getElementById('bm-tab-manual').classList.toggle('active',tab==='manual');
  if(tab==='manual')loadBookmarks();
}
async function buildTOC(){
  const el=document.getElementById('toc-list');
  if(!el||!pdfDoc)return;
  // Use PDF.js built-in outline first
  try{
    const outline=await pdfDoc.getOutline();
    if(outline&&outline.length){
      el.innerHTML=await renderOutlineItems(outline,0);
      el.querySelectorAll('.toc-item').forEach(item=>{
        const pg=parseInt(item.dataset.page);
        if(pg)item.onclick=()=>jumpPage(pg);
      });
      return;
    }
  }catch(e){}
  // Fall back to text-based heading detection
  el.innerHTML='<div style="padding:8px;font-size:12px;color:var(--text3)">Scanning headings…</div>';
  const items=[];
  const maxScan=Math.min(pdfTotal,30);
  for(let pg=1;pg<=maxScan;pg++){
    if(!allTextItems[pg]){
      const page=await pdfDoc.getPage(pg);const tc=await page.getTextContent();allTextItems[pg]=tc.items;
    }
    const pgItems=allTextItems[pg];
    pgItems.forEach(item=>{
      if(!item.str.trim())return;
      const h=Math.abs(item.transform[3]||item.transform[0]||0);
      if(h>16)items.push({text:item.str.trim(),page:pg,size:h,level:h>24?'h1':h>18?'h2':'h3'});
    });
  }
  if(!items.length){el.innerHTML='<div style="padding:16px;text-align:center;font-size:12.5px;color:var(--text3)">No headings detected</div>';return}
  // Deduplicate
  const seen=new Set();const unique=items.filter(i=>{if(seen.has(i.text))return false;seen.add(i.text);return true});
  el.innerHTML=unique.slice(0,60).map(i=>`
    <div class="toc-item ${i.level}" onclick="jumpPage(${i.page})" title="Page ${i.page}">
      ${esc(i.text.slice(0,60))}${i.text.length>60?'…':''}
      <span style="float:right;font-family:var(--mono);font-size:10.5px;color:var(--text3)">${i.page}</span>
    </div>`).join('');
}
async function renderOutlineItems(items,depth){
  let html='';
  for(const item of items){
    let pg=1;
    try{if(item.dest){const ref=Array.isArray(item.dest)?item.dest[0]:null;if(ref){const idx=await pdfDoc.getPageIndex(ref);pg=idx+1;}}}catch(e){}
    html+=`<div class="toc-item${depth===0?' h1':depth===1?' h2':' h3'}" data-page="${pg}" style="padding-left:${10+depth*14}px">${esc(item.title||'')} <span style="float:right;font-family:var(--mono);font-size:10.5px;color:var(--text3)">${pg}</span></div>`;
    if(item.items&&item.items.length)html+=await renderOutlineItems(item.items,depth+1);
  }
  return html;
}

// ═══════════════════════════════════════════════════
// PAGE EXTRACTION
// ═══════════════════════════════════════════════════
let extractSelected=new Set();
async function openExtractModal(){
  if(!pdfDoc){toast('Open a PDF first');return}
  extractSelected=new Set();
  document.getElementById('extract-modal').classList.add('open');
  document.getElementById('ex-name').value=(activeFileObj?.name?.replace('.pdf','')||'document')+'-extract';
  const list=document.getElementById('extract-page-list');
  list.innerHTML='<div style="color:var(--text3);font-size:13px;padding:20px">Loading page previews…</div>';
  list.innerHTML='';
  const maxPrev=Math.min(pdfTotal,40);
  for(let i=1;i<=maxPrev;i++){
    const page=await pdfDoc.getPage(i);const v=page.getViewport({scale:.25});
    const c=document.createElement('canvas');c.width=v.width;c.height=v.height;c.style='width:'+v.width+'px;height:'+v.height+'px;border-radius:4px';
    await page.render({canvasContext:c.getContext('2d'),viewport:v}).promise;
    const item=document.createElement('div');item.className='extract-page-item';item.dataset.pg=i;
    item.style='flex-direction:column;align-items:center;width:'+( v.width+16)+'px';
    item.innerHTML=`<div style="font-family:var(--mono);font-size:11px;color:var(--text3);margin-bottom:4px">Page ${i}</div>`;
    item.insertBefore(c,item.firstChild);
    item.onclick=()=>toggleExtractPage(i,item);
    list.appendChild(item);
  }
  updateExtractCount();
}
function toggleExtractPage(n,el){
  if(extractSelected.has(n)){extractSelected.delete(n);el.classList.remove('selected')}
  else{extractSelected.add(n);el.classList.add('selected')}
  updateExtractCount();
}
function extractSelectRange(){
  const from=parseInt(document.getElementById('ex-from').value)||1;
  const to=parseInt(document.getElementById('ex-to').value)||pdfTotal;
  for(let i=from;i<=Math.min(to,pdfTotal);i++)extractSelected.add(i);
  document.querySelectorAll('.extract-page-item').forEach(el=>{
    const pg=parseInt(el.dataset.pg);if(extractSelected.has(pg))el.classList.add('selected');
  });updateExtractCount();
}
function extractSelectAll(){for(let i=1;i<=pdfTotal;i++)extractSelected.add(i);document.querySelectorAll('.extract-page-item').forEach(el=>el.classList.add('selected'));updateExtractCount()}
function extractSelectNone(){extractSelected.clear();document.querySelectorAll('.extract-page-item').forEach(el=>el.classList.remove('selected'));updateExtractCount()}
function updateExtractCount(){document.getElementById('ex-count').textContent=extractSelected.size}
async function doExtract(){
  if(!extractSelected.size){toast('Select at least one page');return}
  if(!pdfDataUrl){toast('PDF data not loaded');return}
  toast('Extracting pages…');
  try{
    // Use pdf-lib via CDN to build the new PDF
    const{PDFDocument}=await import('https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.esm.min.js');
    const b64raw=pdfDataUrl.split(',')[1];
    const bin=Uint8Array.from(atob(b64raw),c=>c.charCodeAt(0));
    const srcDoc=await PDFDocument.load(bin);
    const newDoc=await PDFDocument.create();
    const pages=[...extractSelected].sort((a,b)=>a-b);
    const copied=await newDoc.copyPages(srcDoc,pages.map(p=>p-1));
    copied.forEach(p=>newDoc.addPage(p));
    const newBytes=await newDoc.save();
    const blob=new Blob([newBytes],{type:'application/pdf'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    const name=(document.getElementById('ex-name').value||'extracted')+'.pdf';
    a.href=url;a.download=name;a.click();
    URL.revokeObjectURL(url);
    document.getElementById('extract-modal').classList.remove('open');
    toast(`Extracted ${pages.length} pages as "${name}"`);
  }catch(e){toast('Extraction failed: '+e.message)}
}

// ═══════════════════════════════════════════════════
// DOCUMENT COMPARISON
// ═══════════════════════════════════════════════════
let cmpDocA=null,cmpDocB=null,cmpPage=1,cmpTotal=1;
function openCompareMode(){
  if(!pdfDoc){toast('Open a PDF first');return}
  const picker=document.getElementById('compare-picker');
  picker.classList.add('open');
  const list=document.getElementById('compare-file-list');
  const pdfs=allFiles.filter(f=>f.type==='pdf'&&f.id!==activeFileId);
  if(!pdfs.length){list.innerHTML='<div style="font-size:13px;color:var(--text3);padding:12px">No other PDFs in your library</div>';return}
  list.innerHTML=pdfs.map(f=>`
    <div class="file-row" onclick="startCompare('${f.id}')" style="cursor:pointer">
      <div class="file-icon pdf">${fIcon('pdf')}</div>
      <div class="file-info"><div class="file-name">${esc(f.name)}</div><div class="file-meta">${fmtDate(f.createdAt)}</div></div>
    </div>`).join('');
}
async function startCompare(fileId){
  document.getElementById('compare-picker').classList.remove('open');
  const f=allFiles.find(x=>x.id===fileId);if(!f)return;
  // Load second doc
  const data=await fileDataUrl(f);
  if(!data){toast('Could not load second document');return}
  const b64=(data.split(',')[1]+'===').slice(0,Math.ceil(data.split(',')[1].length/4)*4);
  const bin=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
  cmpDocA=pdfDoc;
  cmpDocB=await pdfjsLib.getDocument({data:bin,isEvalSupported:false}).promise;
  cmpPage=1;
  cmpTotal=Math.max(cmpDocA.numPages,cmpDocB.numPages);
  document.getElementById('cmp-left-title').textContent=activeFileObj?.name||'Document A';
  document.getElementById('cmp-right-title').textContent=f.name||'Document B';
  document.getElementById('cmp-pg-tot').textContent='/ '+cmpTotal;
  document.getElementById('cmp-pg-in').max=cmpTotal;
  document.getElementById('compare-viewer').classList.add('open');
  renderComparePage(1);
  // Sync scroll
  const la=document.getElementById('cmp-left-area'),ra=document.getElementById('cmp-right-area');
  la.onscroll=()=>{ra.scrollTop=la.scrollTop};ra.onscroll=()=>{la.scrollTop=ra.scrollTop};
}
async function renderComparePage(n){
  cmpPage=n;document.getElementById('cmp-pg-in').value=n;
  async function renderSide(doc,areaId){
    const area=document.getElementById(areaId);area.innerHTML='';
    if(!doc||n>doc.numPages){area.innerHTML='<div style="color:var(--text3);padding:20px;font-size:13px">No page '+n+'</div>';return}
    const page=await doc.getPage(n);const dpr=window.devicePixelRatio||1;
    const vp=page.getViewport({scale:1.2*dpr});
    const c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;
    c.style.width=(vp.width/dpr)+'px';c.style.height=(vp.height/dpr)+'px';
    c.style.boxShadow='var(--shadow)';
    await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;
    area.appendChild(c);
  }
  await Promise.all([renderSide(cmpDocA,'cmp-left-area'),renderSide(cmpDocB,'cmp-right-area')]);
}
function closeCompare(){document.getElementById('compare-viewer').classList.remove('open');cmpDocB=null}
function comparePrevPg(){if(cmpPage>1)renderComparePage(cmpPage-1)}
function compareNextPg(){if(cmpPage<cmpTotal)renderComparePage(cmpPage+1)}
function compareJumpPage(n){renderComparePage(Math.max(1,Math.min(cmpTotal,n||1)))}
// Draggable divider
(function(){
  const div=document.getElementById('compare-divider');if(!div)return;
  let drag=false;
  div.onmousedown=(e)=>{drag=true;e.preventDefault()};
  document.onmousemove=(e)=>{
    if(!drag)return;
    const body=document.getElementById('compare-body');
    const rect=body.getBoundingClientRect();
    const pct=Math.max(20,Math.min(80,(e.clientX-rect.left)/rect.width*100));
    document.getElementById('cmp-left').style.flex='none';
    document.getElementById('cmp-left').style.width=pct+'%';
    document.getElementById('cmp-right').style.flex='1';
  };
  document.onmouseup=()=>{drag=false};
})();

// ═══════════════════════════════════════════════════
// FLASHCARDS
// ═══════════════════════════════════════════════════
let fcDecks={};// {fileId: [{q,a,seen}]}
let fcCurrentDeck=[];
let fcIdx=0;
function getFlashcardKey(){return 'folio_fc_'+(activeFileId||'global')}
function loadFlashcards(){
  const raw=localStorage.getItem(getFlashcardKey());
  fcCurrentDeck=raw?JSON.parse(raw):[];
}
function saveFlashcards(){localStorage.setItem(getFlashcardKey(),JSON.stringify(fcCurrentDeck))}
function openFlashcards(){
  loadFlashcards();
  if(!fcCurrentDeck.length){
    // Seed with instructions card
    fcCurrentDeck=[{q:'How to add flashcards',a:'Select text in any PDF, then click "Flashcard" in the toolbar. Or use the form at the bottom of this panel.',seen:false}];
    saveFlashcards();
  }
  fcIdx=0;
  document.getElementById('fc-deck-name').textContent=activeFileObj?.name||'';
  document.getElementById('flashcard-modal').classList.add('open');
  renderFlashcard();
}
function renderFlashcard(){
  const card=fcCurrentDeck[fcIdx];if(!card)return;
  document.getElementById('fc-card').classList.remove('flipped');
  document.getElementById('fc-front-text').textContent=card.q;
  document.getElementById('fc-back-text').textContent=card.a;
  document.getElementById('fc-idx').textContent=fcIdx+1;
  document.getElementById('fc-total').textContent=fcCurrentDeck.length;
  // Pips
  const pips=document.getElementById('fc-pips');
  pips.innerHTML=fcCurrentDeck.map((c,i)=>`<div class="fc-pip${c.seen?' seen':''}${i===fcIdx?' current':''}" onclick="fcGoTo(${i})"></div>`).join('');
  card.seen=true;saveFlashcards();
}
function flipCard(){document.getElementById('fc-card').classList.toggle('flipped')}
function fcPrev(){if(fcIdx>0){fcIdx--;renderFlashcard()}}
function fcNext(){if(fcIdx<fcCurrentDeck.length-1){fcIdx++;renderFlashcard()}}
function fcGoTo(i){fcIdx=i;renderFlashcard()}
function fcShuffle(){
  for(let i=fcCurrentDeck.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[fcCurrentDeck[i],fcCurrentDeck[j]]=[fcCurrentDeck[j],fcCurrentDeck[i]]}
  fcIdx=0;renderFlashcard();toast('Deck shuffled');
}
function fcAddCard(){
  const q=document.getElementById('fc-new-q').value.trim();
  const a=document.getElementById('fc-new-a').value.trim();
  if(!q||!a){toast('Enter both a question and answer');return}
  fcCurrentDeck.push({q,a,seen:false});saveFlashcards();
  document.getElementById('fc-new-q').value='';document.getElementById('fc-new-a').value='';
  fcIdx=fcCurrentDeck.length-1;renderFlashcard();toast('Card added');
}
function fcAddFromSelection(q,a){
  loadFlashcards();fcCurrentDeck.push({q:q||'Term',a:a||'Definition',seen:false});saveFlashcards();toast('Flashcard added');
}

// ═══════════════════════════════════════════════════
// TRANSLATION (MyMemory — free, no API key needed)
// ═══════════════════════════════════════════════════
async function translatePage(){
  const text=await ttsGetPageText(pdfPage);
  if(!text.trim()){toast('No text on this page');return}
  await doTranslate(text.slice(0,500));
}
async function translateSelection(){
  const sel=window.getSelection()?.toString()?.trim();
  if(!sel){toast('Select some text in the PDF first');return}
  await doTranslate(sel);
}
async function doTranslate(text){
  const lang=document.getElementById('trans-lang').value;
  const out=document.getElementById('trans-output');
  out.textContent='Translating…';
  out.style.color='var(--text3)';
  try{
    // MyMemory: free, 1000 req/day, no key needed for small usage
    const url=`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0,500))}&langpair=en|${lang}`;
    const res=await fetch(url);
    const json=await res.json();
    const translated=json?.responseData?.translatedText;
    if(translated&&!translated.toLowerCase().startsWith('please')){
      out.textContent=translated;out.style.color='var(--text2)';
    } else {
      out.textContent='Translation not available. MyMemory free limit may be reached.';
      out.style.color='var(--text3)';
    }
  }catch(e){out.textContent='Translation failed: '+e.message;out.style.color='var(--danger)'}
}
function copyTranslation(){
  const text=document.getElementById('trans-output').textContent;
  navigator.clipboard?.writeText(text).then(()=>toast('Copied translation')).catch(()=>{});
}

// ═══════════════════════════════════════════════════
// RECENT SEARCH HISTORY
// ═══════════════════════════════════════════════════
function getSearchHistoryKey(){return 'folio_sh_'+(activeFileId||'global')}
function addSearchHistory(query){
  if(!query.trim())return;
  const key=getSearchHistoryKey();
  let hist=JSON.parse(localStorage.getItem(key)||'[]');
  hist=hist.filter(q=>q!==query);hist.unshift(query);hist=hist.slice(0,20);
  localStorage.setItem(key,JSON.stringify(hist));
  renderSearchHistory();
}
function renderSearchHistory(){
  const input=document.getElementById('pdf-sq');
  const query=input?.value||'';
  const key=getSearchHistoryKey();
  const hist=JSON.parse(localStorage.getItem(key)||'[]');
  let el=document.getElementById('search-hist-dropdown');
  if(!hist.length){if(el)el.remove();return}
  if(!el){
    el=document.createElement('div');el.id='search-hist-dropdown';
    el.style.cssText='position:absolute;top:100%;left:0;right:0;background:var(--bg2);border:1px solid var(--border2);border-radius:var(--r8);z-index:100;box-shadow:var(--shadow);overflow:hidden;margin-top:3px';
    input?.parentElement?.style&&(input.parentElement.style.position='relative');
    input?.parentElement?.appendChild(el);
  }
  const filtered=query?hist.filter(h=>h.toLowerCase().includes(query.toLowerCase())):hist;
  if(!filtered.length){el.remove();return}
  el.innerHTML=filtered.slice(0,8).map(h=>`
    <div class="search-hist-item" data-q="${esc(h)}" onclick="useSearchHistory(this.dataset.q)">
      <svg width="12" height="12" fill="none" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5" stroke="currentColor" stroke-width="1.2"/><path d="M6 3.5V6l2 1.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>
      ${esc(h)}
    </div>`).join('');
}
function useSearchHistory(q){
  document.getElementById('pdf-sq').value=q;
  const el=document.getElementById('search-hist-dropdown');if(el)el.remove();
  runSearch();
}
// Hook into runSearch to save history
const _origRunSearch=runSearch;
runSearch=async function(){
  const q=document.getElementById('pdf-sq')?.value?.trim();
  if(q)addSearchHistory(q);
  const el=document.getElementById('search-hist-dropdown');if(el)el.remove();
  await _origRunSearch();
};

// ═══════════════════════════════════════════════════
// KEYBOARD SHORTCUTS PANEL
// ═══════════════════════════════════════════════════
function showShortcuts(){document.getElementById('shortcuts-panel').classList.add('open')}
function hideShortcuts(){document.getElementById('shortcuts-panel').classList.remove('open')}

// ═══════════════════════════════════════════════════
// ONBOARDING TOUR
// ═══════════════════════════════════════════════════
const TOUR_STEPS=[
  {selector:'#nav',title:'Your Library',body:'The sidebar takes you to your files, history, study tools and notes.',pos:'right'},
  {selector:'#page-dashboard',title:'Dashboard',body:'Pick up where you left off, start a focus session and see your recent files.',pos:'center'},
  {selector:'#page-dashboard .actions',title:'Add and find',body:'Add a PDF, PPTX, Word document or EPUB, or search your library with Ctrl+K.',pos:'center'},
  {selector:'#viewer .vbar',title:'Viewer Toolbar',body:'When you open a file you get zoom, themes, fullscreen, comparison, and extraction tools.',pos:'center'},
  {selector:'#vsidebar .stabs',title:'Sidebar Tabs',body:'Search text, browse page thumbnails, annotate, read aloud, manage bookmarks, and translate.',pos:'right'},
  {selector:'#mobile-bottom-nav',title:'Mobile Navigation',body:'On your phone, the bottom bar keeps navigation close.',pos:'top'},
];
let tourStep=0;
// Shown once per account, and counted as seen as soon as it appears, so leaving halfway doesn't bring it back.
let tourStarting=false;
async function startTour(){
  if(tourStarting)return;tourStarting=true;
  for(let i=0;i<100&&!(window._FB&&uid());i++)await new Promise(r=>setTimeout(r,100));
  const id=window._FB&&uid();
  if(!id||document.getElementById('onboard-overlay').classList.contains('open')){tourStarting=false;return}
  const key='folio_tour_done_'+id;
  try{
    if(localStorage.getItem(key))return;
    const seen=localStorage.getItem('folio_tour_done')||await dbGet(`users/${id}/profile/toured`);
    localStorage.setItem(key,'1');
    await dbSet(`users/${id}/profile/toured`,true);
    if(seen)return;
  }catch(e){return}
  tourStep=0;showTourStep();
  document.getElementById('tour-overlay').classList.add('active');
}
function showTourStep(){
  const step=TOUR_STEPS[tourStep];if(!step)return tourFinish();
  const dots=document.getElementById('tour-dots');
  dots.innerHTML=TOUR_STEPS.map((_,i)=>`<div class="tour-dot${i===tourStep?' active':''}"></div>`).join('');
  document.getElementById('tour-title').textContent=step.title;
  document.getElementById('tour-body').textContent=step.body;
  document.getElementById('tour-next-btn').textContent=tourStep===TOUR_STEPS.length-1?'Finish':'Next';
  // Spotlight target
  const target=document.querySelector(step.selector);
  const sp=document.getElementById('tour-spotlight');
  const tt=document.getElementById('tour-tooltip');
  if(target&&step.pos!=='center'){
    const r=target.getBoundingClientRect();
    const pad=8;
    sp.style.cssText=`left:${r.left-pad}px;top:${r.top-pad}px;width:${r.width+pad*2}px;height:${r.height+pad*2}px`;
    // Position tooltip
    if(step.pos==='right'){tt.style.left=(r.right+16)+'px';tt.style.top=r.top+'px'}
    else if(step.pos==='top'){tt.style.left=r.left+'px';tt.style.top=(r.top-180)+'px'}
    else{tt.style.left=(window.innerWidth/2-150)+'px';tt.style.top=(r.bottom+16)+'px'}
  } else {
    sp.style.cssText='left:0;top:0;width:0;height:0;box-shadow:0 0 0 9999px rgba(0,0,0,.65)';
    tt.style.cssText='left:50%;top:50%;transform:translate(-50%,-50%)';
  }
}
function tourNext(){tourStep++;if(tourStep>=TOUR_STEPS.length)tourFinish();else showTourStep()}
function tourSkip(){tourFinish()}
function tourFinish(){document.getElementById('tour-overlay').classList.remove('active')}

// ═══ SELECTION TOOLBAR — ADD FLASHCARD OPTION ═══
const _origShowSel=showSelectionToolbar;
showSelectionToolbar=function(sel){
  _origShowSel(sel);
  const tb=document.getElementById('sel-toolbar');
  if(!tb)return;
  // Add flashcard button if not already there
  if(!tb.querySelector('[data-fc]')){
    const btn=document.createElement('button');btn.dataset.fc='1';
    btn.textContent='Flashcard';btn.setAttribute('data-fc','1');
    btn.style='background:rgba(85,153,224,.15);border:1px solid rgba(85,153,224,.4);color:#80b0e0;border-radius:6px;padding:5px 10px;font-size:12px;font-weight:600;cursor:pointer';
    btn.onclick=()=>{if(selectedTextRange){fcAddFromSelection(selectedTextRange,'');dismissSelToolbar();openFlashcards()}};
    tb.insertBefore(btn,tb.lastElementChild);
  }
};

// Hook switchSTab to trigger side effects
const _origSwitchSTab=switchSTab;
switchSTab=function(t){
  _origSwitchSTab(t);
  if(t==='bm'){buildTOC();loadBookmarks()}
};

// Hook renderPDFPage to mark pages read
const _origRenderPDFPage=renderPage;
renderPage=async function(n){
  await _origRenderPDFPage(n);
  markPageRead(n);
};

// ═══ KEYBOARD ═══
document.addEventListener('keydown',e=>{
  // Global shortcuts (work even outside viewer)
  if(e.key==='?'&&!e.target.closest('input,textarea,[contenteditable]')){showShortcuts();return}

  // Shortcuts panel close
  if(e.key==='Escape'&&document.getElementById('shortcuts-panel').classList.contains('open')){hideShortcuts();return}

  // Alt = cancel tool
  if(e.key==='Alt'){e.preventDefault();if(activeTool){activeTool=null;resetToolUI();toast('Tool cancelled');return}}

  const v=document.getElementById('viewer');
  if(!v.classList.contains('open'))return;

  if(e.key==='Escape'){
    if(isFullscreen){toggleFullscreen();return}
    closeViewer();return;
  }
  if(['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)||e.target.contentEditable==='true')return;
  // Ctrl/Cmd combos first, so Ctrl+F is search (not fullscreen) and Ctrl+arrows control reading aloud
  if(e.ctrlKey||e.metaKey){
    if(e.key==='f'){e.preventDefault();switchSTab('search');document.getElementById('pdf-sq').focus()}
    else if(e.key==='ArrowRight'){e.preventDefault();ttsNext()}
    else if(e.key==='ArrowLeft'){e.preventDefault();ttsPrev()}
    return;
  }
  if(e.key==='ArrowRight'||e.key==='ArrowDown'||e.key==='PageDown')nextPg();
  else if(e.key==='ArrowLeft'||e.key==='ArrowUp'||e.key==='PageUp')prevPg();
  else if(e.key==='+'||e.key==='=')changeZoom(10);
  else if(e.key==='-')changeZoom(-10);
  else if(e.key==='f'||e.key==='F')toggleFullscreen();
  else if((e.ctrlKey||e.metaKey)&&e.key==='f'){e.preventDefault();switchSTab('search');document.getElementById('pdf-sq').focus()}
  else if(e.key===' '&&ttsSpeaking){e.preventDefault();ttsPause()}
  else if((e.ctrlKey||e.metaKey)&&e.key==='ArrowRight'){e.preventDefault();ttsNext()}
  else if((e.ctrlKey||e.metaKey)&&e.key==='ArrowLeft'){e.preventDefault();ttsPrev()}
});

// Mobile
function checkMobile(){
  const isMob=window.innerWidth<=768;
  const viewerOpen=document.getElementById('viewer').classList.contains('open');
  document.getElementById('mobile-bottom-nav').style.display=(isMob&&!viewerOpen)?'flex':'none';
}
window.addEventListener('resize',()=>{checkMobile();if(document.getElementById('zoom-sel').value==='fit'&&pdfDoc)setScaleFit()});
checkMobile();

// Close modal-bg overlays when clicking outside the modal box
document.addEventListener('click',e=>{
  if(!e.target.closest('.anno-el')){
    document.querySelectorAll('.anno-el').forEach(el=>el.classList.remove('anno-selected'));selectedAnno=null;
  }
  // Close notes modal on backdrop click
  const nm=document.getElementById('notes-modal');
  if(nm&&nm.classList.contains('open')&&e.target===nm)nm.classList.remove('open');

});

// ═══ TEXT HIGHLIGHT on PDF text layer ═══
// Users can select text in the transparent text layer and hit a button to save as quote/highlight
let selectedTextRange=null,selectedPage=1;
document.addEventListener('mouseup',handleTextSelection);
document.addEventListener('touchend',handleTextSelection);
function handleTextSelection(){
  const sel=window.getSelection();
  if(!sel||sel.isCollapsed||!sel.toString().trim())return;
  // Only act on selection within a PDF text layer
  const node=sel.anchorNode;
  const anchor=(node?.nodeType===1?node:node?.parentElement)?.closest?.('.pdf-text-layer,.pdf-trans-layer');
  if(!anchor)return;
  selectedPage=parseInt(anchor.closest('.pdf-page-wrap')?.dataset.page)||pdfPage;
  selectedTextRange=sel.toString().trim();
  // Show mini toolbar
  showSelectionToolbar(sel);
}
function showSelectionToolbar(sel){
  let tb=document.getElementById('sel-toolbar');
  if(!tb){
    tb=document.createElement('div');tb.id='sel-toolbar';
    tb.className='sel-pill';
    const ic=d=>`<svg width="14" height="14" viewBox="0 0 17 17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    tb.innerHTML=`
      <button onclick="doTextHighlight()" class="sp-hl">${ic('<path d="M10.5 2.5l4 4-6.5 6.5H4v-4zM3 15h11"/>')}Highlight</button>
      <button onclick="addToNotes()">${ic('<path d="M3 3h11v8H8l-3.5 3V11H3z"/>')}Add note</button>
      <button onclick="saveAsQuote()">${ic('<path d="M3 7.5C3 5 4.5 3.5 7 3.5M3 7.5v4h4v-4zM10 7.5c0-2.5 1.5-4 4-4M10 7.5v4h4v-4z"/>')}Quote</button>
      <button onclick="listenToSelection()">${ic('<path d="M2.5 6.5h2.5L9 3v11l-4-3.5H2.5zM11.5 6a3.5 3.5 0 010 5M13.5 4a6.5 6.5 0 010 9"/>')}Listen</button>
      <button onclick="dismissSelToolbar()" class="sp-x" aria-label="Remove"><svg width="13" height="13" viewBox="0 0 17 17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4l9 9M13 4l-9 9"/></svg></button>`;
    document.body.appendChild(tb);
  }
  // Position near selection
  const range=sel.getRangeAt(0);
  const rect=range.getBoundingClientRect();
  const x=Math.max(8,Math.min(rect.left+rect.width/2-150, window.innerWidth-320));
  const y=Math.max(rect.top-52,8);
  tb.style.left=x+'px';tb.style.top=y+'px';tb.style.display='flex';
}
function listenToSelection(){
  const text=window.getSelection()?.toString()||selectedTextRange||'';
  if(!text.trim()){toast('Select some text first');return}
  initTTSPanel();
  const r=document.getElementById('tts-scope-sel');if(r)r.checked=true;
  ttsPlay();
  const tb=document.getElementById('sel-toolbar');if(tb)tb.style.display='none';
}
// The toolbar goes away when you click anywhere else, or when the selection is gone.
document.addEventListener('mousedown',e=>{
  if(e.button!==0||e.target.closest?.('#sel-toolbar'))return;
  const tb=document.getElementById('sel-toolbar');if(tb)tb.style.display='none';
});
document.addEventListener('selectionchange',()=>{
  const sel=getSelection(),tb=document.getElementById('sel-toolbar');
  if(tb&&tb.style.display!=='none'&&(!sel||sel.isCollapsed))tb.style.display='none';
});
function dismissSelToolbar(){
  const tb=document.getElementById('sel-toolbar');
  if(tb)tb.style.display='none';
  window.getSelection()?.removeAllRanges();
  selectedTextRange=null;
}
function doTextHighlight(){
  if(!selectedTextRange)return;
  // Wrap selected spans with highlight
  const sel=window.getSelection();
  if(!sel||sel.rangeCount===0){dismissSelToolbar();return}
  try{
    const range=sel.getRangeAt(0);
    const mark=document.createElement('mark');
    mark.style.cssText='background:rgba(255,220,50,.4);border-radius:2px;color:inherit;cursor:pointer;';
    mark.title='Click to remove highlight';
    mark.onclick=()=>mark.replaceWith(...mark.childNodes);
    range.surroundContents(mark);
  }catch(e){
    // surroundContents fails if selection crosses elements — just toast
    toast('Select text within a single paragraph to highlight');
  }
  dismissSelToolbar();
}
async function saveAsQuote(){
  if(!selectedTextRange||!activeFileId)return;
  const quote={text:selectedTextRange,page:selectedPage,fileId:activeFileId,fileName:activeFileObj?.name||'',createdAt:Date.now(),type:'quote'};
  await dbPush(`users/${uid()}/notes`,quote);
  toast('Quote saved to Notes');dismissSelToolbar();
}
async function addToNotes(){
  if(!selectedTextRange)return;
  // Open notes panel with the text pre-filled
  openNotes(selectedTextRange);dismissSelToolbar();
}

// ═══ NOTES SYSTEM ═══

function openNotes(prefill){
  document.getElementById('notes-modal').classList.add('open');
  // Update the file link label dynamically
  const fl=document.getElementById('note-file-link');
  if(fl)fl.textContent=activeFileObj?.name||'No file open';
  loadNotesData();
  if(prefill){
    document.getElementById('note-title').value='';
    document.getElementById('note-body').value='"'+prefill+'"\n\n';
    setTimeout(()=>{const nb=document.getElementById('note-body');nb.focus();nb.selectionStart=nb.selectionEnd=nb.value.length},80);
  }
}
async function loadNotesData(){
  if(notesLoaded)return;
  notesLoaded=true;
  if(notesUnsubscribe){notesUnsubscribe();notesUnsubscribe=null;}
  const data=await dbGet(`users/${uid()}/notes`)||{};
  allNotes=Object.entries(data).map(([id,n])=>({id,...n})).sort((a,b)=>b.createdAt-a.createdAt);
  renderNotesList();
  // Live updates
  const{db,ref,onValue}=_FB;
  const unsub=onValue(ref(db,`users/${uid()}/notes`),s=>{
    const d=s.val()||{};
    allNotes=Object.entries(d).map(([id,n])=>({id,...n})).sort((a,b)=>b.createdAt-a.createdAt);
    renderNotesList();
  });
  notesUnsubscribe=unsub;
}
function renderNotesList(){
  const list=document.getElementById('notes-list');
  const search=document.getElementById('notes-search')?.value?.toLowerCase()||'';
  let notes=allNotes;
  if(search)notes=notes.filter(n=>(n.text||n.body||'').toLowerCase().includes(search)||(n.title||'').toLowerCase().includes(search));
  if(!notes.length){
    list.innerHTML=`<div style="text-align:center;padding:40px 20px;color:var(--text3)"><div style="font-family:var(--serif);font-size:16px;margin-bottom:6px">No notes yet</div><div style="font-size:13px">Create notes, save quotes from PDFs</div></div>`;
    return;
  }
  list.innerHTML=notes.map(n=>`
    <div class="note-card${n.type==='quote'?' note-quote':''}" onclick="openNote('${n.id}')">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
        <div style="font-size:11px;font-weight:600;color:${n.type==='quote'?'var(--accent)':'var(--text3)'};text-transform:uppercase;letter-spacing:.8px">${n.type==='quote'?'Quote':'Note'}${n.fileName?' · '+esc(n.fileName.replace(/\.(pdf|pptx)$/i,'')):''}${n.page?' · p.'+n.page:''}</div>
        <button onclick="event.stopPropagation();deleteNote('${n.id}')" style="background:none;border:none;color:var(--text3);cursor:pointer;font-size:14px;line-height:1" aria-label="Remove"><svg width="13" height="13" viewBox="0 0 17 17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4l9 9M13 4l-9 9"/></svg></button>
      </div>
      ${n.title?`<div style="font-size:13.5px;font-weight:600;color:var(--text);margin-bottom:4px">${esc(n.title)}</div>`:''}
      <div style="font-size:13px;color:var(--text2);line-height:1.6;${n.type==='quote'?"font-style:italic;border-left:2px solid var(--accent);padding-left:10px;":''}">${esc((n.text||n.body||'').slice(0,180))}${(n.text||n.body||'').length>180?'…':''}</div>
      <div style="font-size:11px;color:var(--text3);margin-top:6px">${fmtDate(n.createdAt)}</div>
    </div>`).join('');
}
async function saveNote(){
  const title=document.getElementById('note-title').value.trim();
  const body=document.getElementById('note-body').value.trim();
  if(!body){toast('Write something first');return}
  const note={title,body,text:body,fileId:activeFileId||null,fileName:activeFileObj?.name||null,page:pdfDoc?pdfPage:null,type:'note',createdAt:Date.now()};
  await dbPush(`users/${uid()}/notes`,note);
  document.getElementById('note-title').value='';document.getElementById('note-body').value='';
  toast('Note saved');renderNotesList();
}
async function deleteNote(id){
  if(!confirm('Delete this note?'))return;
  await dbDel(`users/${uid()}/notes/${id}`);
  allNotes=allNotes.filter(n=>n.id!==id);renderNotesList();toast('Deleted');
}
function openNote(id){
  const n=allNotes.find(x=>x.id===id);if(!n)return;
  document.getElementById('note-title').value=n.title||'';
  document.getElementById('note-body').value=n.body||n.text||'';
  const fl=document.getElementById('note-file-link');
  if(fl)fl.textContent=n.fileName||'No file';
  document.getElementById('note-body').focus();
}

// Initial font preload
['Source Sans 3','Playfair Display','JetBrains Mono'].forEach(f=>loadFont(f));

// Start tour for new users (after a short delay)
if(curPage==='dashboard')setTimeout(()=>startTour(),1200);

// Hook search input for history dropdown
setTimeout(()=>{
  const sq=document.getElementById('pdf-sq');
  if(sq){sq.addEventListener('focus',renderSearchHistory);sq.addEventListener('input',renderSearchHistory);sq.addEventListener('blur',()=>setTimeout(()=>{const el=document.getElementById('search-hist-dropdown');if(el)el.remove()},200));}
},500);

// ═══ PAGE STARTUP ═══
try{if(localStorage.getItem('folio_nav_collapsed')&&window.innerWidth>768){navCollapsed=true;document.getElementById('nav').classList.add('collapsed')}}catch(e){}
markActiveNav();
if(curPage==='files'){
  const q=new URLSearchParams(location.search);
  currentFolderId=q.get('folder');
  if(q.get('view')==='favorites')document.getElementById('f-filter').value='fav';
  renderFiles();
}
