import { app } from './state.js';

let frame;
let map;
const threshold = 150;

export function visiblePhotos(photos) {
    if (app._renderingSnapshot || photos.length < threshold) return photos;
    const view = app.getVisibleBounds();
    const margin = 180 / view.scale;
    const state = app.appState;
    return photos.filter(p => {
        if (p.id === state.selectedPhotoId || p.id === state.editingPhotoId ||
            state.multiSelect.photoIds.has(p.id) || (app.dragState?.isDragging && p.id === app.dragState.photoId)) return true;
        const { width, height } = app.getPhotoDisplaySize(p);
        const x = p.position.x + width / 2;
        const y = p.position.y + height / 2;
        const radius = Math.hypot(width, height) * Math.max(1, Math.abs(p.scale || 1)) / 2 + margin;
        return x + radius >= view.left && x - radius <= view.right &&
            y + radius >= view.top && y - radius <= view.bottom;
    });
}

export function scheduleViewport() {
    if (frame || app._renderingSnapshot) return;
    frame = requestAnimationFrame(() => {
        frame = null;
        if (!app.walls.length || app._pageFlipAnimating) return;
        if (app.getCurrentWall().photos.length >= threshold) app.renderPhotos(true);
        drawMap();
    });
}

export function drawMap() {
    if (!map || map.hidden || app._renderingSnapshot) return;
    const wall = app.getCurrentWall();
    const { width, height } = app.getCanvasBounds();
    const ctx = map.getContext('2d');
    map.style.aspectRatio = width + ' / ' + height;
    map.height = Math.max(20, Math.min(600, Math.round(map.width * height / width)));
    ctx.scale(map.width / width, map.height / height);
    ctx.fillStyle = '#96b8d1';
    for (const p of wall.photos) {
        const size = app.getPhotoDisplaySize(p);
        ctx.fillRect(p.position.x, p.position.y, size.width, size.height);
    }
    ctx.fillStyle = '#ffbc5e';
    for (const n of wall.nodes) ctx.fillRect(n.position.x, n.position.y, n.size?.width || 80, n.size?.height || 80);
    const v = app.getVisibleBounds();
    ctx.strokeStyle = '#5af7c9';
    ctx.lineWidth = 4 * width / map.width;
    ctx.strokeRect(v.left, v.top, v.right - v.left, v.bottom - v.top);
}

export function initMap() {
    map = document.getElementById('wall-map');
    const toggle = document.getElementById('toggle-map');
    const mobile = document.getElementById('mobile-map');
    mobile.onclick = toggle.onclick = () => {
        map.hidden = !map.hidden;
        toggle.setAttribute('aria-pressed', String(!map.hidden));
        mobile.setAttribute('aria-pressed', String(!map.hidden));
        drawMap();
    };
    function navigate(e) {
        const rect = map.getBoundingClientRect();
        const bounds = app.getCanvasBounds();
        const wrapper = app.getWrapperRect();
        const scale = app.canvasState.scale;
        app.canvasState.offset = {
            x: wrapper.width / 2 - (e.clientX - rect.left) / rect.width * bounds.width * scale,
            y: wrapper.height / 2 - (e.clientY - rect.top) / rect.height * bounds.height * scale
        };
        app.updateCanvas();
    }
    map.onpointerdown = e => { map.setPointerCapture(e.pointerId); navigate(e); };
    map.onpointermove = e => { if (map.hasPointerCapture(e.pointerId)) navigate(e); };
    for (const type of ['click','mousedown','touchstart','wheel']) map.addEventListener(type, e => e.stopPropagation());
    new ResizeObserver(() => {
        app.invalidateWrapperRect();
        scheduleViewport();
    }).observe(app.elements.canvasWrapper);
}
