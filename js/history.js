import { baseline } from './wall-delta.js';
import { app } from './state.js';

Object.assign(app, {
    // ===== 撤销/重做系统（每页独立历史栈）=====

    // 获取当前页的历史对象
    _getPageHistory() {
        const page = this.getCurrentPage();
        if (!page) {
            // HIGH 5.2: 没有当前页时返回空历史对象，避免污染全局 _history
            return { stack: [], index: -1, maxDepth: 30, isRestoring: false };
        }
        if (!page._history) {
            page._history = {
                stack: [],
                index: -1,
                maxDepth: 30,
                isRestoring: false
            };
        }
        return page._history;
    },

    // 记录当前状态到历史栈（在数据变更后调用，记录操作完成后的状态）
    _pushHistory(actionName) {
        const h = this._getPageHistory();
        if (h.isRestoring) return;

        const page = this.getCurrentPage();
        if (!page) return;
        const snapshot = JSON.stringify(page, (key, value) => key.startsWith('_') ? undefined : value);
        if (h.stack[h.index]?.snapshot === snapshot) return;
        h.stack.length = h.index + 1;
        h.stack.push({ snapshot, action: actionName || '操作' });

        // 限制历史深度
        if (h.stack.length > h.maxDepth) {
            h.stack.shift();
        } else {
            h.index++;
        }

        this._updateUndoRedoButtons();
    },

    // 撤销
    undo() {
        const h = this._getPageHistory();
        if (h.index <= 0) {
            this.showNotification('没有可撤销的操作', 'info');
            return;
        }
        h.index--;
        this._restoreHistory(h.index);
        this.showNotification(`已撤销：${h.stack[h.index + 1].action}`, 'success');
    },

    // 重做
    redo() {
        const h = this._getPageHistory();
        if (h.index >= h.stack.length - 1) {
            this.showNotification('没有可重做的操作', 'info');
            return;
        }
        h.index++;
        this._restoreHistory(h.index);
        this.showNotification(`已重做：${h.stack[h.index].action}`, 'success');
    },

    // 恢复到指定历史状态（CRITICAL 5.1: 只回退当前页内容，保留其他页不变）
    _restoreHistory(index) {
        const h = this._getPageHistory();
        const state = h.stack[index];
        if (!state) return;

        h.isRestoring = true;

        // 找到当前墙和当前页
        const currentWall = this.getCurrentWall();
        const currentPage = this.getCurrentPage();
        if (!currentWall || !currentPage) {
            h.isRestoring = false;
            return;
        }

        const restored = JSON.parse(state.snapshot);
        for (const key of Object.keys(currentPage)) {
            if (key !== '_history') delete currentPage[key];
        }
        Object.assign(currentPage, restored);

        // HIGH 5.4: 清理选中状态（含装饰编辑上下文）
        this.appState.selectedPhotoId = null;
        this.appState.selectedNodeId = null;
        this.appState.selectedConnectionId = null;
        this.appState.editingPhotoId = null;
        this.appState.editingNodeId = null;
        this.appState.editingDecoId = null;
        this.appState.decorationEditMode = false;
        this.appState.decorationEditTarget = null;
        this.appState.editingPhotoIdForDeco = null;
        this.appState.editingNodeIdForDeco = null;
        this._clearEditorPanels();

        // 重新触发 page proxy 重新指向
        this._ensurePageProxy(currentWall);
        // HIGH 3.6: 让当前页缓存失效
        if (this._invalidatePageSnapshot) this._invalidatePageSnapshot(currentWall, currentPage.id);

        // 重新渲染当前页
        this.clearCanvas();
        this.renderCanvasBounds();
        this.renderBgDecorations();
        this.renderPhotos();
        this.renderNodes();
        this.renderConnections();
        this.updateCanvas();
        this.updateUI();
        this.renderWallList();
        this.renderPageNav();
        this._updateUndoRedoButtons();

        this._saveAll(true);
        h.isRestoring = false;
    },

    // 更新撤销/重做按钮状态
    _updateUndoRedoButtons() {
        const h = this._getPageHistory();
        const undoBtn = document.getElementById('undo-btn');
        const redoBtn = document.getElementById('redo-btn');
        if (undoBtn) undoBtn.disabled = h.index <= 0;
        if (redoBtn) redoBtn.disabled = h.index >= h.stack.length - 1;
    },

    // 清除所有编辑器面板
    _clearEditorPanels() {
        this.closeEditor();
        this.closeNodeEditor();
        this.closeConnectionEditor();
    },

    _saveAll(immediate = false) {
        if (this.appState.isPreviewMode || this._isApplyingRemoteUpdate) return;
        clearTimeout(this._retryTimer);
        clearTimeout(this._saveDebounceTimer);
        this._dirty = true;
        this._editRevision = (this._editRevision || 0) + 1;
        const flush = () => {
            this._saveDebounceTimer = null;
            if (this._saveInProgress) {
                this._savePending = true;
                return;
            }
            return this.saveToServer();
        };
        if (immediate) return flush();
        this._saveStatus('待保存');
        this._saveDebounceTimer = setTimeout(flush, 300);
    },

    async loadFromServer() {
        this._supportsPagePatch = false;
        let draft;
        try { draft = JSON.parse(localStorage.getItem(this._draftKey())); } catch {}
        let data;
        try {
            const res = await fetch('api/wall-data.php', {cache: 'no-store'});
            if (!res.ok) throw new Error('HTTP ' + res.status);
            data = await res.json();
            this._supportsPagePatch = res.headers.get('X-Wall-Patch') === 'pages-v1';
            if (!Array.isArray(data.walls)) throw new Error('照片墙格式错误');
        } catch (error) {
            if (!Array.isArray(draft?.walls)) {
                this._saveStatus('读取失败 · 点击重新加载', () => location.reload());
                throw error;
            }
            data = draft;
            this._saveStatus('本地副本 · 点击重新加载', () => location.reload());
        }
        if (draft?.dirty && Array.isArray(draft.walls)) {
            if (data === draft || confirm('发现未同步的本地草稿，是否恢复？取消将下载草稿并打开服务器版本。')) {
                this._conflict = data.version !== draft.version;
                data = draft;
                this._dirty = true;
                this._saveStatus(this._conflict ? '版本冲突 · 导出并重新加载' : '已恢复草稿 · 点击同步',
                    () => this._conflict ? this._resolveConflict() : this._saveAll(true));
            } else {
                this.exportJson(draft);
            }
        }
        this.walls = data.walls;
        this.currentWallId = data.walls.some(w => w.id === data.currentWallId) ? data.currentWallId : data.walls[0]?.id;
        this._serverVersion = data.version ?? 1;
        this._wallVersions = data.wallVersions || {};
        this.migrateWallData();
        for (const wall of this.walls) {
            if (!wall.pages) this._migrateWallToPages(wall);
            wall.pages.forEach(page => delete page._history);
            this._ensurePageProxy(wall);
        }
        this._baseline = data.dirty ? null : baseline(this._serializeWalls());
    },

    migrateWallData() {
        this.walls.forEach(wall => {
            // 如果没有 isMainWall 字段，根据是否有 parentWallId 判断
            if (wall.isMainWall === undefined) {
                wall.isMainWall = !wall.parentWallId;
            }
            // 如果没有 mainWallId，设置为主墙自身
            if (!wall.mainWallId) {
                if (wall.isMainWall) {
                    wall.mainWallId = wall.id;
                } else if (wall.parentWallId) {
                    // 尝试从父墙获取主墙ID
                    const parent = this.walls.find(w => w.id === wall.parentWallId);
                    wall.mainWallId = parent ? (parent.mainWallId || parent.id) : wall.id;
                }
            }
            // 节点 rotation 迁移：旧数据没有的设为 0
            (wall.pages || [wall]).flatMap(p => p.nodes || []).forEach(node => {
                if (node.rotation === undefined || node.rotation === null) {
                    node.rotation = 0;
                }
            });
            // 照片 aspectRatio 和 notes 迁移
            (wall.pages || [wall]).flatMap(p => p.photos || []).forEach(photo => {
                if (!photo.aspectRatio && photo.size?.width && photo.size?.height) {
                    photo.aspectRatio = photo.size.width / photo.size.height;
                }

                if (!photo.notes && photo.message) {
                    photo.notes = [{
                        userId: 'legacy',
                        username: '历史备注',
                        text: photo.message,
                        createdAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString()
                    }];
                }
            });
        });
        // 迁移 canvasBounds（有限画布）
        this.migrateCanvasBounds();
    },

});
