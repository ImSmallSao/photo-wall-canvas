// ===== 全局状态和配置 =====
export const app = {
    // 所有照片墙数据
    walls: [],

    // 当前活动墙ID
    currentWallId: null,

    // 画布状态(已移动到墙数据内,此为临时状态)
    canvasState: {
        scale: 1.0,
        offset: { x: 0, y: 0 },
        center: { x: 0, y: 0 },
        isDragging: false,
        dragStart: { x: 0, y: 0 },
        lastOffset: { x: 0, y: 0 },
        minScale: 0.1,
        maxScale: 5.0,
        // 节点拖拽状态
        activeNodeDrag: null,
        // 框选状态
        _lassoState: {
            isActive: false,
            startX: 0,
            startY: 0,
            currentX: 0,
            currentY: 0
        }
    },

    // 服务器数据版本号（乐观锁）
    _serverVersion: 0,

    // 应用状态
    appState: {
        isEditMode: false,
        isPreviewMode: false,
        currentTheme: 'dark',
        selectedPhotoId: null,
        selectedNodeId: null,
        selectedConnectionId: null,
        editingPhotoId: null,
        viewingPhotoId: null,
        editingNodeId: null,
        currentCategory: 'all',
        searchQuery: '',
        collapsedWallIds: [],  // 存储被折叠的主墙ID

        // 连接状态：起点节点ID，起点类型('node' 或 'photo')
        connectingFromId: null,
        connectingFromType: null,

        // 多选状态
        multiSelect: {
            photoIds: new Set(),
            nodeIds: new Set(),
            isActive: false
        },

        // 装饰编辑模式
        decorationEditMode: false,
        decorationEditTarget: null,   // 'photo' | 'node' | 'background'
        editingDecoId: null,
        editingPhotoIdForDeco: null,
        editingNodeIdForDeco: null,
    },

    // 全屏查看器缩放/拖拽状态
    _viewerScale: 1,
    _viewerTranslate: { x: 0, y: 0 },
    _viewerDragging: false,
    _viewerDragStart: { x: 0, y: 0 },

    // 照片拖拽状态
    dragState: {
        isDragging: false,
        photoId: null,
        startX: 0,
        startY: 0,
        initialPosition: { x: 0, y: 0 }
    },

    // 照片调整大小状态
    resizeState: {
        isResizing: false,
        photoId: null,
        handle: null,
        startX: 0,
        startY: 0,
        initialSize: { width: 0, height: 0 },
        initialPosition: { x: 0, y: 0 }
    },

    // 装饰拖拽/缩放状态
    decoDragState: null,
    decoResizeState: null,

    // 撤销/重做历史栈
    _history: {
        stack: [],
        index: -1,
        maxDepth: 30,
        isRestoring: false
    },

    // DOM元素引用
    elements: {},

    // 连线DOM引用缓存（key=connId），避免每帧 querySelector
    _connRefs: {},

    // 保存防抖定时器
    _saveDebounceTimer: null,

    // 服务器保存状态（防止并发请求导致乐观锁冲突）
    _saveInProgress: false,
    _savePending: false,

    // 连线拖拽状态（用于 _saveAll 的 isInteracting 判定）
    _connectionDragInProgress: false,

    // 墙锁状态
    _currentLock: null,           // { wallId, userId, username, lockedAt, expiresAt }
    _wallVersions: {},            // { wallId: version }
    _syncPollTimer: null,         // 查看者轮询定时器
    _lockRenewTimer: null,        // 锁续期定时器
    _lockRenewInterval: 10000,    // 续期间隔 10 秒
    _syncPollInterval: 3000,      // 轮询间隔 3 秒
    _isViewerSyncing: false,      // 是否正在作为查看者同步
};
