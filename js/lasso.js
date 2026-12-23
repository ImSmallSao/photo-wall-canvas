import { app } from './state.js';
import { escapeHtml } from './utils.js';

Object.assign(app, {
    // ===== 框选（Lasso）功能 =====

    _startLasso(e) {
        const lasso = this.canvasState._lassoState;
        lasso.isActive = true;
        lasso.startX = e.clientX;
        lasso.startY = e.clientY;
        lasso.currentX = e.clientX;
        lasso.currentY = e.clientY;

        const wrapperRect = this.elements.canvasWrapper.getBoundingClientRect();
        const rect = this.elements.lassoRectangle;
        rect.style.display = 'block';
        rect.style.left = `${e.clientX - wrapperRect.left}px`;
        rect.style.top = `${e.clientY - wrapperRect.top}px`;
        rect.style.width = '0px';
        rect.style.height = '0px';

        // 清除之前的多选高亮（但保留数据结构，直到框选结束）
        if (this.appState.multiSelect.isActive) {
            this._clearMultiSelect();
        }
    },

    _updateLasso(e) {
        const lasso = this.canvasState._lassoState;
        if (!lasso.isActive) return;

        lasso.currentX = e.clientX;
        lasso.currentY = e.clientY;

        const x = Math.min(lasso.startX, lasso.currentX);
        const y = Math.min(lasso.startY, lasso.currentY);
        const w = Math.abs(lasso.currentX - lasso.startX);
        const h = Math.abs(lasso.currentY - lasso.startY);

        const wrapperRect = this.elements.canvasWrapper.getBoundingClientRect();
        const rect = this.elements.lassoRectangle;
        rect.style.left = `${x - wrapperRect.left}px`;
        rect.style.top = `${y - wrapperRect.top}px`;
        rect.style.width = `${w}px`;
        rect.style.height = `${h}px`;

        // 实时高亮框选范围内的元素（使用视口坐标）
        this._highlightLassoTargets(x, y, w, h);
    },

    _highlightLassoTargets(x, y, w, h) {
        // 检测照片
        document.querySelectorAll('.photo-item').forEach(el => {
            const r = el.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            const inside = cx >= x && cx <= x + w && cy >= y && cy <= y + h;
            el.classList.toggle('selected', inside);
        });

        // 检测节点
        document.querySelectorAll('.node').forEach(el => {
            const r = el.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            const inside = cx >= x && cx <= x + w && cy >= y && cy <= y + h;
            el.classList.toggle('selected', inside);
        });
    },

    _endLasso(e) {
        const lasso = this.canvasState._lassoState;
        if (!lasso.isActive) return;

        lasso.isActive = false;
        this.elements.lassoRectangle.style.display = 'none';

        const x = Math.min(lasso.startX, lasso.currentX);
        const y = Math.min(lasso.startY, lasso.currentY);
        const w = Math.abs(lasso.currentX - lasso.startX);
        const h = Math.abs(lasso.currentY - lasso.startY);

        // 如果框选区域太小（小于 5px），视为点击，不进入多选模式
        if (w < 5 && h < 5) {
            this._clearMultiSelect();
            return;
        }

        const photoIds = new Set();
        const nodeIds = new Set();

        document.querySelectorAll('.photo-item.selected').forEach(el => {
            photoIds.add(el.dataset.id);
        });
        document.querySelectorAll('.node.selected').forEach(el => {
            nodeIds.add(el.dataset.nodeId);
        });

        // 如果只框选了一个元素，退化为单选
        if (photoIds.size + nodeIds.size === 1) {
            this._clearMultiSelect();
            if (photoIds.size === 1) {
                const id = photoIds.values().next().value;
                this.selectPhoto(id);
            } else {
                const id = nodeIds.values().next().value;
                this.selectNode(id);
            }
            return;
        }

        // 进入多选模式
        this.appState.multiSelect = {
            photoIds,
            nodeIds,
            isActive: true
        };

        // 清除单选状态
        if (this.appState.selectedPhotoId) {
            this.appState.selectedPhotoId = null;
        }
        if (this.appState.selectedNodeId) {
            this.appState.selectedNodeId = null;
        }

        if (photoIds.size + nodeIds.size > 0) {
            this.showNotification(`已选择 ${photoIds.size} 张照片, ${nodeIds.size} 个节点`, 'info');
        }

        this._updateBulkActionsBar();

        // 标记刚完成框选，避免紧随其后的 click 事件清除选中状态
        this._justLassoed = true;
        setTimeout(() => { this._justLassoed = false; }, 50);
    },

    _updateBulkActionsBar() {
        const ms = this.appState.multiSelect;
        const bar = this.elements.bulkActionsBar;
        const countLabel = this.elements.bulkCount;
        if (!bar || !countLabel) return;

        const total = ms.photoIds.size + ms.nodeIds.size;
        document.body.classList.toggle('multi-selecting', ms.isActive);
        if (ms.isActive && total > 1) {
            countLabel.textContent = `${total} 项已选`;
            bar.style.display = 'flex';
        } else {
            bar.style.display = 'none';
        }
    },

    _bulkRotate(degrees) {
        const ms = this.appState.multiSelect;
        if (!ms.isActive) return;

        const wall = this.getCurrentWall();
        if (!wall) return;

        ms.photoIds.forEach(id => {
            const photo = wall.photos.find(p => p.id === id);
            if (photo) {
                photo.rotation = (photo.rotation || 0) + degrees;
                const el = document.getElementById(`photo-${id}`);
                if (el) {
                    el.style.transform = `rotate(${photo.rotation}deg)`;
                }
                this._updatePhotoConnectionsFast(id);
            }
        });

        ms.nodeIds.forEach(id => {
            const node = wall.nodes.find(n => n.id === id);
            if (node) {
                node.rotation = (node.rotation || 0) + degrees;
                const el = document.getElementById(`node-${id}`);
                if (el) {
                    el.style.setProperty('--node-rotation', `${node.rotation}deg`);
                }
            }
        });

        this._pushHistory('批量旋转');
        this._saveAll(true);
    },

    _clearMultiSelect() {
        const ms = this.appState.multiSelect;
        if (!ms.isActive && ms.photoIds.size === 0 && ms.nodeIds.size === 0) return;

        document.querySelectorAll('.photo-item.selected').forEach(el => {
            el.classList.remove('selected');
        });
        document.querySelectorAll('.node.selected').forEach(el => {
            el.classList.remove('selected');
        });

        ms.photoIds.clear();
        ms.nodeIds.clear();
        ms.isActive = false;

        this._updateBulkActionsBar();

        // 恢复单选状态的高亮
        if (this.appState.selectedPhotoId) {
            const el = document.querySelector(`.photo-item[data-id="${this.appState.selectedPhotoId}"]`);
            if (el) el.classList.add('selected');
        }
        if (this.appState.selectedNodeId) {
            const el = document.querySelector(`.node[data-node-id="${this.appState.selectedNodeId}"]`);
            if (el) el.classList.add('selected');
        }
    },

    _deleteMultiSelected() {
        const ms = this.appState.multiSelect;
        if (!ms.isActive || (ms.photoIds.size === 0 && ms.nodeIds.size === 0)) return;

        const wall = this.getCurrentWall();
        if (!wall) return;

        // 删除相关连线
        wall.connections = wall.connections.filter(c => {
            const fromPhoto = c.fromType === 'photo' && ms.photoIds.has(c.fromId);
            const toPhoto = c.toType === 'photo' && ms.photoIds.has(c.toId);
            const fromNode = c.fromType === 'node' && ms.nodeIds.has(c.fromId);
            const toNode = c.toType === 'node' && ms.nodeIds.has(c.toId);
            return !(fromPhoto || toPhoto || fromNode || toNode);
        });

        // 删除照片
        wall.photos = wall.photos.filter(p => !ms.photoIds.has(p.id));

        // 删除节点
        wall.nodes = wall.nodes.filter(n => !ms.nodeIds.has(n.id));

        this._clearMultiSelect();
        this.appState.selectedPhotoId = null;
        this.appState.selectedNodeId = null;
        this.appState.editingPhotoId = null;
        this.appState.editingNodeId = null;

        this.closeEditor();
        this.closeNodeEditor();
        this.closeConnectionEditor();

        this.renderPhotos();
        this.renderNodes();
        this.renderConnections();
        this._pushHistory('批量删除');
        this._saveAll(true);
        this.showNotification('已删除选中项', 'success');
    },

    // 处理节点拖拽
    handleNodeDrag(e) {
        const drag = this.canvasState.activeNodeDrag;
        if (!drag) return;

        const deltaX = (e.clientX - drag.startX) / this.canvasState.scale;
        const deltaY = (e.clientY - drag.startY) / this.canvasState.scale;

        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === drag.nodeId);

        if (node) {
            node.position.x = drag.offsetX + deltaX;
            node.position.y = drag.offsetY + deltaY;

            // 更新DOM元素位置 - 使用 left/top 保持一致
            const element = document.getElementById(`node-${node.id}`);
            if (element) {
                element.style.left = `${node.position.x}px`;
                element.style.top = `${node.position.y}px`;
            }

            // 实时更新左侧节点编辑面板
            if (this.appState.editingNodeId === node.id) {
                this.updateNodeEditorValues();
            }

            // 更新相关的连线
            this._updateNodeConnectionsFast(node.id);
        }
    },

    // 结束节点拖拽
    endNodeDrag() {
        const drag = this.canvasState.activeNodeDrag;
        if (!drag) return;

        const bounds = this.getCanvasBounds();
        const wall = this.getCurrentWall();

        if (drag.isMultiDrag) {
            // 多选拖拽结束：移除所有 dragging 样式，并钳制边界
            this.appState.multiSelect.photoIds.forEach(id => {
                const el = document.getElementById(`photo-${id}`);
                if (el) el.classList.remove('dragging');
                const p = wall.photos.find(ph => ph.id === id);
                if (p) this._clampElementPosition(p, bounds);
            });
            this.appState.multiSelect.nodeIds.forEach(id => {
                const el = document.getElementById(`node-${id}`);
                if (el) el.classList.remove('dragging');
                const n = wall.nodes.find(nd => nd.id === id);
                if (n) this._clampElementPosition(n, bounds);
            });

            this.canvasState.activeNodeDrag = null;
            this._pushHistory('批量移动');
            this._saveAll();
            this._hideSnapLines();
            return;
        }

        const node = wall.nodes.find(n => n.id === drag.nodeId);

        if (node) {
            // 边界钳制
            this._clampElementPosition(node, bounds);
            const element = document.querySelector(`.node[data-node-id="${node.id}"]`);
            if (element) {
                element.classList.remove('dragging');
                element.style.left = `${node.position.x}px`;
                element.style.top = `${node.position.y}px`;
            }

            // 拖拽结束后同步节点面板和连线
            if (this.appState.editingNodeId === node.id) {
                this.updateNodeEditorValues();
            }
            this._updateNodeConnectionsFast(node.id);
        }

        this.canvasState.activeNodeDrag = null;
        this._pushHistory('移动节点');
        this._saveAll();
        this._hideSnapLines();
    },

    // 显示给节点添加照片的对话框
    showAddPhotoToNodeDialog(nodeId) {
        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);

        if (!node) return;

        // 如果没有照片,提示用户先创建照片
        if (wall.photos.length === 0) {
            this.showHintOverlay('请先创建照片,然后双击节点添加照片');
            return;
        }

        // 创建对话框HTML
        const dialog = document.createElement('div');
        dialog.className = 'add-photo-dialog';
        dialog.innerHTML = `
            <div class="dialog-header">
                <h3>添加照片到 "${escapeHtml(node.title)}"</h3>
                <button class="close-btn">&times;</button>
            </div>
            <div class="dialog-content">
                <div class="photo-list">
                    ${wall.photos.map(photo => `
                        <div class="photo-item ${this.isPhotoInNode(nodeId, photo.id) ? 'added' : ''}"
                             data-photo-id="${photo.id}">
                            <img src="${photo.url}" alt="${escapeHtml(photo.message || '')}">
                            ${this.isPhotoInNode(nodeId, photo.id) ? '<span class="added-badge">已添加</span>' : ''}
                        </div>
                    `).join('')}
                </div>
            </div>
            <div class="dialog-footer">
                <button class="btn-cancel">取消</button>
                <button class="btn-confirm">确定</button>
            </div>
        `;

        document.body.appendChild(dialog);

        // 事件处理
        const closeBtn = dialog.querySelector('.close-btn');
        const cancelBtn = dialog.querySelector('.btn-cancel');
        const confirmBtn = dialog.querySelector('.btn-confirm');
        const photoItems = dialog.querySelectorAll('.photo-item');

        const closeDialog = () => {
            dialog.remove();
        };

        closeBtn.addEventListener('click', closeDialog);
        cancelBtn.addEventListener('click', closeDialog);

        // 切换照片选中状态
        photoItems.forEach(item => {
            item.addEventListener('click', () => {
                const photoId = item.dataset.photoId;
                if (item.classList.contains('added')) {
                    // 从节点中移除照片
                    this.removePhotoFromNode(nodeId, photoId);
                    item.classList.remove('added');
                    item.querySelector('.added-badge')?.remove();
                } else {
                    // 添加照片到节点
                    this.addPhotoToNode(nodeId, photoId);
                    item.classList.add('added');
                    const badge = document.createElement('span');
                    badge.className = 'added-badge';
                    badge.textContent = '已添加';
                    item.appendChild(badge);
                }
            });
        });

        confirmBtn.addEventListener('click', () => {
            closeDialog();
            this.showHintOverlay('照片已更新');
        });

        // ESC键关闭
        const handleEscape = (e) => {
            if (e.key === 'Escape') {
                closeDialog();
                document.removeEventListener('keydown', handleEscape);
            }
        };
        document.addEventListener('keydown', handleEscape);
    },

    // 检查照片是否已在节点中
    isPhotoInNode(nodeId, photoId) {
        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);
        if (!node || !node.photoIds) return false;
        return node.photoIds.includes(photoId);
    },

    // 添加照片到节点
    addPhotoToNode(nodeId, photoId) {
        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);

        if (!node) return;

        if (!node.photoIds) {
            node.photoIds = [];
        }

        if (!node.photoIds.includes(photoId)) {
            node.photoIds.push(photoId);

            // 将照片排列在节点周围
            this.arrangePhotosAroundNode(nodeId);
            this.renderPhotos();
            this._pushHistory('添加照片到节点');
            this._saveAll(true);
        }
    },

    // 从节点中移除照片
    removePhotoFromNode(nodeId, photoId) {
        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);

        if (!node || !node.photoIds) return;

        node.photoIds = node.photoIds.filter(id => id !== photoId);
        this._pushHistory('从节点移除照片');
        this._saveAll(true);
    },

});
