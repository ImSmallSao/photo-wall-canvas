import { app } from './state.js';

Object.assign(app, {
    // ===== 照片选择弹窗 =====
    _pendingPhotoPosition: null,
    _pickerAllPhotos: [],
    _pickerFiltered: [],
    _pickerSelectedPaths: new Set(),
    _pickerPage: 1,
    _pickerPageSize: 25,
    _pickerItemPool: [],
    _pickerDirectories: {},
    _pickerCurrentTab: 'all',
    _pickerCurrentPath: '',
    _pickerNavStack: [],
    _pickerPreviewIndex: -1,
    _pickerPreviewLoader: null,
    _pickerLastClickedPath: null,
    _pickerLassoEl: null,
    _pickerLassoState: null,

    showPhotoPicker() {
        const overlay = document.getElementById('photo-picker-overlay');
        const grid = document.getElementById('photo-grid');
        const loading = document.getElementById('picker-loading');
        const empty = document.getElementById('picker-empty');

        this._hideAllPickerItems();
        loading.style.display = 'block';
        empty.style.display = 'none';
        this._pickerAllPhotos = [];
        this._pickerDirectories = {};
        this._pickerCurrentTab = 'all';
        this._pickerCurrentPath = '';
        this._pickerNavStack = [];
        this._pickerPreviewIndex = -1;
        this._pickerLastClickedPath = null;
        this._updatePickerFolderNav();

        // 恢复网格尺寸
        const savedSize = localStorage.getItem('picker-grid-size') || 'small';
        this._setPickerGridSize(savedSize);

        // 重置文件夹标签
        document.querySelectorAll('.folder-tab').forEach(t => t.classList.remove('active'));
        const allTab = document.querySelector('.folder-tab[data-folder="all"]');
        if (allTab) allTab.classList.add('active');

        document.getElementById('picker-confirm').disabled = true;
        document.getElementById('picker-count').textContent = '加载中...';

        overlay.classList.add('active');

        this._loadPickerPhotos().then(() => {
            loading.style.display = 'none';
            this._buildFolderTabs();
            this._pickerFiltered = this._pickerAllPhotos;
            this._pickerPage = 1;
            this._renderPickerPage();
        });
    },

    hidePhotoPicker() {
        this._closePickerPreview();
        document.getElementById('photo-picker-overlay').classList.remove('active');
        this._pendingPhotoPosition = null;
        this._pickerSelectedPaths.clear();
        this._pickerLastClickedPath = null;
        // 清理可能未结束的框选
        if (this._pickerLassoState && this._pickerLassoState.isActive) {
            this._pickerLassoState.isActive = false;
            document.removeEventListener('mousemove', this._onPickerLassoMove);
            document.removeEventListener('mouseup', this._onPickerLassoUp);
            if (this._pickerLassoEl) this._pickerLassoEl.style.display = 'none';
        }
    },

    async _loadPickerPhotos() {
        try {
            const res = await fetch('api/list-photos.php?refresh=1');
            const data = await res.json();
            this._pickerAllPhotos = data.photos || [];
            this._pickerDirectories = data.directories || {};
        } catch (e) {
            this._pickerAllPhotos = [];
            this._pickerDirectories = {};
        }
    },

    _hideAllPickerItems() {
        this._pickerItemPool.forEach(item => {
            item.style.display = 'none';
            const img = item.querySelector('img');
            if (img) {
                img.src = '';
                img.onerror = null;
            }
        });
    },

    _initPickerItemPool(grid) {
        const maxSize = this._pickerPageSize;
        for (let i = 0; i < maxSize; i++) {
            const item = document.createElement('div');
            item.className = 'photo-grid-item';
            item.style.display = 'none';
            item.innerHTML = `<span class="photo-check"><i class="fas fa-check"></i></span><img decoding="async" loading="lazy" alt=""><span class="photo-name"></span>`;
            const img = item.querySelector('img');
            img.onerror = (e) => {
                const fallback = e.target.dataset.fallback;
                e.target.dataset.fallback = '';
                if (fallback && e.target.getAttribute('src') !== fallback) {
                    e.target.src = fallback;
                }
            };
            grid.appendChild(item);
            this._pickerItemPool.push(item);
        }
    },

    _renderPickerGrid(photos, folderEntries = []) {
        const grid = document.getElementById('photo-grid');
        const empty = document.getElementById('picker-empty');
        const totalVisible = photos.length + folderEntries.length;

        if (totalVisible === 0) {
            this._hideAllPickerItems();
            empty.style.display = 'block';
            document.getElementById('picker-count').textContent = '无照片';
            this._updatePickerCount();
            return;
        }

        empty.style.display = 'none';

        if (!this._pickerItemPool.length) {
            this._initPickerItemPool(grid);
        }

        const pool = this._pickerItemPool;

        // 先渲染文件夹入口
        folderEntries.forEach((f, i) => {
            const item = pool[i];
            if (!item) return;
            item.style.display = '';
            item.dataset.path = '';
            item.dataset.folderPath = f.path;
            item.classList.remove('selected');
            item.classList.add('folder-entry');

            const img = item.querySelector('img');
            img.src = '';
            img.alt = '';
            img.dataset.fallback = '';
            img.style.display = 'none';

            const nameEl = item.querySelector('.photo-name');
            nameEl.textContent = f.name;

            // 添加/更新文件夹图标
            let icon = item.querySelector('.folder-entry-icon');
            if (!icon) {
                icon = document.createElement('div');
                icon.className = 'folder-entry-icon';
                icon.innerHTML = '<i class="fas fa-folder"></i>';
                item.insertBefore(icon, nameEl);
            }
        });

        // 再渲染照片
        photos.forEach((p, i) => {
            const item = pool[folderEntries.length + i];
            if (!item) return;
            const src = this._pickerThumbSrc(p.path);
            const isSelected = this._pickerSelectedPaths.has(p.path);

            item.style.display = '';
            item.dataset.path = p.path;
            item.dataset.folderPath = '';
            item.classList.toggle('selected', isSelected);
            item.classList.remove('folder-entry');

            const img = item.querySelector('img');
            img.style.display = '';
            img.src = src;
            img.alt = p.name || '';
            img.dataset.fallback = `api/photo-proxy.php?path=${encodeURIComponent(p.path)}`;

            const nameEl = item.querySelector('.photo-name');
            nameEl.textContent = p.name || '';

            // 移除文件夹图标
            const icon = item.querySelector('.folder-entry-icon');
            if (icon) icon.remove();
        });

        for (let i = totalVisible; i < pool.length; i++) {
            pool[i].style.display = 'none';
        }

        this._updatePickerCount();
    },

    _updatePickerCount() {
        const sel = this._pickerSelectedPaths.size;
        document.getElementById('picker-count').textContent = sel > 0
            ? `已选 ${sel} 张`
            : `共 ${this._pickerFiltered.length} 张照片`;
        document.getElementById('picker-confirm').disabled = sel === 0;
    },

    _pickerThumbSrc(path) {
        return `api/photo-proxy.php?thumb=1&path=${encodeURIComponent(path)}`;
    },

    _setPickerGridSize(size) {
        const grid = document.getElementById('photo-grid');
        if (!grid) return;
        grid.classList.remove('size-medium', 'size-large');
        if (size === 'medium') grid.classList.add('size-medium');
        if (size === 'large') grid.classList.add('size-large');
        document.querySelectorAll('.picker-size-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.size === size);
        });
        localStorage.setItem('picker-grid-size', size);
    },

    _openPickerPreview(startIndex) {
        this._pickerPreviewIndex = startIndex;
        const overlay = document.getElementById('picker-preview-overlay');
        if (!overlay) return;
        overlay.style.display = 'flex';
        this._showPickerPreviewAt(startIndex);

        // 键盘事件
        this._onPickerPreviewKeydown = (e) => {
            if (e.key === 'Escape') this._closePickerPreview();
            else if (e.key === 'ArrowLeft') this._showPickerPreviewAt(this._pickerPreviewIndex - 1);
            else if (e.key === 'ArrowRight') this._showPickerPreviewAt(this._pickerPreviewIndex + 1);
        };
        document.addEventListener('keydown', this._onPickerPreviewKeydown);

        // 触摸滑动
        this._pickerPreviewTouchStartX = 0;
        this._onPickerPreviewTouchStart = (e) => {
            this._pickerPreviewTouchStartX = e.touches[0].clientX;
        };
        this._onPickerPreviewTouchEnd = (e) => {
            const dx = e.changedTouches[0].clientX - this._pickerPreviewTouchStartX;
            if (Math.abs(dx) > 50) {
                if (dx > 0) this._showPickerPreviewAt(this._pickerPreviewIndex - 1);
                else this._showPickerPreviewAt(this._pickerPreviewIndex + 1);
            }
        };
        overlay.addEventListener('touchstart', this._onPickerPreviewTouchStart, { passive: true });
        overlay.addEventListener('touchend', this._onPickerPreviewTouchEnd, { passive: true });
    },

    _showPickerPreviewAt(index) {
        if (index < 0 || index >= this._pickerFiltered.length) return;
        this._pickerPreviewIndex = index;
        const photo = this._pickerFiltered[index];
        if (!photo) return;

        const thumbEl = document.getElementById('picker-preview-thumb');
        const origEl = document.getElementById('picker-preview-original');
        const nameEl = document.getElementById('picker-preview-name');
        const prevBtn = document.getElementById('picker-preview-prev');
        const nextBtn = document.getElementById('picker-preview-next');

        // 1. 立即显示缩略图
        thumbEl.src = this._pickerThumbSrc(photo.path);
        origEl.style.opacity = '0';
        origEl.src = '';
        nameEl.textContent = photo.name || '';

        // 2. 中断旧的原图加载
        if (this._pickerPreviewLoader) {
            this._pickerPreviewLoader.onload = null;
            this._pickerPreviewLoader.onerror = null;
            this._pickerPreviewLoader.src = '';
            this._pickerPreviewLoader = null;
        }

        // 3. 开始新的原图加载
        const loader = new Image();
        this._pickerPreviewLoader = loader;
        loader.onload = () => {
            if (this._pickerPreviewLoader !== loader) return;
            origEl.src = loader.src;
            origEl.style.opacity = '1';
        };
        loader.onerror = () => {
            if (this._pickerPreviewLoader !== loader) return;
            // 保持缩略图
        };
        loader.src = photo.url;

        // 4. 更新导航按钮
        if (prevBtn) prevBtn.style.visibility = index > 0 ? 'visible' : 'hidden';
        if (nextBtn) nextBtn.style.visibility = index < this._pickerFiltered.length - 1 ? 'visible' : 'hidden';

        // 5. 更新预览层复选框状态
        this._updatePickerPreviewCheckState();
    },

    _closePickerPreview() {
        const overlay = document.getElementById('picker-preview-overlay');
        if (overlay) overlay.style.display = 'none';

        if (this._pickerPreviewLoader) {
            this._pickerPreviewLoader.onload = null;
            this._pickerPreviewLoader.onerror = null;
            this._pickerPreviewLoader.src = '';
            this._pickerPreviewLoader = null;
        }

        if (this._onPickerPreviewKeydown) {
            document.removeEventListener('keydown', this._onPickerPreviewKeydown);
            this._onPickerPreviewKeydown = null;
        }

        const overlayEl = document.getElementById('picker-preview-overlay');
        if (overlayEl && this._onPickerPreviewTouchStart) {
            overlayEl.removeEventListener('touchstart', this._onPickerPreviewTouchStart);
            overlayEl.removeEventListener('touchend', this._onPickerPreviewTouchEnd);
            this._onPickerPreviewTouchStart = null;
            this._onPickerPreviewTouchEnd = null;
        }
    },

    _updatePickerPreviewCheckState() {
        const btn = document.getElementById('picker-preview-check');
        if (!btn) return;
        const photo = this._pickerFiltered[this._pickerPreviewIndex];
        if (!photo) return;
        const isSelected = this._pickerSelectedPaths.has(photo.path);
        btn.classList.toggle('selected', isSelected);
        btn.innerHTML = isSelected
            ? '<i class="fas fa-check-circle"></i> 已选中'
            : '<i class="far fa-circle"></i> 选中';
    },

    _togglePickerPhotoSelection(itemEl, path) {
        if (!itemEl || !path) return;
        if (this._pickerSelectedPaths.has(path)) {
            this._pickerSelectedPaths.delete(path);
            itemEl.classList.remove('selected');
        } else {
            this._pickerSelectedPaths.add(path);
            itemEl.classList.add('selected');
        }
        this._updatePickerCount();
    },

    _buildFolderTabs() {
        const tabsContainer = document.getElementById('picker-folder-tabs');
        if (!tabsContainer) return;

        // 保留 "全部" 标签，移除动态生成的标签
        tabsContainer.querySelectorAll('.folder-tab:not([data-folder="all"])').forEach(t => t.remove());

        const dirs = this._pickerDirectories;
        const keys = Object.keys(dirs).sort();

        // 检测重复 label
        const labelCounts = {};
        keys.forEach(key => {
            const label = dirs[key].label;
            labelCounts[label] = (labelCounts[label] || 0) + 1;
        });

        keys.forEach(key => {
            const dir = dirs[key];
            let label = dir.label;
            if (labelCounts[label] > 1) {
                label = `${label} (${dir.rootDir})`;
            }
            const btn = document.createElement('button');
            btn.className = 'folder-tab';
            btn.dataset.folder = key;
            btn.textContent = label;
            tabsContainer.appendChild(btn);
        });
    },

    _updatePickerFolderNav() {
        const nav = document.getElementById('picker-folder-nav');
        const backBtn = document.getElementById('picker-folder-back');
        const breadcrumb = document.getElementById('picker-breadcrumb');
        if (!nav || !backBtn || !breadcrumb) return;

        if (this._pickerCurrentTab === 'all' || this._pickerNavStack.length === 0) {
            nav.style.display = 'none';
            return;
        }

        nav.style.display = 'flex';
        const dirInfo = this._pickerDirectories[this._pickerCurrentTab];
        const tabLabel = dirInfo ? dirInfo.label : this._pickerCurrentTab;
        breadcrumb.textContent = tabLabel + (this._pickerNavStack.length > 0 ? ' / ' + this._pickerNavStack.join(' / ') : '');
    },

    _enterPickerFolder(folderName) {
        this._pickerNavStack.push(folderName);
        this._pickerPage = 1;
        this._applyPickerFilter();
        this._updatePickerFolderNav();
    },

    _exitPickerFolder() {
        this._pickerNavStack.pop();
        this._pickerPage = 1;
        this._applyPickerFilter();
        this._updatePickerFolderNav();
    },

    _applyPickerFilter() {
        const tab = this._pickerCurrentTab;
        if (tab === 'all') {
            this._pickerFiltered = this._pickerAllPhotos;
            this._renderPickerPage();
            return;
        }

        const dirInfo = this._pickerDirectories[tab];
        if (!dirInfo) {
            this._pickerFiltered = [];
            this._renderPickerPage();
            return;
        }

        const rootDir = dirInfo.rootDir;
        const subFolder = dirInfo.subFolder;
        const navPath = this._pickerNavStack.join('/');

        this._pickerFiltered = this._pickerAllPhotos.filter(p => {
            if (p.rootDir !== rootDir || p.subFolder !== subFolder) return false;
            if (navPath === '') {
                // 根级别：只显示直接在该目录下的照片（relPath 为空或不包含 /）
                return p.relPath === '' || p.relPath.indexOf('/') === -1;
            }
            // 子目录级别：只显示直接在该目录下的照片
            return p.relPath === navPath;
        });

        this._renderPickerPage();
    },

    _getFolderEntriesForCurrentView() {
        const tab = this._pickerCurrentTab;
        if (tab === 'all') return [];

        const dirInfo = this._pickerDirectories[tab];
        if (!dirInfo) return [];

        const navPath = this._pickerNavStack.join('/');
        let children = dirInfo.children || [];

        if (navPath !== '') {
            // 深入子目录，查找当前层级的子目录
            let tree = dirInfo.childTree || {};
            const parts = this._pickerNavStack;
            for (let i = 0; i < parts.length; i++) {
                tree = tree[parts[i]] || {};
            }
            children = Object.keys(tree);
        }

        // 过滤掉已经深入过的目录（不应该在当前页面显示 deeper 目录作为入口，而是显示它们的照片）
        // 实际上 children 就是当前层级下的直接子目录名
        return children.map(name => ({
            type: 'folder',
            name: name,
            path: navPath === '' ? name : navPath + '/' + name
        }));
    },

    _filterPickerPhotos(folder) {
        this._pickerCurrentTab = folder;
        this._pickerNavStack = [];
        this._pickerPage = 1;
        this._updatePickerFolderNav();
        this._applyPickerFilter();
    },

    _renderPickerPage() {
        const folderEntries = this._getFolderEntriesForCurrentView();
        const totalItems = this._pickerFiltered.length + folderEntries.length;
        const totalPages = Math.max(1, Math.ceil(totalItems / this._pickerPageSize));
        if (this._pickerPage > totalPages) this._pickerPage = totalPages;

        const start = (this._pickerPage - 1) * this._pickerPageSize;
        const end = start + this._pickerPageSize;

        // 分页时文件夹入口优先显示，然后是照片
        const pageFolders = folderEntries.slice(start, end);
        const photoStart = Math.max(0, start - folderEntries.length);
        const photoEnd = Math.max(0, end - folderEntries.length);
        const pagePhotos = this._pickerFiltered.slice(photoStart, photoEnd);

        this._renderPickerGrid(pagePhotos, pageFolders);
        this._updatePaginationUI(totalItems, totalPages);
    },

    _updatePaginationUI(total, totalPages) {
        const pagination = document.getElementById('picker-pagination');
        if (total <= this._pickerPageSize) {
            pagination.style.display = 'none';
            return;
        }
        pagination.style.display = 'flex';
        document.getElementById('page-info').textContent = `${this._pickerPage} / ${totalPages}`;
        document.getElementById('page-prev').disabled = this._pickerPage <= 1;
        document.getElementById('page-next').disabled = this._pickerPage >= totalPages;

        const jumpInput = document.getElementById('page-jump-input');
        if (jumpInput) {
            jumpInput.max = totalPages;
            jumpInput.value = '';
        }
    },

    _onPickerConfirm() {
        if (this._pickerSelectedPaths.size === 0 || !this._pendingPhotoPosition) return;

        const { x, y } = this._pendingPhotoPosition;
        const wall = this.getCurrentWall();
        if (!wall) return;

        const bounds = wall.canvasBounds || { width: 3000, height: 2000 };
        const paths = Array.from(this._pickerSelectedPaths);
        const photos = paths.map((p, i) => {
            const srcPhoto = this._pickerAllPhotos.find(photo => photo.path === p);
            let px = x + i * 30;
            let py = y + i * 30;
            px = Math.max(0, Math.min(bounds.width - 200, px));
            py = Math.max(0, Math.min(bounds.height - 150, py));
            return {
                id: `photo-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
                url: `api/photo-proxy.php?path=${encodeURIComponent(p)}`,
                thumbUrl: srcPhoto?.thumbUrl,
                title: p.split('/').pop(),
                message: '',
                category: 'other',
                position: { x: px, y: py },
                size: { width: 200, height: 150 },
                aspectRatio: 200 / 150,
                scale: 1,
                rotation: 0,
                opacity: 1,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };
        });

        if (!wall.photos) wall.photos = [];
        wall.photos.push(...photos);
        this.renderPhotos();
        this._pushHistory('导入照片');
        this._saveAll(true);
        this.hidePhotoPicker();
    },

    initPhotoPicker() {
        // 文件夹标签切换
        document.getElementById('picker-folder-tabs')?.addEventListener('click', e => {
            if (e.target.classList.contains('folder-tab')) {
                document.querySelectorAll('.folder-tab').forEach(t => t.classList.remove('active'));
                e.target.classList.add('active');
                this._filterPickerPhotos(e.target.dataset.folder);
            }
        });

        // 照片/文件夹点击（区分复选框、文件夹入口、照片主体）
        document.getElementById('photo-grid')?.addEventListener('click', e => {
            const item = e.target.closest('.photo-grid-item');
            if (!item) return;

            // 点击复选框（普通点击切换，Shift+点击范围连选）
            if (e.target.closest('.photo-check')) {
                const path = item.dataset.path;
                if (!path) return;
                if (e.shiftKey && this._pickerLastClickedPath) {
                    this._shiftSelectPickerPhotos(path);
                } else {
                    this._togglePickerPhotoSelection(item, path);
                    this._pickerLastClickedPath = path;
                }
                return;
            }

            // 点击文件夹入口
            if (item.classList.contains('folder-entry')) {
                const folderPath = item.dataset.folderPath;
                if (folderPath) this._enterPickerFolder(folderPath.split('/').pop());
                return;
            }

            // 点击照片主体：打开预览，同时记录锚点
            const path = item.dataset.path;
            if (path) {
                this._pickerLastClickedPath = path;
                const index = this._pickerFiltered.findIndex(p => p.path === path);
                if (index !== -1) this._openPickerPreview(index);
            }
        });

        // 框选批量选择（在 picker-body 空白处按下拖拽，覆盖 grid 周围区域）
        const pickerBody = document.querySelector('.picker-body');
        pickerBody?.addEventListener('mousedown', e => {
            if (e.button !== 0) return;
            // 点击在照片项、分页、文件夹导航、按钮、输入框等交互元素上时不启动
            if (e.target.closest('.photo-grid-item')) return;
            if (e.target.closest('.picker-pagination')) return;
            if (e.target.closest('.picker-folder-nav')) return;
            if (e.target.closest('button')) return;
            if (e.target.closest('input')) return;
            if (e.target.closest('a')) return;
            if (e.target.closest('.picker-loading')) return;
            if (e.target.closest('.picker-empty')) return;
            this._startPickerLasso(e);
        });

        // 移动端框选支持
        pickerBody?.addEventListener('touchstart', e => {
            if (e.touches.length !== 1) return;
            // 如果触点在交互元素上，不启动框选
            if (e.target.closest('.photo-grid-item')) return;
            if (e.target.closest('.picker-pagination')) return;
            if (e.target.closest('.picker-folder-nav')) return;
            if (e.target.closest('button')) return;
            if (e.target.closest('input')) return;
            if (e.target.closest('a')) return;
            if (e.target.closest('.picker-loading')) return;
            if (e.target.closest('.picker-empty')) return;
            this._startPickerLasso(e);
            // 防止框选期间页面滚动
            e.preventDefault();
        }, { passive: false });

        // 返回按钮
        document.getElementById('picker-folder-back')?.addEventListener('click', () => this._exitPickerFolder());

        // 确认添加
        document.getElementById('picker-confirm')?.addEventListener('click', () => this._onPickerConfirm());

        // 取消 / 关闭
        document.getElementById('picker-cancel')?.addEventListener('click', () => this.hidePhotoPicker());
        document.getElementById('picker-close')?.addEventListener('click', () => this.hidePhotoPicker());

        // 点击遮罩关闭
        document.getElementById('photo-picker-overlay')?.addEventListener('click', e => {
            if (e.target.id === 'photo-picker-overlay') this.hidePhotoPicker();
        });

        // 分页
        document.getElementById('page-prev')?.addEventListener('click', () => {
            if (this._pickerPage > 1) { this._pickerPage--; this._renderPickerPage(); }
        });
        document.getElementById('page-next')?.addEventListener('click', () => {
            const folderEntries = this._getFolderEntriesForCurrentView();
            const total = this._pickerFiltered.length + folderEntries.length;
            const totalPages = Math.ceil(total / this._pickerPageSize);
            if (this._pickerPage < totalPages) { this._pickerPage++; this._renderPickerPage(); }
        });

        // 页码跳转
        const jumpInput = document.getElementById('page-jump-input');
        const doJump = () => {
            const folderEntries = this._getFolderEntriesForCurrentView();
            const total = this._pickerFiltered.length + folderEntries.length;
            const totalPages = Math.max(1, Math.ceil(total / this._pickerPageSize));
            const val = parseInt(jumpInput?.value, 10);
            if (!val || isNaN(val)) return;
            if (val >= 1 && val <= totalPages) {
                this._pickerPage = val;
                this._renderPickerPage();
            }
        };
        document.getElementById('page-jump-btn')?.addEventListener('click', doJump);
        jumpInput?.addEventListener('keydown', e => {
            if (e.key === 'Enter') doJump();
        });

        // 本地导入
        document.getElementById('picker-import-local')?.addEventListener('click', () => {
            document.getElementById('local-file-input')?.click();
        });
        document.getElementById('local-file-input')?.addEventListener('change', e => {
            this._handleLocalPhotoImport(e.target.files);
            e.target.value = '';
        });

        // 网格尺寸切换
        document.getElementById('picker-size-toggle')?.addEventListener('click', e => {
            const btn = e.target.closest('.picker-size-btn');
            if (!btn) return;
            this._setPickerGridSize(btn.dataset.size);
        });

        // 预览层关闭
        document.getElementById('picker-preview-close')?.addEventListener('click', () => this._closePickerPreview());
        document.getElementById('picker-preview-overlay')?.addEventListener('click', e => {
            if (e.target.id === 'picker-preview-overlay' || e.target.classList.contains('picker-preview-img-wrapper')) {
                this._closePickerPreview();
            }
        });

        // 预览层导航
        document.getElementById('picker-preview-prev')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this._showPickerPreviewAt(this._pickerPreviewIndex - 1);
        });
        document.getElementById('picker-preview-next')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this._showPickerPreviewAt(this._pickerPreviewIndex + 1);
        });

        // 预览层复选框
        document.getElementById('picker-preview-check')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const photo = this._pickerFiltered[this._pickerPreviewIndex];
            if (!photo) return;
            const item = this._pickerItemPool.find(el => el.dataset.path === photo.path);
            this._togglePickerPhotoSelection(item, photo.path);
            this._updatePickerPreviewCheckState();
        });
    },


    _handleLocalPhotoImport(files) {
        if (!files || files.length === 0) return;

        const imageFiles = Array.from(files).filter(f => f.type.startsWith('image/'));
        if (imageFiles.length === 0) {
            this.showNotification('未找到图片文件', 'warning');
            return;
        }

        const wall = this.getCurrentWall();
        if (!wall) return;

        const progressEl = document.getElementById('upload-progress');
        const progressFill = document.getElementById('upload-progress-fill');
        const progressText = document.getElementById('upload-progress-text');
        const photoGrid = document.getElementById('photo-grid');
        const pickerFooter = document.querySelector('.picker-footer');

        if (progressEl) progressEl.style.display = 'flex';
        if (photoGrid) photoGrid.style.opacity = '0.3';
        if (pickerFooter) pickerFooter.style.pointerEvents = 'none';
        if (progressFill) progressFill.style.width = '0%';
        if (progressText) progressText.textContent = '0%';

        const formData = new FormData();
        imageFiles.forEach(file => formData.append('photos[]', file));

        const xhr = new XMLHttpRequest();

        xhr.upload.addEventListener('progress', (e) => {
            if (e.lengthComputable) {
                const percent = Math.round((e.loaded / e.total) * 100);
                if (progressFill) progressFill.style.width = percent + '%';
                if (progressText) progressText.textContent = percent + '%';
            }
        });

        xhr.addEventListener('load', () => {
            if (progressEl) progressEl.style.display = 'none';
            if (photoGrid) photoGrid.style.opacity = '1';
            if (pickerFooter) pickerFooter.style.pointerEvents = '';

            if (xhr.status !== 200) {
                this.showNotification('上传失败，服务器响应异常', 'error');
                return;
            }

            let data;
            try {
                data = JSON.parse(xhr.responseText);
            } catch (e) {
                this.showNotification('上传失败，无法解析服务器响应', 'error');
                return;
            }

            // Server-level error (e.g. no files received, all rejected)
            if (data.error) {
                this.showNotification(data.error, 'error');
                console.error('Upload server error:', data.error);
                return;
            }

            if (!data.photos || data.photos.length === 0) {
                this.showNotification('上传失败，服务器未返回照片数据', 'error');
                return;
            }

            const wrapperRect = this.elements.canvasWrapper.getBoundingClientRect();
            const centerX = (wrapperRect.width / 2 - this.canvasState.offset.x) / this.canvasState.scale;
            const centerY = (wrapperRect.height / 2 - this.canvasState.offset.y) / this.canvasState.scale;

            const bounds = wall.canvasBounds || { width: 3000, height: 2000 };
            const failedFiles = [];
            const photos = data.photos.map((result, i) => {
                if (!result.success) {
                    failedFiles.push(`${result.name}: ${result.error}`);
                    console.warn('Upload failed for', result.name, result.error);
                    return null;
                }
                let px = centerX - 100 + i * 30;
                let py = centerY - 75 + i * 30;
                px = Math.max(0, Math.min(bounds.width - 200, px));
                py = Math.max(0, Math.min(bounds.height - 150, py));
                return {
                    id: `photo-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
                    url: result.origUrl,
                    thumbUrl: result.thumbUrl,
                    title: result.name,
                    message: '',
                    category: 'other',
                    position: { x: px, y: py },
                    size: { width: 200, height: 150 },
                    aspectRatio: 200 / 150,
                    scale: 1,
                    rotation: 0,
                    opacity: 1,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                };
            }).filter(p => p !== null);

            if (photos.length === 0) {
                const msg = failedFiles.length > 0
                    ? `所有文件上传失败（${failedFiles.slice(0, 3).join('; ')}${failedFiles.length > 3 ? '...' : ''}）`
                    : '所有照片上传失败';
                this.showNotification(msg, 'error');
                return;
            }

            wall.photos.push(...photos);
            this.renderPhotos();
            this._pushHistory('导入照片');
            this._saveAll(true);
            this.hidePhotoPicker();
            this.showNotification(`成功导入 ${photos.length} 张本地照片`, 'success');
        });

        xhr.addEventListener('error', () => {
            if (progressEl) progressEl.style.display = 'none';
            if (photoGrid) photoGrid.style.opacity = '1';
            if (pickerFooter) pickerFooter.style.pointerEvents = '';
            this.showNotification('上传失败，请检查网络或服务器配置', 'error');
        });

        xhr.open('POST', 'api/upload-photos.php');
        xhr.send(formData);
    },

    // ===== Shift 范围连选 =====
    _shiftSelectPickerPhotos(endPath) {
        const endIndex = this._pickerFiltered.findIndex(p => p.path === endPath);
        const startIndex = this._pickerFiltered.findIndex(p => p.path === this._pickerLastClickedPath);
        if (endIndex === -1 || startIndex === -1) return;

        const min = Math.min(startIndex, endIndex);
        const max = Math.max(startIndex, endIndex);
        for (let i = min; i <= max; i++) {
            const photo = this._pickerFiltered[i];
            if (photo) this._pickerSelectedPaths.add(photo.path);
        }

        // 同步当前页可见项的 UI
        this._pickerItemPool.forEach(item => {
            if (item.style.display === 'none') return;
            const path = item.dataset.path;
            if (path && this._pickerSelectedPaths.has(path)) {
                item.classList.add('selected');
            }
        });
        this._updatePickerCount();
    },

    // ===== 拖拽框选 Lasso =====
    _getPickerPointerClient(e) {
        if (e.touches && e.touches.length > 0) {
            return { x: e.touches[0].clientX, y: e.touches[0].clientY };
        }
        if (e.changedTouches && e.changedTouches.length > 0) {
            return { x: e.changedTouches[0].clientX, y: e.changedTouches[0].clientY };
        }
        return { x: e.clientX, y: e.clientY };
    },

    _startPickerLasso(e) {
        const pos = this._getPickerPointerClient(e);
        if (!this._pickerLassoEl) {
            const el = document.createElement('div');
            el.className = 'picker-lasso';
            document.body.appendChild(el);
            this._pickerLassoEl = el;
        }
        this._pickerLassoState = { startX: pos.x, startY: pos.y, isActive: true };

        const lasso = this._pickerLassoEl;
        lasso.style.left = pos.x + 'px';
        lasso.style.top = pos.y + 'px';
        lasso.style.width = '0px';
        lasso.style.height = '0px';
        lasso.style.display = 'block';

        if (e.cancelable) e.preventDefault();

        this._onPickerLassoMove = (e2) => this._updatePickerLasso(e2);
        this._onPickerLassoUp = (e2) => this._endPickerLasso(e2);
        document.addEventListener('mousemove', this._onPickerLassoMove);
        document.addEventListener('mouseup', this._onPickerLassoUp);
        document.addEventListener('touchmove', this._onPickerLassoMove, { passive: false });
        document.addEventListener('touchend', this._onPickerLassoUp);
        document.addEventListener('touchcancel', this._onPickerLassoUp);
    },

    _updatePickerLasso(e) {
        const state = this._pickerLassoState;
        if (!state || !state.isActive) return;
        const pos = this._getPickerPointerClient(e);
        const x = Math.min(state.startX, pos.x);
        const y = Math.min(state.startY, pos.y);
        const w = Math.abs(pos.x - state.startX);
        const h = Math.abs(pos.y - state.startY);
        const lasso = this._pickerLassoEl;
        lasso.style.left = x + 'px';
        lasso.style.top = y + 'px';
        lasso.style.width = w + 'px';
        lasso.style.height = h + 'px';

        // 移动端框选时阻止页面滚动
        if (e.type && e.type.startsWith('touch') && e.cancelable) {
            e.preventDefault();
        }
    },

    _endPickerLasso(e) {
        const state = this._pickerLassoState;
        if (!state || !state.isActive) return;
        state.isActive = false;

        document.removeEventListener('mousemove', this._onPickerLassoMove);
        document.removeEventListener('mouseup', this._onPickerLassoUp);
        document.removeEventListener('touchmove', this._onPickerLassoMove);
        document.removeEventListener('touchend', this._onPickerLassoUp);
        document.removeEventListener('touchcancel', this._onPickerLassoUp);
        delete this._onPickerLassoMove;
        delete this._onPickerLassoUp;

        if (this._pickerLassoEl) this._pickerLassoEl.style.display = 'none';

        const pos = this._getPickerPointerClient(e);
        const dx = Math.abs(pos.x - state.startX);
        const dy = Math.abs(pos.y - state.startY);
        if (dx < 5 && dy < 5) return; // 视为点击，忽略

        const lassoRect = {
            left: Math.min(state.startX, pos.x),
            top: Math.min(state.startY, pos.y),
            right: Math.max(state.startX, pos.x),
            bottom: Math.max(state.startY, pos.y)
        };

        const selectedItems = this._getPickerItemsInRect(lassoRect);
        selectedItems.forEach(item => {
            const path = item.dataset.path;
            if (path) {
                this._pickerSelectedPaths.add(path);
                item.classList.add('selected');
            }
        });
        if (selectedItems.length > 0) {
            this._updatePickerCount();
            // 将最后一个框选的照片设为 Shift 连选锚点
            const lastItem = selectedItems[selectedItems.length - 1];
            if (lastItem && lastItem.dataset.path) {
                this._pickerLastClickedPath = lastItem.dataset.path;
            }
        }
    },

    _getPickerItemsInRect(rect) {
        const items = [];
        this._pickerItemPool.forEach(item => {
            if (item.style.display === 'none') return;
            if (item.classList.contains('folder-entry')) return;
            if (!item.dataset.path) return;
            const r = item.getBoundingClientRect();
            if (this._rectsIntersect(rect, r)) items.push(item);
        });
        return items;
    },

    _rectsIntersect(a, b) {
        return !(b.left > a.right || b.right < a.left || b.top > a.bottom || b.bottom < a.top);
    },

});
