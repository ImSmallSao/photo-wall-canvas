import { app } from './state.js';

// Keep copied items independent of the source page and its history.
let clipboard;
let offset = 0;
export function canvasShortcut(event) {
    const state = app.appState;
    if (!state.isEditMode || state.isPreviewMode || state.decorationEditMode ||
        state.viewingPhotoId || event.altKey || event.isComposing ||
        document.querySelector('#photo-picker-overlay.active, dialog[open]')) return false;
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    const delta = {arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1]}[key];
    if (command ? !['a', 'c', 'v', 'd'].includes(key) : !delta) return false;
    if (key === 'c' && window.getSelection()?.toString()) return false;
    const wall = app.getCurrentWall();
    const multi = state.multiSelect;
    const photos = wall.photos.filter(p => multi.isActive ? multi.photoIds.has(p.id) : state.selectedPhotoId === p.id);
    const nodes = wall.nodes.filter(n => multi.isActive ? multi.nodeIds.has(n.id) : state.selectedNodeId === n.id);
    const bounds = app.getCanvasBounds();
    if (command && key === 'a') {
        selectItems(wall.photos, wall.nodes);
    } else if (command) {
        if (key !== 'v') {
            if (!photos.length || nodes.length) return false;
            clipboard = structuredClone(photos);
            offset = 0;
            if (key === 'c') {
                app.showNotification(`已复制 ${photos.length} 张照片`, 'info');
                return true;
            }
        }
        if (!clipboard) return false;
        offset += 24;
        const copies = structuredClone(clipboard);
        for (const photo of copies) {
            photo.id = 'photo-' + Date.now() + '-' + Math.random().toString(36).slice(2);
            delete photo.relatedNodeId;
            delete photo.groupId;
            photo.position.x += offset;
            photo.position.y += offset;
            app._clampElementPosition(photo, bounds);
            wall.photos.push(photo);
        }
        app.renderPhotos();
        selectItems(copies, []);
        app._pushHistory('粘贴照片');
        app._saveAll();
    } else {
        if (!photos.length && !nodes.length) return false;
        const step = event.shiftKey ? 10 : 1;
        for (const item of [...photos, ...nodes]) {
            item.position.x += step * delta[0];
            item.position.y += step * delta[1];
            app._clampElementPosition(item, bounds);
        }
        for (const photo of photos) {
            app.updatePhotoElement(photo);
            app._updatePhotoConnectionsFast(photo.id);
        }
        for (const node of nodes) {
            const el = document.getElementById('node-' + node.id);
            if (el) {
                el.style.left = node.position.x + 'px';
                el.style.top = node.position.y + 'px';
            }
            app._updateNodeConnectionsFast(node.id);
        }
        if (state.editingPhotoId) app.updateEditorValues();
        if (state.editingNodeId) app.updateNodeEditorValues();
        app._pushHistory('移动选中项');
        app._saveAll();
    }
    return true;
}

function selectItems(photos, nodes) {
    app._clearMultiSelect();
    app._clearEditorPanels();
    app.clearSelection();
    if (photos.length + nodes.length === 1) {
        if (photos.length) app.selectPhoto(photos[0].id);
        else app.selectNode(nodes[0].id);
        return;
    }
    app.appState.multiSelect = {
        isActive: photos.length + nodes.length > 0,
        photoIds: new Set(photos.map(p => p.id)),
        nodeIds: new Set(nodes.map(n => n.id))
    };
    app.renderPhotos();
    app.renderNodes();
    app._updateBulkActionsBar();
}
