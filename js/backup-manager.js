import { app } from './state.js';
import { escapeHtml } from './utils.js';

Object.assign(app, {
    // ===== 历史版本管理 =====

    toggleBackupPanel() {
        const section = this.elements.backupToggle?.closest('.backup-section');
        if (!section) return;
        section.classList.toggle('collapsed');
    },

    async loadBackups() {
        try {
            const res = await fetch('api/backups.php');
            const data = await res.json();
            if (data.success) {
                this.renderBackups(data.backups || []);
            } else {
                this.renderBackups([]);
            }
        } catch (err) {
            console.warn('加载历史版本失败:', err);
            this.renderBackups([]);
        }
    },

    async loadTrash() {
        try {
            const res = await fetch('api/backups.php?trash=1');
            const data = await res.json();
            if (data.success) {
                this.renderTrash(data.backups || []);
            } else {
                this.renderTrash([]);
            }
        } catch (err) {
            console.warn('加载回收站失败:', err);
            this.renderTrash([]);
        }
    },

    renderBackups(backups) {
        const container = this.elements.backupList;
        const emptyEl = this.elements.backupEmpty;
        if (!container) return;

        container.innerHTML = '';
        const total = backups.reduce((sum, b) => sum + b.size, 0);
        document.getElementById('backup-summary').textContent = backups.length + ' 个版本 · ' + this._formatBytes(total);

        if (backups.length === 0) {
            container.style.display = 'none';
            if (emptyEl) emptyEl.style.display = '';
            return;
        }

        container.style.display = '';
        if (emptyEl) emptyEl.style.display = 'none';

        backups.forEach(b => {
            const el = document.createElement('div');
            el.className = 'backup-item' + (b.type === 'marked' ? ' marked' : '');

            const nameHtml = b.type === 'marked'
                ? `<span class="marked-badge">标记</span> ${escapeHtml(b.filename.replace(/^wall-data-MARKED-/, '').replace(/-\d{8}-\d{6}\.json$/, ''))}`
                : escapeHtml(b.date);

            el.innerHTML = `
                <div class="backup-item-header">
                    <span class="backup-item-name">${nameHtml}</span>
                    <span class="backup-item-size">${this._formatBytes(b.size)}</span>
                </div>
                <div class="backup-item-actions">
                    <button title="预览"><i class="fas fa-eye"></i> 预览</button>
                    <button title="恢复"><i class="fas fa-undo"></i> 恢复</button>
                    <button class="danger" title="移到回收站"><i class="fas fa-trash"></i></button>
                </div>
            `;

            const [previewBtn, restoreBtn, deleteBtn] = el.querySelectorAll('button');
            previewBtn.addEventListener('click', () => this.previewBackup(b.filename));
            restoreBtn.addEventListener('click', () => this.restoreBackup(b.filename));
            deleteBtn.addEventListener('click', () => this.trashBackup(b.filename));

            container.appendChild(el);
        });
    },

    renderTrash(backups) {
        const container = this.elements.trashList;
        const emptyEl = this.elements.trashEmpty;
        if (!container) return;

        container.innerHTML = '';

        if (backups.length === 0) {
            container.style.display = 'none';
            if (emptyEl) emptyEl.style.display = '';
            return;
        }

        container.style.display = '';
        if (emptyEl) emptyEl.style.display = 'none';

        backups.forEach(b => {
            const el = document.createElement('div');
            el.className = 'backup-item' + (b.type === 'marked' ? ' marked' : '');

            const nameHtml = b.type === 'marked'
                ? `<span class="marked-badge">标记</span> ${escapeHtml(b.filename.replace(/^wall-data-MARKED-/, '').replace(/-\d{8}-\d{6}\.json$/, ''))}`
                : escapeHtml(b.date);

            el.innerHTML = `
                <div class="backup-item-header">
                    <span class="backup-item-name">${nameHtml}</span>
                    <span class="backup-item-size">${this._formatBytes(b.size)}</span>
                </div>
                <div class="backup-item-actions">
                    <button title="从回收站恢复"><i class="fas fa-undo"></i> 恢复</button>
                    <button class="danger" title="彻底删除"><i class="fas fa-trash-alt"></i> 彻底删除</button>
                </div>
            `;

            const [restoreBtn, deleteBtn] = el.querySelectorAll('button');
            restoreBtn.addEventListener('click', () => this.restoreFromTrash(b.filename));
            deleteBtn.addEventListener('click', () => this.permanentlyDeleteBackup(b.filename));

            container.appendChild(el);
        });
    },

    switchBackupTab(tab) {
        this.appState.backupActiveTab = tab || 'backups';

        const tabs = this.elements.backupTabs?.querySelectorAll('.backup-tab');
        tabs?.forEach(t => {
            t.classList.toggle('active', t.dataset.tab === this.appState.backupActiveTab);
        });

        const isTrash = this.appState.backupActiveTab === 'trash';
        document.getElementById('backup-summary').hidden = isTrash;

        if (this.elements.backupList) this.elements.backupList.style.display = isTrash ? 'none' : '';
        if (this.elements.backupEmpty) this.elements.backupEmpty.style.display = 'none';
        if (this.elements.trashList) this.elements.trashList.style.display = isTrash ? '' : 'none';
        if (this.elements.trashEmpty) this.elements.trashEmpty.style.display = 'none';

        if (isTrash) {
            this.loadTrash();
        } else {
            this.loadBackups();
        }
    },

    promptMarkVersion() {
        if (this.appState.isPreviewMode) {
            this.showNotification('预览模式下无法标记版本', 'warning');
            return;
        }
        const name = prompt('请输入版本名称（如：上线前、重要节点）：');
        if (name && name.trim()) {
            this.markVersion(name.trim());
        }
    },

    async markVersion(name) {
        try {
            const res = await fetch('api/backups.php', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'mark', name })
            });
            const data = await res.json();
            if (data.success) {
                this.showNotification('版本已标记', 'success');
                this.loadBackups();
            } else {
                this.showNotification(data.error || '标记失败', 'error');
            }
        } catch (err) {
            this.showNotification('标记版本失败', 'error');
        }
    },

    async restoreBackup(filename) {
        if (this._dirty || this._saveInProgress) {
            this.showNotification('请先保存当前修改或处理版本冲突', 'warning');
            return;
        }
        if (!confirm(`确定要恢复到 "${filename}" 吗？\n\n当前数据将被覆盖，此操作不可撤销。`)) {
            return;
        }
        try {
            const res = await fetch('api/backups.php', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'restore', filename })
            });
            const data = await res.json();
            if (data.success) {
                this.showNotification('恢复成功，正在重新加载...', 'success');
                // 重新加载数据
                await this.loadFromServer();
                // 重置状态
                this.appState.selectedPhotoId = null;
                this.appState.selectedNodeId = null;
                this.appState.selectedConnectionId = null;
                this.appState.editingPhotoId = null;
                this.appState.editingNodeId = null;
                this._clearEditorPanels();
                this._history.stack = [];
                this._history.index = -1;
                this._pushHistory('初始状态');
                this._updateUndoRedoButtons();
                this.renderWallList();
                if (this.currentWallId) {
                    this.switchWall(this.currentWallId);
                } else if (this.walls.length > 0) {
                    this.currentWallId = this.walls[0].id;
                    this.switchWall(this.currentWallId);
                }
                this.loadBackups();
            } else {
                this.showNotification(data.error || '恢复失败', 'error');
            }
        } catch (err) {
            this.showNotification('恢复备份失败', 'error');
        }
    },

    async trashBackup(filename) {
        if (!confirm(`确定要将 "${filename}" 移到回收站吗？\n\n你可以在回收站中恢复或彻底删除它。`)) {
            return;
        }
        try {
            const res = await fetch('api/backups.php', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'trash', filename })
            });
            const data = await res.json();
            if (data.success) {
                this.showNotification('已移到回收站', 'success');
                this.loadBackups();
            } else {
                this.showNotification(data.error || '操作失败', 'error');
            }
        } catch (err) {
            this.showNotification('移到回收站失败', 'error');
        }
    },

    async restoreFromTrash(filename) {
        if (!confirm(`确定要从回收站恢复 "${filename}" 吗？`)) {
            return;
        }
        try {
            const res = await fetch('api/backups.php', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'restoreFromTrash', filename })
            });
            const data = await res.json();
            if (data.success) {
                this.showNotification('已从回收站恢复', 'success');
                this.loadTrash();
            } else {
                this.showNotification(data.error || '恢复失败', 'error');
            }
        } catch (err) {
            this.showNotification('从回收站恢复失败', 'error');
        }
    },

    async permanentlyDeleteBackup(filename) {
        if (!confirm(`警告：彻底删除后无法恢复！\n\n确定要彻底删除 "${filename}" 吗？`)) {
            return;
        }
        try {
            const res = await fetch('api/backups.php', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'permanentDelete', filename })
            });
            const data = await res.json();
            if (data.success) {
                this.showNotification('已彻底删除', 'success');
                this.loadTrash();
            } else {
                this.showNotification(data.error || '删除失败', 'error');
            }
        } catch (err) {
            this.showNotification('彻底删除失败', 'error');
        }
    },

    async previewBackup(filename) {
        try {
            // backups.php GET 返回的是列表，不返回单个文件内容
            // 改为直接读取备份文件内容
            const fileRes = await fetch(`data/backups/${encodeURIComponent(filename)}`);
            if (!fileRes.ok) throw new Error('File not found');
            const data = await fileRes.json();

            // 进入预览模式
            this.appState.isPreviewMode = true;
            document.body.classList.add('preview-mode');

            // 保存当前真实状态
            this._realWalls = JSON.parse(JSON.stringify(this.walls));
            this._realCurrentWallId = this.currentWallId;
            this._realCollapsedWallIds = [...this.appState.collapsedWallIds];

            // 加载备份数据到内存（不保存）
            this.walls = data.walls || [];
            this.currentWallId = data.currentWallId || null;
            if (data.appState?.collapsedWallIds) {
                this.appState.collapsedWallIds = data.appState.collapsedWallIds;
            }

            // 更新UI
            if (this.elements.previewBanner) {
                this.elements.previewBanner.style.display = '';
                if (this.elements.previewVersionName) {
                    this.elements.previewVersionName.textContent = filename;
                }
            }

            this.renderWallList();
            if (this.currentWallId) {
                this.switchWall(this.currentWallId);
            } else if (this.walls.length > 0) {
                this.currentWallId = this.walls[0].id;
                this.switchWall(this.currentWallId);
            }

            this.showNotification('已进入预览模式（只读）', 'info');
        } catch (err) {
            this.showNotification('加载备份预览失败', 'error');
        }
    },

    exitPreviewMode() {
        if (!this.appState.isPreviewMode) return;

        // 恢复真实状态
        this.walls = this._realWalls;
        this.currentWallId = this._realCurrentWallId;
        this.appState.collapsedWallIds = this._realCollapsedWallIds;
        delete this._realWalls;
        delete this._realCurrentWallId;
        delete this._realCollapsedWallIds;

        this.appState.isPreviewMode = false;
        document.body.classList.remove('preview-mode');

        if (this.elements.previewBanner) {
            this.elements.previewBanner.style.display = 'none';
        }

        this.renderWallList();
        if (this.currentWallId) {
            this.switchWall(this.currentWallId);
        } else if (this.walls.length > 0) {
            this.currentWallId = this.walls[0].id;
            this.switchWall(this.currentWallId);
        }

        this.showNotification('已退出预览模式', 'success');
    },

    _formatBytes(bytes) {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
    },

    _escapeHtml(str) {
        const div = document.createElement('div');
        div.textContent = String(str);
        return div.innerHTML;
    },

});
