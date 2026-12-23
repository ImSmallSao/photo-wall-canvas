import {app} from './state.js';
import {inventory,pack} from './resources.js';

const el = id => document.getElementById(id);
const mib = bytes => (bytes/1048576).toFixed(2)+' MiB';

export function scopeProject(walls,current,scope,selected) {
    const chosen = walls.filter(w=>scope==='all' || (scope==='pick'?selected.has(w.id):w.id===current));
    if (!chosen.length) throw Error('请至少选择一面照片墙');
    const data = structuredClone({walls:chosen,currentWallId:chosen.some(w=>w.id===current)?current:chosen[0].id,
        exportedAt:new Date().toISOString()});
    const byId = new Map(data.walls.map(w=>[w.id,w]));
    let omitted = 0;
    for (const w of data.walls) {
        if (scope==='page') {
            w.pages = w.pages.filter(p=>p.id===w.currentPageId);
            w.pages[0].index = 0;
        }
        if (!byId.has(w.parentWallId)) w.parentWallId = null;
        w.isMainWall = w.parentWallId == null;
        let root = w;
        const seen = new Set();
        while (byId.has(root.parentWallId)) {
            if (seen.has(root)) throw Error('照片墙层级存在循环');
            seen.add(root);
            root = byId.get(root.parentWallId);
        }
        w.mainWallId = root.id;
        for (const p of w.pages) for (const n of p.nodes || []) {
            if (n.subWallId && !byId.has(n.subWallId)) {
                n.subWallId = null;
                omitted++;
            }
        }
    }
    return {...inventory(data),omitted};
}

function summary(data) {
    const pages = data.walls.flatMap(w=>w.pages||[w]);
    const photos = pages.flatMap(p=>p.photos||[]);
    const nodes = pages.flatMap(p=>p.nodes||[]);
    const decos = [...photos,...nodes].reduce((n,v)=>n+(v.decorations?.length||0),0)
        + pages.reduce((n,p)=>n+(p.bgDecorations?.length||0),0);
    return data.walls.length+' 面墙 · '+pages.length+' 页 · '+photos.length+' 张照片 · '+nodes.length+' 个节点 · '+decos+' 个装饰';
}

