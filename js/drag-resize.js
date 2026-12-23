import { app } from './state.js';

Object.assign(app, {
    // ===== 照片拖拽功能 =====

    // 开始拖拽照片
    startPhotoDrag(photoId, startX, startY) {
        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === photoId);

        if (photo) {
            this.drawingToBuffer = false;

            // 多选拖拽：记录所有多选元素的初始位置
            const multiInitialPositions = {};
            if (this.appState.multiSelect.isActive) {
                this.appState.multiSelect.photoIds.forEach(id => {
                    const p = wall.photos.find(ph => ph.id === id);
                    if (p) multiInitialPositions[id] = { ...p.position };
                });
                this.appState.multiSelect.nodeIds.forEach(id => {
                    const n = wall.nodes.find(nd => nd.id === id);
                    if (n) multiInitialPositions[id] = { ...n.position };
                });
                // 给所有多选元素添加 dragging 样式
                this.appState.multiSelect.photoIds.forEach(id => {
                    const el = document.getElementById(`photo-${id}`);
                    if (el) el.classList.add('dragging');
                });
                this.appState.multiSelect.nodeIds.forEach(id => {
                    const el = document.getElementById(`node-${id}`);
                    if (el) el.classList.add('dragging');
                });
            }

            this.dragState = {
                isDragging: true,
                photoId: photoId,
                startX: startX,
                startY: startY,
                initialPosition: { ...photo.position },
                isMultiDrag: this.appState.multiSelect.isActive,
                multiInitialPositions
            };

            // 设置拖拽光标并禁用过渡动画
            const photoEl = document.getElementById(`photo-${photoId}`);
            if (photoEl) {
                photoEl.style.cursor = 'grabbing';
                photoEl.classList.add('dragging');
            }
        }
    },

    // 处理照片拖拽
    handlePhotoDrag(e) {
        if (!this.dragState || !this.dragState.isDragging) return;

        e.preventDefault();

        const deltaX = (e.clientX - this.dragState.startX) / this.canvasState.scale;
        const deltaY = (e.clientY - this.dragState.startY) / this.canvasState.scale;

        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === this.dragState.photoId);

        if (photo) {
            photo.position.x = this.dragState.initialPosition.x + deltaX;
            photo.position.y = this.dragState.initialPosition.y + deltaY;

            // 实时边界钳制
            const bounds = this.getCanvasBounds();
            this._clampElementPosition(photo, bounds);

            // 更新DOM - 只用 left/top 定位,保持 scale 在 transform 中独立
            const photoEl = document.getElementById(`photo-${photo.id}`);
            if (photoEl) {
                photoEl.style.left = `${photo.position.x}px`;
                photoEl.style.top = `${photo.position.y}px`;
            }

            // 实时更新左侧编辑面板
            if (this.appState.editingPhotoId === photo.id) {
                this.updateEditorValues();
            }

            // 实时更新连线
            this._updatePhotoConnectionsFast(photo.id);
        }
    },

    // 结束照片拖拽
    endPhotoDrag() {
        if (!this.dragState || !this.dragState.isDragging) return;

        const drag = this.dragState;

        if (drag.isMultiDrag) {
            // 多选拖拽结束：移除所有 dragging 样式，并钳制边界
            const bounds = this.getCanvasBounds();
            const wall = this.getCurrentWall();
            this.appState.multiSelect.photoIds.forEach(id => {
                const el = document.getElementById(`photo-${id}`);
                if (el) el.classList.remove('dragging');
                const p = wall.photos.find(ph => ph.id === id);
                if (p) this._clampElementPosition(p, bounds);
                this.updateInlineEditorValues(id);
            });
            this.appState.multiSelect.nodeIds.forEach(id => {
                const el = document.getElementById(`node-${id}`);
                if (el) el.classList.remove('dragging');
                const n = wall.nodes.find(nd => nd.id === id);
                if (n) this._clampElementPosition(n, bounds);
            });

            this.drawingToBuffer = true;
            this._pushHistory('批量移动');
            this._saveAll();
            drag.isDragging = false;
            this._justProcessedPhotoInteraction = true;
            setTimeout(() => { this._justProcessedPhotoInteraction = false; }, 50);
            return;
        }

        const photoEl = document.getElementById(`photo-${drag.photoId}`);
        if (photoEl) {
            photoEl.style.cursor = '';
            photoEl.classList.remove('dragging');
        }

        // 拖拽结束后边界钳制
        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === drag.photoId);
        if (photo) {
            const bounds = this.getCanvasBounds();
            this._clampElementPosition(photo, bounds);
            photoEl.style.left = `${photo.position.x}px`;
            photoEl.style.top = `${photo.position.y}px`;
        }

        // 拖拽结束后更新内联编辑器值和连线
        this.updateInlineEditorValues(drag.photoId);
        this.updateConnectionsForPhoto(drag.photoId);

        this.drawingToBuffer = true;
        this._pushHistory('移动照片');
        this._saveAll();
        drag.isDragging = false;
        this._justProcessedPhotoInteraction = true;
        setTimeout(() => { this._justProcessedPhotoInteraction = false; }, 50);
        this._hideSnapLines();
    },

    // ===== 照片调整大小功能 =====

    // 开始调整照片大小
    startPhotoResize(handle, photoId, e) {
        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === photoId);

        if (photo && e) {
            this.drawingToBuffer = false;
            this.resizeState = {
                isResizing: true,
                photoId: photoId,
                handle: handle,
                startX: e.clientX,
                startY: e.clientY,
                initialSize: { ...photo.size },
                initialPosition: { ...photo.position }
            };
                        const el = document.getElementById(`photo-${photoId}`);
            if (el) el.classList.add('resizing');
        }
    },

    // 处理照片调整大小
    handlePhotoResize(e) {
        if (!this.resizeState || !this.resizeState.isResizing) return;

        e.preventDefault();

        const deltaX = (e.clientX - this.resizeState.startX) / this.canvasState.scale;
        const deltaY = (e.clientY - this.resizeState.startY) / this.canvasState.scale;

        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === this.resizeState.photoId);

        if (photo) {
            const handle = this.resizeState.handle;
            const minSize = 50;
            // 使用照片的 aspectRatio（优先）或初始比例
            const aspectRatio = photo.aspectRatio || (this.resizeState.initialSize.width / this.resizeState.initialSize.height);
            let newWidth = this.resizeState.initialSize.width;
            let newHeight = this.resizeState.initialSize.height;
            let newX = this.resizeState.initialPosition.x;
            let newY = this.resizeState.initialPosition.y;

            // 根据handle调整大小和位置，handle 为 'tl'/'tr'/'bl'/'br'
            if (handle.includes('r')) {
                newWidth = Math.max(minSize, this.resizeState.initialSize.width + deltaX);
                newHeight = newWidth / aspectRatio;
            } else if (handle.includes('l')) {
                newWidth = Math.max(minSize, this.resizeState.initialSize.width - deltaX);
                newHeight = newWidth / aspectRatio;
                newX = this.resizeState.initialPosition.x + this.resizeState.initialSize.width - newWidth;
            } else if (handle.includes('b')) {
                newHeight = Math.max(minSize, this.resizeState.initialSize.height + deltaY);
                newWidth = newHeight * aspectRatio;
            } else if (handle.includes('t')) {
                newHeight = Math.max(minSize, this.resizeState.initialSize.height - deltaY);
                newWidth = newHeight * aspectRatio;
                newY = this.resizeState.initialPosition.y + this.resizeState.initialSize.height - newHeight;
            }

            photo.size.width = newWidth;
            photo.size.height = newHeight;
            photo.position.x = newX;
            photo.position.y = newY;

            // 更新DOM（实际显示尺寸 = size * scale）
            const photoEl = document.getElementById(`photo-${photo.id}`);
            if (photoEl) {
                const { width: displayW, height: displayH } = this.getPhotoDisplaySize(photo);
                photoEl.style.left = `${photo.position.x}px`;
                photoEl.style.top = `${photo.position.y}px`;
                photoEl.style.width = `${displayW}px`;
                photoEl.style.height = `${displayH}px`;
            }

            // 更新编辑面板值
            if (this.appState.editingPhotoId === photo.id) {
                this.updateEditorValues();
            }
        }
    },

    // 结束照片调整大小
    endPhotoResize() {
        if (this.resizeState && this.resizeState.isResizing) {
            // 边界钳制
            const wall = this.getCurrentWall();
            const photo = wall.photos.find(p => p.id === this.resizeState.photoId);
            if (photo) {
                const bounds = this.getCanvasBounds();
                this._clampElementPosition(photo, bounds);
                const el = document.getElementById(`photo-${photo.id}`);
                if (el) {
                    el.style.left = `${photo.position.x}px`;
                    el.style.top = `${photo.position.y}px`;
                }
            }
            // 结束后同步一次面板
            if (this.appState.editingPhotoId) {
                this.updateEditorValues();
            }
            this.drawingToBuffer = true;
            // 刷新连线
            this.renderConnections();
            this._pushHistory('调整照片大小');
            this._saveAll();
            const el = document.getElementById(`photo-${this.resizeState.photoId}`);
            if (el) el.classList.remove('resizing');
            this.resizeState.isResizing = false;
            this._justProcessedPhotoInteraction = true;
            setTimeout(() => { this._justProcessedPhotoInteraction = false; }, 50);
        }
    },

    // 结束节点缩放
    endNodeResize() {
        const rs = this.canvasState.activeNodeResize;
        if (!rs) return;
        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === rs.nodeId);
        if (node) {
            const bounds = this.getCanvasBounds();
            this._clampElementPosition(node, bounds);
            const el = document.getElementById(`node-${rs.nodeId}`);
            if (el) {
                el.style.left = `${node.position.x}px`;
                el.style.top = `${node.position.y}px`;
            }
        }
        const el = document.getElementById(`node-${rs.nodeId}`);
        if (el) el.classList.remove('resizing');
        this.canvasState.activeNodeResize = null;
        // 刷新连线
        this.renderConnections();
        this._pushHistory('调整节点大小');
        this._saveAll();
    },

    // ===== 节点拖拽功能增强 =====

    // 开始拖拽节点
    startNodeDrag(nodeId, startX, startY) {
        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);

        if (node) {
            // 多选拖拽：记录所有多选元素的初始位置
            const multiInitialPositions = {};
            if (this.appState.multiSelect.isActive) {
                this.appState.multiSelect.photoIds.forEach(id => {
                    const p = wall.photos.find(ph => ph.id === id);
                    if (p) multiInitialPositions[id] = { ...p.position };
                });
                this.appState.multiSelect.nodeIds.forEach(id => {
                    const n = wall.nodes.find(nd => nd.id === id);
                    if (n) multiInitialPositions[id] = { ...n.position };
                });
                // 给所有多选元素添加 dragging 样式
                this.appState.multiSelect.photoIds.forEach(id => {
                    const el = document.getElementById(`photo-${id}`);
                    if (el) el.classList.add('dragging');
                });
                this.appState.multiSelect.nodeIds.forEach(id => {
                    const el = document.getElementById(`node-${id}`);
                    if (el) el.classList.add('dragging');
                });
            }

            this.canvasState.activeNodeDrag = {
                nodeId: nodeId,
                startX: startX,
                startY: startY,
                offsetX: node.position.x,
                offsetY: node.position.y,
                isMultiDrag: this.appState.multiSelect.isActive,
                multiInitialPositions
            };
        }
    },

    // 开始调整节点大小
    startNodeResize(handle, nodeId, e) {
        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);

        if (node && e) {
            this.canvasState.activeNodeResize = {
                isResizing: true,
                nodeId: nodeId,
                handle: handle,
                startX: e.clientX,
                startY: e.clientY,
                initialSize: { ...node.size },
                initialPosition: { ...node.position }
            };
            const el = document.getElementById(`node-${nodeId}`);
            if (el) el.classList.add('resizing');
        }
    },

    // 选择节点
    selectNode(nodeId) {
        // 清除多选状态（单选操作会取消多选）
        if (this.appState.multiSelect.isActive) {
            this._clearMultiSelect();
        }

        // 清除之前的选中状态
        if (this.appState.selectedNodeId) {
            const prev = document.querySelector(`.node[data-node-id="${this.appState.selectedNodeId}"]`);
            if (prev) prev.classList.remove('selected');
        }

        this.appState.selectedNodeId = nodeId;

        // 更新DOM选中状态
        if (nodeId) {
            const nodeEl = document.getElementById(`node-${nodeId}`);
            if (nodeEl) {
                nodeEl.classList.add('selected');
            }
        }

        // 如果正在连接模式，点击节点则创建连接
        if (this.appState.connectingFromId && nodeId) {
            this.createConnection(this.appState.connectingFromId, this.appState.connectingFromType, nodeId, 'node');
            this.cancelConnection();
            return;
        }
    },

});
