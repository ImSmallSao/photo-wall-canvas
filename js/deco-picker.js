import {app} from './state.js';

const selector = '.photo-decoration,.node-decoration,.bg-decoration';
const masks = new WeakMap();
const state = app.appState;
const canvas = () => app.elements.infiniteCanvas;
const enabled = () => state.isEditMode && !state.isPreviewMode && !state.connectingFromId;
const label = {photo:'照片',node:'节点',background:'背景'};

function context(el) {
    const host = el.closest('.photo-item,.node');
    const type = host ? (host.matches('.node') ? 'node' : 'photo') : 'background';
    const id = host?.dataset.nodeId || host?.dataset.id;
    const page = app.getCurrentPage();
    const list = type === 'photo' ? page.photos : page.nodes;
    const owner = host && list.find(o => o.id === id);
    const items = host ? owner?.decorations : page.bgDecorations;
    const item = items?.find(d => d.id === (el.dataset.decoId || el.dataset.bgDecoId));
    const name = label[type] + (owner ? ' · ' + (owner.title || owner.name || (list.indexOf(owner)+1)) : '');
    return {type,id,item,el,host,name,items};
}

// Map screen deltas into untransformed element coordinates, including ancestor flips.
function basis(el) {
    let m = new DOMMatrix();
    for (let p = el; p && p !== canvas().parentElement; p = p.parentElement) {
        const t = getComputedStyle(p).transform;
        if (t !== 'none') m = new DOMMatrix(t).multiply(m);
    }
    return m;
}
function local(el,x,y) {
    const r = el.getBoundingClientRect();
    const v = basis(el).inverse().transformPoint(new DOMPoint(x-r.x-r.width/2,y-r.y-r.height/2,0,0));
    return {x:v.x+el.offsetWidth/2,y:v.y+el.offsetHeight/2};
}
function opaque(el,x,y) {
    const img = el.querySelector('img');
    if (!img) return true;
    const opacity = Number(getComputedStyle(img).opacity);
    if (!img.naturalWidth || opacity < .05) return false;
    const p = local(img,x,y);
    const scale = Math.min(img.offsetWidth/img.naturalWidth,img.offsetHeight/img.naturalHeight);
    const u = (p.x-img.offsetWidth/2)/scale/img.naturalWidth+.5;
    const v = (p.y-img.offsetHeight/2)/scale/img.naturalHeight+.5;
    if (!(u>=0 && u<1 && v>=0 && v<1)) return false;
    let mask = masks.get(img);
    if (!mask || mask.src !== img.currentSrc) {
        const c = document.createElement('canvas');
        const ratio = Math.min(1,1024/Math.max(img.naturalWidth,img.naturalHeight));
        const w = c.width = Math.max(1,Math.round(img.naturalWidth*ratio));
        const h = c.height = Math.max(1,Math.round(img.naturalHeight*ratio));
        mask = {w,h,src:img.currentSrc};
        try {
            const ctx = c.getContext('2d');
            ctx.drawImage(img,0,0,w,h);
            mask.data = ctx.getImageData(0,0,w,h).data;
        } catch { /* Cross-origin images retain their fitted bounds. */ }
        masks.set(img,mask);
    }
    return !mask.data || mask.data[4*(Math.floor(v*mask.h)*mask.w+Math.floor(u*mask.w))+3]*opacity >= 12;
}
function hits(x,y) {
    const root = canvas();
    root.classList.add('probe-decos');
    let stack;
    try { stack = document.elementsFromPoint(x,y); }
    finally { root.classList.remove('probe-decos'); }
    const all = [];
    let body;
    for (const el of stack) {
        if (!root.contains(el)) continue;
        if (el.matches('.photo-item,.node')) body ||= el;
        if (!el.matches(selector) || !opaque(el,x,y)) continue;
        const c = context(el);
        if (c.item && !c.item.locked) all.push({...c,covered:!!body ||
            (c.type==='node' && stack.includes(c.host) && !(state.decorationEditMode &&
                state.editingNodeIdForDeco===c.id && state.editingDecoId===c.item.id))});
    }
    return {all,body};
}
function leave() {
    app.exitDecoEditMode();
    for (const panel of ['decorationEditorPanel','bgDecorationEditorPanel','sidebarRight'])
        app.elements[panel].style.display = 'none';
    state.editingPhotoId = state.editingNodeId = null;
}
function choose(c) {
    if (!enabled() || !c.item || c.item.locked) return;
    if (state.decorationEditMode) leave();
    app.enterDecoEditMode(c.type,c.id,c.item.id);
    state.decorationEditorTarget = c.type;
    state.editingPhotoId = state.editingPhotoIdForDeco;
    state.editingNodeId = state.editingNodeIdForDeco;
    if (c.type === 'background') {
        app._renderBgDecorationList();
        app._bindNewGroupButton('bg-deco-new-group');
        app._syncBgTileUI();
        for (const key of ['width','height'])
            document.getElementById('canvas-'+key+'-input').value = app.getCanvasBounds()[key];
    } else {
        app._renderDecorationList();
        app._bindNewGroupButton('deco-new-group');
    }
}
function openHost(host) {
    if (state.decorationEditMode) leave();
    if (host?.matches('.node')) app.openNodeEditor(host.dataset.nodeId);
    else if (host) app.openEditor(host.dataset.id);
}
let menu, hover, last;
function highlight(el) {
    hover?.classList.remove('deco-hover');
    hover = el;
    hover?.classList.add('deco-hover');
}
function dismiss() {
    menu?.remove();
    menu = null;
    highlight();
}
function popup(x,y,rows) {
    dismiss();
    menu = document.createElement('div');
    menu.className = 'deco-picker';
    for (const row of rows) {
        const button = document.createElement('button');
        if (row.src) button.append(Object.assign(new Image(),{src:row.src}));
        button.append(row.text);
        button.onmouseenter = () => highlight(row.el);
        button.onclick = () => { dismiss(); row.run(); };
        menu.append(button);
    }
    document.body.append(menu);
    menu.style.left = Math.max(0,Math.min(x,innerWidth-menu.offsetWidth))+'px';
    menu.style.top = Math.max(0,Math.min(y,innerHeight-menu.offsetHeight))+'px';
}

