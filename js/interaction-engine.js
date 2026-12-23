import {usedMaterial} from './materials.js';
import {endpoint, indexPage} from './curve.js';
import {move} from './strand-motion.js';
import { canvasShortcut } from './canvas-shortcuts.js';
import { app } from './state.js';
import { debounce } from './utils.js';

Object.assign(app, {
    // ===== 事件监听器 =====

    initEventListeners() {
        // 拖动结束时浏览器仍可能派发 click，在它触发编辑器或选中逻辑前拦截。
        const wrapper = this.elements.canvasWrapper;
        wrapper.addEventListener('mousedown', () => { this._canvasPanned = false; }, true);
        wrapper.addEventListener('click', e => {
            if (!this._canvasPanned || !e.detail) return;
            this._canvasPanned = false;
            e.stopImmediatePropagation();
        }, true);
        this.elements.canvasWrapper.addEventListener('wheel', (e) => this.onCanvasWheel(e), { passive: false });
        this.elements.canvasWrapper.addEventListener('mousedown', (e) => this.onCanvasMouseDown(e));

        // 鼠标移动 → 画临时连接线
        this.elements.canvasWrapper.addEventListener('mousemove', (e) => this.onCanvasMouseMove(e));

        // 全局键盘快捷键
        document.addEventListener('keydown', (e) => {
            const tag = e.target.tagName;
            const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable;
            const isCtrl = e.ctrlKey || e.metaKey;

            if (!isInput) {
                if (canvasShortcut(e)) { e.preventDefault(); return; }
                if (isCtrl && e.key === '0') {
                    e.preventDefault();
                    this.fitToScreen();
                } else if (isCtrl && e.key.toLowerCase() === 's') {
                    e.preventDefault();
                    if (this._dirty || this.appState.isEditMode) this._saveAll(true);
                } else if (isCtrl && e.key.toLowerCase() === 'z') {
                    e.preventDefault();
                    if (e.shiftKey) this.redo();
                    else this.undo();
                } else if (isCtrl && e.key === 'y') {
                    e.preventDefault();
                    this.redo();
                }
            }

            // Delete: 删除当前选中项（输入框内不触发）
            if (e.key === 'Delete' && !isInput && !e.repeat && this.appState.isEditMode &&
                !this.appState.isPreviewMode && !document.querySelector('dialog[open]')) {
                this._handleDeleteKey();
            }

            // Esc: 退出各种模式
            if (e.key === 'Escape') {
                this._handleEscapeKey();
            }

            // 空格键: 临时抓手拖拽模式
            if (e.code === 'Space' && !isInput && !this._spaceKeyHandled) {
                this._spaceKeyHandled = true;
                this._startSpaceDragMode();
            }
        });

        document.addEventListener('keyup', (e) => {
            if (e.code === 'Space' && this._spaceKeyHandled) {
                this._spaceKeyHandled = false;
                this._endSpaceDragMode();
            }
        });

        // 点击画布空白区域取消编辑 / 取消连接 / 取消连线选中
        this.elements.canvasWrapper.addEventListener('click', (e) => {
            // 如果刚完成了连线曲率拖拽，跳过此次 click，避免取消选中
            if (this._justDraggedCurve) {
                this._justDraggedCurve = false;
                return;
            }

            // 如果刚完成了框选，跳过此次 click，避免清除选中状态
            if (this._justLassoed) {
                this._justLassoed = false;
                return;
            }

            // 连接模式下点击空白 → 取消连接
            if (this.appState.connectingFromId) {
                const target = e.target;
                const isPhoto = target.closest('.photo-item');
                const isNode = target.closest('.node');
                if (!isPhoto && !isNode) {
                    this.cancelConnection();
                }
                return;
            }

            // 取消连线选中（查看模式和编辑模式都支持）
            if (this.appState.selectedConnectionId) {
                this.closeConnectionEditor();
            }

            // 如果点击了右侧边栏编辑器面板内部，不做任何处理
            if (e.target.closest('#sidebar-right')) return;

            // 仅在编辑模式下处理其他清除操作
            if (!this.appState.isEditMode) return;
            // 装饰编辑模式或背景编辑模式下，点击空白处不退出编辑模式，也不清除选中
            if (this.appState.decorationEditMode || this.elements.bgDecorationEditorPanel?.style.display === 'block') return;
            // 如果刚结束了照片拖拽/缩放，跳过此次点击
            if (this._justProcessedPhotoInteraction) return;
            const target = e.target;
            const isPhoto = target.closest('.photo-item');
            const isNode = target.closest('.node');
            const isEditor = target.closest('.sidebar-section');
            const isInlineEditor = target.closest('.inline-editor');

            if (!isPhoto && !isNode && !isEditor && !isInlineEditor) {
                this.clearSelection();
            }
        });
        this.elements.zoomIn.addEventListener('click', () => this.zoom(1.2));
        this.elements.zoomOut.addEventListener('click', () => this.zoom(0.8));
        this.elements.resetView.addEventListener('click', () => this.resetView());
        this.elements.fitToScreen.addEventListener('click', () => this.fitToScreen());

        // 撤销/重做
        this.elements.undoBtn?.addEventListener('click', () => this.undo());
        this.elements.redoBtn?.addEventListener('click', () => this.redo());

        // 模式切换
        this.elements.viewMode.addEventListener('click', () => this.switchToViewMode());
        this.elements.editMode.addEventListener('click', () => this.switchToEditMode());
        this.elements.themeToggle.addEventListener('click', () => this.toggleTheme());

        // 搜索
        this.elements.searchInput.addEventListener('input', debounce(() => this.onSearchInput(), 300));

        // 编辑面板
        this.elements.closeEditor.addEventListener('click', () => this.closeEditor());
        this.elements.saveChanges.addEventListener('click', () => this.savePhotoChanges());
        this.elements.cancelEdit.addEventListener('click', () => this.cancelEdit());
        this.elements.deletePhoto.addEventListener('click', () => this.deleteCurrentPhoto());

        // 装饰编辑器
        this.elements.openDecorationEditor?.addEventListener('click', () => this.openDecorationEditor('photo'));
        this.elements.openNodeDecorationEditor?.addEventListener('click', () => this.openDecorationEditor('node'));
        this.elements.closeDecorationEditor?.addEventListener('click', () => this.closeDecorationEditor());
        this.elements.backToBasicEditor?.addEventListener('click', () => this.closeDecorationEditor());
        // 节点编辑面板
        this.elements.closeNodeEditor.addEventListener('click', () => this.closeNodeEditor());
        this.elements.saveNodeChanges.addEventListener('click', () => this.saveNodeChanges());
        this.elements.cancelNodeEdit.addEventListener('click', () => this.closeNodeEditor());

        // 连接编辑面板
        this.elements.closeConnectionEditor.addEventListener('click', () => this.closeConnectionEditor());
        this.elements.deleteConnectionBtn.addEventListener('click', () => this.deleteConnection());
        this.elements.connSag.addEventListener('input', () => this.onConnectionSagChange());
        this.elements.connColor?.addEventListener('input', () => this.onConnectionColorChange());

        // 节点编辑面板输入监听（实时预览）
        this.elements.nodeTitle.addEventListener('input', () => this.onNodeEditorInput());
        this.elements.nodeWidth.addEventListener('input', () => this.onNodeEditorInput());
        this.elements.nodeHeight.addEventListener('input', () => this.onNodeEditorInput());
        this.elements.nodeFontsize.addEventListener('input', () => this.onNodeEditorInput());
        this.elements.nodeColor.addEventListener('input', () => this.onNodeEditorInput());
        this.elements.nodeBgOpacity.addEventListener('input', () => this.onNodeEditorInput());
        this.elements.nodeTextcolor.addEventListener('input', () => this.onNodeEditorInput());
        this.elements.nodeSubwall.addEventListener('change', () => this.onNodeEditorInput());

        // 节点形状选择器 - 先设置active类，再触发更新
        document.querySelectorAll('.shape-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                document.querySelectorAll('.shape-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.onNodeEditorInput();
            });
        });

        this.elements.deleteNode.addEventListener('click', () => this.deleteCurrentNode());
        this.elements.editMyNote?.addEventListener('input', () => this.onEditorInput());
        this.elements.editPosX?.addEventListener('input', () => this.onEditorInput());
        this.elements.editPosY?.addEventListener('input', () => this.onEditorInput());
        this.elements.editWidth?.addEventListener('input', () => this.onEditorInput());
        this.elements.editHeight?.addEventListener('input', () => this.onEditorInput());
        this.elements.editRotation?.addEventListener('input', () => this.onEditorInput());

        // 旋转重置按钮
        this.elements.resetRotation?.addEventListener('click', () => this.resetPhotoRotation());

        // 墙管理按钮
        this.elements.addMainWallBtn.addEventListener('click', () => this.createNewWall());
        this.elements.addChildWallBtn.addEventListener('click', () => this.createChildWall());
        this.elements.backToParent.addEventListener('click', () => this.switchToParentWall());
        this.elements.renameWallBtn.addEventListener('click', () => this.promptRenameWall());
        this.elements.deleteWallBtn.addEventListener('click', () => this.deleteWall());
        this.elements.exportWallBtn.addEventListener('click', () => this.openProjectExport());
        this.elements.exportImageBtn?.addEventListener('click', () => document.getElementById('image-export').showModal());
        this.elements.importWallBtn.addEventListener('click', () => this.importJson());

        // 阻止编辑器面板的事件冒泡，避免触发画布区域的点击逻辑
        const stopBubble = (el) => {
            if (!el) return;
            el.addEventListener('mousedown', e => e.stopPropagation());
            el.addEventListener('click', e => e.stopPropagation());
        };
        stopBubble(this.elements.editorPanel);
        stopBubble(this.elements.nodeEditorPanel);
        stopBubble(this.elements.sidebarRight);

        // 其他功能按钮
        this.elements.addPhotoBtn.addEventListener('click', () => this.addPhoto());
        this.elements.addNodeBtn.addEventListener('click', () => this.addNode());
        this.elements.startConnectionBtn.addEventListener('click', () => this.startNodeConnection());
        this.elements.startPhotoConnectionBtn.addEventListener('click', () => this.startNodeConnection());

        // 全局事件
        document.addEventListener('mousemove', (e) => this.onGlobalMouseMove(e));
        document.addEventListener('mouseup', (e) => this.onGlobalMouseUp(e));
        document.addEventListener('keydown', (e) => this.onGlobalKeyDown(e));

        // 窗口 resize 时使 rect 缓存失效
        window.addEventListener('resize', () => this.invalidateWrapperRect());

        // 照片容器事件委托
        this.elements.photosContainer.addEventListener('click', (e) => this.onPhotosContainerClick(e));
        this.elements.photosContainer.addEventListener('mousedown', (e) => this.onPhotosContainerMouseDown(e));

        // 节点容器事件委托
        if (this.elements.nodesContainer) {
            this.elements.nodesContainer.addEventListener('mousedown', (e) => this.onNodesContainerMouseDown(e));
            this.elements.nodesContainer.addEventListener('click', (e) => this.onNodesContainerClick(e));
        }

        // 背景装饰容器事件委托（动态绑定，因为容器可能延迟创建）
        this.elements.canvasWrapper.addEventListener('mousedown', (e) => {
            if (!this.appState.decorationEditMode || this.appState.decorationEditTarget !== 'background') return;
            // 装饰缩放手柄（仅当前选中的装饰响应）
            const decoHandle = e.target.closest('.deco-handle, .deco-hotzone');
            if (decoHandle) {
                const decoWrap = decoHandle.closest('.bg-decoration');
                if (decoWrap) {
                    const decoId = decoWrap.dataset.bgDecoId;
                    if (this.appState.editingDecoId === decoId) {
                        e.preventDefault();
                        e.stopPropagation();
                        this.startDecoResize(decoHandle.dataset.handle || decoHandle.dataset.hotzone, decoId, e);
                    }
                }
                return;
            }
            // 装饰本身（当前选中的可直接拖拽；未选中的先选中并立即开始拖拽）
            const decoEl = e.target.closest('.bg-decoration');
            if (decoEl) {
                const decoId = decoEl.dataset.bgDecoId;
                if (this.appState.editingDecoId === decoId) {
                    e.preventDefault();
                    e.stopPropagation();
                    this.startDecoDrag(decoId, e.clientX, e.clientY);
                } else {
                    // 若已选中的装饰也在鼠标下，优先拖拽已选中的（避免子装饰遮挡导致误切）
                    const targetDeco = this._findDecoUnderMouse(e, '.bg-decoration');
                    if (targetDeco && targetDeco.dataset.bgDecoId === this.appState.editingDecoId) {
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
            const foundDeco = this._findDecoUnderMouse(e, '.bg-decoration');
            if (foundDeco) {
                e.preventDefault();
                e.stopPropagation();
                this.selectDeco(foundDeco.dataset.bgDecoId);
                this.startDecoDrag(foundDeco.dataset.bgDecoId, e.clientX, e.clientY);
                return;
            }
        });

        // 画布 drop 事件：支持从装饰网格拖拽到画布
        this.elements.canvasWrapper.addEventListener('dragover', (e) => {
            if (this.appState.decorationEditMode) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
            }
        });
        this.elements.canvasWrapper.addEventListener('drop', (e) => {
            if (!this.appState.decorationEditMode) return;
            e.preventDefault();
            const data = e.dataTransfer.getData('application/json');
            if (!data) return;
            try {
                const info = JSON.parse(data);
                usedMaterial(info);
                const rect = this.elements.canvasWrapper.getBoundingClientRect();
                const canvasX = (e.clientX - rect.left - this.canvasState.offset.x) / this.canvasState.scale;
                const canvasY = (e.clientY - rect.top - this.canvasState.offset.y) / this.canvasState.scale;

                if (this.appState.decorationEditTarget === 'photo') {
                    const wall = this.getCurrentWall();
                    const photo = wall.photos.find(p => p.id === this.appState.editingPhotoIdForDeco);
                    if (!photo) return;
                    if (!photo.decorations) photo.decorations = [];
                    const pW = photo.size?.width || 200;
                    const pH = photo.size?.height || 150;
                    photo.decorations.push({
                        id: this._generateDecoId('deco'),
                        materialId:info.materialId,
                        src: info.src,
                        thumbUrl: info.thumbUrl,
                        mediumUrl: info.mediumUrl,
                        zIndex: 1,
                        offset: { x: canvasX - photo.position.x - pW / 2, y: canvasY - photo.position.y - pH / 2 },
                        size: { width: pW + 20, height: pH + 20 },
                        opacity: 1,
                        rotation: 0
                    });
                    this.renderPhotos();
                    this._renderDecorationList?.();
                    this._pushHistory('添加照片装饰');
                    this._saveAll(true);
                } else if (this.appState.decorationEditTarget === 'node') {
                    const wall = this.getCurrentWall();
                    const node = wall.nodes.find(n => n.id === this.appState.editingNodeIdForDeco);
                    if (!node) return;
                    if (!node.decorations) node.decorations = [];
                    const nW = node.size?.width || 150;
                    const nH = node.size?.height || 80;
                    node.decorations.push({
                        id: this._generateDecoId('deco'),
                        materialId:info.materialId,
                        src: info.src,
                        thumbUrl: info.thumbUrl,
                        mediumUrl: info.mediumUrl,
                        zIndex: 1,
                        offset: { x: canvasX - node.position.x - nW / 2, y: canvasY - node.position.y - nH / 2 },
                        size: { width: nW + 20, height: nH + 20 },
                        opacity: 1,
                        rotation: 0
                    });
                    this.renderNodes();
                    this._renderDecorationList?.();
                    this._pushHistory('添加节点装饰');
                    this._saveAll(true);
                } else {
                    const wall = this.getCurrentWall();
                    if (!wall.bgDecorations) wall.bgDecorations = [];
                    wall.bgDecorations.push({
                        id: this._generateDecoId('bgdeco'),
                        materialId:info.materialId,
                        src: info.src,
                        thumbUrl: info.thumbUrl,
                        mediumUrl: info.mediumUrl,
                        position: { x: canvasX - 100, y: canvasY - 75 },
                        size: { width: 200, height: 150 },
                        opacity: 1,
                        rotation: 0
                    });
                    this.renderBgDecorations();
                    this._renderBgDecorationList?.();
                    this._pushHistory('添加画布设置与装饰');
                    this._saveAll(true);
                }
            } catch (err) {
                console.error('drop 解析失败:', err);
            }
        });

        // 背景装饰按钮事件
        this.elements.bgDecorationBtn?.addEventListener('click', async () => {
            if (this.elements.bgDecorationEditorPanel?.style.display === 'block') {
                this.closeBgDecorationEditor();
            } else {
                await this.openBgDecorationEditor();
            }
            this.updateUI();
        });
        this.elements.closeBgDecorationEditor?.addEventListener('click', () => {
            this.closeBgDecorationEditor();
        });
        // 历史版本面板事件
        this.elements.backupToggle?.addEventListener('click', () => this.toggleBackupPanel());
        this.elements.markVersionBtn?.addEventListener('click', () => this.promptMarkVersion());
        this.elements.refreshBackupsBtn?.addEventListener('click', () => {
            if (this.appState.backupActiveTab === 'trash') {
                this.loadTrash();
            } else {
                this.loadBackups();
            }
        });
        // 历史版本 / 回收站 标签切换
        this.elements.backupTabs?.querySelectorAll('.backup-tab').forEach(tab => {
            tab.addEventListener('click', () => this.switchBackupTab(tab.dataset.tab));
        });
        this.elements.previewExitBtn?.addEventListener('click', () => this.exitPreviewMode());

        // 画布设置事件
        document.getElementById('apply-canvas-size')?.addEventListener('click', () => this.applyCanvasSize());
        document.getElementById('auto-fit-canvas')?.addEventListener('click', () => this.autoFitCanvasSize());

        // 默认连线颜色
        this.elements.defaultConnColor?.addEventListener('input', () => {
            const wall = this.getCurrentWall();
            if (wall) {
                wall.defaultConnectionColor = this.elements.defaultConnColor.value;
                this._saveAll(true);
            }
        });

        // 移动端触摸事件
        this._bindTouchEvents();

        // 用户管理事件
        this.bindUserManagerEvents();

        // 批量操作栏事件
        this.elements.bulkRotateLeft?.addEventListener('click', () => this._bulkRotate(-15));
        this.elements.bulkRotateRight?.addEventListener('click', () => this._bulkRotate(15));
        this.elements.bulkDelete?.addEventListener('click', () => this._deleteMultiSelected());

        // 按钮涟漪效果（全局委托）
        document.addEventListener('click', (e) => {
            const btn = e.target.closest('.btn-primary, .btn-secondary, .sidebar-btn, .control-btn');
            if (!btn) return;
            const rect = btn.getBoundingClientRect();
            const ripple = document.createElement('span');
            ripple.className = 'ripple-effect';
            const size = Math.max(rect.width, rect.height);
            ripple.style.width = ripple.style.height = `${size}px`;
            ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
            ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
            btn.style.position = 'relative';
            btn.style.overflow = 'hidden';
            btn.appendChild(ripple);
            setTimeout(() => ripple.remove(), 500);
        });

        // 移动端汉堡菜单
        this.elements.mobileMenuToggle?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleMobileSidebar();
        });

        // 移动端底部工具栏
        this.elements.mobileBottomBar?.querySelector('#mobile-add-photo')?.addEventListener('click', () => this.addPhoto());
        this.elements.mobileBottomBar?.querySelector('#mobile-add-node')?.addEventListener('click', () => this.addNode());
        this.elements.mobileBottomBar?.querySelector('#mobile-view-mode')?.addEventListener('click', () => this.switchToViewMode());
        this.elements.mobileBottomBar?.querySelector('#mobile-edit-mode')?.addEventListener('click', () => this.switchToEditMode());
        this.elements.mobileBottomBar?.querySelector('#mobile-fit-screen')?.addEventListener('click', () => this.fitToScreen());
        this.elements.mobileBottomBar?.querySelector('#mobile-zoom-out')?.addEventListener('click', () => this.zoom(0.8));
        this.elements.mobileBottomBar?.querySelector('#mobile-zoom-in')?.addEventListener('click', () => this.zoom(1.2));

        // 移动端长按菜单事件委托
        this._bindMobileContextMenu();

        // 移动端双击缩放
        this._bindMobileDoubleTap();

        // ===== 页导航事件 =====

        // 删除当前页
        this.elements.deletePageBtn?.addEventListener('click', () => {
            const wall = this.getCurrentWall();
            if (!wall || wall.pages.length <= 1) {
                this.showNotification('至少需要保留一页', 'warning');
                return;
            }
            const page = this.getCurrentPage();
            if (!page) return;
            if (confirm(`确定删除当前页 "${page.name}" 吗？该页的所有内容将不可恢复。`)) {
                this.deletePage(page.id);
            }
        });

        this.elements.pagePrevBtn?.addEventListener('click', () => {
            const wall = this.getCurrentWall();
            if (!wall) return;
            const pages = wall.pages;
            const currentIdx = pages.findIndex(p => p.id === wall.currentPageId);
            if (currentIdx > 0) {
                this.switchPage(pages[currentIdx - 1].id, { animate: true });
            }
        });

        this.elements.pageNextBtn?.addEventListener('click', () => {
            const wall = this.getCurrentWall();
            if (!wall) return;
            const pages = wall.pages;
            const currentIdx = pages.findIndex(p => p.id === wall.currentPageId);
            if (currentIdx >= 0 && currentIdx < pages.length - 1) {
                this.switchPage(pages[currentIdx + 1].id, { animate: true });
            }
        });

        this.elements.pageFlipPrev?.addEventListener('click', () => {
            const wall = this.getCurrentWall();
            if (!wall) return;
            const pages = wall.pages;
            const currentIdx = pages.findIndex(p => p.id === wall.currentPageId);
            if (currentIdx > 0) {
                this.switchPage(pages[currentIdx - 1].id, { animate: true });
            }
        });

        this.elements.pageFlipNext?.addEventListener('click', () => {
            const wall = this.getCurrentWall();
            if (!wall) return;
            const pages = wall.pages;
            const currentIdx = pages.findIndex(p => p.id === wall.currentPageId);
            if (currentIdx >= 0 && currentIdx < pages.length - 1) {
                this.switchPage(pages[currentIdx + 1].id, { animate: true });
            }
        });

        this.elements.pageAddBtn?.addEventListener('click', () => {
            const page = this.addPage();
            if (page) {
                this.switchPage(page.id, { animate: true });
                this.renderPageNav();
            }
        });

        this.elements.pageNavInput?.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;
            const wall = this.getCurrentWall();
            if (!wall) return;
            let val = parseInt(this.elements.pageNavInput.value, 10);
            if (isNaN(val)) {
                this.showNotification('页码无效', 'warning');
                this.renderPageNav();
                return;
            }
            // HIGH 4.1: 立即 clamp 到有效范围
            val = Math.max(1, Math.min(wall.pages.length, val));
            this.elements.pageNavInput.value = val;
            const page = wall.pages[val - 1];
            if (page && page.id !== wall.currentPageId) {
                this.switchPage(page.id, { animate: true });
            }
        });

        this.elements.pageNavInput?.addEventListener('change', () => {
            // HIGH 4.2: change 事件覆盖箭头微调/粘贴等场景
            const wall = this.getCurrentWall();
            if (!wall) return;
            let val = parseInt(this.elements.pageNavInput.value, 10);
            if (isNaN(val) || val < 1 || val > wall.pages.length) {
                this.renderPageNav();
                return;
            }
            this.elements.pageNavInput.value = val;
            const page = wall.pages[val - 1];
            if (page && page.id !== wall.currentPageId) {
                this.switchPage(page.id, { animate: true });
            }
        });

        this.elements.pageNavInput?.addEventListener('blur', () => {
            this.renderPageNav();
        });
    },

    // ===== 移动端触摸事件 =====

    _bindTouchEvents() {
        const wrapper = this.elements.canvasWrapper;
        if (!wrapper) return;

        let lastPinchDist = 0;
        let lastPinchScale = 1;
        let touchStartTime = 0;
        let touchStartX = 0;
        let touchStartY = 0;
        let touchMoved = false;
        const TAP_THRESHOLD = 10;
        const TAP_TIME_THRESHOLD = 250;

        const getPinchDist = (touches) => {
            const dx = touches[0].clientX - touches[1].clientX;
            const dy = touches[0].clientY - touches[1].clientY;
            return Math.sqrt(dx * dx + dy * dy);
        };

        const getPinchCenter = (touches) => {
            return {
                x: (touches[0].clientX + touches[1].clientX) / 2,
                y: (touches[0].clientY + touches[1].clientY) / 2
            };
        };

        // touchstart: 单指映射为 mousedown，双指记录 pinch 初始状态
        wrapper.addEventListener('touchstart', (e) => {
            if (e.touches.length === 1) {
                const touch = e.touches[0];
                touchStartTime = Date.now();
                touchStartX = touch.clientX;
                touchStartY = touch.clientY;
                touchMoved = false;
                const mouseEvent = new MouseEvent('mousedown', {
                    clientX: touch.clientX,
                    clientY: touch.clientY,
                    screenX: touch.screenX,
                    screenY: touch.screenY,
                    button: 0,
                    bubbles: true,
                    cancelable: true
                });
                touch.target.dispatchEvent(mouseEvent);
                e.preventDefault();
            } else if (e.touches.length === 2) {
                lastPinchDist = getPinchDist(e.touches);
                lastPinchScale = this.canvasState.scale;
                e.preventDefault();
            }
        }, { passive: false });

        // touchmove: 单指映射为 mousemove（document 级别），双指缩放画布
        wrapper.addEventListener('touchmove', (e) => {
            if (e.touches.length === 1) {
                const touch = e.touches[0];
                if (Math.abs(touch.clientX - touchStartX) > TAP_THRESHOLD ||
                    Math.abs(touch.clientY - touchStartY) > TAP_THRESHOLD) {
                    touchMoved = true;
                }
                const mouseEvent = new MouseEvent('mousemove', {
                    clientX: touch.clientX,
                    clientY: touch.clientY,
                    screenX: touch.screenX,
                    screenY: touch.screenY,
                    button: 0,
                    bubbles: true,
                    cancelable: true
                });
                document.dispatchEvent(mouseEvent);
                e.preventDefault();
            } else if (e.touches.length === 2) {
                const dist = getPinchDist(e.touches);
                const center = getPinchCenter(e.touches);
                const delta = dist / lastPinchDist;
                this.zoom(delta, center.x, center.y);
                lastPinchDist = dist;
                e.preventDefault();
            }
        }, { passive: false });

        // touchend: 单指映射为 mouseup，轻触时补发 click（因为 preventDefault 阻止了浏览器生成 click）
        wrapper.addEventListener('touchend', (e) => {
            if (e.changedTouches.length === 1) {
                const touch = e.changedTouches[0];
                const elapsed = Date.now() - touchStartTime;
                const dx = touch.clientX - touchStartX;
                const dy = touch.clientY - touchStartY;
                const isTap = !touchMoved && elapsed < TAP_TIME_THRESHOLD &&
                              Math.abs(dx) < TAP_THRESHOLD && Math.abs(dy) < TAP_THRESHOLD;

                // 模拟 mouseup
                const mouseEvent = new MouseEvent('mouseup', {
                    clientX: touch.clientX,
                    clientY: touch.clientY,
                    button: 0,
                    bubbles: true,
                    cancelable: true
                });
                document.dispatchEvent(mouseEvent);

                // 轻触时补发 click，让 onPhotosContainerClick 等逻辑正常触发
                if (isTap) {
                    const clickEvent = new MouseEvent('click', {
                        clientX: touch.clientX,
                        clientY: touch.clientY,
                        button: 0,
                        bubbles: true,
                        cancelable: true
                    });
                    touch.target.dispatchEvent(clickEvent);
                }
            }

            if (e.touches.length < 2) {
                lastPinchDist = 0;
            }
        });

        // touchcancel: 清除状态防止中断后残留
        wrapper.addEventListener('touchcancel', () => {
            touchMoved = true;
            lastPinchDist = 0;
            const mouseEvent = new MouseEvent('mouseup', {
                clientX: touchStartX,
                clientY: touchStartY,
                button: 0,
                bubbles: true,
                cancelable: true
            });
            document.dispatchEvent(mouseEvent);
        });
    },

    // ===== 移动端长按菜单 =====

    _bindMobileContextMenu() {
        const wrapper = this.elements.canvasWrapper;
        const menu = this.elements.mobileContextMenu;
        if (!wrapper || !menu) return;

        let longPressTimer = null;
        let longPressTarget = null;
        let longPressTargetType = null;
        let touchStartPos = { x: 0, y: 0 };
        const LONG_PRESS_DURATION = 500;
        const MOVE_THRESHOLD = 10;

        const clearTimer = () => {
            if (longPressTimer) {
                clearTimeout(longPressTimer);
                longPressTimer = null;
            }
        };

        let clickBlocker = null;

        const buildMenuItems = () => {
            if (longPressTargetType === 'photo') {
                return [
                    { action: 'edit', icon: 'fa-edit', label: '编辑' },
                    { action: 'connect', icon: 'fa-link', label: '连线' },
                    { action: 'rotate-left', icon: 'fa-undo', label: '左转' },
                    { action: 'rotate-right', icon: 'fa-redo', label: '右转' },
                    { action: 'delete', icon: 'fa-trash', label: '删除' }
                ];
            } else if (longPressTargetType === 'node') {
                return [
                    { action: 'edit', icon: 'fa-edit', label: '编辑' },
                    { action: 'connect', icon: 'fa-link', label: '连线' },
                    { action: 'delete', icon: 'fa-trash', label: '删除' }
                ];
            } else if (longPressTargetType === 'connection') {
                return [
                    { action: 'edit', icon: 'fa-edit', label: '编辑' },
                    { action: 'delete', icon: 'fa-trash', label: '删除' }
                ];
            }
            return [];
        };

        const showMenu = (x, y, target) => {
            const photoItem = target.closest('.photo-item');
            const nodeItem = target.closest('.node');
            const connItem = target.closest('.connection');
            if (!photoItem && !nodeItem && !connItem) return;

            if (photoItem) {
                longPressTarget = photoItem;
                longPressTargetType = 'photo';
            } else if (nodeItem) {
                longPressTarget = nodeItem;
                longPressTargetType = 'node';
            } else {
                longPressTarget = connItem;
                longPressTargetType = 'connection';
            }

            // 根据目标类型动态生成菜单项
            menu.innerHTML = buildMenuItems().map(item =>
                `<button data-action="${item.action}"><i class="fas ${item.icon}"></i> ${item.label}</button>`
            ).join('');

            menu.style.display = 'flex';
            menu.style.left = `${Math.min(x, window.innerWidth - 160)}px`;
            menu.style.top = `${Math.min(y, window.innerHeight - 140)}px`;

            // 绑定新生成的菜单项
            menu.querySelectorAll('button').forEach(btn => {
                btn.addEventListener('click', onMenuItemClick);
            });

            // 阻止菜单显示后紧随的 click 事件（避免同时选中元素）
            if (clickBlocker) {
                document.removeEventListener('click', clickBlocker, true);
            }
            clickBlocker = (ev) => {
                if (!ev.target.closest('#mobile-context-menu')) {
                    ev.stopPropagation();
                    ev.preventDefault();
                }
                document.removeEventListener('click', clickBlocker, true);
                clickBlocker = null;
            };
            document.addEventListener('click', clickBlocker, true);
            setTimeout(() => {
                if (clickBlocker) {
                    document.removeEventListener('click', clickBlocker, true);
                    clickBlocker = null;
                }
            }, 120);

            // 振动反馈
            if (navigator.vibrate) navigator.vibrate(50);
        };

        const hideMenu = () => {
            menu.style.display = 'none';
            longPressTarget = null;
            longPressTargetType = null;
        };

        const onMenuItemClick = (e) => {
            e.stopPropagation();
            const action = e.currentTarget.dataset.action;
            if (!longPressTarget) return;

            const photoId = longPressTarget.dataset.id;
            const nodeId = longPressTarget.dataset.nodeId;
            const connectionId = longPressTarget.dataset.connectionId;

            if (action === 'edit') {
                if (photoId) {
                    this.selectPhoto(photoId);
                    this.switchToEditMode(photoId);
                } else if (nodeId) {
                    this.selectNode(nodeId);
                    this.openNodeEditor(nodeId);
                } else if (connectionId) {
                    this.selectConnection(connectionId);
                    // 非编辑模式下 selectConnection 不会自动打开编辑器，手动打开
                    if (!this.appState.isEditMode) {
                        this.openConnectionEditor(connectionId);
                    }
                }
            } else if (action === 'connect') {
                if (photoId) this.startNodeConnection('photo', photoId);
                else if (nodeId) this.startNodeConnection('node', nodeId);
            } else if (action === 'rotate-left') {
                if (photoId) this.rotatePhotoById(photoId, -15);
            } else if (action === 'rotate-right') {
                if (photoId) this.rotatePhotoById(photoId, 15);
            } else if (action === 'delete') {
                if (photoId) this.deletePhotoById(photoId);
                else if (nodeId) this.deleteNodeById(nodeId);
                else if (connectionId) {
                    this.appState.selectedConnectionId = connectionId;
                    this.deleteConnection();
                }
            }
            hideMenu();
        };

        wrapper.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) return;
            const touch = e.touches[0];
            touchStartPos = { x: touch.clientX, y: touch.clientY };
            longPressTimer = setTimeout(() => {
                const target = document.elementFromPoint(touch.clientX, touch.clientY);
                if (target) showMenu(touch.clientX, touch.clientY, target);
            }, LONG_PRESS_DURATION);
        }, { passive: false });

        wrapper.addEventListener('touchmove', (e) => {
            if (!longPressTimer) return;
            const touch = e.touches[0];
            const dx = touch.clientX - touchStartPos.x;
            const dy = touch.clientY - touchStartPos.y;
            if (Math.sqrt(dx * dx + dy * dy) > MOVE_THRESHOLD) {
                clearTimer();
            }
        }, { passive: false });

        wrapper.addEventListener('touchend', () => {
            clearTimer();
            // 轻触时不隐藏菜单，点击空白处隐藏
            setTimeout(() => {
                if (menu.style.display === 'flex') {
                    const clickHandler = (ev) => {
                        if (!ev.target.closest('#mobile-context-menu')) {
                            hideMenu();
                            document.removeEventListener('click', clickHandler);
                        }
                    };
                    document.addEventListener('click', clickHandler);
                }
            }, 10);
        });
    },

    // ===== 移动端双击缩放 =====

    _bindMobileDoubleTap() {
        const wrapper = this.elements.canvasWrapper;
        if (!wrapper) return;

        let lastTapTime = 0;
        let lastTapX = 0;
        let lastTapY = 0;
        const DOUBLE_TAP_DELAY = 300;
        const TAP_DISTANCE_THRESHOLD = 20;

        wrapper.addEventListener('touchend', (e) => {
            if (e.changedTouches.length !== 1) return;
            // 只处理画布空白处的双击，不处理照片/节点上的双击
            const target = e.changedTouches[0].target;
            if (target.closest('.photo-item') || target.closest('.node')) return;

            const touch = e.changedTouches[0];
            const now = Date.now();
            const dx = touch.clientX - lastTapX;
            const dy = touch.clientY - lastTapY;
            const dist = Math.sqrt(dx * dx + dy * dy);

            if (now - lastTapTime < DOUBLE_TAP_DELAY && dist < TAP_DISTANCE_THRESHOLD) {
                e.preventDefault();
                if (this.canvasState.scale > 1.5) {
                    this.fitToScreen();
                } else {
                    this.zoom(1.5, touch.clientX, touch.clientY);
                }
                lastTapTime = 0;
            } else {
                lastTapTime = now;
                lastTapX = touch.clientX;
                lastTapY = touch.clientY;
            }
        });
    },

    // ===== 核心交互函数 =====

    onCanvasWheel(e) {
        // Shift + 滚轮在照片上 = 旋转照片
        const photoItem = e.target.closest('.photo-item');
        if (e.shiftKey && photoItem && (this.appState.isEditMode || this.appState.editingPhotoId)) {
            e.preventDefault();
            e.stopPropagation();
            const photoId = photoItem.dataset.id;
            const wall = this.getCurrentWall();
            const photo = wall.photos.find(p => p.id === photoId);
            if (photo) {
                const step = e.deltaY > 0 ? 5 : -5;
                photo.rotation = (photo.rotation || 0) + step;
                photoItem.style.transform = `rotate(${photo.rotation}deg)`;
                this._updatePhotoConnectionsFast(photo.id);
                if (this.appState.editingPhotoId === photo.id) {
                    if (this.elements.editRotation) this.elements.editRotation.value = Math.round(photo.rotation);
                    if (this.elements.rotationValue) this.elements.rotationValue.textContent = `${Math.round(photo.rotation)}°`;
                }
                // 滚轮高频触发，按 photoId 独立防抖推历史和保存，
                // 避免同时旋转多张照片时只有最后一张被记录
                if (!this._wheelRotateDebounces) this._wheelRotateDebounces = new Map();
                const existingTimer = this._wheelRotateDebounces.get(photo.id);
                if (existingTimer) clearTimeout(existingTimer);
                this._wheelRotateDebounces.set(photo.id, setTimeout(() => {
                    this._pushHistory('旋转照片');
                    this._saveAll(true);
                    this._wheelRotateDebounces.delete(photo.id);
                }, 300));
            }
            return;
        }

        e.preventDefault();
        e.stopPropagation();
        const delta = e.deltaY > 0 ? 0.9 : 1.1;
        this.zoom(delta, e.clientX, e.clientY);
    },

    onCanvasMouseDown(e) {
        if (e.button !== 0) return; // 仅左键

        // 空格键抓手模式：按住空格时点击任意位置都可拖拽画布
        if (this._spaceDragActive) {
            this.canvasState.isDragging = true;
            this.canvasState.dragStart = { x: e.clientX, y: e.clientY };
            this.canvasState.lastOffset = { ...this.canvasState.offset };
            this.elements.infiniteCanvas.style.transition = 'none';
            this.elements.canvasWrapper.style.cursor = 'grabbing';
            return;
        }

        // 检查是否点击在右侧边栏编辑器面板内部
        if (e.target.closest('#sidebar-right')) {
            return; // 点击在编辑器面板内，不处理画布拖拽，也不关闭编辑器
        }

        // 装饰编辑模式下，点击装饰本身由后续事件委托处理拖拽/缩放/旋转；
        // 点击空白处不退出编辑模式，允许直接拖拽画布查看效果
        if (this.appState.decorationEditMode) {
            const decoEl = e.target.closest('.photo-decoration, .node-decoration, .bg-decoration');
            if (decoEl) {
                return; // 点击在装饰上，不处理画布拖拽
            }
        }

        // 检查是否点击在照片上
        let target = e.target;
        while (target && target !== this.elements.canvasWrapper) {
            if (target.classList.contains('photo-item') || target.classList.contains('node')) {
                return; // 点击在照片或节点上,不处理画布拖拽
            }
            target = target.parentElement;
        }

        // Shift + 空白处点击 = 开始框选（编辑模式下且背景编辑器未打开时）
        if (e.shiftKey && this.appState.isEditMode && !this.appState.decorationEditMode && this.elements.bgDecorationEditorPanel?.style.display !== 'block') {
            this._startLasso(e);
            return;
        }

        // 等 click 确认单击后再清除选中，按下时可能只是准备平移。
        this.canvasState.isDragging = true;
        this.canvasState.dragStart = { x: e.clientX, y: e.clientY };
        this.canvasState.lastOffset = { ...this.canvasState.offset };

        // 拖拽时禁用 canvas 动画，避免视觉延迟
        this.elements.infiniteCanvas.style.transition = 'none';

        this.elements.canvasWrapper.style.cursor = 'grabbing';
    },

    // 鼠标在画布上移动 → 画临时连接线
    onCanvasMouseMove(e) {
        if (!this.appState.connectingFromId) return;

        const rect = this.getWrapperRect();
        // 转换为画布坐标
        const canvasX = (e.clientX - rect.left - rect.width / 2 - this.canvasState.offset.x) / this.canvasState.scale;
        const canvasY = (e.clientY - rect.top - rect.height / 2 - this.canvasState.offset.y) / this.canvasState.scale;

        this.drawTempConnectionLine(canvasX, canvasY);
    },

    _moveCanvasPan(e) {
        const { dragStart, lastOffset, offset } = this.canvasState;
        const dx = e.clientX - dragStart.x;
        const dy = e.clientY - dragStart.y;
        if (!this._canvasPanned && Math.hypot(dx, dy) < 4) return;
        this._canvasPanned = true;
        offset.x = lastOffset.x + dx;
        offset.y = lastOffset.y + dy;
        this._clampOffset();
        this._updateCanvasNoInfo();
    },

    onGlobalMouseMove(e) {
        if (this.canvasState.isDragging && !this._canvasPanned) {
            const start = this.canvasState.dragStart;
            this._canvasPanned = Math.hypot(e.clientX - start.x, e.clientY - start.y) >= 4;
        }
        // 框选时立即处理（不走RAF，需实时反馈）
        if (this.canvasState._lassoState.isActive) {
            this._updateLasso(e);
            return;
        }

        // 照片调整大小立即处理（不走RAF，避免被跳过）
        if (this.resizeState && this.resizeState.isResizing) {
            this._handlePhotoResizeFast(e);
            return;
        }

        // 装饰调整大小立即处理（不走RAF，避免被跳过）
        if (this.decoResizeState && this.decoResizeState.isResizing) {
            this.handleDecoResize(e);
            return;
        }

        // 节点调整大小立即处理（不走RAF，避免被跳过）
        if (this.canvasState.activeNodeResize && this.canvasState.activeNodeResize.isResizing) {
            this._handleNodeResizeFast(e);
            return;
        }

        // 连线创建时，终点跟随鼠标（全局响应，不限于画布区域）
        if (this.appState.connectingFromId) {
            const rect = this.getWrapperRect();
            const canvasX = (e.clientX - rect.left - rect.width / 2 - this.canvasState.offset.x) / this.canvasState.scale;
            const canvasY = (e.clientY - rect.top - rect.height / 2 - this.canvasState.offset.y) / this.canvasState.scale;
            this.drawTempConnectionLine(canvasX, canvasY);
        }

        // 用 RAF 批量处理其他情况
        this._rafPending = true;
        this._lastMouseX = e.clientX;
        this._lastMouseY = e.clientY;
        this._lastMouseEvent = e;

        if (!this._rafScheduled) {
            this._rafScheduled = true;
            requestAnimationFrame(() => {
                this._rafScheduled = false;
                this._processMouseMove();
            });
        }
    },

    _processMouseMove() {
        if (!this._rafPending) return;
        this._rafPending = false;

        const e = this._lastMouseEvent;
        this._updatedLines = this.appState.multiSelect.isActive ? new Set() : null;

        if (this.canvasState.isDragging) this._moveCanvasPan(e);

        // 照片拖拽
        if (this.dragState && this.dragState.isDragging) {
            this._handlePhotoDragFast(e);
        }

        // 装饰拖拽
        if (this.decoDragState && this.decoDragState.isDragging) {
            this.handleDecoDrag(e);
        }

        // 节点拖拽
        if (this.canvasState.activeNodeDrag) {
            this._handleNodeDragFast(e);
        }

        this._updatedLines = null;
        // 节点缩放不在这里处理（已经在 onGlobalMouseMove 的 direct path 中处理过了）
    },

    // 无 info 更新的 canvas 更新（RAF 内调用，避免每帧 getBoundingClientRect）
    _updateCanvasNoInfo() {
        const canvas = this.elements.infiniteCanvas;
        const { scale, offset } = this.canvasState;
        canvas.style.transform = `translate(${offset.x}px, ${offset.y}px) scale(${scale})`;
        // 同步 snap 覆盖层（翻页动画后 targetSnap 永驻，必须跟随画布实时移动）
        this._syncAllSnapsToCanvas?.();
    },

    // handlePhotoDrag 的 RAF 版本（不调 updateEditorValues）
    _handlePhotoDragFast(e) {
        const drag = this.dragState;
        if (!drag || !drag.isDragging) return;
        const deltaX = (e.clientX - drag.startX) / this.canvasState.scale;
        const deltaY = (e.clientY - drag.startY) / this.canvasState.scale;
        const wall = this.getCurrentWall();

        // 多选拖拽：移动所有多选元素
        if (drag.isMultiDrag) {
            const ms = this.appState.multiSelect;
            ms.photoIds.forEach(id => {
                const p = wall.photos.find(ph => ph.id === id);
                if (p && drag.multiInitialPositions[id]) {
                    p.position.x = drag.multiInitialPositions[id].x + deltaX;
                    p.position.y = drag.multiInitialPositions[id].y + deltaY;
                }
            });
            ms.nodeIds.forEach(id => {
                const n = wall.nodes.find(nd => nd.id === id);
                if (n && drag.multiInitialPositions[id]) {
                    n.position.x = drag.multiInitialPositions[id].x + deltaX;
                    n.position.y = drag.multiInitialPositions[id].y + deltaY;
                }
            });

            // 以基准元素做吸附
            const basePhoto = wall.photos.find(p => p.id === drag.photoId);
            const baseEl = basePhoto || wall.nodes.find(n => n.id === drag.photoId);
            if (baseEl) {
                const bw = baseEl.size?.width || (basePhoto ? 200 : 150);
                const bh = baseEl.size?.height || (basePhoto ? 150 : 80);
                const snap = this._computeSnap(baseEl.position.x, baseEl.position.y, bw, bh, baseEl.id);
                if (snap.dx !== 0 || snap.dy !== 0) {
                    ms.photoIds.forEach(id => {
                        const p = wall.photos.find(ph => ph.id === id);
                        if (p) { p.position.x += snap.dx; p.position.y += snap.dy; }
                    });
                    ms.nodeIds.forEach(id => {
                        const n = wall.nodes.find(nd => nd.id === id);
                        if (n) { n.position.x += snap.dx; n.position.y += snap.dy; }
                    });
                }
                this._showSnapLines(snap.showV ? snap.vX : null, snap.showH ? snap.hY : null);
            }

            // 更新 DOM
            ms.photoIds.forEach(id => {
                const p = wall.photos.find(ph => ph.id === id);
                if (p) {
                    const el = document.getElementById(`photo-${id}`);
                    if (el) {
                        el.style.left = `${p.position.x}px`;
                        el.style.top = `${p.position.y}px`;
                    }
                    this._updatePhotoConnectionsFast(id);
                }
            });
            ms.nodeIds.forEach(id => {
                const n = wall.nodes.find(nd => nd.id === id);
                if (n) {
                    const el = document.getElementById(`node-${id}`);
                    if (el) {
                        el.style.left = `${n.position.x}px`;
                        el.style.top = `${n.position.y}px`;
                    }
                    this._updateNodeConnectionsFast(id);
                }
            });
            return;
        }

        const photo = wall.photos.find(p => p.id === drag.photoId);
        if (!photo) return;
        photo.position.x = drag.initialPosition.x + deltaX;
        photo.position.y = drag.initialPosition.y + deltaY;

        // 实时边界钳制
        const bounds = this.getCanvasBounds();
        this._clampElementPosition(photo, bounds);

        // 对齐辅助线
        const pw = photo.size?.width || 200;
        const ph = photo.size?.height || 150;
        const snap = this._computeSnap(photo.position.x, photo.position.y, pw, ph, photo.id);
        if (snap.dx !== 0 || snap.dy !== 0) {
            photo.position.x += snap.dx;
            photo.position.y += snap.dy;
        }
        this._showSnapLines(snap.showV ? snap.vX : null, snap.showH ? snap.hY : null);

        const el = document.getElementById(`photo-${photo.id}`);
        if (el) {
            el.style.left = `${photo.position.x}px`;
            el.style.top = `${photo.position.y}px`;
        }

        // 实时更新左侧编辑面板坐标（只改两个 input，轻量）
        if (this.appState.editingPhotoId === photo.id) {
            if (this.elements.editPosX) this.elements.editPosX.value = Math.round(photo.position.x);
            if (this.elements.editPosY) this.elements.editPosY.value = Math.round(photo.position.y);
        }
        // 实时更新连线（RAF 批次内运行，不每帧重复调度）
        this._updatePhotoConnectionsFast(photo.id);
    },

    // 按指定角度增量旋转单张照片（移动端菜单入口）
    rotatePhotoById(photoId, degrees) {
        const wall = this.getCurrentWall();
        const photo = wall?.photos.find(p => p.id === photoId);
        if (!photo) return;

        photo.rotation = (photo.rotation || 0) + degrees;
        const photoEl = document.getElementById(`photo-${photoId}`);
        if (photoEl) {
            photoEl.style.transform = `rotate(${photo.rotation}deg)`;
        }

        this._updatePhotoConnectionsFast(photoId);

        if (this.appState.editingPhotoId === photoId) {
            if (this.elements.editRotation) this.elements.editRotation.value = Math.round(photo.rotation);
            if (this.elements.rotationValue) this.elements.rotationValue.textContent = `${Math.round(photo.rotation)}°`;
        }

        this._pushHistory('旋转照片');
        this._saveAll(true);
    },

    // handlePhotoResize 的 RAF 版本（按原图比例缩放）
    _handlePhotoResizeFast(e) {
        const rs = this.resizeState;
        if (!rs || !rs.isResizing) return;
        const deltaX = (e.clientX - rs.startX) / this.canvasState.scale;
        const deltaY = (e.clientY - rs.startY) / this.canvasState.scale;
        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === rs.photoId);
        if (!photo) return;
        const minSize = 50;
        // 使用照片的 aspectRatio（优先）或初始比例
        const aspectRatio = photo.aspectRatio || (rs.initialSize.width / rs.initialSize.height);
        let newWidth = rs.initialSize.width;
        let newHeight = rs.initialSize.height;
        let newX = rs.initialPosition.x;
        let newY = rs.initialPosition.y;
        // handle 为 'tl'/'tr'/'bl'/'br'，r=右边，l=左边，b=下边，t=上边
        if (rs.handle.includes('r')) {
            newWidth = Math.max(minSize, rs.initialSize.width + deltaX);
            newHeight = newWidth / aspectRatio;
        } else if (rs.handle.includes('l')) {
            newWidth = Math.max(minSize, rs.initialSize.width - deltaX);
            newHeight = newWidth / aspectRatio;
            newX = rs.initialPosition.x + rs.initialSize.width - newWidth;
        } else if (rs.handle.includes('b')) {
            newHeight = Math.max(minSize, rs.initialSize.height + deltaY);
            newWidth = newHeight * aspectRatio;
        } else if (rs.handle.includes('t')) {
            newHeight = Math.max(minSize, rs.initialSize.height - deltaY);
            newWidth = newHeight * aspectRatio;
            newY = rs.initialPosition.y + rs.initialSize.height - newHeight;
        }
        photo.size.width = newWidth;
        photo.size.height = newHeight;
        photo.position.x = newX;
        photo.position.y = newY;
        const el = document.getElementById(`photo-${photo.id}`);
        if (el) {
            const { width: displayW, height: displayH } = this.getPhotoDisplaySize(photo);
            el.style.left = `${photo.position.x}px`;
            el.style.top = `${photo.position.y}px`;
            el.style.width = `${displayW}px`;
            el.style.height = `${displayH}px`;
        }
        // 实时更新连线（RAF 批次内运行）
        this._updatePhotoConnectionsFast(photo.id);
    },

    // handleNodeDrag 的 RAF 版本（不调 updateNodeEditorValues）
    _handleNodeDragFast(e) {
        const drag = this.canvasState.activeNodeDrag;
        if (!drag) return;
        const deltaX = (e.clientX - drag.startX) / this.canvasState.scale;
        const deltaY = (e.clientY - drag.startY) / this.canvasState.scale;
        const wall = this.getCurrentWall();

        // 多选拖拽：移动所有多选元素
        if (drag.isMultiDrag) {
            const ms = this.appState.multiSelect;
            ms.photoIds.forEach(id => {
                const p = wall.photos.find(ph => ph.id === id);
                if (p && drag.multiInitialPositions[id]) {
                    p.position.x = drag.multiInitialPositions[id].x + deltaX;
                    p.position.y = drag.multiInitialPositions[id].y + deltaY;
                }
            });
            ms.nodeIds.forEach(id => {
                const n = wall.nodes.find(nd => nd.id === id);
                if (n && drag.multiInitialPositions[id]) {
                    n.position.x = drag.multiInitialPositions[id].x + deltaX;
                    n.position.y = drag.multiInitialPositions[id].y + deltaY;
                }
            });

            // 以基准节点做吸附
            const baseNode = wall.nodes.find(n => n.id === drag.nodeId);
            const baseEl = baseNode || wall.photos.find(p => p.id === drag.nodeId);
            if (baseEl) {
                const bw = baseEl.size?.width || (baseNode ? 150 : 200);
                const bh = baseEl.size?.height || (baseNode ? 80 : 150);
                const snap = this._computeSnap(baseEl.position.x, baseEl.position.y, bw, bh, baseEl.id);
                if (snap.dx !== 0 || snap.dy !== 0) {
                    ms.photoIds.forEach(id => {
                        const p = wall.photos.find(ph => ph.id === id);
                        if (p) { p.position.x += snap.dx; p.position.y += snap.dy; }
                    });
                    ms.nodeIds.forEach(id => {
                        const n = wall.nodes.find(nd => nd.id === id);
                        if (n) { n.position.x += snap.dx; n.position.y += snap.dy; }
                    });
                }
                this._showSnapLines(snap.showV ? snap.vX : null, snap.showH ? snap.hY : null);
            }

            // 更新 DOM
            ms.photoIds.forEach(id => {
                const p = wall.photos.find(ph => ph.id === id);
                if (p) {
                    const el = document.getElementById(`photo-${id}`);
                    if (el) {
                        el.style.left = `${p.position.x}px`;
                        el.style.top = `${p.position.y}px`;
                    }
                    this._updatePhotoConnectionsFast(id);
                }
            });
            ms.nodeIds.forEach(id => {
                const n = wall.nodes.find(nd => nd.id === id);
                if (n) {
                    const el = document.getElementById(`node-${id}`);
                    if (el) {
                        el.style.left = `${n.position.x}px`;
                        el.style.top = `${n.position.y}px`;
                    }
                    this._updateNodeConnectionsFast(id);
                }
            });
            return;
        }

        const node = wall.nodes.find(n => n.id === drag.nodeId);
        if (!node) return;
        node.position.x = drag.offsetX + deltaX;
        node.position.y = drag.offsetY + deltaY;

        // 实时边界钳制
        const bounds = this.getCanvasBounds();
        this._clampElementPosition(node, bounds);

        // 对齐辅助线
        const nw = node.size?.width || 150;
        const nh = node.size?.height || 80;
        const snap = this._computeSnap(node.position.x, node.position.y, nw, nh, node.id);
        if (snap.dx !== 0 || snap.dy !== 0) {
            node.position.x += snap.dx;
            node.position.y += snap.dy;
        }
        this._showSnapLines(snap.showV ? snap.vX : null, snap.showH ? snap.hY : null);

        const el = document.getElementById(`node-${node.id}`);
        if (el) {
            el.style.left = `${node.position.x}px`;
            el.style.top = `${node.position.y}px`;
        }
        // 实时更新连线（RAF 批次内运行）
        this._updateNodeConnectionsFast(node.id);
    },

    // ===== 对齐辅助线 =====

    _computeSnap(x, y, w, h, excludeId) {
        const wall = this.getCurrentWall();
        if (!wall) return { dx: 0, dy: 0, showH: false, showV: false, hY: null, vX: null };

        const bounds = this.getCanvasBounds();
        const scale = this.canvasState.scale;
        const threshold = 8 / scale;

        const myX = [x, x + w / 2, x + w];
        const myY = [y, y + h / 2, y + h];

        const targetsX = [];
        const targetsY = [];

        wall.photos.forEach(p => {
            if (p.id === excludeId) return;
            const pw = p.size?.width || 200;
            const ph = p.size?.height || 150;
            targetsX.push(p.position.x, p.position.x + pw / 2, p.position.x + pw);
            targetsY.push(p.position.y, p.position.y + ph / 2, p.position.y + ph);
        });
        wall.nodes.forEach(n => {
            if (n.id === excludeId) return;
            const nw = n.size?.width || 150;
            const nh = n.size?.height || 80;
            targetsX.push(n.position.x, n.position.x + nw / 2, n.position.x + nw);
            targetsY.push(n.position.y, n.position.y + nh / 2, n.position.y + nh);
        });

        targetsX.push(bounds.width / 2);
        targetsY.push(bounds.height / 2);

        let bestDx = threshold + 1;
        let bestDy = threshold + 1;
        let snapVX = null;
        let snapHY = null;

        for (const val of myX) {
            for (const t of targetsX) {
                const diff = t - val;
                if (Math.abs(diff) < Math.abs(bestDx)) {
                    bestDx = diff;
                    snapVX = t;
                }
            }
        }

        for (const val of myY) {
            for (const t of targetsY) {
                const diff = t - val;
                if (Math.abs(diff) < Math.abs(bestDy)) {
                    bestDy = diff;
                    snapHY = t;
                }
            }
        }

        const snapX = Math.abs(bestDx) <= threshold ? bestDx : 0;
        const snapY = Math.abs(bestDy) <= threshold ? bestDy : 0;

        return {
            dx: snapX,
            dy: snapY,
            showV: snapX !== 0,
            showH: snapY !== 0,
            vX: snapX !== 0 ? snapVX : null,
            hY: snapY !== 0 ? snapHY : null
        };
    },

    _showSnapLines(vX, hY) {
        const { scale, offset } = this.canvasState;
        const lineV = this.elements.snapLineV;
        const lineH = this.elements.snapLineH;

        if (vX !== null && lineV) {
            lineV.style.left = `${offset.x + vX * scale}px`;
            lineV.style.display = 'block';
        } else if (lineV) {
            lineV.style.display = 'none';
        }

        if (hY !== null && lineH) {
            lineH.style.top = `${offset.y + hY * scale}px`;
            lineH.style.display = 'block';
        } else if (lineH) {
            lineH.style.display = 'none';
        }
    },

    _hideSnapLines() {
        if (this.elements.snapLineV) this.elements.snapLineV.style.display = 'none';
        if (this.elements.snapLineH) this.elements.snapLineH.style.display = 'none';
    },

    // 节点缩放的 RAF 版本
    _handleNodeResizeFast(e) {
        const rs = this.canvasState.activeNodeResize;
        if (!rs || !rs.isResizing) return;
        const deltaX = e.clientX - rs.startX;
        const deltaY = e.clientY - rs.startY;
        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === rs.nodeId);
        if (!node) return;
        const minSize = 40;
        let newWidth = rs.initialSize.width;
        let newHeight = rs.initialSize.height;
        let newX = rs.initialPosition.x;
        let newY = rs.initialPosition.y;
        // 自由缩放，不约束比例
        switch (rs.handle) {
            case 'br':
                newWidth = Math.max(minSize, rs.initialSize.width + deltaX);
                newHeight = Math.max(minSize, rs.initialSize.height + deltaY);
                break;
            case 'bl':
                newWidth = Math.max(minSize, rs.initialSize.width - deltaX);
                newHeight = Math.max(minSize, rs.initialSize.height + deltaY);
                newX = rs.initialPosition.x + rs.initialSize.width - newWidth;
                break;
            case 'tr':
                newWidth = Math.max(minSize, rs.initialSize.width + deltaX);
                newHeight = Math.max(minSize, rs.initialSize.height - deltaY);
                newY = rs.initialPosition.y + rs.initialSize.height - newHeight;
                break;
            case 'tl':
                newWidth = Math.max(minSize, rs.initialSize.width - deltaX);
                newHeight = Math.max(minSize, rs.initialSize.height - deltaY);
                newX = rs.initialPosition.x + rs.initialSize.width - newWidth;
                newY = rs.initialPosition.y + rs.initialSize.height - newHeight;
                break;
        }
        node.size.width = newWidth;
        node.size.height = newHeight;
        node.position.x = newX;
        node.position.y = newY;
        const el = document.getElementById(`node-${rs.nodeId}`);
        if (el) {
            el.style.width = `${newWidth}px`;
            el.style.height = `${newHeight}px`;
            el.style.left = `${newX}px`;
            el.style.top = `${newY}px`;
        }
        // 实时更新连线（RAF 批次内运行）
        this._updateNodeConnectionsFast(rs.nodeId);
    },


    // 根据主色生成连线各层颜色
    _getConnectionColors(mainColor) {
        let hex = (mainColor || '#C62828').replace('#', '');
        // 支持 3 位简写 hex（如 #abc）扩展为 6 位（#aabbcc）
        if (hex.length === 3) {
            hex = hex.split('').map(c => c + c).join('');
        }
        const num = parseInt(hex, 16) || 0;
        const r = (num >> 16) & 0xFF;
        const g = (num >> 8) & 0xFF;
        const b = num & 0xFF;
        const darken = (v, amt) => Math.max(0, v - amt);
        const lighten = (v, amt) => Math.min(255, v + amt);
        const toHex = (rv, gv, bv) => `#${((rv << 16) | (gv << 8) | bv).toString(16).padStart(6, '0')}`;
        return {
            base: `rgba(${darken(r, 100)}, ${darken(g, 120)}, ${darken(b, 100)}, 0.45)`,
            mid: toHex(darken(r, 40), darken(g, 50), darken(b, 40)),
            top: toHex(lighten(r, 50), lighten(g, 40), lighten(b, 40)),
            main: mainColor || '#C62828'
        };
    },

    connectionIndex() {
        const page = this.getCurrentPage();
        if (this._lineIndex?.page !== page || this._lineIndex.connections !== page.connections) {
            this._lineIndex = indexPage(page);
        }
        return this._lineIndex;
    },

    connectionEnds(line) {
        const index = this.connectionIndex();
        return [endpoint(index,line,'from'), endpoint(index,line,'to')];
    },

    _updateConnectionPaths(refs, from, to, line, animate = false) {
        move(refs,from,to,line,this.canvasState.scale,animate && !this._renderingSnapshot);
    },

    updateLinkedLines(key) {
        const index = this.connectionIndex();
        const dragging = this.dragState?.isDragging || this.canvasState.activeNodeDrag;
        for (const line of index.links.get(key) || []) {
            const refs = this._connRefs[line.id];
            if (!refs || this._updatedLines?.has(line)) continue;
            this._updatedLines?.add(line);
            this._updateConnectionPaths(refs, endpoint(index,line,'from'), endpoint(index,line,'to'), line, !!dragging);
        }
    },

    _updateNodeConnectionsFast(id) { this.updateLinkedLines('node:' + id); },
    _updatePhotoConnectionsFast(id) { this.updateLinkedLines('photo:' + id); },

    onGlobalMouseUp(e) {
        if (this.canvasState.activeNodeDrag || this.dragState?.isDragging) {
            this._lastMouseEvent = e;
            this._rafPending = true;
            this._processMouseMove();
            const wall = this.getCurrentWall();
            this._invalidatePageSnapshot(wall,wall.currentPageId);
        }
        // 结束框选
        if (this.canvasState._lassoState.isActive) {
            this._endLasso(e);
        }

        // 结束画布拖拽
        if (this.canvasState.isDragging) {
            this._moveCanvasPan(e);
            this.canvasState.isDragging = false;
            // 恢复 canvas 动画
            this.elements.infiniteCanvas.style.transition = '';
            this.elements.canvasWrapper.style.cursor = this._spaceDragActive ? 'grab' : (this.appState.connectingFromId ? 'crosshair' : '');
            this._clampOffset();
            this.updateCanvas();
        }

        // 结束照片拖拽
        if (this.dragState && this.dragState.isDragging) {
            this.endPhotoDrag();
        }

        // 结束照片调整大小
        if (this.resizeState && this.resizeState.isResizing) {
            this.endPhotoResize();
        }

        // 结束装饰拖拽
        if (this.decoDragState && this.decoDragState.isDragging) {
            this.endDecoDrag();
        }

        // 结束装饰调整大小
        if (this.decoResizeState && this.decoResizeState.isResizing) {
            this.endDecoResize();
        }

        // 结束节点拖拽
        if (this.canvasState.activeNodeDrag) {
            this.endNodeDrag();
        }

        // 结束节点缩放
        if (this.canvasState.activeNodeResize && this.canvasState.activeNodeResize.isResizing) {
            this.endNodeResize();
        }
    },

    // ===== 键盘快捷键处理 =====

    _handleDeleteKey() {
        if (this.appState.decorationEditMode) {
            if (this.appState.editingDecoId) this.deleteDeco(this.appState.editingDecoId);
            return;
        }
        if (this.appState.multiSelect.isActive) {
            this._deleteMultiSelected();
        } else if (this.appState.editingPhotoId) {
            this.deleteCurrentPhoto();
        } else if (this.appState.editingNodeId) {
            this.deleteCurrentNode();
        } else if (this.appState.selectedConnectionId) {
            this.deleteConnection();
        } else if (this.appState.selectedPhotoId) {
            this.deletePhotoById(this.appState.selectedPhotoId);
        } else if (this.appState.selectedNodeId) {
            this.deleteNodeById(this.appState.selectedNodeId);
        }
    },

    _handleEscapeKey() {
        if (this.appState.viewingPhotoId) return this.closeFullscreenViewer();
        if (this.canvasState._lassoState?.isActive) {
            this.canvasState._lassoState.isActive = false;
            this.elements.lassoRectangle.style.display = 'none';
            return this._clearMultiSelect();
        }
        if (this.appState.multiSelect.isActive) return this._clearMultiSelect();
        // 退出装饰编辑模式
        if (this.appState.decorationEditMode) {
            this.exitDecoEditMode();
            return;
        }
        // 关闭各种编辑器面板
        if (this.appState.editingPhotoId) {
            this.closeEditor();
            return;
        }
        if (this.appState.editingNodeId) {
            this.closeNodeEditor();
            return;
        }
        if (this.appState.selectedConnectionId) {
            this.closeConnectionEditor();
            return;
        }
        // 取消连接模式
        if (this.appState.connectingFromId) {
            this.cancelConnection();
            return;
        }
        // 清除选中
        this.clearSelection();
    },

    _startSpaceDragMode() {
        if (this.canvasState.isDragging) return;
        this._spaceDragActive = true;
        this.elements.canvasWrapper.style.cursor = 'grab';
    },

    _endSpaceDragMode() {
        if (!this._spaceDragActive) return;
        this._spaceDragActive = false;
        this.elements.canvasWrapper.style.cursor = '';
    },

});
