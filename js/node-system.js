import {paintNodeStyle} from './node-style.js';
import {paintPicture} from './node-picture.js';
import {addRotationHandle} from './rotation.js';
import { app } from './state.js';
import { hexToRgba } from './utils.js';

Object.assign(app, {
    // ===== 节点和连线系统 =====

    // 渲染节点（增量更新：只增删改变化的 DOM）
    renderNodes() {
        const container = this.elements.nodesContainer;
        if (!container) return;

        const wall = this.getCurrentWall();
        if (!wall) return;

        // HIGH 3.6: 数据变更时使快照失效
        this._invalidatePageSnapshot?.(wall, wall.currentPageId);

        const nodeIds = new Set(wall.nodes.map(n => n.id));

        // 删除已不存在的节点 DOM
        Array.from(container.children).forEach(el => {
            if (!nodeIds.has(el.dataset.nodeId)) el.remove();
        });

        // 添加或更新
        wall.nodes.forEach(node => {
            let el = document.getElementById(`node-${node.id}`);
            if (!el) {
                el = this.createNodeElement(node);
                container.appendChild(el);
            } else {
                paintPicture(el,node);
                el.style.left = `${node.position.x}px`;
                el.style.top = `${node.position.y}px`;
                if (node.size) {
                    el.style.width = `${node.size.width}px`;
                    el.style.height = `${node.size.height}px`;
                }
                const rot = node.rotation || 0;
                el.style.setProperty('--node-rotation', `${rot}deg`);
                el.style.setProperty('--node-opacity', node.bgOpacity ?? 1);
                if (node.color) {
                    el.style.backgroundColor = hexToRgba(node.color, node.bgOpacity ?? 1);
                }
                const content = el.querySelector('.node-content');
                if (content) {
                    content.textContent = node.title;
                    if (node.fontSize) content.style.fontSize = `${node.fontSize}px`;
                    if (node.textColor) content.style.color = node.textColor;
                }
                paintNodeStyle(el,node);
                const isNodeSelected = node.id === this.appState.selectedNodeId || this.appState.multiSelect.nodeIds.has(node.id);
                el.classList.toggle('selected', isNodeSelected);
                el.classList.toggle('editing', this.appState.editingNodeId === node.id);

                // 同步装饰
                const nodeDecoEdit = this.appState.decorationEditMode
                    && this.appState.decorationEditTarget === 'node'
                    && this.appState.editingNodeIdForDeco === node.id;
                const nodeDecorations = node.decorations || [];
                if (!nodeDecoEdit) {
                    el.querySelectorAll('.node-decoration').forEach(d => d.remove());
                } else {
                    const existingDecos = el.querySelectorAll('.node-decoration');
                    if (existingDecos.length !== nodeDecorations.length) {
                        el.querySelectorAll('.node-decoration').forEach(d => d.remove());
                    } else {
                        const absMap = this._computePhotoDecoAbsTransforms(nodeDecorations);
                        const decoDataMap = new Map(nodeDecorations.map(d => [d.id, d]));
                        existingDecos.forEach(d => {
                            const decoId = d.dataset.decoId;
                            const deco = decoDataMap.get(decoId);
                            d.classList.add('deco-editable');
                            d.classList.toggle('selected', decoId === this.appState.editingDecoId);
                            if (deco) {
                                const abs = absMap.get(decoId);
                                if (abs) {
                                    d.style.left = `${abs.x}px`;
                                    d.style.top = `${abs.y}px`;
                                    d.style.transform = `rotate(${abs.rotation}deg) scaleX(${deco.flipX ? -1 : 1}) scaleY(${deco.flipY ? -1 : 1})`;
                                }
                                d.style.width = `${deco.size?.width || node.size.width}px`;
                                d.style.height = `${deco.size?.height || node.size.height}px`;
                                d.style.zIndex = `${deco.zIndex}`;
                                const contentEl = d.querySelector('img') || d.querySelector('.deco-group-label');
                                if (contentEl) contentEl.style.opacity = `${deco.opacity ?? 1}`;
                            }
                            if (!d.querySelector('.deco-hotzone')) {
                                ['tl', 'tr', 'bl', 'br'].forEach(h => {
                                    const hotzone = document.createElement('div');
                                    hotzone.className = 'deco-hotzone';
                                    hotzone.dataset.hotzone = h;
                                    const handle = document.createElement('div');
                                    handle.className = `deco-handle deco-handle-${h}`;
                                    handle.dataset.handle = h;
                                    hotzone.appendChild(handle);
                                    d.appendChild(hotzone);
                                });
                                const rotHandle = document.createElement('div');
                                rotHandle.className = 'deco-rotate-handle';
                                d.appendChild(rotHandle);
                            }
                        });
                        return;
                    }
                }
                const absMap = this._computePhotoDecoAbsTransforms(nodeDecorations);
                const sortedNodeDecos = [...nodeDecorations].sort((a, b) => a.zIndex - b.zIndex);
                const nodeContent = el.querySelector('.node-content');
                if (nodeContent) {
                    nodeContent.style.position = 'relative';
                    nodeContent.style.zIndex = '0';
                }
                sortedNodeDecos.forEach(deco => {
                    const abs = absMap.get(deco.id);
                    if (!abs) return;
                    const decoWrap = document.createElement('div');
                    decoWrap.className = 'node-decoration';
                    if (deco.type === 'group') decoWrap.classList.add('deco-group');
                    if (nodeDecoEdit) decoWrap.classList.add('deco-editable');
                    if (nodeDecoEdit && this.appState.editingDecoId === deco.id) decoWrap.classList.add('selected');
                    decoWrap.dataset.decoId = deco.id;
                    decoWrap.style.left = `${abs.x}px`;
                    decoWrap.style.top = `${abs.y}px`;
                    decoWrap.style.width = `${deco.size?.width || node.size.width}px`;
                    decoWrap.style.height = `${deco.size?.height || node.size.height}px`;
                    decoWrap.style.zIndex = `${deco.zIndex}`;
                    decoWrap.style.transform = `rotate(${abs.rotation}deg) scaleX(${deco.flipX ? -1 : 1}) scaleY(${deco.flipY ? -1 : 1})`;
                    if (deco.type === 'group') {
                        const label = document.createElement('div');
                        label.className = 'deco-group-label';
                        label.textContent = deco.name || '分组';
                        label.style.opacity = `${deco.opacity ?? 1}`;
                        decoWrap.appendChild(label);
                    } else {
                        const decoImg = document.createElement('img');
                        decoImg.src = deco.mediumUrl || deco.src;
                        decoImg.alt = '';
                        decoImg.draggable = false;
                        decoImg.style.opacity = `${deco.opacity ?? 1}`;
                        decoWrap.appendChild(decoImg);
                    }
                    if (nodeDecoEdit) {
                        ['tl', 'tr', 'bl', 'br'].forEach(h => {
                            const hotzone = document.createElement('div');
                            hotzone.className = 'deco-hotzone';
                            hotzone.dataset.hotzone = h;
                            const handle = document.createElement('div');
                            handle.className = `deco-handle deco-handle-${h}`;
                            handle.dataset.handle = h;
                            hotzone.appendChild(handle);
                            decoWrap.appendChild(hotzone);
                        });
                        const rotHandle = document.createElement('div');
                        rotHandle.className = 'deco-rotate-handle';
                        decoWrap.appendChild(rotHandle);
                    }
                    if (deco.zIndex < 0 && nodeContent) {
                        el.insertBefore(decoWrap, nodeContent);
                    } else {
                        el.appendChild(decoWrap);
                    }
                });

                // 控制点增删（背景编辑模式下不显示节点手柄）
                const hasHandles = el.querySelector('.resize-handle') !== null;
                const needsHandles = (this.appState.isEditMode && this.elements.bgDecorationEditorPanel?.style.display !== 'block') || this.appState.editingNodeId === node.id;
                if (needsHandles && !hasHandles) {
                    ['tl', 'tr', 'bl', 'br'].forEach(h => {
                        const handle = document.createElement('div');
                        handle.className = `resize-handle resize-handle-${h}`;
                        handle.dataset.handle = h;
                        el.appendChild(handle);
                    });
                } else if (!needsHandles && hasHandles) {
                    el.querySelectorAll('.resize-handle').forEach(h => h.remove());
                }
            }
        });
        this.updateUI?.();
    },

    // 添加新节点
    async addNode() {
        if (!this.appState.isEditMode) {
            await this.switchToEditMode();
            if (!this.appState.isEditMode) return; // 锁申请失败
        }

        const wall = this.getCurrentWall();

        // 计算视口中心在画布坐标系中的位置
        const wrapperRect = this.elements.canvasWrapper.getBoundingClientRect();
        const centerX = (wrapperRect.width / 2 - this.canvasState.offset.x) / this.canvasState.scale;
        const centerY = (wrapperRect.height / 2 - this.canvasState.offset.y) / this.canvasState.scale;

        const bounds = wall.canvasBounds || { width: 3000, height: 2000 };
        let nodeX = centerX - 75;
        let nodeY = centerY - 40;
        // 钳制到画布内
        nodeX = Math.max(0, Math.min(bounds.width - 150, nodeX));
        nodeY = Math.max(0, Math.min(bounds.height - 80, nodeY));

        const newNode = {
            id: `node-${Date.now()}`,
            type: 'default',
            title: `节点 ${wall.nodes.length + 1}`,
            position: {
                x: nodeX,
                y: nodeY
            },
            size: {
                width: 150,
                height: 80
            },
            fontSize: 16,
            color: '#6366f1',
            textColor: '#ffffff',
            rotation: (Math.random() - 0.5) * 4,
            shape: 'roundedRect',
            subWallId: null,  // 关联的子墙ID，null表示没有子墙
            createdAt: new Date().toISOString()
        };

        wall.nodes.push(newNode);
        this._pushHistory('添加节点');
        this.renderNodes();
        this.renderConnections();
        this._saveAll(true);

        // 切换到编辑模式并打开节点编辑器
        this.switchToEditMode();
        this.selectNode(newNode.id);
        this.openNodeEditor(newNode.id);

        // 显示提示信息
        this.showHintOverlay(`已创建节点: ${newNode.title}`);
    },

    // 创建节点DOM元素
    createNodeElement(node) {
        const element = document.createElement('div');
        element.className = 'node';
        element.id = `node-${node.id}`;
        element.dataset.nodeId = node.id;
        element.dataset.nodeType = node.type;

        // 直接在元素上添加点击监听器
        element.addEventListener('click', (e) => {
            e.stopPropagation();
            this.onNodesContainerClick(e);
        });

        // 应用位置
        element.style.left = `${node.position.x}px`;
        element.style.top = `${node.position.y}px`;

        // 应用大小和旋转
        if (node.size) {
            element.style.width = `${node.size.width}px`;
            element.style.height = `${node.size.height}px`;
        }
        const rot = node.rotation || 0;
        element.style.setProperty('--node-rotation', `${rot}deg`);
        element.style.setProperty('--node-opacity', node.bgOpacity ?? 1);

        // 应用颜色
        if (node.color) {
            element.style.backgroundColor = hexToRgba(node.color, node.bgOpacity ?? 1);
        }

        // 应用形状

        paintPicture(element,node);
        // 节点内容
        const content = document.createElement('div');
        content.className = 'node-content';
        content.textContent = node.title;
        content.style.lineHeight = '1.2';
        content.style.wordBreak = 'break-word';
        content.style.whiteSpace = 'normal';
        content.style.display = '-webkit-box';
        content.style.WebkitBoxOrient = 'vertical';

        // 如果用户设置了fontSize则使用，否则自动计算
        if (node.fontSize) {
            content.style.fontSize = `${node.fontSize}px`;
        } else if (node.size) {
            // 根据节点大小自适应字体大小（更大一些，允许换行）
            const minDim = Math.min(node.size.width, node.size.height);
            const fontSize = Math.max(12, Math.min(24, minDim * 0.5));
            content.style.fontSize = `${fontSize}px`;
        }
        if (node.textColor) {
            content.style.color = node.textColor;
        }

        // 渲染装饰（按 zIndex 排序，节点本体视为 zIndex=0）
        const isNodeDecoEdit = this.appState.decorationEditMode
            && this.appState.decorationEditTarget === 'node'
            && this.appState.editingNodeIdForDeco === node.id;
        const decorations = node.decorations || [];
        const decoAbsMap = this._computePhotoDecoAbsTransforms(decorations);
        const renderItems = decorations.map(d => ({ type: 'deco', ...d }));
        renderItems.push({ type: 'content', el: content, zIndex: 0 });
        renderItems.sort((a, b) => a.zIndex - b.zIndex);
        renderItems.forEach(item => {
            if (item.type === 'content') {
                item.el.style.position = 'relative';
                item.el.style.zIndex = '0';
                element.appendChild(item.el);
            } else {
                const abs = decoAbsMap.get(item.id);
                const decoWrap = document.createElement('div');
                decoWrap.className = 'node-decoration';
                if (isNodeDecoEdit) {
                    decoWrap.classList.add('deco-editable');
                }
                if (isNodeDecoEdit && this.appState.editingDecoId === item.id) {
                    decoWrap.classList.add('selected');
                }
                decoWrap.dataset.decoId = item.id;
                decoWrap.style.left = `${abs?.x ?? (item.offset?.x || 0)}px`;
                decoWrap.style.top = `${abs?.y ?? (item.offset?.y || 0)}px`;
                decoWrap.style.width = `${item.size?.width || node.size.width}px`;
                decoWrap.style.height = `${item.size?.height || node.size.height}px`;
                decoWrap.style.zIndex = `${item.zIndex}`;
                decoWrap.style.transform = `rotate(${abs?.rotation ?? (item.rotation || 0)}deg) scaleX(${item.flipX ? -1 : 1}) scaleY(${item.flipY ? -1 : 1})`;

                const decoImg = document.createElement('img');
                decoImg.src = item.mediumUrl || item.src;
                decoImg.alt = '';
                decoImg.draggable = false;
                decoImg.style.opacity = `${item.opacity ?? 1}`;
                decoWrap.appendChild(decoImg);

                // 节点装饰编辑模式下添加手柄
                if (isNodeDecoEdit) {
                    ['tl', 'tr', 'bl', 'br'].forEach(h => {
                        const hotzone = document.createElement('div');
                        hotzone.className = 'deco-hotzone';
                        hotzone.dataset.hotzone = h;
                        const handle = document.createElement('div');
                        handle.className = `deco-handle deco-handle-${h}`;
                        handle.dataset.handle = h;
                        hotzone.appendChild(handle);
                        decoWrap.appendChild(hotzone);
                    });
                    const rotHandle = document.createElement('div');
                    rotHandle.className = 'deco-rotate-handle';
                    decoWrap.appendChild(rotHandle);
                }

                element.appendChild(decoWrap);
            }
        });

        // 编辑模式下添加缩放控制点（背景编辑模式下不显示）
        // 同时在单个节点编辑模式也显示
        if ((this.appState.isEditMode && this.elements.bgDecorationEditorPanel?.style.display !== 'block') || this.appState.editingNodeId) {
            const handles = ['tl', 'tr', 'bl', 'br'];
            handles.forEach(h => {
                const handle = document.createElement('div');
                handle.className = `resize-handle resize-handle-${h}`;
                handle.dataset.handle = h;
                element.appendChild(handle);
            });
        }

        // 如果是当前正在编辑的节点，添加editing类
        if (this.appState.editingNodeId === node.id) {
            element.classList.add('editing');
        }

        // 添加选中状态
        const isNodeSelected = node.id === this.appState.selectedNodeId || this.appState.multiSelect.nodeIds.has(node.id);
        if (isNodeSelected) {
            element.classList.add('selected');
        }

        // 自动高度计算：如果内容超出节点高度，自动扩展节点
        // 使用与 CSS .node-content padding 一致的常量，避免创建节点时强制重排
        const NODE_CONTENT_PADDING = 4;
        if (node.size) {
            const paddingTop = NODE_CONTENT_PADDING;
            const paddingBottom = NODE_CONTENT_PADDING;

            const contentHeight = content.scrollHeight;
            const availableHeight = node.size.height - paddingTop - paddingBottom;

            let displayHeight = node.size.height;
            if (contentHeight > availableHeight) {
                // 扩展 DOM 高度以容纳内容，但不修改数据
                const newHeight = contentHeight + paddingTop + paddingBottom + 4;
                displayHeight = newHeight;
                element.style.height = `${newHeight}px`;
            }

            // 计算最多能显示几行（基于实际显示高度）
            const fontSize = node.fontSize || parseFloat(content.style.fontSize) || 14;
            const lines = Math.floor((displayHeight - paddingTop - paddingBottom) / (fontSize * 1.2));
            content.style.WebkitLineClamp = `${Math.max(1, lines)}`;
        }

        // 添加拖拽事件
        element.addEventListener('mousedown', (e) => {
            // 连接模式下不拖拽，只在点击时创建连接
            if (this.appState.connectingFromId) return;

            // 节点装饰编辑模式下，让装饰事件冒泡到容器处理
            if (this.appState.decorationEditMode && this.appState.decorationEditTarget === 'node') {
                const handleTarget = e.target.closest('.resize-handle');
                if (handleTarget) {
                    e.stopPropagation();
                    this.startNodeResize(handleTarget.dataset.handle, node.id, e);
                }
                return;
            }

            // 检查是否点击了缩放控制点
            const handleTarget = e.target.closest('.resize-handle');
            if (handleTarget) {
                e.stopPropagation();
                this.startNodeResize(handleTarget.dataset.handle, node.id, e);
                return;
            }

            // 只在编辑模式下允许拖拽（编辑模式或编辑器打开时允许），背景编辑模式下禁止
            if ((this.appState.isEditMode && this.elements.bgDecorationEditorPanel?.style.display !== 'block') || this.appState.editingNodeId) {
                e.stopPropagation();
                this.canvasState.activeNodeDrag = {
                    nodeId: node.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    offsetX: node.position.x,
                    offsetY: node.position.y
                };
                element.classList.add('dragging');
            }
        });

        addRotationHandle(element);
        paintNodeStyle(element,node);
        return element;
    },

});
