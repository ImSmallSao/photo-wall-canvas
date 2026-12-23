import {app} from './state.js';
import {inventory} from './resources.js';

const $ = key=>document.getElementById('mat-'+key);
const dialog = ()=>document.getElementById('materials');
const api = 'api/list-decorations.php';
const preferencesKey = ()=> 'material-view:'+app.currentUser?.username;
function remember() {
    try {
        localStorage.setItem(preferencesKey(),JSON.stringify({scale:$('scale').value,sort:$('sort').value}));
    } catch { /* Settings are optional on devices with disabled storage. */ }
}
function restoreView() {
    try {
        const settings=JSON.parse(localStorage.getItem(preferencesKey()));
        $('scale').value=settings?.scale||136;
        $('sort').value=settings?.sort||'score';
        if ($('sort').selectedIndex<0) $('sort').value='score';
        $('grid').style.setProperty('--tile',$('scale').value+'px');
    } catch { /* Use the default grid. */ }
}
let items=[], visible=[], active, admin, pick, generation=0, last, busy=false;
const selection = new Set();
let deletedCategories=new Set();
const bytes = n=>n>=1048576?(n/1048576).toFixed(1)+' MiB':Math.ceil(n/1024)+' KiB';
const status = text=>$('status').textContent=text;
const error = err=>status(err.message);
function element(tag,text) {
    const node = document.createElement(tag);
    if (text!=null) node.textContent=text;
    return node;
}
function button(text,onclick,title=text) {
    const node = element('button',text);
    node.title=title;
    node.onclick=onclick;
    return node;
}
async function request(url,options) {
    const response = await fetch(url,{cache:'no-store',...options});
    const data = await response.json();
    if (!response.ok || !data.success) throw Error(data.failed?.[0]?.error||data.error||'请求失败');
    return data;
}
const post = (url,body)=>request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
export function usedMaterial(info) {
    if (!info.materialId) return;
    post(api,{key:'used',ids:[info.materialId]}).catch(()=>app.showNotification('素材使用记录未同步','warning'));
}
async function load() {
    const token=++generation;
    const duplicate=$('view').value==='duplicate';
    status(duplicate?'正在比对文件内容…':'正在读取素材…');
    const data=await request(pick?api:api+'?manage=1'+(duplicate?'&duplicates=1':''));
    if (token!==generation || !dialog().open) return;
    admin=!pick && data.admin;
    deletedCategories=new Set(Object.keys(data.deletedCategories||{}));
    const cat=$('category'), previous=cat.value;
    cat.replaceChildren(new Option('全部分类',''));
    for (const name of Object.keys(data.categories)) if (!deletedCategories.has(name)) cat.add(new Option(name,name));
    cat.value=previous;
    if (cat.selectedIndex<0) cat.selectedIndex=0;
    items=Object.values(data.categories).flat();
    $('deleted').replaceChildren(new Option('所有已删除分类',''));
    for (const name of deletedCategories) {
        const count=items.filter(i=>i.trashedWith===name).length;
        $('deleted').add(new Option(name+'（随分类删除 '+count+' 项）',name));
    }
    const refs=inventory().items;
    for (const wall of app.walls) for (const page of wall.pages) {
        const add = (src,label)=>{
            const ref=refs.get(src);
            if (ref) (ref.locations ||= []).push({wall,page,label});
        };
        for (const [n,obj] of [...page.photos,...page.nodes].entries()) {
            const name=obj.title || (n<page.photos.length?'照片 '+(n+1):'节点 '+(n-page.photos.length+1));
            add(obj.url,name);
            add(obj.backgroundPhoto?.src,name+' · 背景');
            for (const deco of obj.decorations||[]) add(deco.src,name+' · 装饰');
        }
        for (const deco of page.bgDecorations||[]) add(deco.src,'画布装饰');
        add(page.bgTile?.src,'平铺纹理');
    }
    const sets=$('set'),oldSet=sets.value;
    sets.replaceChildren(new Option('全部素材集',''));
    const names=new Set(items.flatMap(i=>(i.collection||'').split(/\s+/)).filter(Boolean));
    for (const name of names) sets.add(new Option(name,name));
    if (names.has(oldSet)) sets.value=oldSet;
    const counts=new Map();
    for (const item of items) {
        item.ref=refs.get(item.src);
        if (item.digest) counts.set(item.digest,(counts.get(item.digest)||0)+1);
    }
    for (const item of items) item.duplicate=counts.get(item.digest)>1;
    active=items.find(i=>i.materialId===active?.materialId);
    for (const opt of $('action').options) opt.hidden=!admin && ['tags','category','trash','restore','purge'].includes(opt.value);
    render();
}
function render(sort=true) {
    const view=$('view').value, term=$('search').value.trim().toLowerCase();
    const trash=view==='trash';
    const category=$('category').value;
    if (!trash || category) $('deleted').value='';
    $('folder-actions').hidden=!admin || (trash?!deletedCategories.size:!category);
    $('move-all').hidden=$('delete-folder').hidden=trash;
    $('deleted').hidden=$('restore-folder').hidden=!trash;
    $('restore-folder').disabled=!$('deleted').value;
    if (sort) {
        const key=({recent:'used',new:'modified'})[view]||$('sort').value;
        visible=items.filter(i=>{
            if ($('set').value && !(i.collection||'').split(/\s+/).includes($('set').value)) return false;
            if (trash && $('deleted').value && i.category!==$('deleted').value) return false;
            if (!!i.trash!==(view==='trash') || (i.rating||0)<+$('stars').value) return false;
            if ($('category').value && i.category!==$('category').value) return false;
            if (![i.file,i.category,i.tags,i.collection].join(' ').toLowerCase().includes(term)) return false;
            return ({favorite:i.favorite,pinned:i.pinned,recent:i.used,new:true,duplicate:i.duplicate,
                unrated:!i.rating,unused:!i.ref,all:true,trash:true})[view];
        }).sort((a,b)=>(key==='name'?0:(b[key]||0)-(a[key]||0))||a.file.localeCompare(b.file,'zh',{numeric:true}));
        selection.clear();
        last=null;
    }
    if (!visible.includes(active)) active=visible[0];
    for (const opt of $('action').options) {
        if (opt.value==='category') opt.hidden=!admin || trash;
        if (['restore','purge'].includes(opt.value)) opt.hidden=!admin || $('view').value!=='trash';
        if (opt.value==='trash') opt.hidden=!admin || $('view').value==='trash';
    }
    const grid=$('grid');
    grid.replaceChildren();
    if (sort) grid.scrollTop=0;
    if (!visible.length) grid.append(element('p',items.length?'没有符合条件的素材':'先创建分类，再上传或拖入图片。'));
    const fragment=document.createDocumentFragment();
    for (const [index,i] of visible.entries()) {
        const card=element('article');
        card.classList.toggle('active',active===i);
        const img=new Image();
        img.loading='lazy';
        img.src=i.thumbUrl||i.src;
        img.alt=i.file;
        img.onerror=()=>{img.onerror=null;img.src=i.src;};
        const check=element('input');
        check.type='checkbox';
        check.checked=selection.has(i);
        check.setAttribute('aria-label','选择 '+i.file);
        const heart=button(i.favorite?'♥':'♡',()=>edit('favorite',!i.favorite,[i]),i.favorite?'取消收藏':'收藏');
        heart.className='heart';
        const stars=element('div');
        stars.className='stars';
        for (let n=1;n<=5;n++) stars.append(button(i.rating>=n?'★':'☆',()=>edit('rating',i.rating===n?0:n,[i]),n+' 星'));
        const title=element('span',(i.pinned?'📌 ':'')+i.file);
        title.title=i.file;
        const caption=element('div');
        caption.className='mat-caption';
        caption.append(title);
        if (admin && !i.trash) {
            const rename=button('✎',()=>action('name',[i]),'重命名素材');
            rename.setAttribute('aria-label','重命名素材');
            caption.append(rename);
        }
        if (pick) {
            card.append(img,caption);
            if (i.favorite || i.rating) card.append(element('small',(i.favorite?'♥ ':'')+'★'.repeat(i.rating||0)));
        } else card.append(img,check,heart,caption,stars);
        if (i.ref || i.protected) {
            const badge=element('small',[i.protected?'已保护':'',i.ref?'引用 '+i.ref.refs.length:''].filter(Boolean).join(' · '));
            card.append(badge);
        }
        card.onclick=e=>{
            if (e.target.closest('button')) return;
            if (!pick && (e.target===check || e.ctrlKey || e.metaKey || e.shiftKey)) {
                if (e.shiftKey && last!=null) {
                    for (const entry of visible.slice(Math.min(index,last),Math.max(index,last)+1)) selection.add(entry);
                } else if (selection.has(i)) selection.delete(i); else selection.add(i);
                last=index;
                return render(false);
            }
            grid.querySelector('.active')?.classList.remove('active');
            active=i;
            card.classList.add('active');
            detail();
            if (pick && !i.trash && e.target===img) apply(i);
        };
        fragment.append(card);
    }
    grid.append(fragment);
    detail();
}
function apply(i) {
    const fn=pick;
    dialog().close();
    fn(i);
}
function preview() {
    if (!active) return;
    $('zoom').value=100;
    $('zoom').oninput();
    $('preview').querySelector('img').src=active.src;
    $('preview').showModal();
}
function detail() {
    const area=$('detail'), i=active;
    area.replaceChildren();
    $('all').textContent=selection.size && selection.size===visible.length?'取消全选':'全选';
    if (pick) status(visible.length+' 项 · 点击图片使用，点击名称查看详情');
    else status(visible.length+' 项 · '+bytes(visible.reduce((sum,i)=>sum+i.size,0))+' · 已选 '+selection.size+' 项');
    if (!i) return;
    const img=new Image();
    const desc=element('p',i.category+' · '+bytes(i.size));
    img.onload=()=>desc.textContent+=' · '+img.naturalWidth+' × '+img.naturalHeight;
    img.onerror=()=>desc.textContent+=' · 无法加载';
    img.src=i.src;
    img.onclick=preview;
    area.append(img,element('h3',i.file),desc);
    if (pick) {
        if (!i.trash) area.append(button('使用素材',()=>apply(i)));
        if (i.tags) area.append(element('p','标签 · '+i.tags));
        return;
    }
    area.append(button(i.pinned?'取消置顶':'置顶',()=>edit('pinned',!i.pinned,[i])),
        button('素材集',()=>action('collection',[i])));
    area.append(element('p','个人使用 '+(i.count||0)+' 次 · 项目引用 '+(i.ref?.refs.length||0)+' 处'));
    if (i.collection) area.append(element('p','素材集 · '+i.collection));
    if (i.tags) area.append(element('p','标签 · '+i.tags));
    for (const {wall,page,label} of i.ref?.locations||[]) {
        const name=String(wall.name||'未命名').slice(0,36)+' / '+page.name+' / '+label;
        if (pick) area.append(element('div',name));
        else area.append(button(name,async()=>{
            dialog().close();
            if (app.currentWallId!==wall.id && !await app.switchWall(wall.id)) return;
            if (app.getCurrentPage().id!==page.id) app.switchPage(page.id);
        },'前往引用页面'));
    }
    if (i.trash) area.append(element('p','已移入回收站 · '+new Date(i.trash*1000).toLocaleDateString()));
    if (admin) {
        if (!i.trash) {
            for (const [key,text] of Object.entries({name:'重命名',tags:'标签',category:'移动分类'}))
                area.append(button(text,()=>action(key,[i])));
            area.append(button(i.protected?'解除保护':'保护',()=>edit('protected',!i.protected,[i])));
        }
        if (i.trash) {
            const purge=button('彻底删除',()=>action('purge',[i]));
            purge.className='purge';
            area.append(purge);
        }
        area.append(button(i.trash?'恢复':'移入回收站',()=>action(i.trash?'restore':'trash',[i])));
    }
}
async function edit(key,value,targets,destination) {
    if (pick) return;
    if (busy) return status('正在保存，请稍后再试');
    if (!targets.length) return;
    busy=true;
    try {
        const result=await post(api,{key,value,destination,ids:targets.map(i=>i.materialId)});
        if (key==='purge') {
            await load();
            status('已彻底删除 '+result.deleted+' 项'+(result.skipped.length?'，跳过 '+result.skipped.length+' 项（'+[...new Set(result.skipped)].slice(0,3).join('、')+'）':'')+
                (result.failures?'，有文件未清理，请检查服务器权限':''));
            return;
        }
        for (const item of targets) item[key]=value;
        if (['trash','category','name','collection'].includes(key)) await load();
        else {
            const hide=($('view').value==='favorite' && key==='favorite' && !value)
                || ($('view').value==='pinned' && key==='pinned' && !value)
                || (key==='rating' && (value<+$('stars').value || ($('view').value==='unrated' && value)));
            if (hide) visible=visible.filter(i=>!targets.includes(i));
            if (hide) for (const item of targets) selection.delete(item);
            render(false);
        }
    } catch(err) {error(err);}
    finally {busy=false;}
}
async function chooseDestination(targets,restore=false) {
    const modal=$('destination'), select=modal.querySelector('select');
    const excluded=new Set(targets.map(i=>i.category));
    const names=[...$('category').options].map(o=>o.value).filter(name=>name && (excluded.size>1 || !excluded.has(name)));
    if (!names.length) return status('请先新建目标分类，或先还原原分类');
    select.replaceChildren(...names.map(name=>new Option(name,name)));
    modal.querySelector('p').textContent=restore?'原分类已删除。请选择还原位置，其他素材仍回到原分类。':'移动 '+targets.length+' 项素材，保留原文件路径和已有引用。';
    modal.returnValue='';
    modal.showModal();
    await new Promise(resolve=>modal.onclose=resolve);
    if (modal.returnValue==='ok') {
        if (restore) return edit('trash',false,targets,select.value);
        return edit('category',select.value,targets);
    }
}
async function folderAction(restore) {
    const name=$(restore?'deleted':'category').value;
    if (!name || busy) return;
    const count=items.filter(i=>restore?i.trashedWith===name:i.category===name&&!i.trash).length;
    const message=restore?'还原分类「'+name+'」和随它删除的 '+count+' 项素材？':
        '将分类「'+name+'」及全部 '+count+' 项素材移入回收站？包括筛选条件之外的素材，已有作品仍可显示。';
    if (!confirm(message)) return;
    busy=true;
    try {
        await post(api,{key:restore?'restoreCategory':'deleteCategory',value:name});
        reset();
        await load();
        $('category').value=restore?name:'';
        render();
        status('分类「'+name+'」'+(restore?'已还原':'已移入回收站'));
    } catch(err) {error(err);}
    finally {busy=false;}
}
function action(key,targets) {
    if (!targets.length) return status('请先勾选素材');
    if (key==='category') return chooseDestination(targets);
    if (key==='restore' && targets.some(i=>deletedCategories.has(i.category))) return chooseDestination(targets,true);
    if (key==='purge') {
        if (targets.some(i=>!i.trash)) return status('请在回收站中选择素材');
        const safe=targets.filter(i=>!i.protected && !i.ref?.refs.length);
        if (!safe.length) return status('素材正在使用或已受保护，无法彻底删除');
        if (!confirm('彻底删除 '+safe.length+' 项素材？原文件、缩略图和所有人的评分收藏将永久删除，无法恢复。项目及备份引用的素材会保留。')) return;
        return edit('purge',true,safe);
    }
    if (key==='trash'||key==='restore') {
        const refs=targets.reduce((sum,i)=>sum+(i.ref?.refs.length||0),0);
        if (key==='trash' && !confirm('将 '+targets.length+' 项移入共享回收站？当前项目有 '+refs+' 处引用，原文件将保留，所有用户的选择器都会隐藏这些素材。')) return;
        return edit('trash',key==='trash',targets);
    }
    if (key==='favorite'||key==='unfavorite') return edit('favorite',key==='favorite',targets);
    const label={name:'重命名素材（保留文件路径和已有引用）',tags:'共享标签，用空格分隔',collection:'个人素材集名称，多个用空格分隔',rating:'输入 0 至 5，0 清除评分',
        category:'目标分类（保留文件路径）\n'+[...$('category').options].slice(1).map(o=>o.value).join('、')};
    if (!label[key]) return;
    const value=prompt(label[key],key==='name'?targets[0].file:targets[0][key]??'');
    if (value!==null) edit(key,key==='rating'?Number(value):value,targets);
}
async function upload(files) {
    if (pick || !files.length || busy) return;
    const category=$('category').value || prompt('输入已有分类名称', $('category').options[1]?.value||'');
    if (!category) return;
    if (![...$('category').options].some(o=>o.value===category)) return status('请先创建分类');
    busy=true;
    const failures=[];
    try {
        for (const [index,file] of Array.from(files).entries()) {
            status('上传中 '+(index+1)+' / '+files.length);
            const body=new FormData();
            body.append('category',category);
            body.append('files[]',file);
            try { await request('api/upload-decorations.php',{method:'POST',body}); }
            catch(err) {failures.push(file.name+' '+err.message);}
        }
        $('category').value=category;
        reset();
        $('sort').value='modified';
        await load();
        status('已上传 '+(files.length-failures.length)+' 项 '+failures.slice(0,3).join('、'));
    } catch(err) {error(err);}
    finally {busy=false;}
}
function reset() {
    $('view').value='all';
    $('set').value='';
    $('search').value='';
    $('stars').value='0';
    $('sort').value='score';
}
export function openMaterials(callback=null) {
    pick=callback;
    admin=false;
    dialog().classList.toggle('select-only',!!pick);
    for (const option of $('view').options) {
        if (['trash','duplicate','unused'].includes(option.value)) option.hidden=option.disabled=!!pick;
    }
    active=null;
    reset();
    restoreView();
    $('category').replaceChildren();
    $('title').textContent=pick?'选择素材':'资源中心';
    $('category').value='';
    $('detail').replaceChildren();
    $('grid').replaceChildren();
    selection.clear();
    visible=[];
    dialog().showModal();
    load().catch(error);
}
export function initMaterials() {
    document.getElementById('open-materials').onclick=()=>openMaterials();
    $('close').onclick=()=>dialog().close();
    $('preview').querySelector('button').onclick=()=>$('preview').close();
    const picture=$('preview').querySelector('img');
    $('zoom').oninput=()=>picture.style.transform='scale('+($('zoom').value/100)+')';
    $('backdrop').onchange=()=>picture.style.background=$('backdrop').value;
    function step(delta) {
        if (!visible.length) return;
        active=visible[(visible.indexOf(active)+delta+visible.length)%visible.length];
        picture.src=active.src;
        render(false);
    }
    $('prev').onclick=()=>step(-1);
    $('next').onclick=()=>step(1);
    $('preview').onkeydown=e=>{
        e.stopPropagation();
        if (e.target.matches('input,select')) return;
        if (e.key==='ArrowLeft') step(-1);
        if (e.key==='ArrowRight') step(1);
    };
    $('preview').onwheel=e=>{
        e.preventDefault();
        $('zoom').value=Number($('zoom').value)-Math.sign(e.deltaY)*10;
        $('zoom').oninput();
    };
    $('deleted').onchange=()=>{ $('category').value=''; render(); };
    $('delete-folder').onclick=()=>folderAction(false);
    $('restore-folder').onclick=()=>folderAction(true);
    $('move-all').onclick=()=>action('category',items.filter(i=>!i.trash && i.category===$('category').value));
    $('folder').onclick=async()=>{
        if (pick) return;
        const name=prompt('新建素材分类');
        if (!name) return;
        try {
            await post('api/decoration-folder.php',{name});
            await load();
            $('category').value=name;
            render();
        } catch(err) {error(err);}
    };
    $('files').onchange=async e=>{await upload(e.target.files);e.target.value='';};
    $('upload').onclick=()=>$('files').click();
    const d=dialog();
    d.onclose=()=>{
        if (d.open) return;
        ++generation;
        pick=null;
        selection.clear();
        visible=items=[];
        active=null;
        $('grid').replaceChildren();
        $('detail').replaceChildren();
    };
    d.ondragover=e=>e.preventDefault();
    d.ondrop=e=>{e.preventDefault();upload(e.dataTransfer.files);};
    d.onpaste=e=>{if (e.clipboardData.files.length) upload(e.clipboardData.files);};
    for (const key of ['search','category','stars','sort','set']) $(key).oninput=()=>render();
    $('sort').onchange=remember;
    $('scale').onchange=remember;
    $('view').onchange=()=>{
        if ($('view').value==='trash') $('category').value='';
        if ($('view').value==='duplicate') load().catch(error);
        else render();
    };
    $('scale').oninput=()=>$('grid').style.setProperty('--tile',$('scale').value+'px');
    $('all').onclick=()=>{
        if (selection.size===visible.length) selection.clear();
        else for (const item of visible) selection.add(item);
        render(false);
    };
    $('action').onchange=e=>{action(e.target.value,[...selection]);e.target.value='';};
    d.onkeydown=e=>{
        e.stopPropagation();
        if (pick || e.target.matches('input,select') || e.repeat) return;
        if ((e.ctrlKey||e.metaKey) && e.key==='u') {e.preventDefault();$('files').click();return;}
        if (!active) return;
        if (e.key==='F2' && admin && !active.trash) {action('name',[active]);return;}
        const targets=selection.size?[...selection]:[active];
        if (/^[0-5]$/.test(e.key)) edit('rating',Number(e.key),targets);
        else if (e.key==='f') edit('favorite',!active.favorite,targets);
        else if (e.key==='Delete' && admin && !active.trash) action('trash',targets);
        else if (e.key===' ' && !e.target.matches('button')) {e.preventDefault();preview();}
        else if (e.key==='a' && (e.ctrlKey||e.metaKey)) {e.preventDefault();$('all').click();}
    };
    for (const btn of document.querySelectorAll('[data-library]')) btn.onclick=()=>openMaterials(info=>{
        const type=btn.dataset.library==='deco'?app.appState.decorationEditorTarget:btn.dataset.library;
        if (type==='tile') app._onBgTileSelect(info);
        else if (type==='node') app._addNodeDecoration(info);
        else if (type==='photo') app._addPhotoDecoration(info);
        else app._addBgDecoration(info);
    });
}
