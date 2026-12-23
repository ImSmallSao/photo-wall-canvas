import {app} from './state.js';

const selector = '.rotate-handle, .deco-rotate-handle';
const title = '拖动旋转，Shift 每 15° 吸附，双击复位';

export function addRotationHandle(el) {
    if (app._renderingSnapshot) return;
    const handle = document.createElement('div');
    handle.className = 'rotate-handle';
    handle.title = title;
    el.append(handle);
}

function target(handle) {
    const el = handle.parentElement;
    const wall = app.getCurrentWall();
    const photo = wall.photos.find(p => p.id === el.closest('.photo-item')?.dataset.id);
    const node = wall.nodes.find(n => n.id === el.closest('.node')?.dataset.nodeId);
    if (handle.classList.contains('rotate-handle')) {
        if (app.appState.decorationEditMode || app.appState.multiSelect.isActive) return;
        const item = photo || node;
        if (!item) return;
        return {el, item, draw() {
            if (node) app._updateNodeConnectionsFast(item.id);
            else app._updatePhotoConnectionsFast(item.id);
            if (node) el.style.setProperty('--node-rotation', item.rotation + 'deg');
            else {
                el.style.transform = 'rotate(' + item.rotation + 'deg)';
                if (app.appState.editingPhotoId === item.id) {
                    app.elements.editRotation.value = Math.round(item.rotation);
                    app.elements.rotationValue.textContent = Math.round(item.rotation) + '°';
                }
            }
        }};
    }
    const host = photo || node;
    const decorations = host ? host.decorations : wall.bgDecorations;
    const item = decorations?.find(d => d.id === (el.dataset.decoId || el.dataset.bgDecoId));
    if (!item || !app.appState.decorationEditMode || item.id !== app.appState.editingDecoId) return;
    return {el, item, draw() {
        const abs = host ? app._computePhotoDecoAbsTransforms(decorations) : app._computeBgDecoAbsTransforms(decorations);
        const byId = new Map(decorations.map(d => [String(d.id), d]));
        for (const child of el.parentElement.children) {
            const d = byId.get(child.dataset.decoId || child.dataset.bgDecoId);
            const pos = d && abs.get(d.id);
            if (!pos) continue;
            child.style.left = pos.x + 'px';
            child.style.top = pos.y + 'px';
            child.style.transform = `rotate(${pos.rotation}deg) scaleX(${d.flipX ? -1 : 1}) scaleY(${d.flipY ? -1 : 1})`;
        }
        app._updateDecoMiniEditor();
    }};
}

function snap(degrees, shift) {
    const step = shift ? 15 : 90;
    const nearest = Math.round(degrees / step) * step;
    const angle = shift || Math.abs(degrees - nearest) <= 3 ? nearest : degrees;
    return ((angle + 180) % 360 + 360) % 360 - 180;
}

export function initRotation() {
    const wrapper = app.elements.canvasWrapper;
    const hint = document.createElement('output');
    hint.className = 'angle-readout';
    hint.hidden = true;
    document.body.append(hint);
    let active, frame, lastTap;
    function apply(e) {
        const s = active;
        const delta = Math.atan2(e.clientY - s.y, e.clientX - s.x) - s.start;
        s.item.rotation = snap(s.initial + delta * 180 / Math.PI, e.shiftKey);
        s.draw();
        hint.textContent = Math.round(s.item.rotation) + '°';
        hint.style.left = Math.min(innerWidth - 70, e.clientX + 18) + 'px';
        hint.style.top = Math.max(4, e.clientY - 42) + 'px';
        hint.hidden = false;
    }
    function finish(e, cancel = false) {
        const s = active;
        if (!s || (e && e.pointerId !== s.pointer)) return;
        cancelAnimationFrame(frame);
        frame = null;
        if (cancel || !s.el.isConnected) {
            s.item.rotation = s.initial;
            if (s.el.isConnected) s.draw();
        } else if (s.moved) {
            apply(e);
            lastTap = null;
        } else if (lastTap?.handle === s.handle && performance.now() - lastTap.time < 400) {
            s.item.rotation = 0;
            s.draw();
            lastTap = null;
        } else lastTap = {handle:s.handle, time:performance.now()};
        active = null;
        hint.hidden = true;
        s.el.classList.remove('rotating');
        document.body.classList.remove('rotating-photo');
        if (s.handle.hasPointerCapture(s.pointer)) s.handle.releasePointerCapture(s.pointer);
        if (!cancel && (s.item.rotation || 0) !== s.initial) {
            const wall = app.getCurrentWall();
            app._invalidatePageSnapshot(wall, wall.currentPageId);
            app._pushHistory('旋转');
            app._saveAll();
        }
    }
    wrapper.addEventListener('pointerdown', e => {
        const handle = e.target.closest(selector);
        if (!handle || e.button !== 0 || active || app.appState.isPreviewMode) return;
        const entry = target(handle);
        if (!entry) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = entry.el.getBoundingClientRect();
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
        active = {...entry, handle, pointer:e.pointerId, x, y, downX:e.clientX, downY:e.clientY,
            initial:entry.item.rotation || 0, start:Math.atan2(e.clientY-y, e.clientX-x)};
        handle.setPointerCapture(e.pointerId);
        entry.el.classList.add('rotating');
        document.body.classList.add('rotating-photo');
    }, true);
    wrapper.addEventListener('pointermove', e => {
        const s = active;
        if (!s || e.pointerId !== s.pointer) return;
        if (!s.moved && Math.hypot(e.clientX-s.downX,e.clientY-s.downY) < 3) return;
        s.moved = true;
        s.latest = e;
        if (!frame) frame = requestAnimationFrame(() => { frame = null; apply(s.latest); });
    }, true);
    wrapper.addEventListener('pointerup', e => finish(e), true);
    for (const name of ['pointercancel','lostpointercapture']) wrapper.addEventListener(name, e => finish(e,true), true);
    window.addEventListener('blur', () => finish(null,true));
    document.addEventListener('keydown', e => {
        if (active && e.key === 'Escape') {
            e.stopImmediatePropagation();
            finish(null,true);
        }
    }, true);
    // Prevent the canvas touch-to-mouse adapter from starting a second gesture.
    for (const name of ['mousedown','click','dblclick','touchstart','touchmove','touchend','touchcancel']) {
        wrapper.addEventListener(name, e => {
            if (!e.target.closest(selector)) return;
            e.stopImmediatePropagation();
            if (e.cancelable) e.preventDefault();
        }, {capture:true, passive:false});
    }
}
