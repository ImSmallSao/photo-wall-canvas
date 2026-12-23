import { app } from './state.js';

Object.assign(app, {
    // ===== 锁管理 =====

    async acquireLock(wallId) {
        try {
            const res = await fetch('api/lock.php', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ wallId, action: 'acquire' })
            });
            const result = await res.json();
            if (result.success) {
                if (this.currentWallId !== wallId) {
                    await this.releaseLock(wallId);
                    return { success: false };
                }
                this._currentLock = { wallId, ...result.lock };
                this._startLockRenewal(wallId);
                return { success: true, lock: result.lock };
            }
            return { success: false, lockedBy: result.lockedBy, lock: result.lock };
        } catch (e) {
            console.warn('申请锁失败:', e);
            return { success: false, error: e.message };
        }
    },

    async renewLock(wallId) {
        const renewing = this._currentLock;
        if (!this._currentLock || this._currentLock.wallId !== wallId) return;
        try {
            const res = await fetch('api/lock.php', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ wallId, action: 'renew' })
            });
            const result = await res.json();
            if (renewing !== this._currentLock) return;
            if (result.success) {
                this._currentLock = { wallId, ...result.lock };
            } else {
                // 续期失败，锁可能已丢失
                this._currentLock = null;
                this._stopLockRenewal();
                this.showNotification('编辑锁已过期，请刷新页面重试', 'warning');
                this.switchToViewMode();
            }
        } catch (e) {
            console.warn('续期锁失败:', e);
        }
    },

    async releaseLock(wallId) {
        if (!wallId) {
            wallId = this._currentLock?.wallId;
        }
        if (!wallId) return;
        const releasing = this._currentLock;
        try {
            await fetch('api/lock.php', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ wallId, action: 'release' }),
                keepalive: true
            });
        } catch (e) {
            console.warn('释放锁失败:', e);
        } finally {
            if (this._currentLock === releasing && releasing?.wallId === wallId) {
                this._currentLock = null;
                this._stopLockRenewal();
            }
        }
    },

    async checkWallLock(wallId) {
        try {
            const res = await fetch(`api/lock.php?wallId=${encodeURIComponent(wallId)}`);
            return await res.json();
        } catch (e) {
            console.warn('查询锁状态失败:', e);
            return { locked: false, canEdit: true };
        }
    },

    _startLockRenewal(wallId) {
        this._stopLockRenewal();
        this._lockRenewTimer = setInterval(() => {
            this.renewLock(wallId);
        }, this._lockRenewInterval);
    },

    _stopLockRenewal() {
        if (this._lockRenewTimer) {
            clearInterval(this._lockRenewTimer);
            this._lockRenewTimer = null;
        }
    },

    // ===== 查看者同步 =====

    startViewerSync() {
        this.stopViewerSync();
        const wall = this.getCurrentWall();
        if (!wall) return;
        const wallId = wall.id;
        const currentVersion = this._wallVersions[wallId] ?? 0;
        this._isViewerSyncing = true;
        this._updateSyncBanner(true);
        this._doViewerPoll(wallId, currentVersion);
    },

    stopViewerSync() {
        this._pollController?.abort();
        this._isViewerSyncing = false;
        if (this._syncPollTimer) {
            clearTimeout(this._syncPollTimer);
            this._syncPollTimer = null;
        }
        this._updateSyncBanner(false);
    },

    _doViewerPoll(wallId, sinceWallVersion) {
        if (!this._isViewerSyncing || this.currentWallId !== wallId) return;

        const controller = this._pollController = new AbortController();
        const active = () => !controller.signal.aborted && this._isViewerSyncing && this.currentWallId === wallId;
        const retry = () => {
            if (active()) this._syncPollTimer = setTimeout(() => this._doViewerPoll(wallId, sinceWallVersion), this._syncPollInterval);
        };
        if (document.hidden || this._dirty) return retry();
        fetch(`api/wall-data.php?wallId=${encodeURIComponent(wallId)}&sinceWallVersion=${sinceWallVersion}`, {signal: controller.signal})
            .then(async res => {
                if (!active()) return;
                if (res.status === 404 || res.status === 401) {
                    this.stopViewerSync();
                    this.showNotification(res.status === 404 ? '照片墙已删除，请重新加载' : '请重新登录', 'warning');
                    return;
                }
                if (res.status === 204) {
                    // 无变化，继续轮询
                    this._syncPollTimer = setTimeout(() => {
                        this._doViewerPoll(wallId, sinceWallVersion);
                    }, this._syncPollInterval);
                    return;
                }
                if (!res.ok) {
                    throw new Error(`HTTP ${res.status}`);
                }
                const data = await res.json();
                if (!active() || this._dirty) return retry();
                if (data.wall) {
                    // 全量保存依赖全局版本，必须同时更新其余墙。
                    if (data.version !== this._serverVersion) {
                        const response = await fetch('api/wall-data.php', {signal: controller.signal, cache: 'no-store'});
                        if (!response.ok) throw new Error('同步失败');
                        const full = await response.json();
                        if (!active() || this._dirty) return retry();
                        const current = this.getCurrentWall();
                        data.wall = full.walls.find(w => w.id === wallId);
                        if (!data.wall) return retry();
                        this.walls = full.walls.map(w => {
                            if (w.id === wallId) return current;
                            if (!w.pages) this._migrateWallToPages(w);
                            this._ensurePageProxy(w);
                            return w;
                        });
                        this._baseline = null;
                        this._serverVersion = full.version;
                        this._wallVersions = full.wallVersions || {};
                        data.wallVersion = this._wallVersions[wallId];
                    }
                    this._onViewerDataUpdated(data.wall, data.wallVersion);
                    // 更新版本号后继续轮询
                    const newVersion = data.wallVersion ?? sinceWallVersion;
                    this._wallVersions[wallId] = newVersion;
                    this._syncPollTimer = setTimeout(() => {
                        this._doViewerPoll(wallId, newVersion);
                    }, this._syncPollInterval);
                }
            })
            .catch(err => {
                if (!active()) return;
                console.warn('同步轮询失败:', err);
                this._syncPollTimer = setTimeout(() => {
                    this._doViewerPoll(wallId, sinceWallVersion);
                }, this._syncPollInterval);
            });
    },

    _onViewerDataUpdated(wallData, newVersion) {
        const wall = this.walls.find(w => w.id === wallData.id);
        if (!wall) return;

        // 保存当前选中状态
        const selectedPhotoId = this.appState.selectedPhotoId;
        const selectedNodeId = this.appState.selectedNodeId;
        const editingPhotoId = this.appState.editingPhotoId;

        // 保存当前视口（画布状态）
        const savedCanvas = { ...this.canvasState };

        // 静默合并数据（保留当前墙的画布状态，不覆盖）
        if (wallData.pages && wallData.pages.length > 0) {
            const savedCurrentPageId = wall.currentPageId;
            wall.pages = wallData.pages;
            if (!wall.pages.some(p => p.id === savedCurrentPageId)) {
                wall.currentPageId = wall.pages[0]?.id;
            }
            wall._pageProxyBound = false;
            this._ensurePageProxy(wall);
        } else {
            wall.photos = wallData.photos || [];
            wall.nodes = wallData.nodes || [];
            wall.connections = wallData.connections || [];
        }
        // 不覆盖 wall.canvasState，保留查看者自己的视图

        // 增量更新 DOM（不丢失选中状态）
        this._invalidateAllPageSnapshots?.(wall);
        this.renderBgDecorations();
        this.renderPageNav();
        this.renderPhotos();
        this.renderNodes();
        this.renderConnections();

        // 恢复选中状态
        if (selectedPhotoId) {
            const photoEl = document.querySelector(`.photo-item[data-id="${selectedPhotoId}"]`);
            if (photoEl) photoEl.classList.add('selected');
            this.appState.selectedPhotoId = photoEl ? selectedPhotoId : null;
        }
        if (selectedNodeId) {
            const nodeEl = document.querySelector(`.node[data-node-id="${selectedNodeId}"]`);
            if (nodeEl) nodeEl.classList.add('selected');
            this.appState.selectedNodeId = nodeEl ? selectedNodeId : null;
        }
        if (editingPhotoId) {
            const photoEl = document.querySelector(`.photo-item[data-id="${editingPhotoId}"]`);
            if (photoEl) photoEl.classList.add('editing');
            this.appState.editingPhotoId = photoEl ? editingPhotoId : null;
        }

        // 恢复视口（不跳转到编辑者的视图）
        this.canvasState = savedCanvas;
        this.updateCanvas();

        // 更新墙列表（锁图标可能变化）
        this.renderWallList();

        this.showNotification('照片墙已同步最新内容', 'info');
    },

    _updateSyncBanner(show) {
        let banner = document.getElementById('sync-banner');
        if (!show) {
            if (banner) banner.style.display = 'none';
            return;
        }
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'sync-banner';
            banner.className = 'sync-banner';
            banner.innerHTML = '<i class="fas fa-sync-alt fa-spin"></i> 正在同步编辑者的修改...';
            document.body.appendChild(banner);
        }
        banner.style.display = 'flex';
    },

});
