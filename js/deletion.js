import {paintNodeStyle} from './node-style.js';
import {photoGroup} from './appearance.js';
import { app } from './state.js';

Object.assign(app, {
    // ===== 删除功能 =====

    // 删除当前选中的照片
    deleteCurrentPhoto() {
        if (this.appState.selectedPhotoId) {
            this.deletePhotoById(this.appState.selectedPhotoId);
        }
    },

    // 通过ID删除照片
    deletePhotoById(photoId) {
        const wall = this.getCurrentWall();
        const index = wall.photos.findIndex(p => p.id === photoId);

        if (index !== -1) {
            // 删除与该照片相关的连线
            wall.connections = wall.connections.filter(
                c => !(c.fromType === 'photo' && c.fromId === photoId) &&
                     !(c.toType === 'photo' && c.toId === photoId)
            );

            wall.photos.splice(index, 1);
            this.appState.selectedPhotoId = null;
            this.appState.editingPhotoId = null;
            this.closeEditor();

            this._pushHistory('删除照片');
            this.renderPhotos();
            this.renderConnections();
            this.updateUI();
            this._saveAll(true);
            this.showNotification('照片已删除', 'success');
        }
    },

    // 通过ID删除节点
    deleteNodeById(nodeId) {
        const wall = this.getCurrentWall();
        const index = wall.nodes.findIndex(n => n.id === nodeId);

        if (index !== -1) {
            // 删除相关连线
            wall.connections = wall.connections.filter(
                c => !(c.fromType === 'node' && c.fromId === nodeId) &&
                     !(c.toType === 'node' && c.toId === nodeId)
            );

            // 删除节点
            wall.nodes.splice(index, 1);
            this.appState.selectedNodeId = null;
            this.appState.editingNodeId = null;
            this.closeNodeEditor();

            this._pushHistory('删除节点');
            this.renderNodes();
            this.renderConnections();
            this._saveAll(true);
            this.showNotification('节点已删除', 'success');
        }
    },

    // 更新与照片相关的连线
    updateConnectionsForPhoto(photoId) {
        // 如果照片与节点关联,更新连线（完整重渲染）
        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === photoId);

        if (photo && photo.relatedNodeId) {
            this.renderConnections();
        }

        // 同时更新所有照片连线的实时位置
        this._updatePhotoConnectionsFast(photoId);
    },

    // 轻量版更新照片相关的连线（只改坐标，高频调用）

    // 将照片排列在节点周围
    arrangePhotosAroundNode(nodeId) {
        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);

        if (!node || !node.photoIds || node.photoIds.length === 0) return;

        const nodeX = node.position.x;
        const nodeY = node.position.y;
        const radius = 120; // 排列半径
        const photoIds = node.photoIds;
        const bounds = wall.canvasBounds || { width: 3000, height: 2000 };

        photoIds.forEach((photoId, index) => {
            const photo = wall.photos.find(p => p.id === photoId);
            if (!photo) return;

            // 计算圆形排列的位置
            const angle = (index / photoIds.length) * 2 * Math.PI;
            photo.position.x = nodeX + Math.cos(angle) * radius - photo.size.width / 2;
            photo.position.y = nodeY + Math.sin(angle) * radius - photo.size.height / 2;
            this._clampElementPosition(photo, bounds);
        });
        this._pushHistory('排列照片');
        this._saveAll(true);
    },

    onGlobalKeyDown(e) {
        if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
        // C 键快速创建/取消连线（编辑模式下，输入框内不响应）
        if (e.key === 'c' || e.key === 'C') {
            const tag = document.activeElement?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            if (document.activeElement?.isContentEditable) return;
            if (!this.appState.isEditMode) return;

            if (this.appState.connectingFromId) {
                this.cancelConnection();
            } else {
                this.startNodeConnection();
            }
            return;
        }

    },

    onSearchInput() {
        clearTimeout(this._searchTimeout);
        this._searchTimeout = setTimeout(() => {
            this.appState.searchQuery = this.elements.searchInput.value;
            this.renderPhotos();
        }, 120);
    },


    onEditorInput() {
        if (!this.appState.editingPhotoId) return;

        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === this.appState.editingPhotoId);
        if (!photo) return;

        // 更新照片数据（实时预览不写入 notes，避免频繁修改数组结构）
        // 备注在 savePhotoChanges 时统一写入 notes 数组
        if (this.elements.editPosX) photo.position.x = parseInt(this.elements.editPosX.value) || 0;
        if (this.elements.editPosY) photo.position.y = parseInt(this.elements.editPosY.value) || 0;
        if (this.elements.editWidth) photo.size.width = parseInt(this.elements.editWidth.value) || 100;
        if (this.elements.editHeight) photo.size.height = parseInt(this.elements.editHeight.value) || 100;
        if (this.elements.editRotation) photo.rotation = parseInt(this.elements.editRotation.value) || 0;

        // 保持宽高比：以 width 为准推导 height
        if (photo.aspectRatio) {
            photo.size.height = photo.size.width / photo.aspectRatio;
        }

        // 边界钳制
        const bounds = this.getCanvasBounds();
        this._clampElementPosition(photo, bounds);

        // 更新照片元素
        this.updatePhotoElement(photo);

        // 实时更新连线
        this._updatePhotoConnectionsFast(photo.id);

        // 实时更新显示值
        if (this.elements.rotationValue) {
            this.elements.rotationValue.textContent = `${Math.round(photo.rotation || 0)}°`;
        }
    },

    // 重置照片旋转
    resetPhotoRotation() {
        if (!this.appState.editingPhotoId) return;
        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === this.appState.editingPhotoId);
        if (!photo) return;
        photo.rotation = 0;
        if (this.elements.editRotation) this.elements.editRotation.value = 0;
        if (this.elements.rotationValue) this.elements.rotationValue.textContent = '0°';
        this.updatePhotoElement(photo);
        this._updatePhotoConnectionsFast(photo.id);
        this._pushHistory('重置旋转');
        this._saveAll(true);
    },

    // 更新单个照片DOM元素
    updatePhotoElement(photo) {
        const photoEl = document.getElementById(`photo-${photo.id}`);
        if (!photoEl) return;

        // 更新位置、大小 - left/top 在 photo-item，scale 在 wrapper，rotate 在 photo-item
        const { width: displayW, height: displayH } = this.getPhotoDisplaySize(photo);
        photoEl.style.left = `${photo.position.x}px`;
        photoEl.style.top = `${photo.position.y}px`;
        photoEl.style.width = `${displayW}px`;
        photoEl.style.height = `${displayH}px`;
        photoEl.style.transform = `rotate(${photo.rotation || 0}deg)`;
        const wrapper = photoEl.querySelector('.photo-wrapper');
        if (wrapper) wrapper.style.transform = `scale(${photo.scale})`;

        // 更新背面字体大小（卡片模式下）
        const cardBack = photoEl.querySelector('.photo-card-back');
        if (cardBack) {
            const fontVars = this.calcBackFontVars(photo.size.width, photo.size.height);
            cardBack.style.setProperty('--back-title-size', fontVars.titleSize);
            cardBack.style.setProperty('--back-content-size', fontVars.contentSize);
            cardBack.style.setProperty('--back-meta-size', fontVars.metaSize);
            cardBack.style.setProperty('--card-padding', fontVars.padding);
            cardBack.style.setProperty('--back-title-margin', fontVars.titleMargin);
            cardBack.style.setProperty('--back-meta-margin', fontVars.metaMargin);
            cardBack.style.setProperty('--back-meta-padding', fontVars.metaPadding);
        }

        // 更新背面留言内容
        const noteContent = photoEl.querySelector('.note-content');
        if (noteContent) {
            noteContent.textContent = photo.message || '暂无留言';
        }

        // 如果有内联编辑器,更新其中的值
        const inlineEditor = photoEl.querySelector('.inline-editor');
        if (inlineEditor) {
            const posX = inlineEditor.querySelector('.inline-pos-x');
            const posY = inlineEditor.querySelector('.inline-pos-y');
            const width = inlineEditor.querySelector('.inline-width');
            const height = inlineEditor.querySelector('.inline-height');
            const scale = inlineEditor.querySelector('.inline-scale');
            const scaleVal = inlineEditor.querySelector('.inline-scale-val');

            if (posX) posX.value = Math.round(photo.position.x);
            if (posY) posY.value = Math.round(photo.position.y);
            if (width) width.value = Math.round(photo.size.width);
            if (height) height.value = Math.round(photo.size.height);
            if (scale) scale.value = photo.scale;
            if (scaleVal) scaleVal.textContent = `${photo.scale.toFixed(1)}x`;
        }
    },

    // 绑定内联编辑器事件
    bindInlineEditorEvents(inlineEditor, photoId) {
        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === photoId);
        if (!photo) return;

        // 阻止编辑器内的mousedown冒泡到photo-item，避免触发拖拽
        inlineEditor.addEventListener('mousedown', (e) => e.stopPropagation());
        inlineEditor.addEventListener('click', (e) => e.stopPropagation());

        const posX = inlineEditor.querySelector('.inline-pos-x');
        const posY = inlineEditor.querySelector('.inline-pos-y');
        const width = inlineEditor.querySelector('.inline-width');
        const height = inlineEditor.querySelector('.inline-height');

        // 位置X变化
        if (posX) {
            posX.addEventListener('input', (e) => {
                photo.position.x = parseInt(e.target.value) || 0;
                const bounds = this.getCanvasBounds();
                this._clampElementPosition(photo, bounds);
                const photoEl = document.getElementById(`photo-${photoId}`);
                if (photoEl) {
                    photoEl.style.left = `${photo.position.x}px`;
                    photoEl.style.top = `${photo.position.y}px`;
                }
            });
        }

        // 位置Y变化
        if (posY) {
            posY.addEventListener('input', (e) => {
                photo.position.y = parseInt(e.target.value) || 0;
                const bounds = this.getCanvasBounds();
                this._clampElementPosition(photo, bounds);
                const photoEl = document.getElementById(`photo-${photoId}`);
                if (photoEl) {
                    photoEl.style.left = `${photo.position.x}px`;
                    photoEl.style.top = `${photo.position.y}px`;
                }
            });
        }

        // 宽度变化
        if (width) {
            width.addEventListener('input', (e) => {
                photo.size.width = Math.max(50, parseInt(e.target.value) || 100);
                const photoEl = document.getElementById(`photo-${photoId}`);
                if (photoEl) photoEl.style.width = `${photo.size.width}px`;
            });
        }

        // 高度变化
        if (height) {
            height.addEventListener('input', (e) => {
                photo.size.height = Math.max(50, parseInt(e.target.value) || 100);
                const photoEl = document.getElementById(`photo-${photoId}`);
                if (photoEl) photoEl.style.height = `${photo.size.height}px`;
            });
        }
    },

    // 节点内联编辑器事件绑定
    bindNodeInlineEditorEvents(inlineEditor, nodeId) {
        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);
        if (!node) return;

        // 阻止编辑器内的mousedown冒泡到photo-item，避免触发拖拽
        inlineEditor.addEventListener('mousedown', (e) => e.stopPropagation());
        inlineEditor.addEventListener('click', (e) => e.stopPropagation());

        const titleInput = inlineEditor.querySelector('.inline-node-title');
        const posX = inlineEditor.querySelector('.inline-node-x');
        const posY = inlineEditor.querySelector('.inline-node-y');
        const widthInput = inlineEditor.querySelector('.inline-node-w');
        const heightInput = inlineEditor.querySelector('.inline-node-h');
        const colorInput = inlineEditor.querySelector('.inline-node-color');
        const deleteBtn = inlineEditor.querySelector('.inline-node-delete');

        if (titleInput) {
            titleInput.addEventListener('input', (e) => {
                node.title = e.target.value;
                const nodeEl = document.getElementById(`node-${nodeId}`);
                if (nodeEl) {
                    const content = nodeEl.querySelector('.node-content');
                    if (content) content.textContent = node.title;
                }
            });
        }

        if (posX) {
            posX.addEventListener('input', (e) => {
                node.position.x = parseInt(e.target.value) || 0;
                const bounds = this.getCanvasBounds();
                this._clampElementPosition(node, bounds);
                const nodeEl = document.getElementById(`node-${nodeId}`);
                if (nodeEl) {
                    nodeEl.style.left = `${node.position.x}px`;
                    nodeEl.style.top = `${node.position.y}px`;
                }
                this.renderConnections();
            });
        }

        if (posY) {
            posY.addEventListener('input', (e) => {
                node.position.y = parseInt(e.target.value) || 0;
                const bounds = this.getCanvasBounds();
                this._clampElementPosition(node, bounds);
                const nodeEl = document.getElementById(`node-${nodeId}`);
                if (nodeEl) {
                    nodeEl.style.left = `${node.position.x}px`;
                    nodeEl.style.top = `${node.position.y}px`;
                }
                this.renderConnections();
            });
        }

        if (widthInput) {
            widthInput.addEventListener('input', (e) => {
                node.size.width = Math.max(30, parseInt(e.target.value) || 80);
                const nodeEl = document.getElementById(`node-${nodeId}`);
                if (nodeEl) nodeEl.style.width = `${node.size.width}px`;
                this.renderConnections();
            });
        }

        if (heightInput) {
            heightInput.addEventListener('input', (e) => {
                node.size.height = Math.max(30, parseInt(e.target.value) || 80);
                const nodeEl = document.getElementById(`node-${nodeId}`);
                if (nodeEl) nodeEl.style.height = `${node.size.height}px`;
                this.renderConnections();
            });
        }

        if (colorInput) {
            colorInput.addEventListener('input', (e) => {
                node.color = e.target.value;
                const nodeEl = document.getElementById(`node-${nodeId}`);
                if (nodeEl) nodeEl.style.backgroundColor = node.color;
            });
        }

        // 形状按钮
        inlineEditor.querySelectorAll('.shape-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const shape = btn.dataset.shape;
                node.shape = shape;
                const nodeEl = document.getElementById(`node-${nodeId}`);
                if (nodeEl) {
                    paintNodeStyle(nodeEl,node);
                    inlineEditor.querySelectorAll('.shape-btn').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                }
            });
        });

        if (deleteBtn) {
            deleteBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.deleteNodeById(nodeId);
            });
        }
    },

    // 更新内联编辑器的值(用于拖拽时同步)
    updateInlineEditorValues(photoId) {
        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === photoId);
        if (!photo) return;

        const photoEl = document.getElementById(`photo-${photoId}`);
        if (!photoEl) return;

        const inlineEditor = photoEl.querySelector('.inline-editor');
        if (!inlineEditor) return;

        const posX = inlineEditor.querySelector('.inline-pos-x');
        const posY = inlineEditor.querySelector('.inline-pos-y');

        if (posX) posX.value = Math.round(photo.position.x);
        if (posY) posY.value = Math.round(photo.position.y);
    },

    onPhotosContainerClick(e) {
        // 装饰编辑模式或背景编辑模式下不处理照片点击
        if (this.appState.decorationEditMode || this.elements.bgDecorationEditorPanel?.style.display === 'block') return;

        // 获取照片ID
        let target = e.target;
        while (target && !target.classList.contains('photo-item')) {
            target = target.parentElement;
        }

        // 如果刚结束了照片拖拽/缩放，跳过此次点击
        if (this._justProcessedPhotoInteraction) return;

        // 如果刚创建了连接，跳过此次点击（避免又选中刚连接的照片）
        if (this._justConnectedPhotoId) {
            const skipId = this._justConnectedPhotoId;
            this._justConnectedPhotoId = null;
            if (target && target.dataset.id === skipId) return;
        }

        if (!target) return;
        const photoId = target.dataset.id;

        // 查看模式下点击照片:全屏放大查看（编辑器打开时不允许）
        if (!this.appState.isEditMode && !this.appState.editingPhotoId) {
            this.openFullscreenViewer(photoId);
            return;
        }

        // 编辑模式:选中照片并将其提升到最顶层
        this.selectPhoto(photoId);

        // 将被点击的照片提升到最顶层,避免被其他照片遮挡
        if (target) {
            const photosContainer = document.getElementById('photos-container');
            if (photosContainer) {
                // 移除所有照片的top-z类
                photosContainer.querySelectorAll('.photo-item').forEach(p => {
                    p.classList.remove('top-z');
                    p.style.zIndex = '1';
                });
                // 将当前照片提升
                target.classList.add('top-z');
                target.style.zIndex = '100';
            }
        }
    },

    onPhotosContainerMouseDown(e) {
        // 装饰编辑模式或背景编辑模式下禁止操作照片
        if (this.appState.decorationEditMode || this.elements.bgDecorationEditorPanel?.style.display === 'block') {
            // 仅在照片装饰编辑模式下优先处理照片装饰交互
            if (this.appState.decorationEditMode && this.appState.decorationEditTarget === 'photo') {
                // 检查是否点击了装饰缩放手柄（仅当前选中的装饰响应）
                const decoHandle = e.target.closest('.deco-handle, .deco-hotzone');
                if (decoHandle) {
                    const decoWrap = decoHandle.closest('.photo-decoration');
                    if (decoWrap) {
                        const decoId = decoWrap.dataset.decoId;
                        if (this.appState.editingDecoId === decoId) {
                            e.preventDefault();
                            e.stopPropagation();
                            this.startDecoResize(decoHandle.dataset.handle || decoHandle.dataset.hotzone, decoId, e);
                        }
                    }
                    return;
                }
                // 检查是否点击了装饰本身（当前选中的可拖拽；未选中的先选中）
                const decoEl = e.target.closest('.photo-decoration');
                if (decoEl) {
                    const decoId = decoEl.dataset.decoId;
                    if (this.appState.editingDecoId === decoId) {
                        e.preventDefault();
                        e.stopPropagation();
                        this.startDecoDrag(decoId, e.clientX, e.clientY);
                    } else {
                        // 若已选中的装饰也在鼠标下，优先拖拽已选中的（避免子装饰遮挡导致误切）
                        const targetDeco = this._findDecoUnderMouse(e, '.photo-decoration');
                        if (targetDeco && targetDeco.dataset.decoId === this.appState.editingDecoId) {
                            e.preventDefault();
                            e.stopPropagation();
                            this.startDecoDrag(this.appState.editingDecoId, e.clientX, e.clientY);
                        } else {
                            e.preventDefault();
                            e.stopPropagation();
                            this.selectDeco(decoId);
                            this.startDecoDrag(decoId, e.clientX, e.clientY);
                        }
                    }
                    return;
                }
                // 后备：未选中装饰 pointer-events:none 时，用 getBoundingClientRect 查找
                const foundDeco = this._findDecoUnderMouse(e, '.photo-decoration');
                if (foundDeco) {
                    e.preventDefault();
                    e.stopPropagation();
                    this.selectDeco(foundDeco.dataset.decoId);
                    this.startDecoDrag(foundDeco.dataset.decoId, e.clientX, e.clientY);
                    return;
                }
            }
            // 装饰编辑模式或背景编辑模式下禁止操作照片
            return;
        }

        // 连接模式下点击照片 → 创建连接
        if (this.appState.connectingFromId) {
            let target = e.target;
            while (target && !target.classList.contains('photo-item')) {
                target = target.parentElement;
            }
            if (target) {
                const photoId = target.dataset.id;
                this.createConnection(this.appState.connectingFromId, this.appState.connectingFromType, photoId, 'photo');
                // 标记刚连接的照片，避免下一次 click 事件又选中它
                this._justConnectedPhotoId = photoId;
                this.cancelConnection();
            }
            return;
        }

        // 检查是否点击了右侧边栏编辑器（不处理拖拽，让 sidebar 自己的事件处理）
        if (e.target.closest('#sidebar-right')) return;

        // 检查是否点击了缩放控制点（编辑模式或编辑器打开时允许）
        const handleTarget = e.target.closest('.resize-handle, .resize-hotzone');
        if (handleTarget && (this.appState.isEditMode || this.appState.editingPhotoId)) {
            e.preventDefault();
            const photoItem = handleTarget.closest('.photo-item');
            if (photoItem) {
                const photoId = photoItem.dataset.id;
                const handle = handleTarget.dataset.handle || handleTarget.dataset.hotzone;
                this.startPhotoResize(handle, photoId, e);
            }
            return;
        }

        // 检查是否点击了照片
        let target = e.target;
        while (target && !target.classList.contains('photo-item')) {
            target = target.parentElement;
        }

        if (!target) return;

        e.preventDefault();

        const photoId = target.dataset.id;

        if (!e.altKey && !this.appState.multiSelect.photoIds.has(photoId)) {
            photoGroup(this.getCurrentWall().photos.find(p => p.id === photoId));
        }
        // 多选状态下，点击多选中的元素 → 整体拖拽；点击非多选元素 → 清除多选并单选
        if (this.appState.multiSelect.isActive) {
            if (this.appState.multiSelect.photoIds.has(photoId) || this.appState.multiSelect.nodeIds.size > 0) {
                // 开始多元素拖拽
                this.startPhotoDrag(photoId, e.clientX, e.clientY);
                return;
            } else {
                this._clearMultiSelect();
            }
        }

        // 开始拖拽（编辑模式或编辑器打开时允许）
        if (this.appState.isEditMode || this.appState.editingPhotoId) {
            this.selectPhoto(photoId);
            this.startPhotoDrag(photoId, e.clientX, e.clientY);
        }
    },


    onNodesContainerMouseDown(e) {
        // 节点装饰编辑模式或背景编辑模式下禁止操作节点
        if (this.appState.decorationEditMode || this.elements.bgDecorationEditorPanel?.style.display === 'block') {
            // 仅在节点装饰编辑模式下优先处理节点装饰交互
            if (this.appState.decorationEditMode && this.appState.decorationEditTarget === 'node') {
                // 检查是否点击了装饰缩放手柄（仅当前选中的装饰响应）
                const decoHandle = e.target.closest('.deco-handle, .deco-hotzone');
                if (decoHandle) {
                    const decoWrap = decoHandle.closest('.node-decoration');
                    if (decoWrap) {
                        const decoId = decoWrap.dataset.decoId;
                        if (this.appState.editingDecoId === decoId) {
                            e.preventDefault();
                            e.stopPropagation();
                            this.startDecoResize(decoHandle.dataset.handle || decoHandle.dataset.hotzone, decoId, e);
                        }
                    }
                    return;
                }
                // 检查是否点击了装饰本身（当前选中的可拖拽；未选中的先选中）
                const decoEl = e.target.closest('.node-decoration');
                if (decoEl) {
                    const decoId = decoEl.dataset.decoId;
                    if (this.appState.editingDecoId === decoId) {
                        e.preventDefault();
                        e.stopPropagation();
                        this.startDecoDrag(decoId, e.clientX, e.clientY);
                    } else {
                        // 若已选中的装饰也在鼠标下，优先拖拽已选中的（避免子装饰遮挡导致误切）
                        const targetDeco = this._findDecoUnderMouse(e, '.node-decoration');
                        if (targetDeco && targetDeco.dataset.decoId === this.appState.editingDecoId) {
                            e.preventDefault();
                            e.stopPropagation();
                            this.startDecoDrag(this.appState.editingDecoId, e.clientX, e.clientY);
                        } else {
                            e.preventDefault();
                            e.stopPropagation();
                            this.selectDeco(decoId);
                            this.startDecoDrag(decoId, e.clientX, e.clientY);
                        }
                    }
                    return;
                }
                // 后备：未选中装饰 pointer-events:none 时，用 getBoundingClientRect 查找
                const foundDeco = this._findDecoUnderMouse(e, '.node-decoration');
                if (foundDeco) {
                    e.preventDefault();
                    e.stopPropagation();
                    this.selectDeco(foundDeco.dataset.decoId);
                    this.startDecoDrag(foundDeco.dataset.decoId, e.clientX, e.clientY);
                    return;
                }
            }
            // 点击节点本体不处理（装饰编辑模式或背景编辑模式禁止操作节点）
            return;
        }

        // 首先检查是否点击了缩放控制点（编辑模式或编辑器打开时允许）
        const handleTarget = e.target.closest('.resize-handle');
        if (handleTarget && (this.appState.isEditMode || this.appState.editingNodeId)) {
            e.preventDefault();
            const nodeItem = handleTarget.closest('.node');
            if (nodeItem) {
                const nodeId = nodeItem.dataset.nodeId;
                const handle = handleTarget.dataset.handle || handleTarget.dataset.hotzone;
                this.startNodeResize(handle, nodeId, e);
            }
            return;
        }

        let target = e.target;
        while (target && !target.classList.contains('node')) {
            target = target.parentElement;
        }

        if (!target) return;

        // 连接模式下不处理拖拽,点击由 onNodesContainerClick 处理
        if (this.appState.connectingFromId) {
            e.preventDefault();
            return;
        }

        // 只在编辑模式下允许拖拽节点（编辑模式或编辑器打开时允许）
        if (!this.appState.isEditMode && !this.appState.editingNodeId) return;

        e.preventDefault();

        const nodeId = target.dataset.nodeId;

        // 多选状态下，点击多选中的元素 → 整体拖拽；点击非多选元素 → 清除多选并单选
        if (this.appState.multiSelect.isActive) {
            if (this.appState.multiSelect.nodeIds.has(nodeId) || this.appState.multiSelect.photoIds.size > 0) {
                this.startNodeDrag(nodeId, e.clientX, e.clientY);
                return;
            } else {
                this._clearMultiSelect();
            }
        }

        this.selectNode(nodeId);

        // 开始节点拖拽
        this.startNodeDrag(nodeId, e.clientX, e.clientY);
    },

    onNodesContainerClick(e) {
        // 装饰编辑模式或背景编辑模式下不处理节点点击
        if (this.appState.decorationEditMode || this.elements.bgDecorationEditorPanel?.style.display === 'block') return;

        let target = e.target;
        while (target && !target.classList.contains('node')) {
            target = target.parentElement;
        }

        if (!target) return;

        const nodeId = target.dataset.nodeId;
        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);

        // 连接模式下点击节点 → 创建连接
        if (this.appState.connectingFromId) {
            if (this.appState.connectingFromId !== nodeId) {
                this.createConnection(this.appState.connectingFromId, this.appState.connectingFromType, nodeId, 'node');
            }
            this.cancelConnection();
        } else if (this.appState.isEditMode || this.appState.editingNodeId) {
            // 编辑模式下选中节点并打开编辑器（编辑器打开时也视为编辑状态）
            this.selectNode(nodeId);
            this.openNodeEditor(nodeId);
        } else if (!this.appState.isEditMode && !this.appState.editingNodeId && node) {
            // 查看模式下点击节点 → 跳转到子墙
            if (node.subWallId) {
                // 记录来源节点ID，返回时需要聚焦到这个节点
                this.appState.lastEnteredFromNodeId = nodeId;
                this.switchWall(node.subWallId);
            } else {
                this.showNotification('该节点尚未关联照片墙，请在编辑模式下双击节点进行关联', 'warning');
            }
        }
    },


});
