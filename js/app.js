import {initMaterials} from './materials.js';
import {initNodeStyle} from './node-style.js';
import {initNodePicture} from './node-picture.js';
import {initProjectDialogs} from './project-dialogs.js';
import {initDecoPicker} from './deco-picker.js';
import {initCurveControls} from './curve-controls.js';
import {initRotation} from './rotation.js';
import {initAppearance} from './appearance.js';
import { initResources } from './resources.js';
import { initMap } from './viewport.js';
import { app } from './state.js';

// 工具函数（不挂载到 app）
import './utils.js';

// 领域模块（通过 Object.assign 挂载方法到 app）
import './wall-manager.js';
import './canvas-engine.js';
import './photo-system.js';
import './node-system.js';
import './connection-math.js';
import './connection-system.js';
import './interaction-engine.js';
import './drag-resize.js';
import './lasso.js';
import './connection-ui.js';
import './deletion.js';
import './editor-panels.js';
import './deco-interaction.js';
import './photo-picker.js';
import './fullscreen-viewer.js';
import './sync-viewer.js';
import './bgm-player.js';
import './persistence.js';
import './history.js';
import './backup-manager.js';
import './auth.js';
import './ui-chrome.js';

Object.assign(app, {
    // 初始化函数
    async init() {
        this.cacheElements();
        this.initEventListeners();

        // 初始化主题（从 localStorage 读取偏好）
        this.initTheme();

        // 优先从服务器加载数据
        await this.loadFromServer();

        // 迁移旧格式墙到多页格式
        this.walls.forEach(wall => {
            if (!wall.pages) this._migrateWallToPages(wall);
            this._ensurePageProxy(wall);
        });

        // 如果没有墙,创建默认墙
        if (this.walls.length === 0) {
            this.createDefaultWall();
        }

        // 如果没有当前墙ID,设置第一个墙为当前墙
        if (!this.currentWallId && this.walls.length > 0) {
            this.currentWallId = this.walls[0].id;
            const page = this.getCurrentPage();
            this.canvasState = { ...(page?.canvasState || this.walls[0].canvasState) };
        }

        this.initPhotos();
        this.initNodes();
        this.renderCanvasBounds();
        this.renderBgDecorations();
        this.initPhotoPicker();
        this.updateCanvas();
        this.fitToScreen();  // 自动适应屏幕，确保内容可见
        this.updateUI();
        this.updateWallHeader();
        this.renderWallList();
        this.renderPageNav();
        this.checkFirstVisit();

        // 确保默认是查看模式
        if (this.appState.isEditMode) {
            this.switchToViewMode();
        }

        // 记录初始状态作为撤销基准
        initMap();
        initRotation();
        initAppearance();
        initCurveControls();
        initDecoPicker();
        initNodePicture();
        initNodeStyle();
        initResources();
        initMaterials();
        initProjectDialogs();
        this._pushHistory('初始状态');
        this._updateUndoRedoButtons();

        // 加载历史版本列表
        this.loadBackups();

        const preserveDraft = () => {
            if (this._dirty) this._cacheDraft({
                walls: this._serializeWalls(), currentWallId: this.currentWallId, version: this._serverVersion
            }, true);
        };
        window.addEventListener('pagehide', preserveDraft);
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) preserveDraft();
        });
        window.addEventListener('online', () => {
            if (this._dirty && !this._conflict) this._saveAll(true);
        });
        window.addEventListener('beforeunload', event => {
            if (!this._dirty) return;
            preserveDraft();
            event.preventDefault();
            event.returnValue = '';
        });

        // 页面卸载时释放持有的锁
        window.addEventListener('pagehide', () => {
            if (this._currentLock) {
                this.releaseLock(this._currentLock.wallId);
            }
            // CRITICAL 2.2: 页面关闭时取消翻页动画，避免 DOM 状态污染
            if (this._cancelPageFlip) this._cancelPageFlip();
        });

        // CRITICAL 2.2: 切到后台时也取消翻页，避免 RAF 暂停导致的错位
        document.addEventListener('visibilitychange', () => {
            if (document.hidden && this._pageFlipAnimating) {
                if (this._cancelPageFlip) this._cancelPageFlip();
            }
        });

        // 初始化 BGM 播放器
        this.initBgmPlayer();
    },

    // 缓存DOM元素
    cacheElements() {
        this.elements = {
            // 画布相关
            canvasWrapper: document.getElementById('canvas-wrapper'),
            infiniteCanvas: document.getElementById('infinite-canvas'),
            photosContainer: document.getElementById('photos-container'),
            lassoRectangle: document.getElementById('lasso-rectangle'),
            canvasEmptyState: document.getElementById('canvas-empty-state'),

            // 移动端
            mobileMenuToggle: document.getElementById('mobile-menu-toggle'),
            mobileContextMenu: document.getElementById('mobile-context-menu'),
            mobileBottomBar: document.getElementById('mobile-bottom-bar'),
            snapLineH: document.getElementById('snap-line-h'),
            snapLineV: document.getElementById('snap-line-v'),

            // 控制按钮
            zoomIn: document.getElementById('zoom-in'),
            zoomOut: document.getElementById('zoom-out'),
            resetView: document.getElementById('reset-view'),
            fitToScreen: document.getElementById('fit-to-screen'),

            viewMode: document.getElementById('view-mode'),
            editMode: document.getElementById('edit-mode'),
            themeToggle: document.getElementById('theme-toggle'),

            // 显示元素
            zoomLevel: document.getElementById('zoom-level'),
            canvasPosition: document.getElementById('canvas-position'),
            viewportSize: document.getElementById('viewport-size'),
            canvasHint: document.getElementById('canvas-hint'),
            photoCount: document.getElementById('photo-count'),
            undoBtn: document.getElementById('undo-btn'),
            redoBtn: document.getElementById('redo-btn'),

            // 搜索
            searchInput: document.getElementById('search-input'),

            // 编辑面板
            editorPanel: document.getElementById('editor-panel'),
            sidebarRight: document.getElementById('sidebar-right'),
            closeEditor: document.getElementById('close-editor'),
            editorPreviewImg: document.getElementById('editor-preview-img'),
            editMyNote: document.getElementById('edit-my-note'),
            editPosX: document.getElementById('edit-pos-x'),
            editPosY: document.getElementById('edit-pos-y'),
            editWidth: document.getElementById('edit-width'),
            editHeight: document.getElementById('edit-height'),
            editRotation: document.getElementById('edit-rotation'),
            rotationValue: document.getElementById('rotation-value'),
            resetRotation: document.getElementById('reset-rotation'),
            openDecorationEditor: document.getElementById('open-decoration-editor'),
            decorationEditorPanel: document.getElementById('decoration-editor-panel'),
            closeDecorationEditor: document.getElementById('close-decoration-editor'),
            backToBasicEditor: document.getElementById('back-to-basic-editor'),
            decorationList: document.getElementById('decoration-list'),
            bgDecorationBtn: document.getElementById('bg-decoration-btn'),
            deletePageBtn: document.getElementById('delete-page-btn'),
            bgDecorationEditorPanel: document.getElementById('bg-decoration-editor-panel'),
            closeBgDecorationEditor: document.getElementById('close-bg-decoration-editor'),
            bgDecorationList: document.getElementById('bg-decoration-list'),
            defaultConnColor: document.getElementById('default-conn-color'),
            bgTileEnabled: document.getElementById('bg-tile-enabled'),
            bgTileControls: document.getElementById('bg-tile-controls'),
            bgTilePreview: document.getElementById('bg-tile-preview'),
            bgTileSize: document.getElementById('bg-tile-size'),
            bgTileOpacity: document.getElementById('bg-tile-opacity'),
            bgTileOpacityValue: document.getElementById('bg-tile-opacity-value'),
            bgTileClear: document.getElementById('bg-tile-clear'),
            saveChanges: document.getElementById('save-changes'),
            cancelEdit: document.getElementById('cancel-edit'),
            deletePhoto: document.getElementById('delete-photo'),

            // 历史版本
            backupToggle: document.getElementById('backup-toggle'),
            backupChevron: document.getElementById('backup-chevron'),
            backupContent: document.getElementById('backup-content'),
            backupList: document.getElementById('backup-list'),
            backupEmpty: document.getElementById('backup-empty'),
            trashList: document.getElementById('trash-list'),
            trashEmpty: document.getElementById('trash-empty'),
            backupTabs: document.getElementById('backup-tabs'),
            markVersionBtn: document.getElementById('mark-version-btn'),
            refreshBackupsBtn: document.getElementById('refresh-backups-btn'),
            previewBanner: document.getElementById('preview-banner'),
            previewVersionName: document.getElementById('preview-version-name'),
            previewExitBtn: document.getElementById('preview-exit-btn'),

            // 墙管理相关
            wallList: document.getElementById('wall-list'),
            addMainWallBtn: document.getElementById('add-main-wall-btn'),
            addChildWallBtn: document.getElementById('add-child-wall-btn'),
            renameWallBtn: document.getElementById('rename-wall-btn'),
            deleteWallBtn: document.getElementById('delete-wall-btn'),
            exportWallBtn: document.getElementById('export-wall-btn'),
            exportImageBtn: document.getElementById('export-image-btn'),
            importWallBtn: document.getElementById('import-wall-btn'),
            backToParent: document.getElementById('back-to-parent'),
            currentWallName: document.getElementById('current-wall-name'),

            // 节点编辑面板
            nodeEditorPanel: document.getElementById('node-editor-panel'),
            closeNodeEditor: document.getElementById('close-node-editor'),
            nodeTitle: document.getElementById('node-title'),
            nodeWidth: document.getElementById('node-width'),
            nodeHeight: document.getElementById('node-height'),
            nodeFontsize: document.getElementById('node-fontsize'),
            nodeColor: document.getElementById('node-color'),
            nodeBgOpacity: document.getElementById('node-bg-opacity'),
            nodeBgOpacityValue: document.getElementById('node-bg-opacity-value'),
            nodeTextcolor: document.getElementById('node-textcolor'),
            nodeSubwall: document.getElementById('node-subwall'),
            saveNodeChanges: document.getElementById('save-node-changes'),
            openNodeDecorationEditor: document.getElementById('open-node-decoration-editor'),
            deleteNodeBtn: document.getElementById('delete-node-btn'),
            cancelNodeEdit: document.getElementById('cancel-node-edit'),
            deleteNode: document.getElementById('delete-node'),

            // 连接编辑面板
            connectionEditorPanel: document.getElementById('connection-editor-panel'),
            closeConnectionEditor: document.getElementById('close-connection-editor'),
            connSag: document.getElementById('conn-sag'),
            connSagValue: document.getElementById('conn-sag-value'),
            connColor: document.getElementById('conn-color'),
            connFromName: document.getElementById('conn-from-name'),
            connToName: document.getElementById('conn-to-name'),
            deleteConnectionBtn: document.getElementById('delete-connection'),

            // 其他
            addPhotoBtn: document.getElementById('add-photo-btn'),
            addNodeBtn: document.getElementById('add-node-btn'),
            startConnectionBtn: document.getElementById('start-connection-btn'),
            startPhotoConnectionBtn: document.getElementById('start-photo-connection-btn'),
            // 节点和连线相关
            nodesContainer: document.getElementById('nodes-container'),
            connectionsContainer: document.getElementById('connections-container'),
            tempConnectionSvg: document.getElementById('temp-connection-svg'),

            // 批量操作栏
            bulkActionsBar: document.getElementById('bulk-actions-bar'),
            bulkCount: document.getElementById('bulk-count'),
            bulkRotateLeft: document.getElementById('bulk-rotate-left'),
            bulkRotateRight: document.getElementById('bulk-rotate-right'),
            bulkDelete: document.getElementById('bulk-delete'),

            // 页导航
            pageNavBar: document.getElementById('page-nav-bar'),
            pageNavInput: document.getElementById('page-nav-input'),
            pageNavTotal: document.getElementById('page-nav-total'),
            pagePrevBtn: document.getElementById('page-prev'),
            pageNextBtn: document.getElementById('page-next'),
            pageAddBtn: document.getElementById('page-nav-add'),
            pageFlipPrev: document.getElementById('page-flip-prev'),
            pageFlipNext: document.getElementById('page-flip-next'),
            pageFlipOverlay: document.getElementById('page-flip-overlay'),
            pageFlipSheet: document.getElementById('page-flip-sheet'),
        };
    },

    // 初始化照片数据
    initPhotos() {
        const wall = this.getCurrentWall();
        this.renderPhotos();
    },

    // 初始化节点系统
    initNodes() {
        const wall = this.getCurrentWall();
        this.renderNodes();
        this.renderConnections();
    },

    // 工具函数
    showNotification(message, type = 'info') {
        const notification = document.createElement('div');
        notification.className = `notification ${type}`;
        notification.textContent = message;
        notification.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            padding: 12px 20px;
            background: var(--color-${type === 'error' ? 'danger' : type === 'success' ? 'accent' : 'primary'});
            color: white;
            border-radius: 8px;
            z-index: 1000;
            pointer-events: none;
            animation: slideIn 0.3s ease;
        `;
        document.body.appendChild(notification);
        setTimeout(() => {
            if (notification.parentElement) {
                notification.parentElement.removeChild(notification);
            }
        }, 3000);
    },

    checkFirstVisit() {
        // 已移除首次访问提示界面
    },

    closeHintOverlay() {
        // 已移除提示界面
    },

    showHintOverlay(message) {
        this.showNotification(message, 'info');
    },

    promptRenameWall() {
        const wall = this.getCurrentWall();
        const newName = prompt('请输入新的墙名称:', wall.name);
        if (newName !== null) {
            this.renameWall(newName);
        }
    },

    // 启动应用
    async start() {
        const auth = await this.checkAuthStatus();
        if (auth.setupRequired) {
            this._setLoginMode('setup');
            this.showLoginOverlay();
            this.bindLoginEvents();
            return;
        }
        if (!auth.loggedIn) {
            this._setLoginMode('login');
            this.showLoginOverlay();
            this.bindLoginEvents();
            return;
        }
        this.currentUser = auth.user;
        this.applyUserRoleUI();

        let initialized = false;
        const doInit = async () => {
            if (!initialized) {
                initialized = true;
                await this.init();
            }
        };

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', doInit);
        } else {
            doInit();
        }
    },
});

// 启动应用
app.start();
