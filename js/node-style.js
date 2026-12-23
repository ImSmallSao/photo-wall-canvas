import {app} from './state.js';

const field = key=>document.getElementById('ns-'+key);
const defaults = {font:'inherit',weight:'600',align:'center',vertical:'center',stroke:0,ink:'#000000',
    shadow:false,width:0,color:'#ffffff',line:'solid',radius:12};
const current = ()=>app.getCurrentWall()?.nodes.find(n=>n.id===app.appState.editingNodeId);
const storageKey = ()=>'photoWall.nodeStyles.'+(app.currentUser?.username || 'local');
let copied;

export function paintNodeStyle(el,node) {
    const s = {...defaults,...node.appearance};
    const content = el.querySelector('.node-content');
    if (content) Object.assign(content.style,{
        width:'100%',boxSizing:'border-box',maxHeight:'100%',overflow:'hidden',
        fontFamily:s.font,fontWeight:s.weight,textAlign:s.align,alignSelf:s.vertical,
        webkitTextStroke:s.stroke+'px '+s.ink,paintOrder:'stroke fill',
        textShadow:s.shadow?'0 1px 3px rgba(0,0,0,.85)':'none',
        webkitLineClamp:String(Math.max(1,Math.floor(((node.size?.height||80)-8)/(1.2*(node.fontSize||parseFloat(content.style.fontSize)||14)))))
    });
    const round = node.shape==='circle';
    const radius = node.shape==='rect'?0:s.radius;
    el.style.borderRadius = round?'50%':radius+'px';
    let frame = el.querySelector('.node-outer-frame');
    if (!s.width) return frame?.remove();
    if (!frame) {
        frame = document.createElement('div');
        frame.className = 'node-outer-frame';
        el.append(frame);
    }
    Object.assign(frame.style,{inset:-s.width+'px',border:s.width+'px '+s.line+' '+s.color,
        borderRadius:round?'50%':radius?radius+s.width+'px':'0'});
}

function presets() {
    try {
        const data = JSON.parse(localStorage.getItem(storageKey()));
        return Array.isArray(data)?data:[];
    } catch { return []; }
}
function refreshList(index=0) {
    const list = field('presets');
    list.replaceChildren(...presets().map((p,i)=>new Option(p.name,i)));
    list.selectedIndex = Math.min(index,list.length-1);
    field('delete').disabled = field('apply').disabled = !list.length;
    field('paste').disabled = !copied;
}
export function syncNodeStyle(node) {
    for (const [key,value] of Object.entries(defaults)) {
        const input = field(key);
        input[input.type==='checkbox'?'checked':'value'] = node.appearance?.[key] ?? value;
    }
    refreshList();
}
function snapshot(node) {
    return structuredClone({shape:node.shape || 'roundedRect',color:node.color||'#4a90d9',bgOpacity:node.bgOpacity??1,
        fontSize:node.fontSize||16,textColor:node.textColor||'#ffffff',appearance:node.appearance||{}});
}
function commit() {
    const wall = app.getCurrentWall();
    app._invalidatePageSnapshot(wall,wall.currentPageId);
    app._pushHistory('修改节点样式');
    app._saveAll();
}
function apply(style) {
    const node = current();
    if (!style || !node) return;
    Object.assign(node,snapshot(style));
    app.updateNodeEditorValues();
    syncNodeStyle(node);
    app.renderNodes();
    commit();
}
function save(list,index) {
    try { localStorage.setItem(storageKey(),JSON.stringify(list)); }
    catch { return app.showNotification('浏览器无法保存预设','error'); }
    refreshList(index);
}
export function initNodeStyle() {
    for (const key of Object.keys(defaults)) {
        const input = field(key);
        const update = ()=>{
            const node = current();
            if (!node) return;
            const value = input.type==='checkbox'?input.checked:input.type==='number'?
                Math.min(+input.max,Math.max(+input.min,Number(input.value))):input.value;
            (node.appearance ||= {})[key] = value;
            const el = document.getElementById('node-'+node.id);
            if (el) paintNodeStyle(el,node);
        };
        input.oninput = update;
        input.onchange = ()=>{
            update();
            if (!current()) return;
            if (input.type==='number') input.value = current().appearance[key];
            commit();
        };
    }
    field('copy').onclick = ()=>{
        if (!current()) return;
        copied = snapshot(current());
        field('paste').disabled = false;
        app.showNotification('已复制节点样式','success');
    };
    field('paste').onclick = ()=>apply(copied);
    field('save').onclick = ()=>{
        const name = prompt('输入预设名称')?.trim();
        if (!name || !current()) return;
        const list = presets();
        const index = list.findIndex(p=>p.name===name);
        if (index>=0 && !confirm('覆盖同名预设？')) return;
        const pos = index<0?list.length:index;
        list[pos] = {name,style:snapshot(current())};
        save(list,pos);
    };
    field('apply').onclick = ()=>apply(presets()[field('presets').selectedIndex]?.style);
    field('delete').onclick = ()=>{
        const list = presets(), i = field('presets').selectedIndex;
        if (!list[i] || !confirm('删除预设「'+list[i].name+'」？')) return;
        list.splice(i,1);
        save(list,0);
    };
}
