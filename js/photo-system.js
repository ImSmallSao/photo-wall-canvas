import {addRotationHandle} from './rotation.js';
import { applyAppearance } from './appearance.js';
import { visiblePhotos, drawMap } from './viewport.js';
import { app } from './state.js';

Object.assign(app, {
    // ===== 照片尺寸辅助 =====

    // 获取照片显示尺寸：基于 aspectRatio 和 size
    getPhotoDisplaySize(photo) {
        const width = photo.size?.width || 200;
        const height = photo.aspectRatio
            ? width / photo.aspectRatio
            : (photo.size?.height || 150);
        return { width, height };
    },

    // 从已渲染的 img 元素提取真实比例（只读取，不修改数据）
    _syncPhotoAspectRatioFromImg(photo, el) {
        if (photo.aspectRatio) return photo.aspectRatio;
        const img = el?.querySelector('.photo-wrapper img');
        if (img && img.naturalWidth && img.naturalHeight) {
            return img.naturalWidth / img.naturalHeight;
        }
        return null;
    },

    // ===== 照片操作 =====

    // 清空画布（切换墙时调用）
    clearCanvas() {
        const photosContainer = this.elements.photosContainer;
        const nodesContainer = this.elements.nodesContainer;

        // 清理照片图片事件处理器，避免内存泄漏
        if (photosContainer) {
            photosContainer.querySelectorAll('img').forEach(img => {
                img.onload = null;
                img.onerror = null;
            });
            photosContainer.innerHTML = '';
        }
        if (nodesContainer) {
            nodesContainer.innerHTML = '';
        }

        // 清空背景装饰
        const bgContainer = document.getElementById('bg-decorations-container');
        if (bgContainer) {
            bgContainer.innerHTML = '';
        }

        // 清空临时连接线
        const tempLine = document.getElementById('temp-connection-line');
        if (tempLine) {
            tempLine.remove();
        }

        // 清除连线引用缓存
        this._connRefs = {};

        // 重置连接状态
        this.appState.connectingFromId = null;
        this.appState.connectingFromType = null;
        this.appState.selectedPhotoId = null;
        this.appState.editingPhotoId = null;
        this.appState.selectedNodeId = null;
    },

    // 渲染画布边界
    renderCanvasBounds() {
        const wall = this.getCurrentWall();
        if (!wall) return;
        const bounds = wall.canvasBounds || { width: 3000, height: 2000 };

        let boundsEl = document.getElementById('canvas-bounds');
        if (!boundsEl) {
            boundsEl = document.createElement('div');
            boundsEl.id = 'canvas-bounds';
            boundsEl.className = 'canvas-bounds';
            // 插入到 infiniteCanvas 的最前面
            const infiniteCanvas = this.elements.infiniteCanvas;
            if (infiniteCanvas) {
                infiniteCanvas.insertBefore(boundsEl, infiniteCanvas.firstChild);
            }
        }
        boundsEl.style.width = `${bounds.width}px`;
        boundsEl.style.height = `${bounds.height}px`;

        // 平铺纹理层
        let tileLayer = document.getElementById('canvas-tile-layer');
        const bgTile = wall.bgTile;
        if (bgTile?.enabled && bgTile.src) {
            if (!tileLayer) {
                tileLayer = document.createElement('div');
                tileLayer.id = 'canvas-tile-layer';
                tileLayer.className = 'canvas-tile-layer';
                boundsEl.appendChild(tileLayer);
            }
            tileLayer.style.backgroundImage = `url(${bgTile.src})`;
            tileLayer.style.backgroundSize = `${bgTile.tileSize || 200}px ${bgTile.tileSize || 200}px`;
            tileLayer.style.opacity = bgTile.opacity ?? 1;
        } else if (tileLayer) {
            tileLayer.remove();
        }

        // 尺寸标签
        let labelEl = document.getElementById('canvas-size-label');
        if (!labelEl) {
            labelEl = document.createElement('div');
            labelEl.id = 'canvas-size-label';
            labelEl.className = 'canvas-size-label';
            boundsEl.appendChild(labelEl);
        }
        labelEl.textContent = `${bounds.width} × ${bounds.height}`;
    },

    // 渲染背景装饰
    renderBgDecorations() {
        const wall = this.getCurrentWall();
        if (!wall) return;

        // HIGH 3.6: 背景装饰变更时使快照失效
        this._invalidatePageSnapshot?.(wall, wall.currentPageId);

        let container = document.getElementById('bg-decorations-container');
        if (!container) {
            const infiniteCanvas = this.elements.infiniteCanvas;
            if (!infiniteCanvas) return;
            container = document.createElement('div');
            container.id = 'bg-decorations-container';
            container.style.position = 'absolute';
            container.style.top = '0';
            container.style.left = '0';
            container.style.width = '100%';
            container.style.height = '100%';
            container.style.zIndex = '0';
            // 容器本身不拦截事件，由子元素 .bg-decoration.deco-editable 自行控制
            container.style.pointerEvents = 'none';
            // 插入到 photosContainer 之前，确保在所有照片之下
            const photosContainer = this.elements.photosContainer;
            if (photosContainer && photosContainer.parentNode) {
                photosContainer.parentNode.insertBefore(container, photosContainer);
            } else {
                infiniteCanvas.appendChild(container);
            }
        } else {
            container.style.pointerEvents = 'none';
        }

        container.innerHTML = '';
        const bgDecorations = wall.bgDecorations || [];
        const isDecoEdit = this.appState.decorationEditMode && this.appState.decorationEditTarget === 'background';
        const absMap = this._computeBgDecoAbsTransforms(bgDecorations);
        bgDecorations.forEach(deco => {
            const abs = absMap.get(deco.id);
            if (!abs) return;
            const wrap = document.createElement('div');
            wrap.className = 'bg-decoration';
            if (deco.type === 'group') wrap.classList.add('deco-group');
            if (isDecoEdit) {
                wrap.classList.add('deco-editable');
            }
            wrap.dataset.bgDecoId = deco.id;
            wrap.style.left = `${abs.x}px`;
            wrap.style.top = `${abs.y}px`;
            wrap.style.width = `${deco.size?.width || 800}px`;
            wrap.style.height = `${deco.size?.height || 600}px`;
            wrap.style.transform = `rotate(${abs.rotation}deg) scaleX(${deco.flipX ? -1 : 1}) scaleY(${deco.flipY ? -1 : 1})`;
            if (this.appState.editingDecoId === deco.id) {
                wrap.classList.add('selected');
            }

            // 背景编辑面板打开时允许点击背景装饰选中列表项
            if (this.elements.bgDecorationEditorPanel?.style.display === 'block') {
                wrap.style.pointerEvents = 'auto';
                wrap.style.cursor = 'pointer';
                wrap.addEventListener('mousedown', (e) => {
                    // 只有背景编辑面板打开时才能选中（防御性检查）
                    if (this.elements.bgDecorationEditorPanel?.style.display !== 'block') return;
                    // 如果已经在背景装饰编辑模式，让 canvasWrapper 的事件委托处理拖拽/缩放/旋转
                    if (this.appState.decorationEditMode && this.appState.decorationEditTarget === 'background') {
                        return;
                    }
                    // 进入背景装饰编辑模式并重新渲染以显示手柄，不阻止冒泡，
                    // 让事件继续传到 canvasWrapper 的事件委托，从而可以立即开始拖拽
                    this.appState.decorationEditMode = true;
                    this.appState.decorationEditTarget = 'background';
                    this.appState.editingPhotoIdForDeco = null;
                    this.appState.editingNodeIdForDeco = null;
                    document.body.classList.add('deco-edit-mode');
                    this.renderBgDecorations();
                    // 展开"装饰"details栏
                    const detailsList = this.elements.bgDecorationEditorPanel?.querySelectorAll('details.editor-section');
                    if (detailsList) {
                        detailsList.forEach(d => {
                            const summary = d.querySelector('summary.decoration-list-title');
                            if (summary && summary.textContent.trim() === '装饰' && !d.open) {
                                d.open = true;
                            }
                        });
                    }
                    this.selectDeco(deco.id);
                    this._showDecoMiniEditor();
                });
            }

            if (deco.type === 'group') {
                const label = document.createElement('div');
                label.className = 'deco-group-label';
                label.textContent = deco.name || '分组';
                label.style.opacity = `${deco.opacity ?? 1}`;
                wrap.appendChild(label);
            } else {
                const img = document.createElement('img');
                img.src = (deco.mediumUrl || deco.src);
                img.alt = '';
                img.draggable = false;
                img.style.opacity = `${deco.opacity ?? 1}`;
                wrap.appendChild(img);
            }

            // 编辑模式下添加手柄
            if (isDecoEdit) {
                ['tl', 'tr', 'bl', 'br'].forEach(h => {
                    const hotzone = document.createElement('div');
                    hotzone.className = 'deco-hotzone';
                    hotzone.dataset.hotzone = h;
                    const handle = document.createElement('div');
                    handle.className = `deco-handle deco-handle-${h}`;
                    handle.dataset.handle = h;
                    hotzone.appendChild(handle);
                    wrap.appendChild(hotzone);
                });
                // 旋转手柄
                const rotHandle = document.createElement('div');
                rotHandle.className = 'deco-rotate-handle';
                wrap.appendChild(rotHandle);
            }

            container.appendChild(wrap);
        });
    },

    // 渲染照片（增量更新：只增删改变化的 DOM）
    renderPhotos(viewOnly = false) {
        const container = this.elements.photosContainer;
        if (!container) return;

        const wall = this.getCurrentWall();
        if (!wall) return;

        // HIGH 3.6: 数据变更时使快照失效
        if (!viewOnly) this._invalidatePageSnapshot?.(wall, wall.currentPageId);

        const allPhotos = this.getFilteredPhotos();
        const filteredPhotos = visiblePhotos(allPhotos);
        const filteredIds = new Set(filteredPhotos.map(p => String(p.id)));

        // 删除不在筛选结果中的 DOM
        Array.from(container.children).forEach(el => {
            if (!filteredIds.has(el.dataset.id)) el.remove();
        });

        // 添加或更新
        let next = container.firstElementChild;
        filteredPhotos.forEach(photo => {
            let el = document.getElementById(`photo-${photo.id}`);
            if (!el) {
                el = this.createPhotoElement(photo);
                container.insertBefore(el, next);
            } else if (!viewOnly) {
                // 增量更新样式（使用基于 aspectRatio 的实际显示尺寸）
                // 旧数据没有 aspectRatio 时，尝试从已加载的 img 读取真实比例仅用于 DOM 显示
                let effectiveAR = photo.aspectRatio;
                if (!effectiveAR) {
                    effectiveAR = this._syncPhotoAspectRatioFromImg(photo, el);
                }
                const displayW = photo.size?.width || 200;
                const displayH = effectiveAR ? displayW / effectiveAR : (photo.size?.height || 150);
                el.style.left = `${photo.position.x}px`;
                el.style.top = `${photo.position.y}px`;
                el.style.width = `${displayW}px`;
                el.style.height = `${displayH}px`;
                el.style.transform = `rotate(${photo.rotation || 0}deg)`;
                const wrapper = el.querySelector('.photo-wrapper');
                if (wrapper) wrapper.style.transform = `scale(${photo.scale})`;
                const isSelected = photo.id === this.appState.selectedPhotoId || this.appState.multiSelect.photoIds.has(photo.id);
                el.classList.toggle('selected', isSelected);
                el.classList.toggle('editing', photo.id === this.appState.editingPhotoId);

                // 同步装饰（移除旧装饰后按 zIndex 重新插入）
                // 当处于该照片的装饰编辑模式时，跳过重新渲染以避免打断正在进行的拖拽
                const isPhotoDecoEdit = this.appState.decorationEditMode
                    && this.appState.decorationEditTarget === 'photo'
                    && this.appState.editingPhotoIdForDeco === photo.id;
                if (!isPhotoDecoEdit) {
                    el.querySelectorAll('.photo-decoration').forEach(d => d.remove());
                } else {
                    // 装饰编辑模式下仍需要同步位置/旋转等样式（不移除 DOM）
                    const existingDecos = el.querySelectorAll('.photo-decoration');
                    // 仅当装饰数量变化时才全量重建（如添加/删除了装饰）
                    if (existingDecos.length !== (photo.decorations?.length || 0)) {
                        el.querySelectorAll('.photo-decoration').forEach(d => d.remove());
                    } else {
                        // 数量一致时更新样式、选中状态并补全编辑手柄，避免打断拖拽
                        const existingDecos = el.querySelectorAll('.photo-decoration');
                        const decoDataMap = new Map((photo.decorations || []).map(d => [d.id, d]));
                        const absMap = this._computePhotoDecoAbsTransforms(photo.decorations || []);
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
                                d.style.width = `${deco.size?.width || photo.size.width}px`;
                                d.style.height = `${deco.size?.height || photo.size.height}px`;
                                d.style.zIndex = `${deco.zIndex}`;
                                const contentEl = d.querySelector('img') || d.querySelector('.deco-group-label');
                                if (contentEl) contentEl.style.opacity = `${deco.opacity ?? 1}`;
                            }
                            // 若之前非编辑模式下创建，可能缺少手柄，按需补全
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
                const decorations = photo.decorations || [];
                const absMap = this._computePhotoDecoAbsTransforms(decorations);
                const sortedDecos = [...decorations].sort((a, b) => a.zIndex - b.zIndex);
                const wrapperEl = el.querySelector('.photo-wrapper');
                sortedDecos.forEach(deco => {
                    const abs = absMap.get(deco.id);
                    if (!abs) return;
                    const decoWrap = document.createElement('div');
                    decoWrap.className = 'photo-decoration';
                    if (deco.type === 'group') decoWrap.classList.add('deco-group');
                    if (isPhotoDecoEdit) {
                        decoWrap.classList.add('deco-editable');
                    }
                    if (isPhotoDecoEdit && this.appState.editingDecoId === deco.id) {
                        decoWrap.classList.add('selected');
                    }
                    decoWrap.dataset.decoId = deco.id;
                    decoWrap.style.left = `${abs.x}px`;
                    decoWrap.style.top = `${abs.y}px`;
                    decoWrap.style.width = `${deco.size?.width || photo.size.width}px`;
                    decoWrap.style.height = `${deco.size?.height || photo.size.height}px`;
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
                        decoImg.src = (deco.mediumUrl || deco.src);
                        decoImg.alt = '';
                        decoImg.draggable = false;
                        decoImg.style.opacity = `${deco.opacity ?? 1}`;
                        decoWrap.appendChild(decoImg);
                    }

                    if (isPhotoDecoEdit) {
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

                    if (deco.zIndex < 0 && wrapperEl) {
                        el.insertBefore(decoWrap, wrapperEl);
                    } else if (wrapperEl) {
                        el.insertBefore(decoWrap, wrapperEl.nextSibling);
                    } else {
                        el.appendChild(decoWrap);
                    }
                });

                // 控制点增删（背景编辑模式下不显示照片手柄）
                const hasHandles = el.querySelector('.resize-hotzone') !== null;
                const needsHandles = (this.appState.isEditMode && this.elements.bgDecorationEditorPanel?.style.display !== 'block') || this.appState.editingPhotoId === photo.id;
                if (needsHandles && !hasHandles) {
                    ['tl', 'tr', 'bl', 'br'].forEach(h => {
                        const hotzone = document.createElement('div');
                        hotzone.className = 'resize-hotzone';
                        hotzone.dataset.hotzone = h;
                        const handle = document.createElement('div');
                        handle.className = `resize-handle resize-handle-${h}`;
                        handle.dataset.handle = h;
                        hotzone.appendChild(handle);
                        el.appendChild(hotzone);
                    });
                } else if (!needsHandles && hasHandles) {
                    el.querySelectorAll('.resize-hotzone').forEach(h => h.remove());
                }
            }
            if (el !== next) container.insertBefore(el, next);
            next = el.nextElementSibling;
            if (!viewOnly) applyAppearance(photo, el.querySelector('.photo-wrapper'));
        });

        if (viewOnly) return;
        drawMap();
        if (this.elements.photoCount) {
            this.elements.photoCount.textContent = allPhotos.length;
        }
        this.updateUI?.();
    },

    /**
     * 添加新照片到画布中心
     */
    async addPhoto() {
        const wall = this.getCurrentWall();
        if (!wall) return;

        // 检查当前墙是否被他人锁定
        const lockStatus = await this.checkWallLock(wall.id);
        if (lockStatus.locked && !lockStatus.canEdit) {
            this.showNotification(`"${wall.name}" 正被 ${lockStatus.lock?.username ?? '其他用户'} 编辑，无法添加照片`, 'warning');
            return;
        }

        // 计算画布中心位置
        const wrapperRect = this.elements.canvasWrapper.getBoundingClientRect();
        const centerX = (wrapperRect.width / 2 - this.canvasState.offset.x) / this.canvasState.scale;
        const centerY = (wrapperRect.height / 2 - this.canvasState.offset.y) / this.canvasState.scale;

        const bounds = wall.canvasBounds || { width: 3000, height: 2000 };
        const photoX = Math.max(0, Math.min(bounds.width - 200, centerX - 100));
        const photoY = Math.max(0, Math.min(bounds.height - 150, centerY - 75));

        this._pendingPhotoPosition = { x: photoX, y: photoY };
        this.showPhotoPicker();
    },

    // 选择照片
    selectPhoto(photoId) {
        // 清除多选状态（单选操作会取消多选）
        if (this.appState.multiSelect.isActive) {
            this._clearMultiSelect();
        }

        const previousSelectedId = this.appState.selectedPhotoId;

        this.appState.selectedPhotoId = photoId;

        // 更新DOM选中状态
        if (previousSelectedId) {
            const prevElement = document.querySelector(`.photo-item[data-id="${previousSelectedId}"]`);
            if (prevElement) {
                prevElement.classList.remove('selected');
            }
        }

        if (photoId) {
            const currentElement = document.querySelector(`.photo-item[data-id="${photoId}"]`);
            if (currentElement) {
                currentElement.classList.add('selected');
            }
        }

        // 如果在编辑模式下且背景编辑器未打开,进入编辑状态(不管之前是否选中过)
        if (this.appState.isEditMode && this.elements.bgDecorationEditorPanel?.style.display !== 'block' && photoId) {
            this.switchToEditMode(photoId);
        }
    },

    // 根据照片尺寸计算背面文字的CSS变量
    calcBackFontVars(width, height) {
        // 取照片较短边的60%作为基准（留padding）
        const minSide = Math.min(width, height) * 0.6;

        // 标题字体: 最短边20%-30%，最大24px，最小10px
        const titleSize = Math.max(10, Math.min(24, minSide * 0.25));
        // 内容字体: 标题的75%-85%
        const contentSize = Math.max(9, Math.min(18, titleSize * 0.8));
        // meta字体: 内容80%
        const metaSize = Math.max(8, Math.min(14, contentSize * 0.75));

        // padding: 最短边的8%-15%
        const padding = Math.max(8, Math.min(20, minSide * 0.12));

        return {
            titleSize: `${titleSize.toFixed(1)}px`,
            contentSize: `${contentSize.toFixed(1)}px`,
            metaSize: `${metaSize.toFixed(1)}px`,
            padding: `${padding.toFixed(1)}px`,
            titleMargin: `${(padding * 0.5).toFixed(1)}px`,
            metaMargin: `${(padding * 0.5).toFixed(1)}px`,
            metaPadding: `${(padding * 0.6).toFixed(1)}px`
        };
    },

    // 创建照片DOM元素
    createPhotoElement(photo) {
        const snapshot = this._renderingSnapshot;
        const { id, position, scale, url, message, rotation } = photo;
        const { x, y } = position || { x: 0, y: 0 };
        const { width, height } = this.getPhotoDisplaySize(photo);
        const rot = rotation || 0;

        const element = document.createElement('div');
        element.className = 'photo-item';
        element.id = `photo-${id}`;
        element.dataset.id = id;

        // 应用位置和大小（基于 aspectRatio 计算的实际显示尺寸）
        element.style.left = `${x}px`;
        element.style.top = `${y}px`;
        element.style.width = `${width}px`;
        element.style.height = `${height}px`;
        // rotate 作用在 photo-item，scale 作用在 wrapper
        element.style.transform = `rotate(${rot}deg)`;

        // 添加选中状态
        const isSelected = id === this.appState.selectedPhotoId || this.appState.multiSelect.photoIds.has(id);
        if (isSelected) {
            element.classList.add('selected');
        }
        if (id === this.appState.editingPhotoId) {
            element.classList.add('editing');
        }

        // 创建 wrapper：包裹图片和缩放
        const wrapper = document.createElement('div');
        wrapper.className = 'photo-wrapper';
        wrapper.style.transform = `scale(${scale})`;

        // 直接显示图片(无翻转卡片)，优先使用缩略图
        const img = document.createElement('img');
        img.src = photo.thumbUrl || url;
        img.alt = '照片';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.onerror = () => {
            if (!img.dataset.fallbackDone) {
                img.dataset.fallbackDone = '1';
                img.src = url;
            } else {
                img.onload = img.onerror = null;
                img.src = 'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22100%22 height=%22100%22 viewBox=%220 0 100 100%22><rect fill=%22%23ddd%22 width=%22100%22 height=%22100%22/><text x=%2250%22 y=%2255%22 text-anchor=%22middle%22 fill=%22%23999%22 font-size=%2212%22>图片加载失败</text></svg>';
            }
        };
        // 图片加载完成后计算并保存真实 aspectRatio
        const onImgLoad = () => {
            if (snapshot || !img.naturalWidth || !img.naturalHeight || !photo.size) return;
            if (!element.isConnected || !this.getCurrentPage()?.photos.includes(photo)) return;
            const realAR = img.naturalWidth / img.naturalHeight;
            const currentAR = photo.aspectRatio || (photo.size?.width / photo.size?.height);
            // 如果比例差异明显（超过 1%），更新为真实比例
            if (!photo.aspectRatio || Math.abs(realAR - currentAR) > 0.01) {
                photo.aspectRatio = realAR;
                photo.size.height = photo.size.width / photo.aspectRatio;
                const newSize = this.getPhotoDisplaySize(photo);
                element.style.width = `${newSize.width}px`;
                element.style.height = `${newSize.height}px`;
                this._updatePhotoConnectionsFast(photo.id);
                if (this.appState.isEditMode && !this._isViewerSyncing) this._saveAll();
            }
        };
        img.onload = onImgLoad;
        if (img.complete && img.naturalWidth) {
            queueMicrotask(onImgLoad);
        }
        wrapper.appendChild(img);

        // 渲染装饰（按 zIndex 排序，照片本体视为 zIndex=0）
        const isPhotoDecoEdit = this.appState.decorationEditMode
            && this.appState.decorationEditTarget === 'photo'
            && this.appState.editingPhotoIdForDeco === photo.id;
        const decorations = photo.decorations || [];
        const decoAbsMap = this._computePhotoDecoAbsTransforms(decorations);
        const renderItems = decorations.map(d => ({ type: 'deco', ...d }));
        renderItems.push({ type: 'wrapper', el: wrapper, zIndex: 0 });
        renderItems.sort((a, b) => a.zIndex - b.zIndex);
        renderItems.forEach(item => {
            if (item.type === 'wrapper') {
                item.el.style.zIndex = '0';
                element.appendChild(item.el);
            } else {
                const abs = decoAbsMap.get(item.id);
                const decoWrap = document.createElement('div');
                decoWrap.className = 'photo-decoration';
                if (isPhotoDecoEdit) {
                    decoWrap.classList.add('deco-editable');
                }
                if (isPhotoDecoEdit && this.appState.editingDecoId === item.id) {
                    decoWrap.classList.add('selected');
                }
                decoWrap.dataset.decoId = item.id;
                decoWrap.style.left = `${abs?.x ?? (item.offset?.x || 0)}px`;
                decoWrap.style.top = `${abs?.y ?? (item.offset?.y || 0)}px`;
                decoWrap.style.width = `${item.size?.width || width}px`;
                decoWrap.style.height = `${item.size?.height || height}px`;
                decoWrap.style.zIndex = `${item.zIndex}`;
                decoWrap.style.transform = `rotate(${abs?.rotation ?? (item.rotation || 0)}deg) scaleX(${item.flipX ? -1 : 1}) scaleY(${item.flipY ? -1 : 1})`;

                const decoImg = document.createElement('img');
                decoImg.src = item.mediumUrl || item.src;
                decoImg.alt = '';
                decoImg.draggable = false;
                decoImg.style.opacity = `${item.opacity ?? 1}`;
                decoWrap.appendChild(decoImg);

                // 照片装饰编辑模式下添加手柄
                if (isPhotoDecoEdit) {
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

        // 编辑模式下添加缩放手柄热区（整个热区可缩放），背景编辑模式下不显示
        if ((this.appState.isEditMode && this.elements.bgDecorationEditorPanel?.style.display !== 'block') || this.appState.editingPhotoId) {
            const handles = ['tl', 'tr', 'bl', 'br'];
            handles.forEach(h => {
                const hotzone = document.createElement('div');
                hotzone.className = 'resize-hotzone';
                hotzone.dataset.hotzone = h;
                const handle = document.createElement('div');
                handle.className = `resize-handle resize-handle-${h}`;
                handle.dataset.handle = h;
                hotzone.appendChild(handle);
                element.appendChild(hotzone);
            });
        }

        applyAppearance(photo, wrapper);
        addRotationHandle(element);
        return element;
    },

    // 获取筛选后的照片
    getFilteredPhotos() {
        const wall = this.getCurrentWall();

        return wall.photos.filter(photo => {
            // 搜索筛选
            if (this.appState.searchQuery) {
                const query = this.appState.searchQuery.toLowerCase();
                const message = (photo.message || '').toLowerCase();

                if (!message.includes(query)) {
                    return false;
                }
            }

            return true;
        });
    },

    // 计算照片装饰的绝对变换（支持父子层级）
    _computePhotoDecoAbsTransforms(decorations) {
        const map = new Map();
        const decos = decorations || [];
        // 先计算根级
        decos.forEach(d => {
            if (!d.parentId) {
                map.set(d.id, {
                    x: d.offset?.x || 0,
                    y: d.offset?.y || 0,
                    rotation: d.rotation || 0
                });
            }
        });
        // 递归计算子级
        const compute = (parentId) => {
            decos.filter(d => d.parentId === parentId).forEach(d => {
                const p = map.get(parentId);
                if (!p) return;
                const dx = d.offset?.x || 0;
                const dy = d.offset?.y || 0;
                const rad = p.rotation * Math.PI / 180;
                map.set(d.id, {
                    x: p.x + (dx * Math.cos(rad) - dy * Math.sin(rad)),
                    y: p.y + (dx * Math.sin(rad) + dy * Math.cos(rad)),
                    rotation: p.rotation + (d.rotation || 0)
                });
                compute(d.id);
            });
        };
        decos.filter(d => !d.parentId).forEach(d => compute(d.id));
        // 兜底：parentId 指向不存在的父节点时，当作根节点处理
        decos.filter(d => d.parentId && !map.has(d.id)).forEach(d => {
            map.set(d.id, {
                x: d.offset?.x || 0,
                y: d.offset?.y || 0,
                rotation: d.rotation || 0
            });
        });
        return map;
    },

    // 计算背景装饰的绝对变换（支持父子层级）
    _computeBgDecoAbsTransforms(decorations) {
        const map = new Map();
        const decos = decorations || [];
        // 先计算根级（使用 position）
        decos.forEach(d => {
            if (!d.parentId) {
                map.set(d.id, {
                    x: d.position?.x || 0,
                    y: d.position?.y || 0,
                    rotation: d.rotation || 0
                });
            }
        });
        // 递归计算子级（使用 offset）
        const compute = (parentId) => {
            decos.filter(d => d.parentId === parentId).forEach(d => {
                const p = map.get(parentId);
                if (!p) return;
                const dx = d.offset?.x || 0;
                const dy = d.offset?.y || 0;
                const rad = p.rotation * Math.PI / 180;
                map.set(d.id, {
                    x: p.x + (dx * Math.cos(rad) - dy * Math.sin(rad)),
                    y: p.y + (dx * Math.sin(rad) + dy * Math.cos(rad)),
                    rotation: p.rotation + (d.rotation || 0)
                });
                compute(d.id);
            });
        };
        decos.filter(d => !d.parentId).forEach(d => compute(d.id));
        // 兜底：parentId 指向不存在的父节点时，当作根节点处理
        decos.filter(d => d.parentId && !map.has(d.id)).forEach(d => {
            map.set(d.id, {
                x: d.position?.x || 0,
                y: d.position?.y || 0,
                rotation: d.rotation || 0
            });
        });
        return map;
    },

});
