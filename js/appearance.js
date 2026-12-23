import {app} from './state.js';

export function applyAppearance(photo, wrapper, scale = 1) {
    if (!wrapper) return;
    const image = wrapper.querySelector('img');
    if (!image) return;
    const radius = Math.max(0, photo.radius ?? 2) * scale;
    const width = Math.max(0, photo.frameSize || 0) * scale;
    wrapper.style.opacity = photo.opacity ?? 1;
    wrapper.style.borderRadius = image.style.borderRadius = radius + 'px';
    const item = wrapper.parentElement;
    if (item) {
        item.style.borderRadius = radius + 'px';
        item.style.setProperty('--frame-outset', width + 'px');
        item.classList.toggle('custom-corners', photo.radius != null || width > 0);
    }

    // An absolutely positioned ring leaves the image and its layout box untouched.
    let frame = wrapper.querySelector('.photo-frame');
    if (!width) {
        frame?.remove();
        return;
    }
    if (!frame) {
        frame = document.createElement('div');
        frame.className = 'photo-frame';
        wrapper.append(frame);
    }
    frame.style.inset = -width + 'px';
    frame.style.border = width + 'px solid ' + (photo.frameColor || '#ffffff');
    frame.style.borderRadius = radius ? radius + width + 'px' : '0';
}

export function lineAppearance(connection, group) {
    for (const path of group.querySelectorAll('path')) {
        const simple = ['solid', 'dashed'].includes(connection.lineStyle);
        path.style.display = simple && !path.dataset.isMain ? 'none' : '';
        path.style.strokeDasharray = simple ? (connection.lineStyle === 'solid' ? 'none' : '14 10') : '';
        const factor = path.dataset.isBase ? 2 : path.dataset.isMid ? 1.2 : path.dataset.isTop ? .8 : path.dataset.isFiber ? .3 : 1;
        path.style.strokeWidth = String(simple ? connection.width || 5 : (connection.yarnWidth || 5)*factor);
    }
}

export function photoGroup(photo) {
    if (!photo?.groupId || !app.appState.isEditMode) return false;
    const members = app.getCurrentWall().photos.filter(p => p.groupId === photo.groupId);
    if (members.length < 2) return false;
    app._clearMultiSelect();
    app.clearSelection();
    app.appState.multiSelect = {isActive:true, photoIds:new Set(members.map(p => p.id)), nodeIds:new Set()};
    app.renderPhotos();
    app._updateBulkActionsBar();
    return true;
}

function record(label) {
    app._pushHistory(label);
    app._saveAll();
}

export function initAppearance() {
    const byId = id => document.getElementById(id);
    const selected = () => app.getCurrentWall().photos.find(p => p.id === app.appState.editingPhotoId);
    for (const key of ['radius','frameSize','frameColor','opacity']) {
        const input = byId('photo-' + key);
        input.oninput = () => {
            const photo = selected();
            if (!photo) return;
            photo[key] = key === 'frameColor' ? input.value : Number(input.value);
            applyAppearance(photo, byId('photo-' + photo.id)?.querySelector('.photo-wrapper'));
        };
        input.onchange = () => {
            if (!selected()) return;
            app.renderPhotos();
            record('修改照片外观');
        };
    }
    for (const direction of ['front','back']) {
        byId('layer-' + direction).onclick = () => {
            const photo = selected();
            if (!photo) return;
            const photos = app.getCurrentWall().photos;
            photos.splice(photos.indexOf(photo), 1);
            if (direction === 'front') photos.push(photo);
            else photos.unshift(photo);
            app.renderPhotos();
            record('调整照片层级');
        };
    }
    for (const action of ['group','ungroup']) {
        byId('bulk-' + action).onclick = () => {
            const selection = app.appState.multiSelect;
            const photos = app.getCurrentWall().photos.filter(p => selection.photoIds.has(p.id));
            if (photos.length < 2 || selection.nodeIds.size) return app.showNotification('请仅选择至少两张照片', 'info');
            const id = 'group-' + Date.now();
            for (const photo of photos) {
                if (action === 'group') photo.groupId = id;
                else delete photo.groupId;
            }
            record(action === 'group' ? '组合照片' : '取消组合');
            app.showNotification(action === 'group' ? '已组合，拖动任一成员可整体移动' : '已取消组合', 'info');
        };
    }
    for (const key of ['lineStyle','width']) {
        const control = byId('line-' + key);
        control.onchange = () => {
            const line = app.getCurrentWall().connections.find(c => c.id === app.appState.selectedConnectionId);
            if (!line) return;
            if (key === 'lineStyle') line.lineStyle = control.value;
            const prop = !line.lineStyle || line.lineStyle === 'yarn' ? 'yarnWidth' : 'width';
            if (key === 'width') line[prop] = Number(control.value);
            byId('line-width').value = line[prop] || 5;
            app.renderConnections();
            record('修改连线样式');
        };
    }
}
