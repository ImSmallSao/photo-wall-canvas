import { app } from './state.js';

// Work on a detached snapshot so that packaging never rewrites the running project.
export function inventory(data = {walls: app._serializeWalls(), currentWallId: app.currentWallId}) {
    const items = new Map();
    function visit(obj, page) {
        if (!obj || typeof obj !== 'object') return;
        const key = obj.url ? 'url' : obj.src ? 'src' : null;
        if (key && typeof obj[key] === 'string') {
            const source = obj[key];
            if (!items.has(source)) items.set(source, { label: obj.title || obj.name || source.split('/').pop().slice(0, 60), refs: [], pages: new Set() });
            const item = items.get(source);
            item.refs.push({obj, key});
            item.pages.add(page);
        }
        for (const child of Object.values(obj)) visit(child, page);
    }
    for (const wall of data.walls) for (const page of wall.pages || [wall]) visit(page, wall.name + ' / ' + page.name);
    return {data, items};
}

export const archiveLimit = 512 * 1024 * 1024;
export async function pack(status, {data, items}, music) {
    const {Zip, ZipPassThrough, strToU8} = await import('../assets/fflate.js');
    if (music) {
        const response = await fetch('api/bgm.php');
        if (!response.ok) throw Error('音乐列表读取失败');
        for (const track of (await response.json()).files) items.set(track.url, {track});
    }
    const chunks = [];
    let size = 0;
    const zip = new Zip((err, bytes) => {
        if (err) throw err;
        size += bytes.length;
        if (size > archiveLimit) throw Error('ZIP 超过 512 MiB，请缩小导出范围或取消音乐');
        chunks.push(new Blob([bytes]));
    });
    function add(path,bytes) {
        const file = new ZipPassThrough(path);
        zip.add(file);
        file.push(bytes,true);
    }
    let count = 0;
    const folder = 'uploads/project-' + Date.now() + '/';
    for (const [source, item] of items) {
        status.textContent = '正在打包 ' + (++count) + ' / ' + items.size;
        if (source.startsWith('data:image/')) continue;
        const url = new URL(source, location.href);
        const base = new URL('.', location.href);
        if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname) ||
            !/^(uploads\/|image\/|thumbnails\/|api\/photo-proxy\.php$)/.test(url.pathname.slice(base.pathname.length))) {
            throw Error('不支持打包外部资源 ' + item.label);
        }
        const res = await fetch(url);
        if (!res.ok) throw Error('读取失败 ' + (item.label || item.track.name));
        const blob = await res.blob();
        if (size + blob.size > archiveLimit) throw Error('资源超过 512 MiB，请分墙或按页导出');
        const ext = item.track ? item.track.name.split('.').pop().toLowerCase() :
            blob.type.split('/')[1]?.split(';')[0].replace('jpeg','jpg');
        if (!/^(mp3|wav|ogg|flac|m4a|jpg|png|webp|gif|avif|bmp)$/.test(ext)) throw Error('无法识别资源类型 ' + blob.type);
        const path = item.track ? 'uploads/bgm/' + item.track.name : folder + count + '.' + ext;
        add(path,new Uint8Array(await blob.arrayBuffer()));
        for (const {obj, key} of item.refs || []) {
            obj[key] = path;
            delete obj.thumbUrl;
            delete obj.mediumUrl;
        }
    }
    add('wall-data.json',strToU8(JSON.stringify(data)));
    add('README.txt',strToU8('登录后点击导入项目，选择此 ZIP 文件。无需手动解压。'));
    zip.end();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(chunks, {type: 'application/zip'}));
    link.download = 'photo-wall-' + Date.now() + '.zip';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    status.textContent = '已生成 ZIP · ' + (size/1048576).toFixed(2) + ' MiB';
}