async function estimate(data,items,music,signal) {
    let total = new Blob([JSON.stringify(data)]).size;
    let unknown = 0;
    if (music) {
        const res = await fetch('api/bgm.php',{signal});
        if (!res.ok) throw Error();
        for (const track of (await res.json()).files) total += Number(track.size)||0;
    }
    const urls = [...items.keys()].filter(src=>!src.startsWith('data:image/'));
    const worker = async ()=>{
        while (urls.length && !signal.aborted) {
            try {
                const url = new URL(urls.pop(),location.href);
                if (url.origin!==location.origin || !/\/(uploads|image|thumbnails)\//.test(url.pathname)) throw Error();
                const res = await fetch(url,{method:'HEAD',signal});
                const length = res.headers.get('Content-Length');
                if (!res.ok || !length) throw Error();
                total += Number(length);
            } catch { unknown++; }
        }
    };
    await Promise.all([worker(),worker(),worker()]);
    return (unknown?'已知大小 ':'预计大小 ')+mib(total)+(unknown?'，另有 '+unknown+' 项大小未知':'');
}

export function initProjectDialogs() {
    const dialog = el('project-export'), field = dialog.querySelector('fieldset');
    const scope = el('project-scope'), format = el('project-format'), music = el('project-music');
    const list = el('project-walls'), button = el('pack-project'), status = dialog.querySelector('output');
    const project = ()=>scopeProject(app._serializeWalls(),app.currentWallId,scope.value,
        new Set([...list.querySelectorAll(':checked')].map(input=>input.wallId)));
    let estimateJob;
    dialog.onclose = ()=>estimateJob?.abort();
    function refresh() {
        estimateJob?.abort();
        const zip = format.value==='zip';
        list.hidden = scope.value!=='pick';
        el('music-option').hidden = !zip;
        el('project-hint').textContent = zip?'包含所选范围引用的本地图片。外部链接无法打包。上限 512 MiB。':'仅保存布局与文件路径。更换服务器后，原图片可能无法显示。';
        try {
            const {data,items,omitted} = project();
            status.textContent = summary(data)+'\n'+(zip?items.size+' 个图片资源':'布局大小 '+mib(new Blob([JSON.stringify(data,null,2)]).size))
                +(omitted?'\n有 '+omitted+' 个子墙链接不在范围内，导出的副本将移除这些链接。':'');
            button.disabled = false;
            if (zip) {
                estimateJob = new AbortController();
                const {signal} = estimateJob;
                estimate(data,items,music.checked,signal).catch(()=>'暂时无法估算体积').then(text=>{
                    if (!signal.aborted) status.textContent += '\n'+text;
                });
            }
        } catch(err) {status.textContent = err.message; button.disabled = true;}
    }
    app.openProjectExport = ()=>{
        list.replaceChildren();
        for (const w of app.walls) {
            const row = document.createElement('label');
            const input = Object.assign(document.createElement('input'),{type:'checkbox',wallId:w.id,checked:w.id===app.currentWallId});
            row.append(input,w.name);
            list.append(row);
        }
        scope.value='wall';
        format.value='zip';
        music.checked=false;
        refresh();
        dialog.showModal();
    };
    field.onchange = refresh;
    dialog.oncancel = e=>{if(field.disabled) e.preventDefault();};
    button.onclick = async ()=>{
        estimateJob?.abort();
        const close = dialog.querySelector('form button');
        close.disabled = field.disabled = button.disabled = true;
        try {
            const snapshot = project();
            if (format.value==='zip') await pack(status,snapshot,music.checked);
            else {app.exportJson(snapshot.data);dialog.close();}
        } catch(err) {status.textContent = err.message;}
        finally {close.disabled = field.disabled = button.disabled = false;}
    };
    el('save-image').onclick = ()=>{el('image-export').close();app.exportImage();};
}

export async function previewImport(data,archive,file) {
    const dialog = el('project-import'), status = dialog.querySelector('output');
    const mode = dialog.querySelector('select'), button = el('confirm-import');
    const music = Object.keys(archive?.files||{}).filter(k=>k.startsWith('uploads/bgm/')).length;
    dialog.querySelector('p').textContent = file.name+' · '+mib(file.size)+'\n'+data.walls.map(w=>w.name).join('、').slice(0,200)+'\n'+summary(data)
        +(music?'\n将上传 '+music+' 首音乐，同名文件另存副本。':'');
    mode.value = 'new';
    mode.options[1].disabled = data.walls.length!==1 || !data.walls[0].pages;
    const queue = [...inventory(data).items];
    const failed = [];
    let skipped = 0;
    const run = Symbol();
    dialog.run = run;
    button.disabled = true;
    status.textContent = '正在检查图片…';
    dialog.returnValue = '';
    dialog.showModal();
    const result = new Promise(resolve=>dialog.onclose=()=>resolve(dialog.returnValue==='ok'?mode.value:null));
    async function worker() {
        while (queue.length && dialog.open && dialog.run===run) {
            const [src,item] = queue.pop();
            let objectUrl;
            try {
                const bytes = archive?.files[src];
                if (bytes) objectUrl = URL.createObjectURL(new Blob([bytes]));
                else if (archive && !src.startsWith('data:image/')) throw Error();
                else if (!src.startsWith('data:image/') && new URL(src,location.href).origin!==location.origin) {
                    skipped++;
                    continue;
                }
                const img = new Image();
                img.src = objectUrl || src;
                await img.decode();
            } catch {failed.push(item.label);}
            finally {if (objectUrl) URL.revokeObjectURL(objectUrl);}
        }
    }
    Promise.all([worker(),worker(),worker()]).then(()=>{
        if (dialog.run!==run || !dialog.open) return;
        status.textContent = (failed.length?'图片缺失或无法解码 '+failed.length+' 项 · '+failed.slice(0,5).join('、'):'本地图片检查通过')
            +(skipped?'\n外部图片未检查 '+skipped+' 项':'');
        button.disabled = !!archive && failed.length>0;
    });
    return result;
}
