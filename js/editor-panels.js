import {usedMaterial} from './materials.js';
import {syncNodeStyle,paintNodeStyle} from './node-style.js';
import {syncPicture,stopPan} from './node-picture.js';
import {toggleLock} from './deco-picker.js';
import { app } from './state.js';
import { hexToRgba } from './utils.js';

Object.assign(app, {
    // 打开编辑面板
    openEditor(photoId) {
        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === photoId);

        if (!photo) {
            console.error('照片不存在:', photoId);
            return;
        }

        // 设置正在编辑的照片ID，同时清除节点编辑状态
        this.appState.editingPhotoId = photoId;
        this.appState.selectedPhotoId = photoId;
        this.appState.editingNodeId = null; // 关闭节点内联编辑器

        // 更新DOM选中状态
        document.querySelectorAll('.photo-item').forEach(el => {
            el.classList.remove('selected', 'editing');
        });
        const photoElement = document.querySelector(`.photo-item[data-id="${photoId}"]`);
        if (photoElement) {
            photoElement.classList.add('selected', 'editing');
        }

        // 关闭其他面板，只显示照片编辑器
        if (this.elements.editorPanel) {
            this.elements.editorPanel.style.display = 'block';
            this.elements.editorPanel.scrollTop = 0;
        }
        if (this.elements.decorationEditorPanel) {
            this.elements.decorationEditorPanel.style.display = 'none';
        }
        if (this.elements.nodeEditorPanel) {
            this.elements.nodeEditorPanel.style.display = 'none';
        }
        if (this.elements.connectionEditorPanel) {
            this.elements.connectionEditorPanel.style.display = 'none';
        }
        if (this.elements.bgDecorationEditorPanel) {
            this.elements.bgDecorationEditorPanel.style.display = 'none';
        }
        if (this.elements.sidebarRight) {
            this.elements.sidebarRight.style.display = 'flex';
            // 确保编辑器面板可见 - 只在不在正确位置时才移动
            this.elements.sidebarRight.scrollTop = 0;
            if (this.elements.editorPanel) {
                const firstChild = this.elements.sidebarRight.firstChild;
                if (firstChild && firstChild !== this.elements.editorPanel && this.elements.editorPanel.parentNode === this.elements.sidebarRight) {
                    this.elements.sidebarRight.insertBefore(this.elements.editorPanel, firstChild);
                }
            }
        }

        // 填充编辑器数据
        this.updateEditorValues();

        // 重新渲染以更新照片选中状态
        this.renderPhotos();
        this.renderNodes();
    },

    // 关闭编辑面板
    closeEditor() {
        // 如果处于装饰编辑模式，先彻底退出
        if (this.appState.decorationEditMode) {
            this.exitDecoEditMode();
        }

        // 清除编辑状态
        this.appState.editingPhotoId = null;

        // 清除选中状态(点击空白处后再点击同一张照片可以重新选中)
        this.appState.selectedPhotoId = null;

        // 更新DOM选中状态
        document.querySelectorAll('.photo-item').forEach(el => {
            el.classList.remove('selected', 'editing');
        });

        // 隐藏所有面板
        if (this.elements.editorPanel) {
            this.elements.editorPanel.style.display = 'none';
        }
        if (this.elements.decorationEditorPanel) {
            this.elements.decorationEditorPanel.style.display = 'none';
        }
        if (this.elements.nodeEditorPanel) {
            this.elements.nodeEditorPanel.style.display = 'none';
        }
        if (this.elements.connectionEditorPanel) {
            this.elements.connectionEditorPanel.style.display = 'none';
        }
        if (this.elements.bgDecorationEditorPanel) {
            this.elements.bgDecorationEditorPanel.style.display = 'none';
        }
        if (this.elements.sidebarRight) {
            this.elements.sidebarRight.style.display = 'none';
        }

        // 重新渲染
        this.renderPhotos();
        this.renderNodes();
    },

    // 打开节点编辑面板
    openNodeEditor(nodeId) {
        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);

        if (!node) {
            console.error('节点不存在:', nodeId);
            return;
        }

        // 设置正在编辑的节点ID，同时同步 selectedNodeId
        this.appState.editingNodeId = nodeId;
        this.appState.selectedNodeId = nodeId;
        this.appState.editingPhotoId = null; // 关闭照片内联编辑器

        // 关闭其他面板，只显示节点编辑器
        if (this.elements.nodeEditorPanel) {
            this.elements.nodeEditorPanel.style.display = 'block';
            this.elements.nodeEditorPanel.scrollTop = 0;
        }
        if (this.elements.editorPanel) {
            this.elements.editorPanel.style.display = 'none';
        }
        if (this.elements.decorationEditorPanel) {
            this.elements.decorationEditorPanel.style.display = 'none';
        }
        if (this.elements.connectionEditorPanel) {
            this.elements.connectionEditorPanel.style.display = 'none';
        }
        if (this.elements.bgDecorationEditorPanel) {
            this.elements.bgDecorationEditorPanel.style.display = 'none';
        }
        if (this.elements.sidebarRight) {
            this.elements.sidebarRight.style.display = 'flex';
            // 确保编辑器面板可见 - 滚动到顶部并移到最前
            this.elements.sidebarRight.scrollTop = 0;
            if (this.elements.nodeEditorPanel) {
                const firstChild = this.elements.sidebarRight.firstChild;
                if (firstChild && firstChild !== this.elements.nodeEditorPanel) {
                    this.elements.sidebarRight.insertBefore(this.elements.nodeEditorPanel, firstChild);
                }
            }
        }

        // 填充节点编辑器数据
        stopPan();
        syncPicture(node);
        syncNodeStyle(node);
        this.populateSubwallOptions();
        this.updateNodeEditorValues();

        // 重新渲染
        this.renderPhotos();
        this.renderNodes();
    },

    // 关闭节点编辑面板
    closeNodeEditor() {
        stopPan();
        this.appState.editingNodeId = null;

        // 清除节点选中状态
        document.querySelectorAll('.node').forEach(el => {
            el.classList.remove('selected', 'editing');
        });

        // 隐藏所有面板
        if (this.elements.nodeEditorPanel) {
            this.elements.nodeEditorPanel.style.display = 'none';
        }
        if (this.elements.editorPanel) {
            this.elements.editorPanel.style.display = 'none';
        }
        if (this.elements.decorationEditorPanel) {
            this.elements.decorationEditorPanel.style.display = 'none';
        }
        if (this.elements.connectionEditorPanel) {
            this.elements.connectionEditorPanel.style.display = 'none';
        }
        if (this.elements.bgDecorationEditorPanel) {
            this.elements.bgDecorationEditorPanel.style.display = 'none';
        }
        if (this.elements.sidebarRight) {
            this.elements.sidebarRight.style.display = 'none';
        }

        // 重新渲染
        this.renderPhotos();
        this.renderNodes();
    },

    // 打开连接编辑面板
    openConnectionEditor(connId) {
        const wall = this.getCurrentWall();
        const conn = wall.connections.find(c => c.id === connId);
        if (!conn) return;

        // 关闭其他所有面板
        this.closeEditor();
        this.closeNodeEditor();
        if (this.elements.decorationEditorPanel) {
            this.elements.decorationEditorPanel.style.display = 'none';
        }
        if (this.elements.bgDecorationEditorPanel) {
            this.elements.bgDecorationEditorPanel.style.display = 'none';
        }

        // 显示侧边栏
        if (this.elements.sidebarRight) {
            this.elements.sidebarRight.style.display = '';
        }

        const fId = conn.fromId ?? conn.fromNodeId;
        const tId = conn.toId ?? conn.toNodeId;
        const fType = conn.fromType ?? 'node';
        const tType = conn.toType ?? 'node';

        if (fType === 'node') {
            const node = wall.nodes.find(n => n.id === fId);
            this.elements.connFromName.textContent = node ? node.title || '节点' : fId;
        } else if (fType === 'photo') {
            const photo = wall.photos.find(p => p.id === fId);
            this.elements.connFromName.textContent = '照片';
        }

        if (tType === 'node') {
            const node = wall.nodes.find(n => n.id === tId);
            this.elements.connToName.textContent = node ? node.title || '节点' : tId;
        } else if (tType === 'photo') {
            const photo = wall.photos.find(p => p.id === tId);
            this.elements.connToName.textContent = '照片';
        }

        this.syncCurveControls(conn);
        document.getElementById('line-lineStyle').value = conn.lineStyle || 'yarn';
        document.getElementById('line-width').value = (!conn.lineStyle || conn.lineStyle === 'yarn' ? conn.yarnWidth : conn.width) || 5;
        // 连线颜色
        if (this.elements.connColor) {
            this.elements.connColor.value = conn.color || '#C62828';
        }

        // 显示面板
        if (this.elements.connectionEditorPanel) {
            this.elements.connectionEditorPanel.style.display = '';
            this.elements.connectionEditorPanel.scrollTop = 0;
            // 移动到 sidebar 开头位置
            const sidebar = this.elements.sidebarRight;
            if (sidebar && sidebar.firstChild && this.elements.connectionEditorPanel.parentNode !== sidebar) {
                sidebar.insertBefore(this.elements.connectionEditorPanel, sidebar.firstChild);
            }
        }

        this.appState.selectedConnectionId = connId;
    },

    // 关闭连接编辑面板
    closeConnectionEditor() {
        const prev = this.appState.selectedConnectionId;
        if (prev) {
            // 清除选中样式
            const prevRefs = this._connRefs[prev];
            const wall = this.getCurrentWall();
            const prevConn = wall.connections.find(c => c.id === prev);
            const prevColors = this._getConnectionColors(prevConn?.color);
            if (prevRefs) {
                prevRefs.paths.forEach(p => {
                    p.classList.remove('connection-selected');
                    if (p.dataset.isBase === '1') { p.setAttribute('stroke', prevColors.base); p.setAttribute('stroke-width', '10'); }
                    else if (p.dataset.isMid === '1') { p.setAttribute('stroke', prevColors.mid); p.setAttribute('stroke-width', '6'); }
                    else if (p.dataset.isTop === '1') { p.setAttribute('stroke', prevColors.top); p.setAttribute('stroke-width', '4'); }
                    else if (p.dataset.isFiber === '1') { p.setAttribute('stroke', prevColors.mid); p.setAttribute('stroke-width', '1.5'); }
                    else if (p.dataset.isMain === '1') { p.setAttribute('stroke', prevColors.main); p.setAttribute('stroke-width', '5'); }
                });
                // 隐藏控制点（取消编辑连线时同步隐藏蓝色拖拽点）
                if (prevRefs.controlPoint) {
                    prevRefs.controlPoint.style.opacity = '0';
                    prevRefs.controlPoint.style.pointerEvents = 'none';
                }
            }
            if (prevConn) this._setConnectionTargetHighlight(prevConn, false);
        }

        this.appState.selectedConnectionId = null;

        if (this.elements.connectionEditorPanel) {
            this.elements.connectionEditorPanel.style.display = 'none';
        }
        if (this.elements.sidebarRight) {
            this.elements.sidebarRight.style.display = 'none';
        }
    },

    // 连接曲率滑块变化（实时预览）
    onConnectionSagChange() {
        const connId = this.appState.selectedConnectionId;
        if (!connId) return;

        const value = parseInt(this.elements.connSag.value, 10);
        this.elements.connSagValue.textContent = value;

        // 更新连接数据
        const wall = this.getCurrentWall();
        const conn = wall.connections.find(c => c.id === connId);
        if (!conn) return;

        conn.drop = value;
        const refs = this._connRefs[connId];
        if (refs) this._updateConnectionPaths(refs,...this.connectionEnds(conn),conn);
        this._invalidatePageSnapshot(wall,wall.currentPageId);
        this._saveAll();
    },

    // 连接颜色变化（实时预览）
    onConnectionColorChange() {
        const connId = this.appState.selectedConnectionId;
        if (!connId) return;

        const color = this.elements.connColor.value;
        const wall = this.getCurrentWall();
        const conn = wall.connections.find(c => c.id === connId);
        if (!conn) return;
        conn.color = color;

        const refs = this._connRefs[connId];
        if (refs) {
            const colors = this._getConnectionColors(color);
            refs.paths.forEach(p => {
                if (p.dataset.isBase === '1') p.setAttribute('stroke', colors.base);
                else if (p.dataset.isMid === '1') p.setAttribute('stroke', colors.mid);
                else if (p.dataset.isTop === '1') p.setAttribute('stroke', colors.top);
                else if (p.dataset.isFiber === '1') p.setAttribute('stroke', colors.mid);
                else if (p.dataset.isMain === '1') p.setAttribute('stroke', colors.main);
            });
            if (refs.g) refs.g.dataset.color = color;
        }

        refs?.pins?.forEach(pin => { pin.style.color = color; });
        this._invalidatePageSnapshot(wall,wall.currentPageId);
        this._saveAll();
    },

    // 删除当前选中的连接
    deleteConnection() {
        const connId = this.appState.selectedConnectionId;
        if (!connId) return;

        // 先关闭编辑器以清除高亮（此时连接仍在数组中，closeConnectionEditor 才能找到它并清除 photo/node 的 connection-target 类）
        this.closeConnectionEditor();

        const wall = this.getCurrentWall();
        wall.connections = wall.connections.filter(c => c.id !== connId);

        this._pushHistory('删除连线');
        this.renderConnections();
        this._saveAll(true);
    },

    // 更新节点编辑面板的值(实时同步用)
    updateNodeEditorValues() {
        const nodeId = this.appState.editingNodeId;
        if (!nodeId) return;

        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);
        if (!node) return;

        // 更新 DOM(位置已在 handleNodeDrag 中更新,此处只同步其他属性)
        const nodeEl = document.getElementById(`node-${node.id}`);
        if (nodeEl) {
            nodeEl.style.width = `${node.size.width}px`;
            nodeEl.style.height = `${node.size.height}px`;
            nodeEl.style.backgroundColor = hexToRgba(node.color, node.bgOpacity ?? 1);
            nodeEl.style.setProperty('--node-opacity', node.bgOpacity ?? 1);
            const content = nodeEl.querySelector('.node-content');
            if (content) {
                content.textContent = node.title;
                if (node.fontSize) content.style.fontSize = `${node.fontSize}px`;
                if (node.textColor) content.style.color = node.textColor;
            }
            paintNodeStyle(nodeEl,node);
        }

        // 同步表单值(编辑面板左侧)
        this.elements.nodeTitle.value = node.title || '';
        this.elements.nodeWidth.value = node.size.width || 150;
        this.elements.nodeHeight.value = node.size.height || 80;
        this.elements.nodeFontsize.value = node.fontSize || 16;
        this.elements.nodeColor.value = node.color || '#4a90d9';
        const bgOpacity = (node.bgOpacity ?? 1) * 100;
        this.elements.nodeBgOpacity.value = bgOpacity;
        this.elements.nodeBgOpacityValue.textContent = `${Math.round(bgOpacity)}%`;
        this.elements.nodeTextcolor.value = node.textColor || '#ffffff';

        // 同步子墙选择器
        this.elements.nodeSubwall.value = node.subWallId || '';

        // 同步形状按钮激活状态
        document.querySelectorAll('.shape-btn').forEach(btn => {
            btn.classList.remove('active');
            if (btn.dataset.shape === node.shape) {
                btn.classList.add('active');
            }
        });

        // 更新连线(节点大小改变会影响连线端点)
        this.renderConnections();
    },

    // 填充子墙选择器选项（只显示当前主墙的子墙）
    populateSubwallOptions() {
        const select = this.elements.nodeSubwall;
        select.innerHTML = '<option value="">-- 不关联 --</option>';

        // 获取当前墙
        const currentWall = this.getCurrentWall();

        // 获取当前主墙ID
        const mainWallId = currentWall.mainWallId || currentWall.id;

        // 只添加属于同一主墙的子墙（排除当前墙自身和非同一主墙的墙）
        this.walls.forEach(wall => {
            // 跳过主墙自身（主墙不能是子墙）
            if (wall.id === mainWallId) return;
            // 只添加属于同一主墙的子墙
            if (wall.mainWallId === mainWallId && wall.id !== currentWall.id) {
                const option = document.createElement('option');
                option.value = wall.id;
                option.textContent = wall.name;
                select.appendChild(option);
            }
        });
    },

    // 更新节点编辑器（不重新设置形状按钮，避免循环）
    updateNodeEditorValuesWithoutShapeButtons() {
        const nodeId = this.appState.editingNodeId;
        if (!nodeId) return;

        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);
        if (!node) return;

        // 更新 DOM
        const nodeEl = document.getElementById(`node-${node.id}`);
        if (nodeEl) {
            nodeEl.style.width = `${node.size.width}px`;
            nodeEl.style.height = `${node.size.height}px`;
            nodeEl.style.backgroundColor = hexToRgba(node.color, node.bgOpacity ?? 1);
            nodeEl.style.setProperty('--node-opacity', node.bgOpacity ?? 1);
            const content = nodeEl.querySelector('.node-content');
            if (content) {
                content.textContent = node.title;
                if (node.fontSize) content.style.fontSize = `${node.fontSize}px`;
                if (node.textColor) content.style.color = node.textColor;
            }
            paintNodeStyle(nodeEl,node);
        }

        // 同步表单值(编辑面板左侧)
        this.elements.nodeTitle.value = node.title || '';
        this.elements.nodeWidth.value = node.size.width || 150;
        this.elements.nodeHeight.value = node.size.height || 80;
        this.elements.nodeFontsize.value = node.fontSize || 16;
        this.elements.nodeColor.value = node.color || '#4a90d9';
        const bgOpacity = (node.bgOpacity ?? 1) * 100;
        this.elements.nodeBgOpacity.value = bgOpacity;
        this.elements.nodeBgOpacityValue.textContent = `${Math.round(bgOpacity)}%`;
        this.elements.nodeTextcolor.value = node.textColor || '#ffffff';
    },

    // 节点编辑面板输入监听(实时预览)
    onNodeEditorInput() {
        const nodeId = this.appState.editingNodeId;
        if (!nodeId) return;

        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);
        if (!node) return;

        // 更新节点数据
        node.title = this.elements.nodeTitle.value;
        node.size = {
            width: parseInt(this.elements.nodeWidth.value) || 80,
            height: parseInt(this.elements.nodeHeight.value) || 80
        };
        node.fontSize = parseInt(this.elements.nodeFontsize.value) || 16;
        node.color = this.elements.nodeColor.value;
        node.bgOpacity = parseInt(this.elements.nodeBgOpacity.value) / 100;
        this.elements.nodeBgOpacityValue.textContent = `${this.elements.nodeBgOpacity.value}%`;
        node.textColor = this.elements.nodeTextcolor.value;
        node.subWallId = this.elements.nodeSubwall.value || null;

        const activeShapeBtn = document.querySelector('.shape-btn.active');
        node.shape = activeShapeBtn ? activeShapeBtn.dataset.shape : 'roundedRect';

        // 实时更新 DOM
        this.updateNodeEditorValuesWithoutShapeButtons();
        this._updateNodeConnectionsFast(nodeId);
    },

    // 保存节点更改
    saveNodeChanges() {
        if (!this.appState.editingNodeId) {
            this.showNotification('没有正在编辑的节点', 'error');
            return;
        }

        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === this.appState.editingNodeId);

        if (!node) {
            this.showNotification('节点不存在', 'error');
            return;
        }

        // 更新节点数据
        node.title = this.elements.nodeTitle.value;
        node.size = {
            width: parseInt(this.elements.nodeWidth.value) || 80,
            height: parseInt(this.elements.nodeHeight.value) || 80
        };
        node.fontSize = parseInt(this.elements.nodeFontsize.value) || 16;
        node.color = this.elements.nodeColor.value;
        node.bgOpacity = parseInt(this.elements.nodeBgOpacity.value) / 100;
        node.textColor = this.elements.nodeTextcolor.value;

        // 获取选中的形状
        const activeShapeBtn = document.querySelector('.shape-btn.active');
        node.shape = activeShapeBtn ? activeShapeBtn.dataset.shape : 'roundedRect';

        // 更新DOM
        const nodeEl = document.getElementById(`node-${node.id}`);
        if (nodeEl) {
            nodeEl.style.width = `${node.size.width}px`;
            nodeEl.style.height = `${node.size.height}px`;
            nodeEl.style.backgroundColor = hexToRgba(node.color, node.bgOpacity ?? 1);
            nodeEl.style.setProperty('--node-opacity', node.bgOpacity ?? 1);


            const content = nodeEl.querySelector('.node-content');
            if (content) {
                content.textContent = node.title;
                if (node.fontSize) content.style.fontSize = `${node.fontSize}px`;
                if (node.textColor) content.style.color = node.textColor;
            }
            paintNodeStyle(nodeEl,node);
        }

        // 更新连线(因为节点大小可能改变)
        this.renderConnections();

        this._pushHistory('保存节点编辑');
        this._saveAll(true);
        this.closeNodeEditor();
        this.showNotification('节点已更新', 'success');
    },

    // 删除当前节点
    deleteCurrentNode() {
        if (!this.appState.editingNodeId) {
            this.showNotification('没有正在编辑的节点', 'error');
            return;
        }

        const wall = this.getCurrentWall();
        const nodeId = this.appState.editingNodeId;

        // 删除节点相关的连接
        wall.connections = wall.connections.filter(
            c => !(c.fromType === 'node' && c.fromId === nodeId) &&
                 !(c.toType === 'node' && c.toId === nodeId)
        );

        // 删除节点
        wall.nodes = wall.nodes.filter(n => n.id !== nodeId);

        // 重新渲染节点和连线
        this.renderNodes();
        this.renderConnections();

        this._pushHistory('删除节点');
        this._saveAll(true);
        this.closeNodeEditor();
        this.showNotification('节点已删除', 'warning');
    },

    // 保存照片更改
    savePhotoChanges() {
        if (!this.appState.editingPhotoId) {
            this.showNotification('没有正在编辑的照片', 'error');
            return;
        }

        // 未登录时不允许保存（防止 anonymous 数据归属混乱）
        if (!this.currentUser) {
            this.showNotification('请先登录后再保存', 'error');
            return;
        }

        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === this.appState.editingPhotoId);

        if (!photo) {
            console.error('正在编辑的照片不存在:', this.appState.editingPhotoId);
            return;
        }

        // 从编辑面板获取数据
        if (this.elements.editMyNote) {
            const text = this.elements.editMyNote.value.trim();
            const currentUser = this.currentUser;
            const userId = currentUser?.id || currentUser?.userId || 'anonymous';
            const username = currentUser?.name || currentUser?.username || '我';
            if (!photo.notes) photo.notes = [];
            const existingIndex = photo.notes.findIndex(n => n.userId === userId);
            if (text) {
                const note = {
                    userId,
                    username,
                    text,
                    createdAt: existingIndex >= 0 ? photo.notes[existingIndex].createdAt : new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                };
                if (existingIndex >= 0) {
                    photo.notes[existingIndex] = note;
                } else {
                    photo.notes.push(note);
                }
            } else if (existingIndex >= 0) {
                photo.notes.splice(existingIndex, 1);
            }
        }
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

        // 更新照片DOM元素
        this.updatePhotoElement(photo);

        // 同步编辑面板值（height 可能被推导更新）
        this.updateEditorValues();

        this._pushHistory('保存照片编辑');
        // 保存到localStorage
        this._saveAll(true);

        // 显示成功提示
        this.showNotification('照片更改已保存', 'success');
    },

    // 取消编辑
    cancelEdit() {
        // 恢复原始数据
        if (this.appState.editingPhotoId) {
            const wall = this.getCurrentWall();
            const photo = wall.photos.find(p => p.id === this.appState.editingPhotoId);
            if (photo) {
                this.openEditor(this.appState.editingPhotoId); // 重新加载原始数据
            }
        }

        // 关闭编辑面板
        this.closeEditor();

        this.showNotification('已取消编辑', 'info');
    },

    // ===== 装饰编辑器 =====

    // 打开装饰编辑器
    openDecorationEditor(target = 'photo') {
        if (target === 'photo') {
            if (!this.appState.editingPhotoId) {
                if (this.appState.editingPhotoIdForDeco) {
                    this.appState.editingPhotoId = this.appState.editingPhotoIdForDeco;
                } else if (this.appState.selectedPhotoId) {
                    this.appState.editingPhotoId = this.appState.selectedPhotoId;
                } else {
                    return;
                }
            }
        }
        if (target === 'node') {
            if (!this.appState.editingNodeId) {
                if (this.appState.editingNodeIdForDeco) {
                    this.appState.editingNodeId = this.appState.editingNodeIdForDeco;
                } else if (this.appState.selectedNodeId) {
                    this.appState.editingNodeId = this.appState.selectedNodeId;
                } else {
                    return;
                }
            }
        }
        // 退出可能存在的其他装饰编辑模式，避免 target 错乱
        this.exitDecoEditMode();
        // 关闭其他面板
        if (this.elements.editorPanel) {
            this.elements.editorPanel.style.display = 'none';
        }
        if (this.elements.nodeEditorPanel) {
            this.elements.nodeEditorPanel.style.display = 'none';
        }
        if (this.elements.connectionEditorPanel) {
            this.elements.connectionEditorPanel.style.display = 'none';
        }
        if (this.elements.bgDecorationEditorPanel) {
            this.elements.bgDecorationEditorPanel.style.display = 'none';
        }
        if (this.elements.decorationEditorPanel) {
            this.elements.decorationEditorPanel.style.display = 'block';
        }
        if (this.elements.sidebarRight) {
            this.elements.sidebarRight.style.display = 'flex';
            this.elements.sidebarRight.scrollTop = 0;
        }
        // 设置目标
        this.appState.decorationEditorTarget = target;
        if (target === 'photo') {
            this.appState.editingPhotoIdForDeco = this.appState.editingPhotoId;
        } else if (target === 'node') {
            this.appState.editingNodeIdForDeco = this.appState.editingNodeId;
        }
        // 渲染已添加装饰列表
        this._renderDecorationList();
        // 绑定新建分组按钮（只绑定一次）
        this._bindNewGroupButton('deco-new-group');
    },

    // 关闭装饰编辑器，返回基础编辑
    closeDecorationEditor() {
        // 退出装饰编辑模式，清除装饰手柄和选中状态
        if (this.appState.decorationEditMode) {
            this.exitDecoEditMode();
        }

        if (this.elements.decorationEditorPanel) {
            this.elements.decorationEditorPanel.style.display = 'none';
        }
        if (this.appState.decorationEditorTarget === 'node') {
            if (this.elements.nodeEditorPanel) {
                this.elements.nodeEditorPanel.style.display = 'block';
            }
        } else {
            if (this.elements.editorPanel) {
                this.elements.editorPanel.style.display = 'block';
            }
        }
        if (this.elements.sidebarRight) {
            this.elements.sidebarRight.scrollTop = 0;
        }
    },

    // ===== 背景装饰编辑器（独立入口） =====

    async openBgDecorationEditor() {
        const wall = this.getCurrentWall();
        if (!wall) return;

        // 尝试获取当前墙的编辑锁
        const lockResult = await this.acquireLock(wall.id);
        if (!lockResult.success) {
            this.showNotification(`无法进入背景编辑：${lockResult.lockedBy ?? '其他用户'} 正在编辑此墙`, 'warning');
            return;
        }

        // 关闭其他面板
        this.closeEditor();
        this.closeNodeEditor();
        this.closeConnectionEditor();
        // 退出可能存在的其他装饰编辑模式，避免 target 错乱
        this.exitDecoEditMode();
        this.clearSelection();

        // 进入编辑状态，确保照片/节点不触发查看模式行为
        this.appState.isEditMode = true;
        document.body.classList.add('edit-mode');

        if (this.elements.decorationEditorPanel) {
            this.elements.decorationEditorPanel.style.display = 'none';
        }
        if (this.elements.bgDecorationEditorPanel) {
            this.elements.bgDecorationEditorPanel.style.display = 'block';
        }
        if (this.elements.sidebarRight) {
            this.elements.sidebarRight.style.display = 'flex';
            this.elements.sidebarRight.scrollTop = 0;
        }

        // 更新按钮状态
        this.elements.editMode?.classList.remove('active');
        this.elements.viewMode?.classList.remove('active');
        this.elements.bgDecorationBtn?.classList.add('active');

        // 重新渲染以更新交互状态
        this.renderPhotos();
        this.renderNodes();
        this.renderBgDecorations();

        // 同步当前墙的设置到面板
        if (this.elements.defaultConnColor) {
            this.elements.defaultConnColor.value = wall?.defaultConnectionColor || '#C62828';
        }
        const widthInput = document.getElementById('canvas-width-input');
        const heightInput = document.getElementById('canvas-height-input');
        if (widthInput) widthInput.value = wall?.canvasBounds?.width || 3000;
        if (heightInput) heightInput.value = wall?.canvasBounds?.height || 2000;
        this._renderBgDecorationList();
        this._syncBgTileUI();
        this._bindNewGroupButton('bg-deco-new-group');
    },

    closeBgDecorationEditor() {
        if (this.elements.bgDecorationEditorPanel) {
            this.elements.bgDecorationEditorPanel.style.display = 'none';
        }
        if (this.elements.sidebarRight) {
            this.elements.sidebarRight.style.display = 'none';
        }
        this.exitDecoEditMode();

        // 更新按钮状态
        this.elements.bgDecorationBtn?.classList.remove('active');
    },

    // ===== 平铺背景 =====

    _syncBgTileUI() {
        const wall = this.getCurrentWall();
        const bgTile = wall?.bgTile || { enabled: false, src: null, tileSize: 200, opacity: 1 };

        if (this.elements.bgTileEnabled) {
            this.elements.bgTileEnabled.checked = bgTile.enabled;
        }
        if (this.elements.bgTileControls) {
            this.elements.bgTileControls.style.display = bgTile.enabled ? 'block' : 'none';
        }
        if (this.elements.bgTileSize) {
            this.elements.bgTileSize.value = bgTile.tileSize || 200;
        }
        if (this.elements.bgTileOpacity) {
            this.elements.bgTileOpacity.value = bgTile.opacity ?? 1;
        }
        if (this.elements.bgTileOpacityValue) {
            this.elements.bgTileOpacityValue.textContent = `${Math.round((bgTile.opacity ?? 1) * 100)}%`;
        }

        // 更新预览
        this._updateBgTilePreview(bgTile);

        // 初始化事件（只做一次）
        this._initBgTileEvents();

    },

    _updateBgTilePreview(bgTile) {
        const preview = this.elements.bgTilePreview;
        if (!preview) return;
        if (bgTile?.enabled && bgTile.src) {
            preview.style.backgroundImage = `url(${bgTile.src})`;
            preview.style.opacity = bgTile.opacity ?? 1;
            preview.classList.add('has-image');
            const placeholder = preview.querySelector('.tile-preview-placeholder');
            if (placeholder) placeholder.style.display = 'none';
        } else {
            preview.style.backgroundImage = '';
            preview.classList.remove('has-image');
            const placeholder = preview.querySelector('.tile-preview-placeholder');
            if (placeholder) placeholder.style.display = '';
        }
    },

    _initBgTileEvents() {
        if (this._bgTileEventsBound) return;
        this._bgTileEventsBound = true;

        if (this.elements.bgTileEnabled) {
            this.elements.bgTileEnabled.addEventListener('change', () => this._onBgTileEnabledChange());
        }
        if (this.elements.bgTileSize) {
            this.elements.bgTileSize.addEventListener('input', () => this._onBgTileSizeChange());
            this.elements.bgTileSize.addEventListener('change', () => {
                this._pushHistory('调整平铺网格大小');
                this._saveAll(true);
            });
        }
        if (this.elements.bgTileOpacity) {
            this.elements.bgTileOpacity.addEventListener('input', () => this._onBgTileOpacityChange());
            this.elements.bgTileOpacity.addEventListener('change', () => {
                this._pushHistory('调整平铺背景透明度');
                this._saveAll(true);
            });
        }
        if (this.elements.bgTileClear) {
            this.elements.bgTileClear.addEventListener('click', () => this._onBgTileClear());
        }
    },

    _onBgTileEnabledChange() {
        const wall = this.getCurrentWall();
        if (!wall) return;
        if (!wall.bgTile) wall.bgTile = { enabled: false, src: null, tileSize: 200, opacity: 1 };
        wall.bgTile.enabled = this.elements.bgTileEnabled.checked;
        if (this.elements.bgTileControls) {
            this.elements.bgTileControls.style.display = wall.bgTile.enabled ? 'block' : 'none';
        }
        this._updateBgTilePreview(wall.bgTile);
        this.renderCanvasBounds();
        this._pushHistory(wall.bgTile.enabled ? '启用平铺背景' : '关闭平铺背景');
        this._saveAll(true);
    },

    _onBgTileSizeChange() {
        const wall = this.getCurrentWall();
        if (!wall || !wall.bgTile?.enabled) return;
        wall.bgTile.tileSize = parseInt(this.elements.bgTileSize.value, 10) || 200;
        this.renderCanvasBounds();
    },

    _onBgTileOpacityChange() {
        const wall = this.getCurrentWall();
        if (!wall || !wall.bgTile?.enabled) return;
        const opacity = parseFloat(this.elements.bgTileOpacity.value);
        wall.bgTile.opacity = opacity;
        if (this.elements.bgTileOpacityValue) {
            this.elements.bgTileOpacityValue.textContent = `${Math.round(opacity * 100)}%`;
        }
        this._updateBgTilePreview(wall.bgTile);
        this.renderCanvasBounds();
    },

    _onBgTileSelect(info) {
        const wall = this.getCurrentWall();
        if (!wall) return;
        if (!wall.bgTile) wall.bgTile = { enabled: true, src: null, tileSize: 200, opacity: 1 };
        wall.bgTile.src = info.src;
        wall.bgTile.materialId=info.materialId;
        usedMaterial(info);
        wall.bgTile.enabled = true;
        if (this.elements.bgTileEnabled) {
            this.elements.bgTileEnabled.checked = true;
        }
        if (this.elements.bgTileControls) {
            this.elements.bgTileControls.style.display = 'block';
        }
        this._updateBgTilePreview(wall.bgTile);
        this.renderCanvasBounds();
        this._pushHistory('设置平铺纹理');
        this._saveAll(true);
    },

    _onBgTileClear() {
        const wall = this.getCurrentWall();
        if (!wall || !wall.bgTile) return;
        wall.bgTile.src = null;
        delete wall.bgTile.materialId;
        wall.bgTile.enabled = false;
        if (this.elements.bgTileEnabled) {
            this.elements.bgTileEnabled.checked = false;
        }
        if (this.elements.bgTileControls) {
            this.elements.bgTileControls.style.display = 'none';
        }
        this._updateBgTilePreview(wall.bgTile);
        this.renderCanvasBounds();
        this._pushHistory('清除平铺纹理');
        this._saveAll(true);
    },

    // 生成唯一 ID
    _generateDecoId(prefix = 'deco') {
        return `${prefix}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    },

    // 添加照片装饰
    _addPhotoDecoration(fileInfo) {
        const wall = this.getCurrentWall();
        const photoId = this.appState.editingPhotoIdForDeco || this.appState.editingPhotoId;
        const photo = wall.photos.find(p => p.id === photoId);
        if (!photo) return;
        if (!photo.decorations) photo.decorations = [];

        // 解析文件名判断是否适合放下方（平铺背景类）
        const isBgLike = fileInfo.src.includes('平铺背景');
        const defaultZ = isBgLike ? -1 : 1;

        // 默认尺寸比照片稍大（相框效果）
        const pW = photo.size?.width || 200;
        const pH = photo.size?.height || 150;
        const decoW = pW + 20;
        const decoH = pH + 20;

        photo.decorations.push({
            id: this._generateDecoId('deco'),
            materialId:fileInfo.materialId,
            src: fileInfo.src,
            thumbUrl: fileInfo.thumbUrl,
            mediumUrl: fileInfo.mediumUrl,
            zIndex: defaultZ,
            offset: { x: -10, y: -10 },
            size: { width: decoW, height: decoH },
            opacity: 1,
            flipX: false,
            flipY: false
        });

        this.renderPhotos();
        this._renderDecorationList();
        usedMaterial(fileInfo);
        this._pushHistory('添加照片装饰');
        this._saveAll(true);
    },

    // 添加节点装饰
    _addNodeDecoration(fileInfo) {
        const wall = this.getCurrentWall();
        const nodeId = this.appState.editingNodeIdForDeco || this.appState.editingNodeId;
        const node = wall.nodes.find(n => n.id === nodeId);
        if (!node) return;
        if (!node.decorations) node.decorations = [];

        // 解析文件名判断是否适合放下方（平铺背景类）
        const isBgLike = fileInfo.src.includes('平铺背景');
        const defaultZ = isBgLike ? -1 : 1;

        // 默认尺寸比节点稍大（相框效果）
        const nW = node.size?.width || 150;
        const nH = node.size?.height || 80;
        const decoW = nW + 20;
        const decoH = nH + 20;

        node.decorations.push({
            id: this._generateDecoId('deco'),
            materialId:fileInfo.materialId,
            src: fileInfo.src,
            thumbUrl: fileInfo.thumbUrl,
            mediumUrl: fileInfo.mediumUrl,
            zIndex: defaultZ,
            offset: { x: -10, y: -10 },
            size: { width: decoW, height: decoH },
            opacity: 1,
            flipX: false,
            flipY: false
        });

        this.renderNodes();
        this._renderDecorationList();
        usedMaterial(fileInfo);
        this._pushHistory('添加节点装饰');
        this._saveAll(true);
    },

    // 添加背景装饰
    _addBgDecoration(fileInfo) {
        const wall = this.getCurrentWall();
        if (!wall.bgDecorations) wall.bgDecorations = [];

        // 默认放在视口中心对应的画布坐标
        const rect = this.elements.canvasWrapper.getBoundingClientRect();
        const cx = (rect.width / 2 - this.canvasState.offset.x) / this.canvasState.scale;
        const cy = (rect.height / 2 - this.canvasState.offset.y) / this.canvasState.scale;

        const bounds = wall.canvasBounds || { width: 3000, height: 2000 };
        const decoW = Math.min(800, bounds.width);
        const decoH = Math.min(600, bounds.height);
        const posX = Math.max(0, Math.min(bounds.width - decoW, cx - decoW / 2));
        const posY = Math.max(0, Math.min(bounds.height - decoH, cy - decoH / 2));

        wall.bgDecorations.push({
            id: this._generateDecoId('bgdeco'),
            materialId:fileInfo.materialId,
            src: fileInfo.src,
            thumbUrl: fileInfo.thumbUrl,
            mediumUrl: fileInfo.mediumUrl,
            position: { x: posX, y: posY },
            size: { width: decoW, height: decoH },
            opacity: 0.3,
            flipX: false,
            flipY: false
        });

        this.renderBgDecorations();
        this._renderBgDecorationList();
        usedMaterial(fileInfo);
        this._pushHistory('添加背景装饰');
        this._saveAll(true);
    },

    // 渲染已添加装饰列表（树形结构）
    _renderDecorationList() {
        const list = this.elements.decorationList;
        if (!list) return;
        list.innerHTML = '';

        const decorations = this._getCurrentDecorations();
        if (decorations.length === 0) {
            list.innerHTML = '<div class="decoration-list-empty">暂无装饰</div>';
            return;
        }

        const tree = this._buildDecoTree(decorations);
        const target = this.appState.decorationEditorTarget;
        tree.forEach(node => this._renderTreeNode(node, list, 0, target));

        // 绑定列表容器的 drop（拖放到空白区域 = 移出父节点），只绑定一次
        if (!list._dropBound) {
            list._dropBound = true;
            list.addEventListener('dragover', (e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
            });
            list.addEventListener('drop', (e) => {
                e.preventDefault();
                const draggedId = e.dataTransfer.getData('decoId');
                if (!draggedId) return;
                // 如果落在某个 tree-item 上，由 tree-item 自己的 drop 处理
                if (e.target.closest('.decoration-list-item')) return;
                this._setDecoParent(draggedId, null, target);
            });
        }
    },

    _renderBgDecorationList() {
        const list = this.elements.bgDecorationList;
        if (!list) return;
        list.innerHTML = '';

        const wall = this.getCurrentWall();
        const decorations = wall?.bgDecorations || [];
        if (decorations.length === 0) {
            list.innerHTML = '<div class="decoration-list-empty">暂无画布设置与装饰</div>';
            return;
        }

        const tree = this._buildDecoTree(decorations);
        tree.forEach(node => this._renderTreeNode(node, list, 0, 'background'));

        // 绑定列表容器的 drop（拖放到空白区域 = 移出父节点），只绑定一次
        if (!list._dropBound) {
            list._dropBound = true;
            list.addEventListener('dragover', (e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
            });
            list.addEventListener('drop', (e) => {
                e.preventDefault();
                const draggedId = e.dataTransfer.getData('decoId');
                if (!draggedId) return;
                if (e.target.closest('.decoration-list-item')) return;
                this._setDecoParent(draggedId, null, 'background');
            });
        }
    },

    _getCurrentDecorations() {
        const wall = this.getCurrentWall();
        const target = this.appState.decorationEditorTarget;
        if (target === 'photo') {
            const photoId = this.appState.editingPhotoIdForDeco || this.appState.editingPhotoId;
            const photo = wall.photos.find(p => p.id === photoId);
            return photo?.decorations || [];
        } else if (target === 'node') {
            const nodeId = this.appState.editingNodeIdForDeco || this.appState.editingNodeId;
            const node = wall.nodes.find(n => n.id === nodeId);
            return node?.decorations || [];
        }
        return wall?.bgDecorations || [];
    },

    _buildDecoTree(decorations) {
        // 检测并修复循环引用：将循环中节点的 parentId 设为 null
        const visited = new Set();
        const inStack = new Set();
        decorations.forEach(d => {
            if (visited.has(d.id)) return;
            const stack = [];
            let current = d;
            while (current) {
                if (inStack.has(current.id)) {
                    // 发现循环，打破循环
                    const cycleStartId = current.id;
                    for (let i = stack.length - 1; i >= 0; i--) {
                        stack[i].parentId = null;
                        if (stack[i].id === cycleStartId) break;
                    }
                    break;
                }
                if (visited.has(current.id)) break;
                visited.add(current.id);
                inStack.add(current.id);
                stack.push(current);
                current = decorations.find(p => p.id === current.parentId);
            }
            stack.forEach(n => inStack.delete(n.id));
        });

        const map = new Map();
        decorations.forEach(d => map.set(d.id, { ...d, children: [] }));
        const roots = [];
        decorations.forEach(d => {
            const node = map.get(d.id);
            if (d.parentId && map.has(d.parentId)) {
                map.get(d.parentId).children.push(node);
            } else {
                roots.push(node);
            }
        });
        return roots;
    },

    _renderTreeNode(node, container, level, target) {
        const item = this._createTreeItem(node, level, target);
        container.appendChild(item);
        if (node.children.length > 0 && this._isTreeExpanded(node.id)) {
            node.children.forEach(child => this._renderTreeNode(child, container, level + 1, target));
        }
    },

    _isTreeExpanded(decoId) {
        if (!this._decoTreeState) this._decoTreeState = {};
        return this._decoTreeState[decoId] !== false; // 默认展开
    },

    _toggleTreeExpanded(decoId) {
        if (!this._decoTreeState) this._decoTreeState = {};
        this._decoTreeState[decoId] = !this._isTreeExpanded(decoId);
    },

    // 创建树形装饰列表项 DOM
    _createTreeItem(node, level, target) {
        const deco = node;
        const item = document.createElement('div');
        item.className = 'decoration-list-item tree-item';
        item.style.paddingLeft = `${Math.min(level, 4) * 0.75 + 0.5}rem`;
        if (this.appState.editingDecoId === deco.id) {
            item.classList.add('selected');
        }
        item.style.cursor = 'pointer';
        item.dataset.decoId = deco.id;
        item.draggable = true;

        // 点击选中
        item.addEventListener('click', (e) => {
            if (e.target.closest('button, input, .tree-toggle')) return;
            if (deco.locked) return;
            const needEnterMode = !this.appState.decorationEditMode || this.appState.decorationEditTarget !== target;
            if (needEnterMode) {
                if (target === 'photo') {
                    const photoId = this.appState.editingPhotoIdForDeco || this.appState.editingPhotoId;
                    if (photoId) this.enterDecoEditMode('photo', photoId); else return;
                } else if (target === 'node') {
                    const nodeId = this.appState.editingNodeIdForDeco || this.appState.editingNodeId;
                    if (nodeId) this.enterDecoEditMode('node', nodeId); else return;
                } else {
                    this.enterDecoEditMode('background');
                }
            }
            this.selectDeco(deco.id);
        });

        // 拖拽
        item.addEventListener('dragstart', (e) => {
            e.stopPropagation();
            e.dataTransfer.setData('decoId', deco.id);
            e.dataTransfer.effectAllowed = 'move';
            item.classList.add('dragging');
        });
        item.addEventListener('dragend', () => {
            item.classList.remove('dragging');
            document.querySelectorAll('.decoration-list-item.drag-over').forEach(el => el.classList.remove('drag-over'));
        });
        item.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            item.classList.add('drag-over');
        });
        item.addEventListener('dragleave', () => {
            item.classList.remove('drag-over');
        });
        item.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            item.classList.remove('drag-over');
            const draggedId = e.dataTransfer.getData('decoId');
            if (!draggedId || draggedId === deco.id) return;
            // 防止循环引用：检查 drop 目标是否是被拖拽节点的后代
            if (this._isDecoDescendant(draggedId, deco.id, target)) return;
            this._setDecoParent(draggedId, deco.id, target);
        });

        const leftWrap = document.createElement('div');
        leftWrap.className = 'tree-item-left';

        // 展开/折叠图标
        if (node.children.length > 0) {
            const toggle = document.createElement('span');
            toggle.className = 'tree-toggle';
            toggle.innerHTML = this._isTreeExpanded(deco.id)
                ? '<i class="fas fa-caret-down"></i>'
                : '<i class="fas fa-caret-right"></i>';
            toggle.addEventListener('click', (e) => {
                e.stopPropagation();
                this._toggleTreeExpanded(deco.id);
                if (target === 'background') this._renderBgDecorationList();
                else this._renderDecorationList();
            });
            leftWrap.appendChild(toggle);
        } else {
            const spacer = document.createElement('span');
            spacer.className = 'tree-toggle-spacer';
            leftWrap.appendChild(spacer);
        }

        // 图标/缩略图
        if (deco.type === 'group') {
            const icon = document.createElement('span');
            icon.className = 'tree-icon';
            icon.innerHTML = '<i class="fas fa-folder"></i>';
            leftWrap.appendChild(icon);
        } else {
            const thumb = document.createElement('div');
            thumb.className = 'deco-thumb';
            const img = document.createElement('img');
            img.src = deco.thumbUrl || deco.mediumUrl || deco.src;
            img.alt = '';
            img.onerror = () => { img.style.display = 'none'; thumb.style.background = '#888'; };
            thumb.appendChild(img);
            leftWrap.appendChild(thumb);
        }

        item.appendChild(leftWrap);

        const info = document.createElement('div');
        info.className = 'deco-info';

        // 名称（分组可重命名）
        const name = document.createElement('div');
        name.className = 'deco-name';
        if (deco.type === 'group') {
            name.textContent = deco.name || '分组';
            name.title = '双击重命名';
            name.addEventListener('dblclick', (e) => {
                e.stopPropagation();
                const newName = prompt('重命名分组：', deco.name || '分组');
                if (newName && newName.trim()) {
                    deco.name = newName.trim();
                    if (target === 'background') {
                        this.renderBgDecorations();
                        this._renderBgDecorationList();
                    } else {
                        this.renderPhotos();
                        this.renderNodes();
                        this._renderDecorationList();
                    }
                    this._pushHistory('重命名分组');
                    this._saveAll(true);
                }
            });
        } else {
            name.textContent = deco.name || decodeURIComponent(deco.src?.split('/').pop() || '');
        }
        info.appendChild(name);

        if (!name.title) name.title = name.textContent;
        item.appendChild(info);

        const lock = document.createElement('button');
        lock.type = 'button';
        lock.className = 'deco-lock-toggle';
        lock.textContent = deco.locked ? '解锁' : '锁定';
        lock.onclick = () => toggleLock(deco.id, target);
        item.appendChild(lock);

        return item;
    },

    // 检查 candidate 是否是 ancestorId 的后代
    _isDecoDescendant(ancestorId, candidateId, target) {
        const decorations = this._getCurrentDecorations();
        let current = decorations.find(d => d.id === candidateId);
        while (current && current.parentId) {
            if (current.parentId === ancestorId) return true;
            current = decorations.find(d => d.id === current.parentId);
        }
        return false;
    },

    // 设置装饰的父级
    _setDecoParent(decoId, parentId, target) {
        const wall = this.getCurrentWall();
        let decorations;
        if (target === 'photo') {
            const photoId = this.appState.editingPhotoIdForDeco || this.appState.editingPhotoId;
            const photo = wall.photos.find(p => p.id === photoId);
            decorations = photo?.decorations || [];
        } else if (target === 'node') {
            const nodeId = this.appState.editingNodeIdForDeco || this.appState.editingNodeId;
            const node = wall.nodes.find(n => n.id === nodeId);
            decorations = node?.decorations || [];
        } else {
            decorations = wall?.bgDecorations || [];
        }

        const deco = decorations.find(d => d.id === decoId);
        if (!deco) return;

        // 防止循环引用
        if (parentId && this._isDecoDescendant(decoId, parentId, target)) return;

        this._reparentDecoPreserveVisual(deco, parentId, decorations, target);

        if (target === 'background') {
            this.renderBgDecorations();
            this._renderBgDecorationList();
        } else {
            this.renderPhotos();
            this.renderNodes();
            this._renderDecorationList();
        }
        if (this.appState.editingDecoId) this._updateDecoMiniEditor();
        this._pushHistory('调整装饰层级关系');
        this._saveAll(true);
    },

    // 修改装饰的父节点并保持视觉位置不变
    _reparentDecoPreserveVisual(deco, newParentId, decorations, target) {
        let currentAbs;
        if (target === 'background') {
            currentAbs = this._computeBgDecoAbsTransforms(decorations).get(deco.id);
        } else {
            currentAbs = this._computePhotoDecoAbsTransforms(decorations).get(deco.id);
        }

        deco.parentId = newParentId || null;

        if (!currentAbs) return;

        if (!newParentId) {
            if (target === 'background') {
                deco.position = { x: currentAbs.x, y: currentAbs.y };
            }
            deco.offset = { x: currentAbs.x, y: currentAbs.y };
            deco.rotation = currentAbs.rotation;
        } else {
            let parentAbs;
            if (target === 'background') {
                parentAbs = this._computeBgDecoAbsTransforms(decorations).get(newParentId);
            } else {
                parentAbs = this._computePhotoDecoAbsTransforms(decorations).get(newParentId);
            }
            if (parentAbs) {
                const dx = currentAbs.x - parentAbs.x;
                const dy = currentAbs.y - parentAbs.y;
                const rad = -parentAbs.rotation * Math.PI / 180;
                const newOffsetX = dx * Math.cos(rad) - dy * Math.sin(rad);
                const newOffsetY = dx * Math.sin(rad) + dy * Math.cos(rad);
                deco.offset = { x: newOffsetX, y: newOffsetY };
                deco.rotation = currentAbs.rotation - parentAbs.rotation;
            }
        }
    },

    _bindNewGroupButton(buttonId) {
        const btn = document.getElementById(buttonId);
        if (!btn || btn._bound) return;
        btn._bound = true;
        btn.addEventListener('click', () => {
            const name = prompt('请输入分组名称：');
            if (name && name.trim()) {
                this._createGroupDecoration(name.trim());
            }
        });
    },

    _createGroupDecoration(name) {
        const wall = this.getCurrentWall();
        const target = this.appState.decorationEditorTarget;
        let decorations;
        if (target === 'photo') {
            const photoId = this.appState.editingPhotoIdForDeco || this.appState.editingPhotoId;
            const photo = wall.photos.find(p => p.id === photoId);
            if (!photo) return;
            if (!photo.decorations) photo.decorations = [];
            decorations = photo.decorations;
        } else if (target === 'node') {
            const nodeId = this.appState.editingNodeIdForDeco || this.appState.editingNodeId;
            const node = wall.nodes.find(n => n.id === nodeId);
            if (!node) return;
            if (!node.decorations) node.decorations = [];
            decorations = node.decorations;
        } else {
            if (!wall.bgDecorations) wall.bgDecorations = [];
            decorations = wall.bgDecorations;
        }

        const group = {
            id: this._generateDecoId('group'),
            type: 'group',
            parentId: null,
            name: name,
            src: null,
            size: { width: 200, height: 200 },
            rotation: 0,
            zIndex: 1,
            opacity: 1,
            flipX: false,
            flipY: false
        };

        if (target === 'background') {
            const rect = this.elements.canvasWrapper.getBoundingClientRect();
            group.position = {
                x: (rect.width / 2 - this.canvasState.offset.x) / this.canvasState.scale - 100,
                y: (rect.height / 2 - this.canvasState.offset.y) / this.canvasState.scale - 100
            };
        } else {
            group.offset = { x: -50, y: -50 };
        }

        decorations.push(group);

        if (target === 'background') {
            this.renderBgDecorations();
            this._renderBgDecorationList();
        } else {
            this.renderPhotos();
            this.renderNodes();
            this._renderDecorationList();
        }
        this.showNotification('分组已创建', 'success');
        this._pushHistory('创建分组');
        this._saveAll(true);
    },

    // 删除装饰（删除父装饰时子装饰提升到被删除者的父级）
    _removeDecoration(id, target) {
        const wall = this.getCurrentWall();
        if (target === 'photo') {
            const photoId = this.appState.editingPhotoIdForDeco || this.appState.editingPhotoId;
            const photo = wall.photos.find(p => p.id === photoId);
            if (!photo || !photo.decorations) return;
            const removedDeco = photo.decorations.find(d => d.id === id);
            const newParentId = removedDeco?.parentId || null;
            photo.decorations.forEach(d => {
                if (d.parentId === id) {
                    this._reparentDecoPreserveVisual(d, newParentId, photo.decorations, target);
                }
            });
            photo.decorations = photo.decorations.filter(d => d.id !== id);
            this.renderPhotos();
            this._renderDecorationList();
        } else if (target === 'node') {
            const nodeId = this.appState.editingNodeIdForDeco || this.appState.editingNodeId;
            const node = wall.nodes.find(n => n.id === nodeId);
            if (!node || !node.decorations) return;
            const removedDeco = node.decorations.find(d => d.id === id);
            const newParentId = removedDeco?.parentId || null;
            node.decorations.forEach(d => {
                if (d.parentId === id) {
                    this._reparentDecoPreserveVisual(d, newParentId, node.decorations, target);
                }
            });
            node.decorations = node.decorations.filter(d => d.id !== id);
            this.renderNodes();
            this._renderDecorationList();
        } else {
            if (!wall.bgDecorations) return;
            const removedDeco = wall.bgDecorations.find(d => d.id === id);
            const newParentId = removedDeco?.parentId || null;
            wall.bgDecorations.forEach(d => {
                if (d.parentId === id) {
                    this._reparentDecoPreserveVisual(d, newParentId, wall.bgDecorations, target);
                }
            });
            wall.bgDecorations = wall.bgDecorations.filter(d => d.id !== id);
            this.renderBgDecorations();
            this._renderBgDecorationList();
        }
        if (this.appState.editingDecoId === id) {
            this.appState.editingDecoId = null;
            this._hideDecoMiniEditor?.();
        }
        this._pushHistory('删除装饰');
        this._saveAll(true);
    },

    // ===== 画布尺寸设置 =====

    _setCanvasBounds(wall, width, height, label) {
        document.getElementById('canvas-width-input').value = width;
        document.getElementById('canvas-height-input').value = height;
        if (wall.canvasBounds?.width === width && wall.canvasBounds?.height === height) return;
        wall.canvasBounds = { width, height };
        this._invalidatePageSnapshot(wall, wall.currentPageId);
        this.renderCanvasBounds();
        this.updateCanvas();
        this._pushHistory(label);
        this._saveAll(true);
    },

    applyCanvasSize() {
        const wall = this.getCurrentWall();
        if (!wall || !wall.canvasBounds) return;

        const widthInput = document.getElementById('canvas-width-input');
        const heightInput = document.getElementById('canvas-height-input');
        if (!widthInput || !heightInput) return;

        const newW = Math.max(500, parseInt(widthInput.value) || 3000);
        const newH = Math.max(500, parseInt(heightInput.value) || 2000);

        this._setCanvasBounds(wall, newW, newH, '修改画布尺寸');
        this.showNotification(`画布尺寸已调整为 ${newW} × ${newH}`, 'success');
    },

    autoFitCanvasSize() {
        const wall = this.getCurrentWall();
        if (!wall) return;

        const elements = [
            ...(wall.photos || []),
            ...(wall.nodes || []),
            ...(wall.bgDecorations || [])
        ];

        if (elements.length === 0) {
            this.showNotification('画布为空，保持默认尺寸', 'info');
            return;
        }

        // 左上角原点固定，按最远边缘计算尺寸，保留已有留白。
        const maxX = Math.max(...elements.map(e => e.position.x + (e.size?.width || 200)));
        const maxY = Math.max(...elements.map(e => e.position.y + (e.size?.height || 150)));

        const padding = 200;
        const newW = Math.max(500, Math.ceil(maxX + padding));
        const newH = Math.max(500, Math.ceil(maxY + padding));

        this._setCanvasBounds(wall, newW, newH, '自适应画布尺寸');
        this.showNotification(`画布已自适应为 ${newW} × ${newH}`, 'success');
    },
});