export function initDecoPicker() {
    const wrap = app.elements.canvasWrapper;
    const skip = e => app._spaceDragActive || !enabled() || e.shiftKey || e.target.closest('.deco-hotzone,.deco-rotate-handle,.rotate-handle,.resize-handle,.connection-control-point,button,input,#deco-mini-editor');
    document.addEventListener('mousedown',e=>{ if (!menu?.contains(e.target)) dismiss(); },true);
    document.addEventListener('keydown',e=>{
        if (e.key !== 'Escape' || document.body.classList.contains('rotating-photo')) return;
        if (menu) dismiss();
        else if (enabled() && state.decorationEditMode) leave();
        else return;
        e.stopImmediatePropagation();
    },true);
    let frame, suppress = false;
    wrap.addEventListener('mousemove',e=>{
        cancelAnimationFrame(frame);
        if (skip(e) || e.buttons) return highlight();
        frame = requestAnimationFrame(()=>highlight(hits(e.clientX,e.clientY).all.find(c=>!c.covered)?.el));
    });
    wrap.addEventListener('mouseleave',()=>{cancelAnimationFrame(frame); highlight();});
    wrap.addEventListener('contextmenu',e=>{
        if (skip(e)) return;
        const {all} = hits(e.clientX,e.clientY);
        if (!all.length) return;
        e.preventDefault();
        e.stopPropagation();
        popup(e.clientX,e.clientY,all.map(c=>({el:c.el,src:c.item.thumbUrl||c.item.src,
            text:(c.item.name||'装饰')+' · '+c.name,run:()=>choose(c)})));
    },true);
    let blankDown = false;
    wrap.addEventListener('click',e=>{
        if (blankDown && !app._canvasPanned && state.decorationEditMode) {
            blankDown = false;
            e.stopImmediatePropagation();
            leave();
            return;
        }
        if (suppress) { e.stopImmediatePropagation(); suppress = false; }
    },true);
    wrap.addEventListener('mousedown',e=>{
        suppress = blankDown = false;
        if (skip(e)) return;
        if (e.button===2 && state.decorationEditMode) return e.stopImmediatePropagation();
        if (e.button !== 0) return;
        const x=e.clientX,y=e.clientY;
        const {all,body} = hits(x,y);
        const repeat = last && performance.now()-last.time<1000 && Math.hypot(x-last.x,y-last.y)<=5;
        const current = all.findIndex(c=>c.item.id===state.editingDecoId && c.type===state.decorationEditTarget &&
            (!c.host || c.id===(c.type==='photo'?state.editingPhotoIdForDeco:state.editingNodeIdForDeco)));
        const cycle = all.length && (e.altKey || (repeat && current>=0));
        const c = cycle ? all[(current+1)%all.length] : all.find(h=>!h.covered);
        if (!c && !body && state.decorationEditMode) {
            last = null;
            blankDown = true;
            return;
        }
        if (!c && !state.decorationEditMode) {
            if (e.target.closest(selector)) e.stopImmediatePropagation();
            return;
        }
        e.stopImmediatePropagation();
        e.preventDefault();
        suppress = true;
        if (!c || e.ctrlKey || e.metaKey) {
            last = null;
            return openHost(c?.host || body);
        }
        let dragged = false;
        const move = ev=>{
            if (Math.hypot(ev.clientX-x,ev.clientY-y)<4) return;
            dragged = true;
            last = null;
            window.removeEventListener('mousemove',move,true);
            if (current<0 || !state.decorationEditMode) choose(c);
            app.startDecoDrag(state.editingDecoId,x,y);
        };
        window.addEventListener('mousemove',move,true);
        window.addEventListener('mouseup',()=>{
            window.removeEventListener('mousemove',move,true);
            if (dragged || !enabled()) return;
            if (all[current]?.item !== c.item) choose(c);
            last = {x,y,time:performance.now()};
        },{capture:true,once:true});
    },true);
}

