import {openMaterials,usedMaterial} from './materials.js';
import {app} from './state.js';

const field = key => document.getElementById('node-picture-'+key);
const current = () => app.getCurrentWall()?.nodes.find(n=>n.id===app.appState.editingNodeId);

export function paintPicture(el,node) {
    let layer = el.querySelector('.node-picture-layer');
    const pic = node.backgroundPhoto;
    if (!pic?.src) return layer?.remove();
    if (!layer) {
        layer = document.createElement('div');
        layer.className = 'node-picture-layer';
        el.prepend(layer);
    }
    const zoom = pic.zoom || 1;
    const x = pic.focusX ?? .5, y = pic.focusY ?? .5;
    let surface = layer.firstElementChild;
    if (!surface) {
        surface = document.createElement('div');
        layer.append(surface);
    }
    layer.style.overflow = 'hidden';
    Object.assign(surface.style,{
        position:'absolute',width:zoom*100+'%',height:zoom*100+'%',
        left:(1-zoom)*x*100+'%',top:(1-zoom)*y*100+'%',
        backgroundImage:'url('+JSON.stringify(pic.src)+')',
        backgroundSize:pic.fit==='contain'?'contain':'cover',
        backgroundPosition:x*100+'% '+y*100+'%',backgroundRepeat:'no-repeat'
    });
    layer.style.backgroundSize = pic.fit==='contain'?'contain':'cover';
    layer.style.opacity = pic.opacity ?? 1;
}

export function syncPicture(node) {
    const pic = node.backgroundPhoto;
    field('zoom').value = Math.round((pic?.zoom||1)*100);
    field('scale').textContent = field('zoom').value+'%';
    field('pick').textContent = pic?'从装饰素材库更换':'从装饰素材库选择';
    field('options').hidden = !pic;
    field('fit').value = pic?.fit || 'cover';
    field('alpha').value = Math.round((pic?.opacity ?? 1)*100);
    field('percent').textContent = field('alpha').value+'%';
    const source = field('source');
    source.replaceChildren();
    const decos = node.decorations || [];
    decos.forEach((d,i)=>{
        if (!d.src || d.locked || d.type==='group' || decos.some(child=>child.parentId===d.id)) return;
        const name = d.name || (d.src.startsWith('data:')?'图片':d.src.split('/').pop());
        source.add(new Option((i+1)+' · '+name,i));
    });
    field('convert').hidden = !source.options.length;
}

function commit(node) {
    app.renderNodes();
    syncPicture(node);
    const wall = app.getCurrentWall();
    app._invalidatePageSnapshot(wall,wall.currentPageId);
    app._pushHistory('调整节点背景照片');
    app._saveAll();
}

export function initNodePicture() {
    field('pick').onclick = ()=>{
        const node=current();
        if (!node) return;
        stopPan();
        openMaterials(item=>{
            if (current()!==node || node.backgroundPhoto?.src===item.src) return;
            node.backgroundPhoto={src:item.src,materialId:item.materialId,fit:node.backgroundPhoto?.fit||'cover',
                opacity:node.backgroundPhoto?.opacity??1};
            usedMaterial(item);
            commit(node);
        });
    };
    field('use').onclick = ()=>{
        const node = current();
        const i = Number(field('source').value);
        const d = node?.decorations?.[i];
        if (!d?.src || d.locked || !confirm('将此装饰移入节点背景，按节点形状居中显示。原背景照片会被替换，装饰的偏移、翻转和旋转不会保留。继续吗？')) return;
        node.backgroundPhoto = {src:d.src,materialId:d.materialId,opacity:d.opacity??1,fit:'contain'};
        node.decorations.splice(i,1);
        commit(node);
    };
    field('remove').onclick = ()=>{
        const node = current();
        if (!node) return;
        stopPan();
        delete node.backgroundPhoto;
        commit(node);
    };
    initPan();
    field('reset').onclick = ()=>{
        const node = current();
        if (!node?.backgroundPhoto) return;
        Object.assign(node.backgroundPhoto,{zoom:1,focusX:.5,focusY:.5});
        commit(node);
    };
    for (const key of ['fit','alpha','zoom']) {
        const input = field(key);
        input.oninput = ()=>{
            const node = current();
            if (!node?.backgroundPhoto) return;
            node.backgroundPhoto.zoom = field('zoom').value/100;
            field('scale').textContent = field('zoom').value+'%';
            node.backgroundPhoto.fit = field('fit').value;
            node.backgroundPhoto.opacity = field('alpha').value/100;
            field('percent').textContent = field('alpha').value+'%';
            const el = document.getElementById('node-'+node.id);
            if (el) paintPicture(el,node);
        };
        input.onchange = ()=>{if(current()?.backgroundPhoto) commit(current());};
    }
}

