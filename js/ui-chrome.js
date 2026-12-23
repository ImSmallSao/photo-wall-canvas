import { app } from './state.js';

Object.assign(app, {
    // ===== UI更新函数 =====

    updateCanvasInfo() {
        const { scale, offset } = this.canvasState;

        // 更新缩放级别
        if (this.elements.zoomLevel) {
            this.elements.zoomLevel.textContent = `${(scale || 1).toFixed(2)}x`;
        }

        // 更新画布位置
        if (this.elements.canvasPosition) {
            this.elements.canvasPosition.textContent = `(${Math.round(offset?.x || 0)}, ${Math.round(offset?.y || 0)})`;
        }

        // 更新视口大小
        if (this.elements.viewportSize) {
            const wrapperRect = this.getWrapperRect();
            this.elements.viewportSize.textContent = `${Math.round(wrapperRect.width)}×${Math.round(wrapperRect.height)}`;
        }

        this.updateCanvasHint();
    },

    // 根据输入设备类型切换画布状态栏提示
    updateCanvasHint() {
        const hintEl = this.elements.canvasHint;
        if (!hintEl) return;

        const isCoarse = window.matchMedia('(any-pointer: coarse)').matches;
        if (isCoarse) {
            hintEl.innerHTML = '<i class="fas fa-hand-pointer"></i> 单指拖拽 • 双指缩放 • 长按编辑';
        } else {
            hintEl.innerHTML = '<i class="fas fa-mouse-pointer"></i> 拖拽平移 • 滚轮缩放 • 双击编辑';
        }
    },

    updateUI() {
        const isBgEditorOpen = this.elements.bgDecorationEditorPanel?.style.display === 'block';

        // 更新模式按钮状态（查看/编辑/背景编辑 三者互斥）
        if (this.elements.viewMode) {
            this.elements.viewMode.classList.toggle('active', !this.appState.isEditMode && !isBgEditorOpen);
        }
        if (this.elements.editMode) {
            this.elements.editMode.classList.toggle('active', this.appState.isEditMode && !isBgEditorOpen);
        }
        if (this.elements.bgDecorationBtn) {
            this.elements.bgDecorationBtn.classList.toggle('active', isBgEditorOpen);
        }

        // 空状态提示：始终隐藏
        const emptyState = this.elements.canvasEmptyState;
        if (emptyState) {
            emptyState.style.display = 'none';
        }

        // 移动端底部工具栏状态同步
        const bottomBar = this.elements.mobileBottomBar;
        if (bottomBar) {
            const viewBtn = bottomBar.querySelector('#mobile-view-mode');
            const editBtn = bottomBar.querySelector('#mobile-edit-mode');
            if (viewBtn) viewBtn.classList.toggle('active', !this.appState.isEditMode && !isBgEditorOpen);
            if (editBtn) editBtn.classList.toggle('active', this.appState.isEditMode && !isBgEditorOpen);
        }
    },


    // ===== 主题切换功能 =====

    initTheme() {
        const saved = localStorage.getItem('photo-wall-theme');
        const theme = saved === 'light' ? 'light' : 'dark';
        this.applyTheme(theme);
    },

    applyTheme(theme) {
        this.appState.currentTheme = theme;
        // 切换前禁用所有 CSS 过渡，确保颜色瞬间同步变化
        document.body.classList.add('no-transition');
        document.body.setAttribute('data-theme', theme);
        localStorage.setItem('photo-wall-theme', theme);
        // 下一帧恢复过渡，不影响 hover 等交互效果
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                document.body.classList.remove('no-transition');
            });
        });

        // 更新按钮图标
        const btn = this.elements.themeToggle;
        if (btn) {
            const icon = btn.querySelector('i');
            if (icon) {
                icon.className = theme === 'dark' ? 'fas fa-moon' : 'fas fa-sun';
            }
        }
    },

    toggleTheme() {
        const newTheme = this.appState.currentTheme === 'dark' ? 'light' : 'dark';
        this.applyTheme(newTheme);
    },

    // ===== 移动端侧边栏切换 =====

    toggleMobileSidebar() {
        const sidebar = document.querySelector('.sidebar-left');
        if (!sidebar) return;
        const isOpen = sidebar.classList.toggle('mobile-open');

        // 创建或切换遮罩
        let overlay = document.querySelector('.sidebar-overlay');
        if (isOpen) {
            if (!overlay) {
                overlay = document.createElement('div');
                overlay.className = 'sidebar-overlay';
                overlay.addEventListener('click', () => this.toggleMobileSidebar());
                document.body.appendChild(overlay);
            }
            overlay.classList.add('active');
        } else if (overlay) {
            overlay.classList.remove('active');
        }
    },

    // 切换到查看模式
    async switchToViewMode() {
        // 如果背景编辑器打开，先关闭它
        if (this.elements.bgDecorationEditorPanel?.style.display === 'block') {
            this.closeBgDecorationEditor();
        }

        this.appState.isEditMode = false;
        this.exitDecoEditMode();
        this.cancelConnection();
        this.clearSelection();
        this.updateUI();

        document.body.classList.remove('edit-mode');

        // 重新渲染照片(切换到查看模式UI-翻转卡片)
        this.renderPhotos();
        this.renderNodes();
        this.renderBgDecorations();

        // 释放当前墙的编辑锁
        const wall = this.getCurrentWall();
        if (wall) {
            await this.releaseLock(wall.id);
        }

        // 更新 BGM 播放器编辑模式 UI
        this.updateBgmEditModeUI();

    },

    // 清除选中状态
    clearSelection() {
        // 清除照片选中状态
        if (this.appState.selectedPhotoId) {
            const prevPhoto = document.querySelector(`.photo-item[data-id="${this.appState.selectedPhotoId}"]`);
            if (prevPhoto) {
                prevPhoto.classList.remove('selected');
            }
            this.appState.selectedPhotoId = null;
        }

        // 清除照片编辑状态
        if (this.appState.editingPhotoId) {
            const prevEditingPhoto = document.querySelector(`.photo-item[data-id="${this.appState.editingPhotoId}"]`);
            if (prevEditingPhoto) {
                prevEditingPhoto.classList.remove('editing');
            }
            this.appState.editingPhotoId = null;
        }

        // 清除节点选中状态
        if (this.appState.selectedNodeId) {
            const prevNode = document.querySelector(`.node[data-node-id="${this.appState.selectedNodeId}"]`);
            if (prevNode) {
                prevNode.classList.remove('selected');
            }
            this.appState.selectedNodeId = null;
        }

        // 清除多选状态
        this._clearMultiSelect();

        // 清除连线选中状态
        if (this.appState.selectedConnectionId) {
            this.closeConnectionEditor();
        }

        // 关闭编辑面板
        this.closeEditor();
        this.closeNodeEditor();

        // 重新渲染以更新UI
        this.renderPhotos();
        this.renderNodes();
    },

    // 切换到编辑模式
    async switchToEditMode(photoId = null) {
        const wall = this.getCurrentWall();
        if (!wall) return;

        // 如果背景编辑器打开，先关闭它
        if (this.elements.bgDecorationEditorPanel?.style.display === 'block') {
            this.closeBgDecorationEditor();
        }

        // 尝试获取当前墙的编辑锁
        const lockResult = this._currentLock?.wallId === wall.id
            ? { success: true } : await this.acquireLock(wall.id);
        if (this.currentWallId !== wall.id) return;
        if (!lockResult.success) {
            this.showNotification(`无法进入编辑模式：${lockResult.lockedBy ?? '其他用户'} 正在编辑此墙`, 'warning');
            return;
        }

        this.stopViewerSync();
        this.appState.isEditMode = true;
        document.body.classList.add('edit-mode');

        // 先设置 editingPhotoId，让 renderPhotos 时就能渲染内联编辑控件
        if (photoId) {
            this.appState.editingPhotoId = photoId;
            this.appState.selectedPhotoId = photoId;
        }

        this.updateUI();

        // 重新渲染照片(切换到编辑模式UI)
        this.renderPhotos();
        this.renderNodes();
        this.renderBgDecorations();

        // 更新 BGM 播放器编辑模式 UI
        this.updateBgmEditModeUI();

        // 如果提供了photoId,打开编辑面板
        if (photoId) {
            this.openEditor(photoId);
        }

        // 移动端：进入编辑模式时关闭侧边栏
        const sidebar = document.querySelector('.sidebar-left');
        if (sidebar && sidebar.classList.contains('mobile-open')) {
            this.toggleMobileSidebar();
        }

    },

});
