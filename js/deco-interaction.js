import {updateTools,dragTransform} from './deco-picker.js';
import { app } from './state.js';

Object.assign(app, {
    // ===== 进入/退出装饰编辑模式 =====

    enterDecoEditMode(target, id, requestedId) {
        // 先关闭其他编辑器（必须在设置 decorationEditMode 之前，否则 closeEditor 会调用 exitDecoEditMode 重置状态）
        // 保存当前编辑的照片/节点 ID，closeEditor 会清除它们，但装饰编辑需要保留上下文
        const savedPhotoId = this.appState.editingPhotoId;
        const savedNodeId = this.appState.editingNodeId;
        this.closeEditor();
        this.closeNodeEditor();
        this.closeConnectionEditor();
        this.appState.editingPhotoId = savedPhotoId;
        this.appState.editingNodeId = savedNodeId;

        // 现在安全地进入装饰编辑模式
        this.appState.decorationEditMode = true;
        this.appState.decorationEditTarget = target;
        this.appState.editingPhotoIdForDeco = target === 'photo' ? id : null;
        this.appState.editingNodeIdForDeco = target === 'node' ? id : null;
        this.appState.editingDecoId = null;

        // 恢复侧边栏及对应装饰面板可见（支持拖拽添加装饰）
        if (this.elements.sidebarRight) {
            this.elements.sidebarRight.style.display = 'flex';
        }
        if (target === 'photo' || target === 'node') {
            if (this.elements.decorationEditorPanel) {
                this.elements.decorationEditorPanel.style.display = 'block';
            }
        }
        if (target === 'background') {
            if (this.elements.bgDecorationEditorPanel) {
                this.elements.bgDecorationEditorPanel.style.display = 'block';
            }
        }

        // 清除照片/节点选中状态
        this.appState.selectedPhotoId = null;
        this.appState.selectedNodeId = null;
        this.appState.multiSelect.photoIds.clear();
        this.appState.multiSelect.nodeIds.clear();
        this.appState.multiSelect.isActive = false;

        // 更新UI
        document.body.classList.add('deco-edit-mode');
        const available = target === 'background' ? this.getCurrentPage().bgDecorations :
            this.getCurrentPage()[target+'s'].find(o=>o.id===id)?.decorations;
        const firstDecoId = requestedId || available?.find(d=>!d.locked)?.id;
        this.appState.editingDecoId = firstDecoId || null;
        this.renderPhotos();
        this.renderBgDecorations();
        this.renderNodes();
        if (firstDecoId) {
            // 同步侧面板列表选中
            document.querySelectorAll('.decoration-list-item').forEach(item => {
                item.classList.toggle('selected', item.dataset.decoId === firstDecoId);
            });
        }

        // 显示迷你编辑面板
        this._showDecoMiniEditor();
    },

    exitDecoEditMode() {
        this.appState.decorationEditMode = false;
        this.appState.decorationEditTarget = null;
        // 保留 editingPhotoIdForDeco / editingNodeIdForDeco，
        // 以便关闭装饰编辑器后仍能恢复上下文重新打开面板
        this.appState.editingDecoId = null;

        document.body.classList.remove('deco-edit-mode');
        this.renderPhotos();
        this.renderBgDecorations();
        this.renderNodes();
        this._hideDecoMiniEditor();

        // 清除列表项选中状态
        document.querySelectorAll('.decoration-list-item.selected').forEach(item => {
            item.classList.remove('selected');
        });
    },

    // ===== 装饰选中 =====

    selectDeco(decoId) {
        this.appState.editingDecoId = decoId;
        // 重新渲染以显示选中状态
        if (this.appState.decorationEditTarget === 'photo') {
            this.renderPhotos();
        } else if (this.appState.decorationEditTarget === 'node') {
            this.renderNodes();
        } else {
            this.renderBgDecorations();
        }
        this._showDecoMiniEditor();
        // 同步列表项选中状态
        document.querySelectorAll('.decoration-list-item').forEach(item => {
            item.classList.toggle('selected', item.dataset.decoId === decoId);
        });
    },

    // ===== 装饰拖拽 =====

    startDecoDrag(decoId, startX, startY) {
        const wall = this.getCurrentWall();
        let deco;
        if (this.appState.decorationEditTarget === 'photo') {
            const photo = wall.photos.find(p => p.id === this.appState.editingPhotoIdForDeco);
            deco = photo?.decorations?.find(d => d.id === decoId);
        } else if (this.appState.decorationEditTarget === 'node') {
            const node = wall.nodes.find(n => n.id === this.appState.editingNodeIdForDeco);
            deco = node?.decorations?.find(d => d.id === decoId);
        } else {
            deco = wall.bgDecorations?.find(d => d.id === decoId);
        }
        if (!deco || deco.locked) return;

        const isElementDeco = this.appState.decorationEditTarget !== 'background';
        const ds = {
            isDragging: true,
            inverse: dragTransform(),
            decoId,
            startX,
            startY,
            initialOffset: { ...(deco.offset || { x: 0, y: 0 }) },
            initialPosition: { ...(deco.position || { x: 0, y: 0 }) },
            isElementDeco
        };

        // 子装饰：保存绝对位置和父级累积旋转，用于拖拽时坐标转换
        if (deco.parentId) {
            let decorations;
            if (this.appState.decorationEditTarget === 'photo') {
                const photo = wall.photos.find(p => p.id === this.appState.editingPhotoIdForDeco);
                decorations = photo?.decorations || [];
            } else if (this.appState.decorationEditTarget === 'node') {
                const node = wall.nodes.find(n => n.id === this.appState.editingNodeIdForDeco);
                decorations = node?.decorations || [];
            } else {
                decorations = wall.bgDecorations || [];
            }
            const abs = this._computeSingleDecoAbs(decoId, decorations, !isElementDeco);
            if (abs) {
                ds.initialAbsX = abs.x;
                ds.initialAbsY = abs.y;
                ds.parentAbsRotation = abs.rotation - (deco.rotation || 0);
            }
        }
        this.decoDragState = ds;

        const el = document.querySelector(`[data-deco-id="${decoId}"], [data-bg-deco-id="${decoId}"]`);
        if (el) el.classList.add('dragging');
    },

    handleDecoDrag(e) {
        const ds = this.decoDragState;
        if (!ds || !ds.isDragging) return;

        const delta = new DOMPoint(e.clientX-ds.startX,e.clientY-ds.startY,0,0);
        const local = ds.inverse?.transformPoint(delta);
        const deltaX = local?.x ?? delta.x / this.canvasState.scale;
        const deltaY = local?.y ?? delta.y / this.canvasState.scale;

        const wall = this.getCurrentWall();
        let deco;
        if (ds.isElementDeco) {
            if (this.appState.decorationEditTarget === 'photo') {
                const photo = wall.photos.find(p => p.id === this.appState.editingPhotoIdForDeco);
                deco = photo?.decorations?.find(d => d.id === ds.decoId);
            } else if (this.appState.decorationEditTarget === 'node') {
                const node = wall.nodes.find(n => n.id === this.appState.editingNodeIdForDeco);
                deco = node?.decorations?.find(d => d.id === ds.decoId);
            }
            if (deco) {
                if (deco.parentId && ds.parentAbsRotation !== undefined) {
                    // 子装饰：将世界 delta 反向旋转父级累积角度
                    const rad = ds.parentAbsRotation * Math.PI / 180;
                    const localDx = deltaX * Math.cos(rad) + deltaY * Math.sin(rad);
                    const localDy = -deltaX * Math.sin(rad) + deltaY * Math.cos(rad);
                    deco.offset.x = ds.initialOffset.x + localDx;
                    deco.offset.y = ds.initialOffset.y + localDy;
                } else {
                    deco.offset.x = ds.initialOffset.x + deltaX;
                    deco.offset.y = ds.initialOffset.y + deltaY;
                }
            }
        } else {
            deco = wall.bgDecorations?.find(d => d.id === ds.decoId);
            if (deco) {
                if (deco.parentId && ds.parentAbsRotation !== undefined) {
                    // 背景装饰子节点：将世界 delta 反向旋转父级累积角度
                    const rad = ds.parentAbsRotation * Math.PI / 180;
                    const localDx = deltaX * Math.cos(rad) + deltaY * Math.sin(rad);
                    const localDy = -deltaX * Math.sin(rad) + deltaY * Math.cos(rad);
                    deco.offset.x = ds.initialOffset.x + localDx;
                    deco.offset.y = ds.initialOffset.y + localDy;
                } else {
                    deco.position.x = ds.initialPosition.x + deltaX;
                    deco.position.y = ds.initialPosition.y + deltaY;
                }
            }
        }

        if (deco) {
            // 背景装饰实时边界钳制（仅根节点）
            if (!ds.isElementDeco && !deco.parentId) {
                const bounds = this.getCanvasBounds();
                const w = deco.size?.width || 200;
                const h = deco.size?.height || 150;
                deco.position.x = Math.max(0, Math.min(bounds.width - w, deco.position.x));
                deco.position.y = Math.max(0, Math.min(bounds.height - h, deco.position.y));
            }
            const el = document.querySelector(`[data-deco-id="${ds.decoId}"], [data-bg-deco-id="${ds.decoId}"]`);
            if (el) {
                if (deco.parentId && ds.parentAbsRotation !== undefined) {
                    // 子装饰 DOM 使用绝对位置
                    el.style.left = `${ds.initialAbsX + deltaX}px`;
                    el.style.top = `${ds.initialAbsY + deltaY}px`;
                } else if (ds.isElementDeco) {
                    el.style.left = `${deco.offset.x}px`;
                    el.style.top = `${deco.offset.y}px`;
                } else {
                    el.style.left = `${deco.position.x}px`;
                    el.style.top = `${deco.position.y}px`;
                }
            }
            this._updateDecoMiniEditor();

            // 同步更新子装饰 DOM，使其跟随父装饰移动
            if (ds.isElementDeco) {
                let decorations;
                if (this.appState.decorationEditTarget === 'photo') {
                    const photo = wall.photos.find(p => p.id === this.appState.editingPhotoIdForDeco);
                    decorations = photo?.decorations || [];
                } else if (this.appState.decorationEditTarget === 'node') {
                    const node = wall.nodes.find(n => n.id === this.appState.editingNodeIdForDeco);
                    decorations = node?.decorations || [];
                }
                if (decorations && decorations.length > 0) {
                    const absMap = this._computePhotoDecoAbsTransforms(decorations);
                    decorations.forEach(d => {
                        if (d.parentId) {
                            const childEl = document.querySelector(`[data-deco-id="${d.id}"]`);
                            const abs = absMap.get(d.id);
                            if (childEl && abs) {
                                childEl.style.left = `${abs.x}px`;
                                childEl.style.top = `${abs.y}px`;
                                childEl.style.transform = `rotate(${abs.rotation}deg) scaleX(${d.flipX ? -1 : 1}) scaleY(${d.flipY ? -1 : 1})`;
                            }
                        }
                    });
                }
            } else {
                const decorations = wall.bgDecorations || [];
                if (decorations.length > 0) {
                    const absMap = this._computeBgDecoAbsTransforms(decorations);
                    decorations.forEach(d => {
                        if (d.parentId) {
                            const childEl = document.querySelector(`[data-bg-deco-id="${d.id}"]`);
                            const abs = absMap.get(d.id);
                            if (childEl && abs) {
                                childEl.style.left = `${abs.x}px`;
                                childEl.style.top = `${abs.y}px`;
                                childEl.style.transform = `rotate(${abs.rotation}deg) scaleX(${d.flipX ? -1 : 1}) scaleY(${d.flipY ? -1 : 1})`;
                            }
                        }
                    });
                }
            }
        }
    },

    endDecoDrag() {
        const ds = this.decoDragState;
        if (!ds || !ds.isDragging) return;

        // 背景装饰拖拽结束后边界钳制（仅根节点）
        if (!ds.isElementDeco) {
            const wall = this.getCurrentWall();
            const deco = wall.bgDecorations?.find(d => d.id === ds.decoId);
            if (deco && !deco.parentId) {
                const bounds = this.getCanvasBounds();
                const w = deco.size?.width || 200;
                const h = deco.size?.height || 150;
                deco.position.x = Math.max(0, Math.min(bounds.width - w, deco.position.x));
                deco.position.y = Math.max(0, Math.min(bounds.height - h, deco.position.y));
                const el = document.querySelector(`[data-deco-id="${ds.decoId}"], [data-bg-deco-id="${ds.decoId}"]`);
                if (el) {
                    el.style.left = `${deco.position.x}px`;
                    el.style.top = `${deco.position.y}px`;
                }
            }
            // 同步更新背景装饰子装饰 DOM
            const decorations = wall.bgDecorations || [];
            if (decorations.length > 0) {
                const absMap = this._computeBgDecoAbsTransforms(decorations);
                decorations.forEach(d => {
                    if (d.parentId) {
                        const childEl = document.querySelector(`[data-bg-deco-id="${d.id}"]`);
                        const abs = absMap.get(d.id);
                        if (childEl && abs) {
                            childEl.style.left = `${abs.x}px`;
                            childEl.style.top = `${abs.y}px`;
                            childEl.style.transform = `rotate(${abs.rotation}deg) scaleX(${d.flipX ? -1 : 1}) scaleY(${d.flipY ? -1 : 1})`;
                        }
                    }
                });
            }
        }

        const el = document.querySelector(`[data-deco-id="${ds.decoId}"], [data-bg-deco-id="${ds.decoId}"]`);
        if (el) el.classList.remove('dragging');

        this.decoDragState = null;
        this._pushHistory('移动装饰');
        this._saveAll(true);

        // 标记刚处理了装饰交互，避免后续 click 事件误触发照片选中
        this._justProcessedPhotoInteraction = true;
        setTimeout(() => {
            this._justProcessedPhotoInteraction = false;
        }, 50);
    },

    // ===== 装饰缩放 =====

    startDecoResize(handle, decoId, e) {
        const wall = this.getCurrentWall();
        const target = this.appState.decorationEditTarget;
        const owner = target === 'photo'
            ? wall.photos.find(p => p.id === this.appState.editingPhotoIdForDeco)
            : target === 'node' ? wall.nodes.find(n => n.id === this.appState.editingNodeIdForDeco) : null;
        const decorations = target === 'background' ? wall.bgDecorations : owner?.decorations;
        const deco = decorations?.find(d => d.id === decoId);
        if (!deco || deco.locked) return;

        // 在所属照片或节点的坐标系中计算翻转、旋转后的手柄对角线。
        const parent = deco.parentId && this._computeSingleDecoAbs(deco.parentId, decorations, !owner);
        const parentAngle = parent?.rotation || 0;
        const size = { ...(deco.size || { width: 200, height: 150 }) };
        const diagonal = new DOMMatrix().rotate(parentAngle + (deco.rotation || 0)).transformPoint({
            x: size.width * (handle.includes('r') ? 1 : -1) * (deco.flipX ? -1 : 1),
            y: size.height * (handle.includes('b') ? 1 : -1) * (deco.flipY ? -1 : 1)
        });
        // 节点选中时还会叠加 CSS 缩放。
        const host = e.target.closest('.photo-item, .node');
        const transform = host && getComputedStyle(host).transform;
        this.decoResizeState = {
            isResizing: true,
            decoId,
            diagonal,
            toOwner: transform && transform !== 'none' ? new DOMMatrix(transform).inverse() : new DOMMatrix(),
            toParent: new DOMMatrix().rotate(-parentAngle),
            startX: e.clientX,
            startY: e.clientY,
            initialSize: size,
            initialOffset: { ...(deco.offset || { x: 0, y: 0 }) },
            initialPosition: { ...(deco.position || { x: 0, y: 0 }) },
            isElementDeco: this.appState.decorationEditTarget !== 'background'
        };

        const el = document.querySelector(`[data-deco-id="${decoId}"], [data-bg-deco-id="${decoId}"]`);
        if (el) el.classList.add('resizing');
    },

    handleDecoResize(e) {
        const rs = this.decoResizeState;
        if (!rs || !rs.isResizing) return;

        const deltaX = (e.clientX - rs.startX) / this.canvasState.scale;
        const deltaY = (e.clientY - rs.startY) / this.canvasState.scale;

        const wall = this.getCurrentWall();
        let deco;
        if (rs.isElementDeco) {
            if (this.appState.decorationEditTarget === 'photo') {
                const photo = wall.photos.find(p => p.id === this.appState.editingPhotoIdForDeco);
                deco = photo?.decorations?.find(d => d.id === rs.decoId);
            } else if (this.appState.decorationEditTarget === 'node') {
                const node = wall.nodes.find(n => n.id === this.appState.editingNodeIdForDeco);
                deco = node?.decorations?.find(d => d.id === rs.decoId);
            }
        } else {
            deco = wall.bgDecorations?.find(d => d.id === rs.decoId);
        }
        if (!deco || !deco.size) return;

        const { width, height } = rs.initialSize;
        const { x: dx, y: dy } = rs.diagonal;
        const delta = rs.toOwner.transformPoint({ x: deltaX, y: deltaY, w: 0 });
        // 将鼠标位移投影到对角线，按比例缩放并固定另一角。
        const scale = Math.max(20 / width, 20 / height,
            1 + (delta.x * dx + delta.y * dy) / (width * width + height * height));
        const newWidth = width * scale;
        const newHeight = height * scale;
        // CSS 绕中心旋转，模型记录的是未旋转矩形的左上角。
        const shift = rs.toParent.transformPoint({
            x: (dx - width) * (scale - 1) / 2,
            y: (dy - height) * (scale - 1) / 2
        });
        const isChildDeco = !!deco.parentId;
        const useOffset = isChildDeco || rs.isElementDeco;
        const origin = useOffset ? rs.initialOffset : rs.initialPosition;
        const newX = origin.x + shift.x;
        const newY = origin.y + shift.y;

        deco.size.width = newWidth;
        deco.size.height = newHeight;
        if (useOffset) {
            deco.offset.x = newX;
            deco.offset.y = newY;
        } else {
            deco.position.x = newX;
            deco.position.y = newY;
        }

        const el = document.querySelector(`[data-deco-id="${rs.decoId}"], [data-bg-deco-id="${rs.decoId}"]`);
        if (el) {
            el.style.width = `${newWidth}px`;
            el.style.height = `${newHeight}px`;
            if (isChildDeco) {
                let decorations;
                if (this.appState.decorationEditTarget === 'photo') {
                    const photo = wall.photos.find(p => p.id === this.appState.editingPhotoIdForDeco);
                    decorations = photo?.decorations || [];
                } else if (this.appState.decorationEditTarget === 'node') {
                    const node = wall.nodes.find(n => n.id === this.appState.editingNodeIdForDeco);
                    decorations = node?.decorations || [];
                } else {
                    decorations = wall.bgDecorations || [];
                }
                const abs = this._computeSingleDecoAbs(rs.decoId, decorations, !rs.isElementDeco);
                if (abs) {
                    el.style.left = `${abs.x}px`;
                    el.style.top = `${abs.y}px`;
                }
            } else if (rs.isElementDeco) {
                el.style.left = `${deco.offset.x}px`;
                el.style.top = `${deco.offset.y}px`;
            } else {
                el.style.left = `${deco.position.x}px`;
                el.style.top = `${deco.position.y}px`;
            }
        }
        this._updateDecoMiniEditor();

        // 同步更新背景装饰子装饰 DOM
        if (!rs.isElementDeco) {
            const decorations = wall.bgDecorations || [];
            if (decorations.length > 0) {
                const absMap = this._computeBgDecoAbsTransforms(decorations);
                decorations.forEach(d => {
                    if (d.parentId) {
                        const childEl = document.querySelector(`[data-bg-deco-id="${d.id}"]`);
                        const abs = absMap.get(d.id);
                        if (childEl && abs) {
                            childEl.style.left = `${abs.x}px`;
                            childEl.style.top = `${abs.y}px`;
                            childEl.style.transform = `rotate(${abs.rotation}deg) scaleX(${d.flipX ? -1 : 1}) scaleY(${d.flipY ? -1 : 1})`;
                        }
                    }
                });
            }
        }
    },

    endDecoResize() {
        const rs = this.decoResizeState;
        if (!rs || !rs.isResizing) return;

        // 背景装饰缩放结束后边界钳制（仅根节点）
        if (!rs.isElementDeco) {
            const wall = this.getCurrentWall();
            const deco = wall.bgDecorations?.find(d => d.id === rs.decoId);
            if (deco && !deco.parentId) {
                const bounds = this.getCanvasBounds();
                const w = deco.size?.width || 200;
                const h = deco.size?.height || 150;
                deco.position.x = Math.max(0, Math.min(bounds.width - w, deco.position.x));
                deco.position.y = Math.max(0, Math.min(bounds.height - h, deco.position.y));
                const el = document.querySelector(`[data-deco-id="${rs.decoId}"], [data-bg-deco-id="${rs.decoId}"]`);
                if (el) {
                    el.style.left = `${deco.position.x}px`;
                    el.style.top = `${deco.position.y}px`;
                }
            }
            // 同步更新所有背景子装饰 DOM（包括当前节点如果是子节点）
            const decorations = wall.bgDecorations || [];
            if (decorations.length > 0) {
                const absMap = this._computeBgDecoAbsTransforms(decorations);
                decorations.forEach(d => {
                    if (d.parentId) {
                        const childEl = document.querySelector(`[data-bg-deco-id="${d.id}"]`);
                        const abs = absMap.get(d.id);
                        if (childEl && abs) {
                            childEl.style.left = `${abs.x}px`;
                            childEl.style.top = `${abs.y}px`;
                            childEl.style.transform = `rotate(${abs.rotation}deg) scaleX(${d.flipX ? -1 : 1}) scaleY(${d.flipY ? -1 : 1})`;
                        }
                    }
                });
            }
        }

        const el = document.querySelector(`[data-deco-id="${rs.decoId}"], [data-bg-deco-id="${rs.decoId}"]`);
        if (el) el.classList.remove('resizing');

        this.decoResizeState = null;
        this._pushHistory('缩放装饰');
        this._saveAll(true);

        // 标记刚处理了装饰交互，避免后续 click 事件误触发照片选中
        this._justProcessedPhotoInteraction = true;
        setTimeout(() => {
            this._justProcessedPhotoInteraction = false;
        }, 50);
    },

    // ===== 装饰删除 =====

    deleteDeco(decoId) {
        this._removeDecoration(decoId, this.appState.decorationEditTarget);
    },

    // ===== 迷你编辑面板 =====

    _showDecoMiniEditor() {
        let panel = document.getElementById('deco-mini-editor');
        if (!panel) {
            panel = document.createElement('div');
            panel.id = 'deco-mini-editor';
            panel.className = 'deco-mini-editor';
            panel.innerHTML = `
                <div class="deco-mini-header">
                    <span>装饰属性</span>
                    <button class="deco-mini-close" id="deco-mini-close"><i class="fas fa-times"></i></button>
                </div>
                <div class="deco-mini-body">
                    <div class="deco-mini-row"><label>X</label><input type="number" id="deco-mini-x" step="1"></div>
                    <div class="deco-mini-row"><label>Y</label><input type="number" id="deco-mini-y" step="1"></div>
                    <div class="deco-mini-row"><label>宽</label><input type="number" id="deco-mini-w" step="1" min="10"></div>
                    <div class="deco-mini-row"><label>高</label><input type="number" id="deco-mini-h" step="1" min="10"></div>
                    <div class="deco-mini-row"><label>旋转</label><input type="number" id="deco-mini-r" step="1"><span>°</span></div>
                    <div class="deco-mini-row"><label>透明</label><input type="range" id="deco-mini-o" min="0" max="1" step="0.05"></div>
                    <div class="deco-mini-row" id="deco-mini-z-row"><label>层级</label><input type="number" id="deco-mini-z" step="1"></div>
                    <div class="deco-mini-row deco-mini-flip-row">
                        <label>翻转</label>
                        <button id="deco-mini-flip-x" title="水平翻转"><i class="fas fa-arrows-alt-h"></i></button>
                        <button id="deco-mini-flip-y" title="垂直翻转"><i class="fas fa-arrows-alt-v"></i></button>
                    </div>
                    <div class="deco-mini-row"><button id="deco-lock">锁定</button><button id="deco-transfer">更改归属</button></div>
                    <button type="button" class="btn-secondary btn-sm" id="deco-mini-ungroup" hidden>移出分组</button>
                    <button class="btn-danger btn-sm" id="deco-mini-delete"><i class="fas fa-trash"></i> 删除</button>
                </div>
            `;
            document.body.appendChild(panel);
            panel.querySelector('#deco-mini-close').addEventListener('click', () => this._hideDecoMiniEditor());
            panel.querySelector('#deco-mini-ungroup').addEventListener('click', () => {
                const { editingDecoId, decorationEditTarget } = this.appState;
                if (editingDecoId) this._setDecoParent(editingDecoId, null, decorationEditTarget);
            });
            panel.querySelector('#deco-mini-delete').addEventListener('click', () => {
                if (this.appState.editingDecoId) this.deleteDeco(this.appState.editingDecoId);
            });
            panel.querySelector('#deco-mini-flip-x').addEventListener('click', () => this._onDecoFlip('x'));
            panel.querySelector('#deco-mini-flip-y').addEventListener('click', () => this._onDecoFlip('y'));
            const inputs = panel.querySelectorAll('input');
            inputs.forEach(input => {
                const handler = () => this._onDecoMiniEditorInput();
                input.addEventListener('input', handler);
                input.addEventListener('change', handler);
            });
        }
        panel.style.display = 'block';
        this._updateDecoMiniEditor();
        updateTools(panel);
    },

    _hideDecoMiniEditor() {
        const panel = document.getElementById('deco-mini-editor');
        if (panel) panel.style.display = 'none';

        // 取消当前装饰选中并重新渲染
        if (this.appState.editingDecoId) {
            this.appState.editingDecoId = null;
            if (this.appState.decorationEditTarget === 'photo') {
                this.renderPhotos();
            } else if (this.appState.decorationEditTarget === 'node') {
                this.renderNodes();
            } else {
                this.renderBgDecorations();
            }
            // 同步清除侧面板列表选中状态
            document.querySelectorAll('.decoration-list-item.selected').forEach(item => {
                item.classList.remove('selected');
            });
        }
    },

    _updateDecoMiniEditor() {
        const panel = document.getElementById('deco-mini-editor');
        if (!panel || panel.style.display === 'none') return;

        const wall = this.getCurrentWall();
        let deco;
        if (this.appState.decorationEditTarget === 'photo') {
            const photo = wall.photos.find(p => p.id === this.appState.editingPhotoIdForDeco);
            deco = photo?.decorations?.find(d => d.id === this.appState.editingDecoId);
        } else if (this.appState.decorationEditTarget === 'node') {
            const node = wall.nodes.find(n => n.id === this.appState.editingNodeIdForDeco);
            deco = node?.decorations?.find(d => d.id === this.appState.editingDecoId);
        } else {
            deco = wall.bgDecorations?.find(d => d.id === this.appState.editingDecoId);
        }

        const xIn = panel.querySelector('#deco-mini-x');
        const yIn = panel.querySelector('#deco-mini-y');
        const wIn = panel.querySelector('#deco-mini-w');
        const hIn = panel.querySelector('#deco-mini-h');
        const rIn = panel.querySelector('#deco-mini-r');
        const oIn = panel.querySelector('#deco-mini-o');
        panel.querySelector('#deco-mini-ungroup').hidden = !deco?.parentId;
        const zRow = panel.querySelector('#deco-mini-z-row');
        const zIn = panel.querySelector('#deco-mini-z');

        if (!deco) {
            if (xIn) xIn.value = '';
            if (yIn) yIn.value = '';
            if (wIn) wIn.value = '';
            if (hIn) hIn.value = '';
            if (rIn) rIn.value = '';
            if (oIn) oIn.value = '';
            if (zIn) zIn.value = '';
            if (zRow) zRow.style.display = 'none';
            return;
        }

        const isElementDeco = this.appState.decorationEditTarget !== 'background';
        const isChildDeco = !!deco.parentId;
        if (zRow) zRow.style.display = 'flex';

        const getDisplayX = () => {
            if (isChildDeco) return deco.offset?.x || 0;
            if (isElementDeco) return deco.offset?.x || 0;
            return deco.position?.x || 0;
        };
        const getDisplayY = () => {
            if (isChildDeco) return deco.offset?.y || 0;
            if (isElementDeco) return deco.offset?.y || 0;
            return deco.position?.y || 0;
        };

        if (xIn && document.activeElement !== xIn) xIn.value = Math.round(getDisplayX());
        if (yIn && document.activeElement !== yIn) yIn.value = Math.round(getDisplayY());
        if (wIn && document.activeElement !== wIn) wIn.value = Math.round(deco.size?.width || 200);
        if (hIn && document.activeElement !== hIn) hIn.value = Math.round(deco.size?.height || 150);
        if (rIn && document.activeElement !== rIn) rIn.value = Math.round(deco.rotation || 0);
        if (oIn && document.activeElement !== oIn) oIn.value = deco.opacity ?? 1;
        if (zIn && document.activeElement !== zIn) zIn.value = deco.zIndex ?? 0;

        const flipXBtn = panel.querySelector('#deco-mini-flip-x');
        const flipYBtn = panel.querySelector('#deco-mini-flip-y');
        if (flipXBtn) flipXBtn.classList.toggle('active', !!deco.flipX);
        if (flipYBtn) flipYBtn.classList.toggle('active', !!deco.flipY);
    },

    _onDecoFlip(axis) {
        const wall = this.getCurrentWall();
        const { decorationEditTarget, editingPhotoIdForDeco, editingNodeIdForDeco, editingDecoId } = this.appState;
        const decorations = decorationEditTarget === 'photo'
            ? wall.photos.find(p => p.id === editingPhotoIdForDeco)?.decorations
            : decorationEditTarget === 'node'
                ? wall.nodes.find(n => n.id === editingNodeIdForDeco)?.decorations
                : wall.bgDecorations;
        const deco = decorations?.find(d => d.id === editingDecoId);
        if (!deco) return;

        if (axis === 'x') deco.flipX = !deco.flipX;
        if (axis === 'y') deco.flipY = !deco.flipY;

        const el = document.querySelector(`[data-deco-id="${deco.id}"], [data-bg-deco-id="${deco.id}"]`);
        if (el) {
            const abs = this._computeSingleDecoAbs(deco.id, decorations, decorationEditTarget === 'background');
            el.style.transform = `rotate(${abs?.rotation ?? deco.rotation ?? 0}deg) scaleX(${deco.flipX ? -1 : 1}) scaleY(${deco.flipY ? -1 : 1})`;
        }

        this._updateDecoMiniEditor();
        this._pushHistory('翻转装饰');
        this._saveAll(true);
    },

    _onDecoMiniEditorInput() {
        try {
            const wall = this.getCurrentWall();
            let deco;
            if (this.appState.decorationEditTarget === 'photo') {
                const photo = wall.photos.find(p => p.id === this.appState.editingPhotoIdForDeco);
                deco = photo?.decorations?.find(d => d.id === this.appState.editingDecoId);
            } else if (this.appState.decorationEditTarget === 'node') {
                const node = wall.nodes.find(n => n.id === this.appState.editingNodeIdForDeco);
                deco = node?.decorations?.find(d => d.id === this.appState.editingDecoId);
            } else {
                deco = wall.bgDecorations?.find(d => d.id === this.appState.editingDecoId);
            }
            if (!deco) {
                console.warn('_onDecoMiniEditorInput: deco not found', this.appState.editingDecoId);
                return;
            }

            const panel = document.getElementById('deco-mini-editor');
            const isElementDeco = this.appState.decorationEditTarget !== 'background';
            const isChildDeco = !!deco.parentId;

            const xVal = parseFloat(panel.querySelector('#deco-mini-x')?.value);
            const yVal = parseFloat(panel.querySelector('#deco-mini-y')?.value);
            const wVal = parseFloat(panel.querySelector('#deco-mini-w')?.value);
            const hVal = parseFloat(panel.querySelector('#deco-mini-h')?.value);
            const rVal = parseFloat(panel.querySelector('#deco-mini-r')?.value);
            const oVal = parseFloat(panel.querySelector('#deco-mini-o')?.value);
            const zVal = parseFloat(panel.querySelector('#deco-mini-z')?.value);

            if (!isNaN(xVal)) {
                if (isChildDeco || isElementDeco) deco.offset.x = xVal;
                else deco.position.x = xVal;
            }
            if (!isNaN(yVal)) {
                if (isChildDeco || isElementDeco) deco.offset.y = yVal;
                else deco.position.y = yVal;
            }
            if (!isNaN(wVal) && wVal >= 10) deco.size.width = wVal;
            if (!isNaN(hVal) && hVal >= 10) deco.size.height = hVal;
            if (!isNaN(rVal)) deco.rotation = rVal;
            if (!isNaN(oVal)) deco.opacity = Math.max(0, Math.min(1, oVal));
            if (!isNaN(zVal)) deco.zIndex = zVal;

            // 背景装饰边界钳制（仅根节点）
            if (!isElementDeco && !isChildDeco) {
                const bounds = this.getCanvasBounds();
                const w = deco.size?.width || 200;
                const h = deco.size?.height || 150;
                deco.position.x = Math.max(0, Math.min(bounds.width - w, deco.position.x));
                deco.position.y = Math.max(0, Math.min(bounds.height - h, deco.position.y));
            }

            const el = document.querySelector(`[data-deco-id="${deco.id}"], [data-bg-deco-id="${deco.id}"]`);
            if (el) {
                if (isChildDeco) {
                    let decorations;
                    if (this.appState.decorationEditTarget === 'photo') {
                        const photo = wall.photos.find(p => p.id === this.appState.editingPhotoIdForDeco);
                        decorations = photo?.decorations || [];
                    } else if (this.appState.decorationEditTarget === 'node') {
                        const node = wall.nodes.find(n => n.id === this.appState.editingNodeIdForDeco);
                        decorations = node?.decorations || [];
                    } else {
                        decorations = wall.bgDecorations || [];
                    }
                    const abs = this._computeSingleDecoAbs(deco.id, decorations, !isElementDeco);
                    if (abs) {
                        el.style.left = `${abs.x}px`;
                        el.style.top = `${abs.y}px`;
                    }
                } else if (isElementDeco) {
                    el.style.left = `${deco.offset.x}px`;
                    el.style.top = `${deco.offset.y}px`;
                } else {
                    el.style.left = `${deco.position.x}px`;
                    el.style.top = `${deco.position.y}px`;
                }
                el.style.width = `${deco.size.width}px`;
                el.style.height = `${deco.size.height}px`;
                el.style.transform = `rotate(${deco.rotation || 0}deg) scaleX(${deco.flipX ? -1 : 1}) scaleY(${deco.flipY ? -1 : 1})`;
                el.style.zIndex = `${deco.zIndex ?? 0}`;
                const contentEl = el.querySelector('img') || el.querySelector('.deco-group-label');
                if (contentEl) contentEl.style.opacity = `${deco.opacity ?? 1}`;
            } else {
                console.warn('_onDecoMiniEditorInput: el not found', deco.id);
            }
            this._pushHistory('编辑装饰属性');
            this._saveAll(true);
        } catch (err) {
            console.error('_onDecoMiniEditorInput error:', err);
        }
    },

    // 辅助：通过 getBoundingClientRect 查找鼠标指针下的装饰（绕过 pointer-events:none）
    _findDecoUnderMouse(e, selector) {
        // 优先检查当前选中的装饰，避免 pointer-events:none 的遮挡装饰导致误切
        const selected = document.querySelector(`${selector}.selected`);
        if (selected) {
            const rect = selected.getBoundingClientRect();
            if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
                return selected;
            }
        }
        const allDecos = Array.from(document.querySelectorAll(selector));
        allDecos.sort((a, b) => {
            const zA = parseInt(a.style.zIndex) || 0;
            const zB = parseInt(b.style.zIndex) || 0;
            return zB - zA;
        });
        for (const decoEl of allDecos) {
            const rect = decoEl.getBoundingClientRect();
            if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
                return decoEl;
            }
        }
        return null;
    },

    // 计算单个装饰的绝对变换（递归，支持父子层级）
    _computeSingleDecoAbs(decoId, decorations, usePositionForRoot, depth = 0) {
        const MAX_DECO_DEPTH = 10;
        if (depth > MAX_DECO_DEPTH) {
            console.warn('装饰层级过深或存在循环引用，已截断:', decoId);
            return null;
        }
        const deco = decorations.find(d => d.id === decoId);
        if (!deco) return null;
        if (!deco.parentId) {
            return {
                x: usePositionForRoot ? (deco.position?.x || 0) : (deco.offset?.x || 0),
                y: usePositionForRoot ? (deco.position?.y || 0) : (deco.offset?.y || 0),
                rotation: deco.rotation || 0
            };
        }
        const parent = this._computeSingleDecoAbs(deco.parentId, decorations, usePositionForRoot, depth + 1);
        if (!parent) {
            return {
                x: usePositionForRoot ? (deco.position?.x || 0) : (deco.offset?.x || 0),
                y: usePositionForRoot ? (deco.position?.y || 0) : (deco.offset?.y || 0),
                rotation: deco.rotation || 0
            };
        }
        const dx = deco.offset?.x || 0;
        const dy = deco.offset?.y || 0;
        const rad = parent.rotation * Math.PI / 180;
        return {
            x: parent.x + (dx * Math.cos(rad) - dy * Math.sin(rad)),
            y: parent.y + (dx * Math.sin(rad) + dy * Math.cos(rad)),
            rotation: parent.rotation + (deco.rotation || 0)
        };
    },
});