export function initResources() {
    const dialog = document.getElementById('resources');
    const search = dialog.querySelector('input');
    const list = dialog.querySelector('ul');
    const status = dialog.querySelector('output');
    const audit = dialog.querySelector('#check-images');
    document.getElementById('manage-resources').onclick = () => {
        const {items} = inventory();
        search.value = '';
        search.oninput = () => {
            list.replaceChildren();
            for (const [src,item] of items) {
                const text = (item.state ? item.state + ' · ' : '') + item.label + ' × ' + item.refs.length + ' · ' + [...item.pages].join('、');
                if (!text.toLowerCase().includes(search.value.toLowerCase())) continue;
                const row = document.createElement('li');
                row.textContent = text;
                if (/^(uploads\/|image\/|thumbnails\/|data:image\/)/.test(src)) {
                    const img = new Image();
                    img.loading = 'lazy';
                    img.src = src;
                    row.prepend(img);
                }
                list.append(row);
            }
        };
        search.oninput();
        status.textContent = items.size + ' 个图片资源 · 全部照片墙';
        audit.onclick = async () => {
            const queue = [...items.entries()];
            let missing = 0;
            let skipped = 0;
            const worker = async () => {
                while (queue.length && dialog.open) {
                    const [src, item] = queue.pop();
                    try {
                        const url = new URL(src, location.href);
                        if (url.origin !== location.origin && !src.startsWith('data:image/')) {
                            item.state = '外部图片未检查';
                            skipped++;
                            continue;
                        }
                        const image = new Image();
                        image.src = src;
                        await image.decode();
                        item.state = image.naturalWidth + '×' + image.naturalHeight;
                    } catch {
                        item.state = '加载失败';
                        missing++;
                    }
                }
            };
            audit.disabled = true;
            status.textContent = '正在检查图片…';
            await Promise.all([worker(), worker(), worker()]);
            audit.disabled = false;
            if (dialog.open) {
                search.oninput();
                status.textContent = '加载失败 ' + missing + ' 项，跳过 ' + skipped + ' 项';
            }
        };
        dialog.showModal();
    };

}

// Import through the normal media APIs so existing files remain untouched.
export async function readArchive(buffer) {
    const {unzipSync, strFromU8} = await import('../assets/fflate.js');
    let total = 0;
    const files = unzipSync(new Uint8Array(buffer), {
        filter(entry) {
            if (!/^(wall-data\.json|uploads\/(project-\d+\/\d+\.(jpg|gif|png|webp|bmp|avif)|bgm\/[^/]+\.(mp3|wav|ogg|m4a|flac)))$/i.test(entry.name)) return false;
            total += entry.originalSize;
            if (total > archiveLimit) throw Error('迁移包内容过大');
            return true;
        }
    });
    if (!files['wall-data.json']) throw Error('迁移包中缺少 wall-data.json');
    const data = JSON.parse(strFromU8(files['wall-data.json']));
    delete files['wall-data.json'];
    return {data, files, async upload() {
        const replacements = new Map();
        let count = 0;
        const paths = Object.keys(files);
        try {
            for (const path of paths) {
                const music = path.startsWith('uploads/bgm/');
                const body = new FormData();
                body.append(music ? 'bgm' : 'photos[]', new Blob([files[path]]), path.split('/').pop());
                const res = await fetch(music ? 'api/bgm.php' : 'api/upload-photos.php', {method:'POST', body});
                const result = await res.json();
                const item = music ? result : result.photos?.[0];
                if (!res.ok || !item?.success) throw Error(result.error || item?.error || '上传失败');
                if (!music) replacements.set(path, item);
                count++;
            }
            const visit = obj => {
                if (!obj || typeof obj !== 'object') return;
                for (const key of ['src', 'url']) {
                    const file = replacements.get(obj[key]);
                    if (!file) continue;
                    obj[key] = file.origUrl;
                    if (key === 'url') obj.thumbUrl = file.thumbUrl;
                }
                for (const child of Object.values(obj)) visit(child);
            };
            visit(data.walls);
            if (paths.some(p => p.startsWith('uploads/bgm/'))) app._loadBgmPlaylist();
        } catch (error) {
            throw Error(error.message + '。已上传 ' + count + ' 个资源，照片墙未合并');
        }
    }};
}