export function toggleLock(id,type) {
    const list = type === 'background' ? app.getCurrentPage().bgDecorations : app._getCurrentDecorations();
    const d = list?.find(item=>item.id===id);
    if (!d) return;
    d.locked = !d.locked;
    if (d.locked && state.editingDecoId===id) app._hideDecoMiniEditor();
    if (type==='background') app._renderBgDecorationList();
    else app._renderDecorationList();
    app._pushHistory(d.locked?'锁定装饰':'解锁装饰');
    app._saveAll();
}

export function updateTools(panel) {
    const el = canvas().querySelector('.deco-editable.selected');
    if (!el) return;
    const c = context(el);
    if (!c.item) return;
    const title = panel.querySelector('.deco-mini-header span');
    title.textContent = c.name;
    title.title = '点击编辑所属对象';
    title.onclick = ()=>openHost(c.host);
    panel.querySelector('#deco-lock').onclick = ()=>toggleLock(c.item.id,c.type);
    panel.querySelector('#deco-transfer').onclick = e=>destinations(c,e);
    panel.style.left = '';
    panel.style.right = '';
    const a = el.getBoundingClientRect(), b = panel.getBoundingClientRect();
    if (a.right+56>b.left && a.left-56<b.right && a.bottom+56>b.top) {
        panel.style.left = Math.max(8,app.elements.canvasWrapper.getBoundingClientRect().left+8)+'px';
        panel.style.right = 'auto';
    }
}

function destinations(c,e) {
    if (c.item.type==='group' || c.items.some(d=>d.parentId===c.item.id))
        return app.showNotification('请先将子装饰移出分组','info');
    const page = app.getCurrentPage();
    const rows = [];
    function add(type,owner,host,name) {
        if (!host || (type===c.type && owner?.id===c.id)) return;
        rows.push({text:name,el:host,run:()=>{
            if (!enabled() || page!==app.getCurrentPage() || !c.el.isConnected || !host.isConnected) return;
            const d = c.item;
            const target = owner ? (owner.decorations ||= []) : (page.bgDecorations ||= []);
            if (!c.items.includes(d) || target.some(item=>item.id===d.id)) return;
            const r = c.el.getBoundingClientRect();
            const center = local(host,r.x+r.width/2,r.y+r.height/2);
            const m = basis(host).inverse().multiply(basis(c.el));
            const scale = Math.hypot(m.a,m.b);
            d.size = {width:c.el.offsetWidth*scale,height:c.el.offsetHeight*scale};
            d.rotation = Math.atan2(m.b,m.a)*180/Math.PI - (d.flipX?180:0);
            d.parentId = null;
            delete d.position;
            delete d.offset;
            d[owner?'offset':'position'] = {x:center.x-host.clientLeft-d.size.width/2,y:center.y-host.clientTop-d.size.height/2};
            d.zIndex ??= 1;
            c.items.splice(c.items.indexOf(d),1);
            target.push(d);
            choose({type,id:owner?.id,item:d});
            app._pushHistory('更改装饰归属');
            app._saveAll();
        }});
    }
    add('background',null,canvas().querySelector('#bg-decorations-container'),'画布背景');
    for (const type of ['photo','node']) {
        page[type+'s'].forEach((o,i)=>add(type,o,document.getElementById(type+'-'+o.id),
            label[type]+' · '+(o.title||o.name||i+1)));
    }
    if (rows.length) popup(e.clientX,e.clientY,rows);
    else app.showNotification('当前画布没有其他可选对象','info');
}

export function dragTransform() {
    const el = canvas().querySelector('.deco-editable.selected');
    return el ? basis(el.parentElement).inverse() : null;
}