let active, drag;
export function stopPan() {
    active?.el.classList.remove('panning-picture');
    active = drag = null;
    field('pan').textContent = '调整构图';
    field('pan').setAttribute('aria-pressed','false');
    field('tip').hidden = true;
}

function initPan() {
    const wrapper = app.elements.canvasWrapper;
    field('pan').onclick = async ()=>{
        if (active) return stopPan();
        const node = current(), pic = node?.backgroundPhoto;
        if (!pic) return;
        const image = new Image();
        image.src = pic.src;
        try {await image.decode();}
        catch {return app.showNotification('无法读取背景照片','error');}
        if (current()!==node || pic!==node.backgroundPhoto) return;
        const el = document.getElementById('node-'+node.id);
        if (!el) return;
        active = {node,el,image,pic};
        el.classList.add('panning-picture');
        field('pan').textContent = '完成构图';
        field('pan').setAttribute('aria-pressed','true');
        field('tip').hidden = false;
    };
    const matches = e=>active && active.node===current() && active.node.backgroundPhoto===active.pic &&
        e.target.closest('.node')===active.el;
    for (const event of ['mousedown','click','dblclick','touchstart']) {
        wrapper.addEventListener(event,e=>{
            if (matches(e)) {e.preventDefault();e.stopImmediatePropagation();}
        },{capture:true,passive:false});
    }
    wrapper.addEventListener('pointerdown',e=>{
        if (!active || e.button!==0) return;
        if (!matches(e)) return stopPan();
        e.preventDefault();
        e.stopImmediatePropagation();
        const {node,el,image,pic} = active;
        const fit = pic.fit==='contain'?Math.min:Math.max;
        const ratio = fit(el.offsetWidth/image.naturalWidth,el.offsetHeight/image.naturalHeight)*(pic.zoom||1);
        const angle = (node.rotation||0)*Math.PI/180;
        drag = {pointer:e.pointerId,x:e.clientX,y:e.clientY,cos:Math.cos(angle),sin:Math.sin(angle),
            fx:pic.focusX??.5,fy:pic.focusY??.5,
            w:el.offsetWidth-image.naturalWidth*ratio,h:el.offsetHeight-image.naturalHeight*ratio};
        el.setPointerCapture(e.pointerId);
    },true);
    const move = e=>{
        if (!drag || drag.pointer!==e.pointerId) return;
        const {el,pic} = active;
        const dx = (e.clientX-drag.x)/app.canvasState.scale;
        const dy = (e.clientY-drag.y)/app.canvasState.scale;
        const shift = (start,delta,range)=>Math.abs(range)<.01?start:Math.max(0,Math.min(1,start+delta/range));
        pic.focusX = shift(drag.fx,dx*drag.cos+dy*drag.sin,drag.w);
        pic.focusY = shift(drag.fy,dy*drag.cos-dx*drag.sin,drag.h);
        paintPicture(el,active.node);
    };
    wrapper.addEventListener('pointermove',move,true);
    wrapper.addEventListener('pointerup',e=>{
        if (drag?.pointer!==e.pointerId) return;
        move(e);
        drag = null;
        commit(active.node);
    },true);
    wrapper.addEventListener('pointercancel',()=>{
        if (!drag) return;
        Object.assign(active.pic,{focusX:drag.fx,focusY:drag.fy});
        paintPicture(active.el,active.node);
        drag = null;
    },true);
}
