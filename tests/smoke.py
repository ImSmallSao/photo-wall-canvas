"""Browser regression test using a throwaway PHP installation."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
from concurrent.futures import ThreadPoolExecutor
from http.cookiejar import CookieJar
from urllib.request import build_opener, HTTPCookieProcessor, Request
from urllib.error import HTTPError
import json
import os
import shutil
import socket
import subprocess

root = Path(__file__).resolve().parents[1]
with TemporaryDirectory() as directory, sync_playwright() as pw:
    base = Path(directory)
    for name in ['api', 'js', 'assets', 'css']:
        shutil.copytree(root / name, base / name)
    for name in ['router.php', 'index.html', 'style.css', 'image-viewer.css']:
        shutil.copy(root / name, base)
    (base / 'data').mkdir()
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        address = '127.0.0.1:%s' % sock.getsockname()[1]
    backups = base / 'data/backups'
    backups.mkdir()
    expired = backups / 'wall-data-daily-20200101.json'
    marked = backups / 'wall-data-MARKED-keep.json'
    for copy in [expired, marked]:
        copy.write_text('{"walls":[]}')
        os.utime(copy, (1, 1))
    server = subprocess.Popen(['php', '-S', address, 'router.php'], cwd=base, stderr=subprocess.DEVNULL,
                              env=dict(os.environ, PHOTO_WALL_ARCHIVE_DAYS='30'))
    try:
        browser = pw.chromium.launch()
        page = browser.new_page()
        page.set_default_timeout(6000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        url = 'http://' + address
        page.route('https://**', lambda route: route.abort())
        assert page.request.get(url+'/data/backups/'+marked.name).status == 404
        assert page.request.get(url+'/api/list-photos.php').status == 401
        setup = page.request.post(url + '/api/auth.php?action=setup',
                                  data={'username': 'test', 'password': 'tempTest123'})
        assert setup.ok, setup.text()
        assert page.request.get(url+'/data/users.json').status == 404
        (base / 'library').mkdir()
        (base / 'library/sample.jpg').write_bytes(b'test')
        listing = page.request.get(url+'/api/list-photos.php?refresh=1').json()
        assert listing['photos'][0]['path'] == 'library/sample.jpg'
        assert page.request.get(url+'/'+listing['photos'][0]['url']).body() == b'test'
        assert page.request.get(url+'/library/sample.jpg').status == 404
        page.goto(url)
        page.evaluate("async () => { window.wall = (await import('./js/state.js')).app }")
        page.wait_for_function('wall._serverVersion >= 2 && !wall._dirty')
        page.evaluate("""async () => {
            const p = wall.getCurrentPage();
            wall._pushHistory('start');
            p.name = 'new';
            wall._pushHistory('change');
            wall.undo();
            wall._pushHistory('noop');
            wall.redo();
            if (p.name !== 'new') throw Error('redo failed');
            wall.walls[0].name = 'x'.repeat(80000);
            await wall._saveAll(true);
        }""")
        page.wait_for_function('!wall._dirty')
        endpoint = url + '/api/wall-data.php'
        page.evaluate("""() => {
            wall.appState.isEditMode = true;
            wall.getCurrentPage().photos.push({id:'test', url:'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=',
                size:{width:100,height:80}, position:{x:100,y:100}, rotation:0, scale:1});
            wall.renderPhotos();
            wall.appState.selectedPhotoId = 'test';
        }""")
        page.keyboard.press('Shift+ArrowRight')
        assert page.evaluate("wall.getCurrentPage().photos[0].position.x") == 110, errors
        page.keyboard.press('Control+d')
        assert page.evaluate("wall.getCurrentPage().photos.length") == 2, errors
        page.keyboard.press('Control+a')
        assert page.evaluate("wall.appState.multiSelect.photoIds.size") == 2, errors
        page.wait_for_function('!wall._dirty')
        from zipfile import ZipFile
        import base64
        (base / 'uploads').mkdir(exist_ok=True)
        (base / 'uploads/example.gif').write_bytes(base64.b64decode('R0lGODlhAQABAAAAACwAAAAAAQABAAA='))
        (base / 'uploads/bgm').mkdir(exist_ok=True)
        (base / 'uploads/bgm/test.mp3').write_bytes(b'test')
        page.evaluate("""() => {
            wall.getCurrentPage().photos[0].url = 'uploads/example.gif';
            document.querySelector('#manage-resources').click();
        }""")
        page.click('#check-images')
        page.wait_for_function("document.querySelector('#resources output').textContent.includes('加载失败 0')")
        page.click('#resources form button')
        page.evaluate("document.querySelector('#export-wall-btn').click()")
        page.check('#project-music')
        with page.expect_download() as package:
            page.click('#pack-project')
        with ZipFile(package.value.path()) as archive:
            manifest = json.loads(archive.read('wall-data.json'))
            assert archive.read('uploads/bgm/test.mp3') == b'test'
            assert archive.read(manifest['walls'][0]['pages'][0]['photos'][0]['url']).startswith(b'GIF')
        page.click('#project-export form button')
        page.evaluate("""() => {
            const p = wall.getCurrentPage();
            document.getElementById('bulk-group').click();
            if (!p.photos[0].groupId || p.photos[0].groupId !== p.photos[1].groupId) throw Error('group');
            document.getElementById('bulk-ungroup').click();
            wall._clearMultiSelect();
            const id = p.photos[0].id;
            wall.appState.editingPhotoId = id;
            document.getElementById('layer-front').click();
            if (p.photos[1].id !== id) throw Error('layer');
            document.getElementById('layer-back').click();
            const range = document.getElementById('photo-radius');
            range.value = '10';
            range.oninput();
            range.onchange();
            if (p.photos[0].radius !== 10) throw Error('radius');
            const item = document.getElementById('photo-' + id);
            const wrapper = item.querySelector('.photo-wrapper');
            const image = wrapper.querySelector('img');
            const before = image.getBoundingClientRect();
            if ([item,wrapper].some(el => getComputedStyle(el).boxShadow !== 'none')) throw Error('corner shadow');
            const thickness = document.getElementById('photo-frameSize');
            for (const width of [5,30,0,12]) {
                thickness.value = width;
                thickness.oninput();
                const after = image.getBoundingClientRect();
                const ring = wrapper.querySelector('.photo-frame');
                if (before.width !== after.width || before.height !== after.height ||
                    before.x !== after.x || before.y !== after.y || image.clientWidth !== wrapper.clientWidth)
                    throw Error('frame changed image geometry');
                if (width ? ring.offsetWidth !== image.offsetWidth + 2 * width ||
                    ring.offsetHeight !== image.offsetHeight + 2 * width ||
                    ring.offsetLeft !== -width || ring.offsetTop !== -width : !!ring)
                    throw Error('frame is not outside image');
            }
            thickness.onchange();
            wall.appState.editingPhotoId = null;
            p.connections = [{id:'line',fromType:'photo',toType:'photo',fromId:p.photos[0].id,toId:p.photos[1].id}];
            wall.renderConnections();
            wall.appState.selectedConnectionId = 'line';
            const style = document.getElementById('line-lineStyle');
            style.value = 'dashed';
            style.onchange();
            if (!wall._connRefs.line.g.querySelector('[data-is-main]').style.strokeDasharray) throw Error('dashed');
            wall.appState.selectedConnectionId = null;
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 50;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ff0000';
            ctx.fillRect(0,0,50,50);
            Object.assign(p.photos[0], {url:canvas.toDataURL(), position:{x:500,y:500},rotation:30,scale:1.5});
            canvas.width = 200;
            ctx.fillStyle = '#0000ff';
            ctx.fillRect(0,0,200,50);
            p.bgDecorations = [{id:'aspect',src:canvas.toDataURL(),position:{x:1000,y:500},
                size:{width:400,height:400},flipX:true}];
            const deco = {id:'wide', src:canvas.toDataURL(), size:{width:200,height:200},
                offset:{x:0,y:0}, zIndex:2, rotation:90, flipY:true};
            Object.assign(p.photos[1], {position:{x:1600,y:500}, decorations:[deco]});
            p.nodes = [{id:'square', position:{x:2200,y:500}, size:{width:200,height:200},
                shape:'rect', title:'', decorations:[{...deco, id:'node-wide'}]}];
            wall.renderNodes();
            wall.renderConnections();
            wall.renderBgDecorations();
            wall.renderPhotos();
        }""")
        page.wait_for_function('!wall._dirty')
        # Exercise real scroll containers at a short viewport height.
        page.evaluate("""() => {
            const p = wall.getCurrentPage();
            wall.elements.sidebarRight.style.height = '340px';
            p.photos.push({...p.photos[0],id:'temporary'});
            wall.openEditor('temporary');
        }""")
        def check_pan(key, expected):
            x,y = page.evaluate("""() => {
                const wrap = wall.elements.canvasWrapper;
                const r = wrap.getBoundingClientRect();
                for (let y=r.top+80;y<r.bottom-40;y+=40)
                    for (let x=r.left+80;x<r.right-80;x+=40) {
                        const el = document.elementFromPoint(x,y);
                        if (wrap.contains(el) && !el.closest('.photo-item,.node,.bg-decoration,button,svg,#sidebar-right,.sidebar-section')) return [x,y];
                    }
            }""")
            before = page.evaluate('wall.canvasState.offset')
            for start,end in [(x,x+35),(x+35,x)]:
                page.mouse.move(start,y)
                page.mouse.down()
                page.mouse.move(end,y,steps=4)
                page.mouse.up()
                assert page.evaluate('key=>wall.appState[key]',key) == expected
                if start == x:
                    assert page.evaluate('wall.canvasState.offset') != before
            return x,y

        check_pan('editingPhotoId','temporary')
        def check_delete(kind):
            page.locator('#delete-'+kind).evaluate("""btn => {
                const panel = btn.closest('.sidebar-section');
                panel.scrollTop = panel.scrollHeight;
                const r = btn.getBoundingClientRect();
                if (!panel.scrollTop || !btn.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))
                    throw Error('hidden delete '+btn.id+' scroll '+panel.scrollTop);
            }""")
        check_delete('photo')
        page.click('#delete-photo')
        assert page.evaluate("!wall.getCurrentPage().photos.some(p=>p.id==='temporary')")
        page.evaluate("wall.openNodeEditor('square')")
        check_delete('node')
        blank = check_pan('editingNodeId','square')
        page.mouse.click(*blank)
        assert not page.evaluate('wall.appState.editingNodeId')
        page.wait_for_function('!wall._dirty')
        # Move an endpoint, verify no lag at either end and exact recovery after release.
        page.evaluate("""() => {
            const p = wall.getCurrentPage();
            wall.createConnection('square','node','test','photo');
            const line = p.connections.at(-1);
            wall.openConnectionEditor(line.id);
        }""")
        check_delete('connection')
        page.evaluate("""() => {
            wall.elements.sidebarRight.style.height = '';
            const p = wall.getCurrentPage();
            const line = p.connections.at(-1);
            const choose = (key, value) => {
                const el = document.getElementById('curve-'+key);
                el.value = value;
                el.onchange();
            };
            choose('curveMode','gravity');
            choose('pin','ring');
            choose('fromAnchor','left');
            wall.closeConnectionEditor();
            const refs = wall._connRefs[line.id];
            if (refs.pins.length !== 2) throw Error('pin missing');
            const node = p.nodes[0];
            wall.canvasState.activeNodeDrag = {nodeId:'square'};
            node.position.x += 100;
            wall._updateNodeConnectionsFast('square');
            wall.canvasState.activeNodeDrag = null;
            const path = refs.paths[0].getAttribute('d');
            window.animatedPath = path;
            if (!path.startsWith('M 2300 600 Q ')) throw Error(path);
        }""")
        page.wait_for_timeout(450)
        page.evaluate("""() => {
            const p = wall.getCurrentPage();
            const line = p.connections.at(-1);
            const getPath = () => wall._connRefs[line.id].paths[0].getAttribute('d');
            const rest = getPath();
            if (rest === animatedPath) throw Error('no motion');
            wall.renderConnections();
            if (rest !== getPath()) throw Error('motion did not settle');
            p.connections.pop();
            p.nodes[0].position.x -= 100;
            wall.renderConnections();
            wall._saveAll(true);
        }""")
        page.wait_for_function('!wall._dirty')
        page.context.set_offline(True)
        page.evaluate("wall._saveAll(true)")
        assert page.evaluate("wall._dirty && !wall._saveInProgress")
        page.context.set_offline(False)
        page.wait_for_function('!wall._dirty')
        assert not expired.exists() and (backups / 'trash' / expired.name).exists()
        assert marked.exists()
        assert list((base / 'data/backups').glob('wall-data-daily-*.json'))
        page.evaluate("document.getElementById('export-limit').value = '1920'")
        from PIL import Image
        # Category trash respects virtual moves and previously trashed items.
        for folder in ['测试组','目标组']:
            (base/'image'/folder).mkdir(parents=True,exist_ok=True)
        for name in ['一','二','三']:
            Image.new('RGB',(12,12),'blue').save(base/'image'/'测试组'/(name+'.png'))
        library=url+'/api/list-decorations.php'
        def category_items(name):
            return page.request.get(library).json()['categories'][name]
        first,second,third=category_items('测试组')
        assert page.request.post(library,data={'key':'trash','value':True,'ids':[first['materialId']]}).ok
        page.evaluate("document.getElementById('open-materials').click()")
        page.select_option('#mat-category','测试组')
        page.click('#mat-move-all')
        page.select_option('#mat-destination select','目标组')
        page.click('#mat-destination [value=ok]')
        page.wait_for_function("document.querySelectorAll('#mat-grid article').length===0")
        assert len(category_items('目标组'))==2
        page.select_option('#mat-category','目标组')
        page.once('dialog',lambda d:d.accept())
        page.click('#mat-delete-folder')
        page.wait_for_function("document.querySelector('#mat-deleted').options.length===2")
        assert '目标组' not in page.request.get(library).json()['categories']
        page.select_option('#mat-view','trash')
        page.select_option('#mat-deleted','目标组')
        assert page.locator('#mat-grid article').count()==2
        page.get_by_role('button',name='恢复',exact=True).click()
        page.select_option('#mat-destination select','测试组')
        page.click('#mat-destination [value=ok]')
        page.wait_for_function("document.querySelector('#mat-deleted').options[1].text.includes('删除 1 项')")
        page.select_option('#mat-deleted','目标组')
        page.once('dialog',lambda d:d.accept())
        page.click('#mat-restore-folder')
        page.wait_for_function("document.querySelector('#mat-category').value==='目标组'")
        assert len(category_items('目标组'))==1 and len(category_items('测试组'))==1
        page.click('#mat-close')
        for name in ['测试组','目标组']:
            assert page.request.delete(url+'/api/decoration-folder.php',data={'name':name}).ok
            assert page.request.post(library,data={'key':'restoreCategory','value':name}).ok
            assert len(category_items(name))==1
        assert page.request.post(url+'/api/decoration-folder.php',data={'name':'空分类'}).ok
        assert page.request.post(library,data={'key':'deleteCategory','value':'空分类'}).ok
        assert page.request.post(library,data={'key':'restoreCategory','value':'空分类'}).ok
        assert category_items('空分类')==[]
        green = base / 'image' / '植物' / 'node-green.png'
        green.parent.mkdir(parents=True, exist_ok=True)
        Image.new('RGB',(80,40),(0,255,0)).save(green)
        page.evaluate("document.getElementById('open-materials').click()")
        page.select_option('#mat-category','植物')
        page.set_input_files('#mat-files',green)
        page.wait_for_function("document.querySelectorAll('#mat-grid article').length===2")
        page.click('#mat-grid article:first-child .heart')
        page.wait_for_selector('#mat-grid [title="取消收藏"]')
        page.click('#mat-grid article:first-child [title="5 星"]')
        page.wait_for_function("document.querySelector('#mat-grid .stars').textContent==='★★★★★'")
        page.select_option('#mat-view','favorite')
        assert page.locator('#mat-grid article').count()==1
        page.select_option('#mat-view','duplicate')
        page.wait_for_function("document.querySelectorAll('#mat-grid article').length===2")
        page.click('#mat-close')
        page.evaluate("wall.openNodeEditor('square'); wall.openDecorationEditor('node')")
        assert not page.locator('#sidebar-right .decoration-grid, #sidebar-right .decoration-toolbar').count()
        page.click('[data-library="deco"]')
        page.select_option('#mat-category','植物')
        assert page.locator('#materials.select-only').count()==1
        assert not page.locator('#mat-upload:visible, #mat-folder:visible, #mat-action:visible, #mat-all:visible, #mat-detail .purge, #mat-grid button').count()
        assert page.locator('#mat-view option[value=trash]').is_disabled()
        page.click('#mat-close')
        page.evaluate("wall.closeDecorationEditor(); wall.openNodeEditor('square')")
        page.click('#node-picture-pick')
        page.select_option('#mat-category','植物')
        page.fill('#mat-search','green')
        page.click('#mat-grid img')
        assert page.evaluate('wall.getCurrentPage().nodes[0].decorations.length===1')
        page.wait_for_function("wall.getCurrentPage().nodes[0].backgroundPhoto?.src && !wall._dirty",timeout=5000)
        page.evaluate("wall.closeNodeEditor()")
        assert page.request.get(endpoint).json()['walls'][0]['pages'][0]['nodes'][0]['backgroundPhoto']['src'].startswith('image/')
        page.evaluate("document.getElementById('open-materials').click()")
        page.select_option('#mat-category','植物')
        page.select_option('#mat-view','favorite')
        page.wait_for_selector('#mat-grid article')
        assert page.locator('#mat-upload').is_visible()
        assert page.locator('#mat-view option[value=trash]').is_enabled()
        page.once('dialog',lambda dialog: dialog.accept())
        page.get_by_role('button',name='移入回收站',exact=True).click()
        page.wait_for_function("document.querySelectorAll('#mat-grid article').length===0")
        catalog = page.request.get(url+'/api/list-decorations.php').json()['categories']['植物']
        assert len(catalog)==1 and not catalog[0].get('favorite')
        page.select_option('#mat-view','trash')
        page.select_option('#mat-category','植物')
        assert page.locator('#mat-grid article').count()==1
        assert '项目引用 1 处' in page.locator('#mat-detail').inner_text()
        assert page.request.get(url+'/'+page.locator('#mat-detail img').get_attribute('src')).ok
        page.get_by_role('button',name='恢复',exact=True).click()
        page.wait_for_function("document.querySelectorAll('#mat-grid article').length===0")
        catalog = page.request.get(url+'/api/list-decorations.php').json()['categories']['植物']
        assert len(catalog)==2 and catalog[0]['rating']==5 and catalog[0]['favorite']
        other = pw.request.new_context()
        login = {'username':'material-test','password':'tempTest123'}
        assert page.request.post(url+'/api/auth.php?action=create-user',data=login).ok
        assert other.post(url+'/api/auth.php?action=login',data=login).ok
        material_url = url+'/api/list-decorations.php'
        assert all(not i.get('rating') and not i.get('favorite') for i in other.get(material_url).json()['categories']['植物'])
        change = {'key':'trash','ids':[catalog[0]['materialId']],'value':True}
        assert other.post(material_url,data=change).status==403
        assert page.request.post(material_url,data={**change,'key':'protected'}).ok
        assert page.request.post(material_url,data=change).status==400
        spare=catalog[1]
        purge={'key':'purge','ids':[spare['materialId']],'value':True}
        assert other.post(material_url,data=purge).status==403
        assert page.request.post(material_url,data=purge).status==409
        assert other.post(url+'/api/bgm.php',data={'action':'delete','filename':'test.mp3'}).status==403
        other.dispose()
        page.select_option('#mat-category','植物')
        page.select_option('#mat-view','unrated')
        assert page.locator('#mat-grid article').count()==1
        assert page.locator('.mat-caption span').evaluate("e=>getComputedStyle(e).cursor==='pointer'")
        assert page.locator('#mat-search').evaluate("e=>getComputedStyle(e).cursor==='text'")
        page.once('dialog',lambda d:d.accept('草地素材'))
        page.get_by_role('button',name='重命名素材',exact=True).click()
        page.wait_for_selector('.mat-caption span:text("草地素材")')
        page.once('dialog',lambda d:d.accept())
        page.get_by_role('button',name='移入回收站',exact=True).click()
        page.wait_for_function("document.querySelectorAll('#mat-grid article').length===0")
        page.select_option('#mat-view','trash')
        page.select_option('#mat-category','植物')
        from urllib.parse import unquote
        original=base/unquote(spare['src'])
        assert original.is_file()
        temp_backup=backups/'wall-data-reference.json'
        temp_backup.write_text(json.dumps({'walls':[{'pages':[{'bgTile':{'src':spare['src']}}]}]}))
        assert page.request.post(material_url,data=purge).json()['deleted']==0
        assert original.is_file()
        temp_backup.unlink()
        page.once('dialog',lambda d:d.accept())
        page.get_by_role('button',name='彻底删除',exact=True).click()
        page.wait_for_function("document.querySelector('#mat-status').textContent.includes('已彻底删除 1 项')")
        assert not original.exists()
        assert len(page.request.get(material_url+'?manage=1').json()['categories']['植物'])==1
        page.click('#mat-close')
        for fmt in ('png', 'jpeg'):
            page.evaluate("fmt => document.getElementById('export-format').value = fmt", fmt)
            with page.expect_download() as download:
                page.evaluate("wall.exportImage()")
            assert download.value.suggested_filename.endswith('.' + fmt)
            assert download.value.path().stat().st_size > 100
            from PIL import Image
            with Image.open(download.value.path()) as img:
                assert img.width <= 1920
                r,g,b = img.convert('RGB').getpixel((375,375))
                assert r > 220 and g < 45 and b < 45, (fmt,r,g,b)
                pixel = img.convert('RGB').getpixel((round(2420*img.width/3120),round(660*img.width/3120)))
                assert pixel[1]>200 and pixel[0]<55 and pixel[2]<55,(fmt,pixel)
                for name, x, y, aspect in [('background',1200,700,4), ('photo',1700,600,.25), ('node',2300,600,.25)]:
                    cx, cy = round((x+60)*img.width/3120), round((y+60)*img.width/3120)
                    crop = img.convert('RGB').crop((cx-140,cy-140,cx+140,cy+140))
                    blue = [(i%280,i//280) for i,(r,g,b) in enumerate(crop.getdata()) if b-r > 155]
                    assert blue, (fmt, name)
                    xs, ys = zip(*blue)
                    ratio = (max(xs)-min(xs)+1)/(max(ys)-min(ys)+1)
                    assert abs(ratio/aspect-1) < .08, (fmt,name,ratio)
                    assert all(abs((max(axis)+min(axis))/2-140) < 3 for axis in (xs,ys)), (fmt,name)
        page.evaluate("""() => {
            wall.canvasState.scale = 1;
            wall.canvasState.offset = {x:-1950,y:-300};
            wall.updateCanvas();
            wall.openNodeEditor('square');
            const zoom = document.querySelector('#node-picture-zoom');
            zoom.value = 150;
            zoom.oninput();
            zoom.onchange();
        }""")
        page.click('#node-picture-pan')
        page.wait_for_selector('#node-square.panning-picture', timeout=3000)
        page.wait_for_timeout(300)
        box = page.locator('#node-square').bounding_box()
        x,y = box['x']+box['width']/2,box['y']+box['height']/2
        page.mouse.move(x,y)
        page.mouse.down()
        page.mouse.move(x+40,y+15,steps=4)
        page.mouse.up()
        assert page.evaluate("""() => {
            const n = wall.getCurrentPage().nodes[0];
            return n.position.x===2200 && n.position.y===500 && n.backgroundPhoto.focusX<.5 && n.backgroundPhoto.focusY<.5;
        }"""), errors
        page.click('#node-picture-pan')
        page.evaluate("""() => {
            const set = (key,v)=>{
                const el=document.getElementById('ns-'+key);
                el.value=v;
                el.oninput();
                el.onchange();
            };
            set('align','right');
            set('width',8);
            set('line','dashed');
            const frame = document.querySelector('#node-square .node-outer-frame');
            if (frame.offsetWidth!==216 || frame.parentElement.offsetWidth!==200) throw Error('frame geometry');
            if (getComputedStyle(document.querySelector('#node-square .node-content')).textAlign!=='right') throw Error('text');
        }""")
        page.once('dialog',lambda dialog:dialog.accept('sample'))
        page.evaluate("document.getElementById('ns-save').click()")
        page.evaluate("""() => {
            const input=document.getElementById('ns-width');
            input.value=0;
            input.onchange();
            document.getElementById('ns-apply').click();
            const node=wall.getCurrentPage().nodes[0];
            if (node.appearance.width!==8 || node.backgroundPhoto.zoom!==1.5) throw Error('preset');
            wall.undo();
            if (wall.getCurrentPage().nodes[0].appearance.width!==0) throw Error('undo preset');
            wall.openNodeEditor('square');
        }""")
        page.click('#node-picture-reset')
        page.click('#node-picture-remove')
        page.evaluate("wall.closeNodeEditor()")
        # Rotation is separate from all four resize zones.
        page.evaluate("""() => {
            wall.appState.isEditMode = true;
            document.body.classList.add('edit-mode');
            wall.appState.selectedPhotoId = 'test';
            wall.canvasState.scale = 1.25;
            wall.canvasState.offset = {x:-380, y:-420};
            wall.updateCanvas();
            wall.renderPhotos();
        }""")
        page.wait_for_timeout(400)
        item = page.locator('#photo-test')
        assert item.locator('.resize-hotzone').evaluate_all("""zones => zones.length === 4 &&
            zones.every(z => getComputedStyle(z).cursor.endsWith('-resize') &&
                getComputedStyle(z.firstElementChild).cursor.endsWith('-resize'))""")
        handle = item.locator('.rotate-handle')
        assert handle.is_visible()
        rect = item.bounding_box()
        cx, cy = rect['x'] + rect['width']/2, rect['y'] + rect['height']/2
        box = handle.bounding_box()
        x, y = box['x'] + box['width']/2, box['y'] + box['height']/2
        page.mouse.move(x,y)
        page.mouse.down()
        assert item.evaluate("el => el.classList.contains('rotating')")
        page.mouse.move(cx-(y-cy), cy+(x-cx), steps=5)
        page.wait_for_function('Math.abs(wall.getCurrentPage().photos[0].rotation - 120) < 2')
        assert item.evaluate("el => getComputedStyle(el).transitionDuration === '0s'")
        page.mouse.up()
        assert not page.evaluate("document.body.classList.contains('rotating-photo')")
        handle.dblclick()
        assert page.evaluate('wall.getCurrentPage().photos[0].rotation === 0')
        page.wait_for_function('!wall._dirty')
        assert abs(handle.bounding_box()['width'] - 26) < 1
        page.evaluate("wall.canvasState.scale = 0.8; wall.updateCanvas()")
        page.wait_for_timeout(350)
        assert abs(handle.bounding_box()['width'] - 26) < 1
        page.evaluate("wall.canvasState.scale = 1.25; wall.updateCanvas()")
        page.wait_for_timeout(350)
        import math

        def rotate(control, degrees, shift=False):
            parent = control.locator('..').bounding_box()
            assert parent and control.is_visible()
            x0, y0 = parent['x']+parent['width']/2, parent['y']+parent['height']/2
            box = control.bounding_box()
            dx, dy = box['x']+box['width']/2-x0, box['y']+box['height']/2-y0
            angle = math.radians(degrees)
            page.mouse.move(x0+dx, y0+dy)
            page.mouse.down()
            if shift:
                page.keyboard.down('Shift')
            page.mouse.move(x0+dx*math.cos(angle)-dy*math.sin(angle),
                            y0+dy*math.cos(angle)+dx*math.sin(angle), steps=4)
            page.mouse.up()
            if shift:
                page.keyboard.up('Shift')

        corner = item.locator('[data-hotzone="tr"]').bounding_box()
        page.mouse.move(corner['x'] + 5, corner['y'] + 5)
        page.mouse.down()
        assert page.evaluate("wall.resizeState.isResizing && wall.resizeState.handle === 'tr'")
        page.mouse.up()
        rotate(handle, 28, True)
        assert page.evaluate('wall.getCurrentPage().photos[0].rotation === 30')
        rotate(handle, 59)
        assert page.evaluate('wall.getCurrentPage().photos[0].rotation === 90')
        handle.dblclick()
        page.evaluate("""() => {
            wall.appState.selectedNodeId = 'square';
            wall.appState.editingNodeId = 'square';
            wall.canvasState.offset = {x:-1950,y:-300};
            wall.canvasState.scale = 1;
            wall.updateCanvas();
            wall.renderNodes();
        }""")
        page.wait_for_timeout(350)
        node = page.locator('#node-square > .rotate-handle')
        rotate(node, 44, True)
        assert page.evaluate('wall.getCurrentPage().nodes[0].rotation === 45'), errors
        node.dblclick()
        page.wait_for_timeout(320)
        box = page.locator('#node-square .node-decoration').bounding_box()
        x,y = box['x']+box['width']/2,box['y']+box['height']/2
        page.mouse.click(x,y)
        assert page.evaluate("wall.appState.editingNodeId==='square' && !wall.appState.editingDecoId"), errors
        page.once('dialog',lambda d:d.accept())
        page.click('#node-picture-use',timeout=3000)
        assert page.locator('#node-square .node-decoration').count()==0
        assert page.locator('#node-square .node-picture-layer').count()==1
        page.select_option('#node-picture-fit','cover')
        assert page.locator('#node-square .node-picture-layer').evaluate("el=>getComputedStyle(el).backgroundSize==='cover'")
        page.evaluate("""() => {
            const node = wall.getCurrentPage().nodes[0];
            node.decorations.push({...node.backgroundPhoto,id:'node-wide',size:{width:200,height:200},
                offset:{x:0,y:0},zIndex:2,rotation:90,flipY:true});
        }""")
        page.click('#node-picture-remove')
        page.evaluate('wall.closeNodeEditor()')
        page.keyboard.down('Alt')
        page.mouse.click(x,y)
        page.keyboard.up('Alt')
        assert page.evaluate('wall.appState.editingDecoId') == 'node-wide', errors
        deco = page.locator('#node-square .deco-rotate-handle')
        page.wait_for_timeout(350)
        rotate(deco, 30, True)
        assert page.evaluate('wall.getCurrentPage().nodes[0].decorations[0].rotation === 120'), errors
        deco.dblclick()
        assert page.evaluate('wall.getCurrentPage().nodes[0].decorations[0].rotation === 0')
        check_pan('editingDecoId','node-wide')
        original_deco = page.evaluate("wall.getCurrentPage().nodes[0].decorations[0]")
        def corner(handle):
            box = page.locator(f'#node-square .deco-handle[data-handle="{handle}"]').bounding_box()
            return (box['x'] + box['width']/2, box['y'] + box['height']/2)

        for flip in [None, 'x', 'y']:
            if flip == 'y':
                page.locator('#deco-mini-r').fill('37')
            page.wait_for_timeout(350)
            if flip:
                page.locator('#deco-mini-flip-' + flip).click()
            moving, anchor = ("tl", "br") if flip == "y" else ("br", "tl")
            start, fixed = corner(moving), corner(anchor)
            end = tuple(a + (a-b)*0.1 for a,b in zip(start, fixed))
            page.mouse.move(*start)
            page.mouse.down()
            page.mouse.move(*end, steps=4)
            page.mouse.up()
            for handle, expected in [(moving, end), (anchor, fixed)]:
                actual = corner(handle)
                assert all(abs(a-b)<2 for a,b in zip(actual, expected)), (flip, handle, actual, expected)
        page.evaluate("d => { wall.getCurrentPage().nodes[0].decorations[0] = d; }", original_deco)
        page.evaluate("""() => {
            const items = wall.getCurrentPage().nodes[0].decorations;
            items.push({...items[0], id:'nested', parentId:'node-wide', name:'装饰'.repeat(40), offset:{x:0,y:0}});
            wall.renderNodes();
            wall._renderDecorationList();
        }""")
        row = page.locator('.tree-item[data-deco-id="nested"]')
        assert row.locator('button, input').count() == 1
        assert row.locator('.deco-lock-toggle').inner_text() == '锁定'
        assert row.evaluate('el => el.parentElement.scrollWidth <= el.parentElement.clientWidth')
        row.click()
        page.locator('#deco-mini-z').fill('-2')
        page.locator('#deco-mini-ungroup').click()
        assert page.locator('#deco-mini-ungroup').is_hidden()
        assert page.evaluate("""() => wall.getCurrentPage().nodes[0].decorations.some(
            d => d.id === 'nested' && !d.parentId && d.zIndex === -2)""")
        page.locator('#deco-mini-delete').click()
        assert row.count() == 0
        page.keyboard.press('Escape')
        page.evaluate("""() => {
            const p = wall.getCurrentPage();
            p.bgDecorations.push({...p.nodes[0].decorations[0],id:'behind',position:{x:2200,y:500}});
            wall.renderBgDecorations();
        }""")
        page.wait_for_timeout(350)
        box = page.locator('#node-square .node-decoration').bounding_box()
        x,y = box['x']+box['width']/2,box['y']+box['height']/2
        page.mouse.click(x,y,button='right')
        assert page.locator('.deco-picker button').count() == 2, errors
        page.keyboard.press('Escape')
        page.keyboard.down('Alt')
        page.mouse.click(x,y)
        page.keyboard.up('Alt')
        assert page.evaluate('wall.appState.editingDecoId') == 'node-wide'
        page.mouse.click(x,y)
        assert page.evaluate('wall.appState.editingDecoId') == 'behind', errors
        page.locator('#deco-transfer').click()
        page.locator('.deco-picker button', has_text='节点').first.click()
        page.wait_for_timeout(320)
        moved = page.locator('#node-square [data-deco-id="behind"]').bounding_box()
        assert abs(moved['x']+moved['width']/2-x)<2 and abs(moved['y']+moved['height']/2-y)<2, moved
        page.locator('#deco-transfer').click()
        page.locator('.deco-picker button', has_text='画布背景').click()
        page.locator('#deco-lock').click()
        assert page.evaluate('wall.getCurrentPage().bgDecorations.at(-1).locked')
        page.mouse.click(x,y,button='right')
        assert page.locator('.deco-picker button').count() == 1
        page.keyboard.press('Escape')
        page.keyboard.press('Escape')
        page.evaluate("""() => {
            wall.getCurrentPage().bgDecorations.pop();
            wall.renderBgDecorations();
            wall._saveAll(true);
        }""")
        page.evaluate("""() => {
            wall.getCurrentPage().nodes[0].rotation = 90;
            wall.renderNodes();
        }""")
        page.wait_for_timeout(350)
        page.keyboard.down('Alt')
        page.mouse.click(x,y)
        page.keyboard.up('Alt')
        page.wait_for_timeout(320)
        page.mouse.move(x,y)
        page.mouse.down()
        page.mouse.move(x+30,y,steps=5)
        page.mouse.up()
        page.wait_for_timeout(250)
        dragged = page.locator('#node-square .node-decoration').bounding_box()
        assert abs(dragged['x']+dragged['width']/2-x-30)<3 and abs(dragged['y']+dragged['height']/2-y)<3, (dragged,x,y,errors)
        page.keyboard.press('Escape')
        page.evaluate("""() => {
            const node = wall.getCurrentPage().nodes[0];
            node.rotation = 0;
            node.decorations[0].offset = {x:0,y:0};
            wall.renderNodes();
            wall._saveAll(true);
        }""")
        page.wait_for_function('!wall._dirty')
        mobile = browser.new_context(viewport={'width':390,'height':844}, is_mobile=True, has_touch=True,
                                     storage_state=page.context.storage_state())
        phone = mobile.new_page()
        phone.on('pageerror', lambda error: errors.append(str(error)))
        phone.route('https://**', lambda route: route.abort())
        phone.goto(url)
        phone.evaluate("async () => {window.wall = (await import('./js/state.js')).app}")
        phone.wait_for_function('wall.walls.length && wall._serverVersion > 1')
        phone.set_default_timeout(3000)
        phone.tap('#mobile-map')
        phone.tap('#wall-map')
        assert phone.locator('#wall-map').is_visible()
        phone.tap('#mobile-map')
        phone.evaluate("""() => {
            wall.appState.isEditMode = true;
            wall.appState.selectedPhotoId = 'test';
            document.body.classList.add('edit-mode');
            wall.canvasState.scale = 1;
            wall.canvasState.offset = {x:-380,y:-220};
            wall.getCurrentPage().photos[0].rotation = 90;
            wall.updateCanvas();
            wall.renderPhotos();
        }""")
        phone.wait_for_timeout(350)
        target = phone.locator('#photo-test > .rotate-handle')
        assert target.is_visible()
        assert abs(target.bounding_box()['width'] - 40) < 1
        target.tap()
        target.tap()
        assert phone.evaluate('wall.getCurrentPage().photos[0].rotation === 0')
        mobile.close()
        data = page.request.get(endpoint).json()
        assert len(data['walls'][0]['name']) == 80000
        page.on('dialog', lambda dialog: dialog.accept())
        with page.expect_file_chooser() as chooser:
            page.evaluate('wall.importJson()')
        chooser.value.set_files({'name':'project.zip','mimeType':'application/zip',
                                 'buffer': package.value.path().read_bytes()})
        page.click('#confirm-import', timeout=5000)
        page.wait_for_function('wall.walls.length === 2 && wall.currentWallId === wall.walls[1].id && !wall._dirty')
        assert page.evaluate('wall.walls[0].pages[0].id !== wall.walls[1].pages[0].id')
        data = page.request.get(endpoint).json()
        assert data['walls'][1]['pages'][0]['photos'][0]['url'].startswith('uploads/')
        assert (base / data['walls'][1]['pages'][0]['photos'][0]['url']).is_file()
        assert (base / 'uploads/bgm/test_1.mp3').is_file()
        # Different walls, same base revision. The local patch must preserve the remote edit.
        data['walls'][0]['name'] = 'other-wall'
        assert page.request.post(endpoint, data=data).ok
        page.evaluate("async () => { wall.getCurrentWall().name = 'local'; await wall._saveAll(true) }")
        data = page.request.get(endpoint).json()
        assert [w['name'] for w in data['walls']] == ['other-wall', 'local'], errors
        assert page.evaluate("!wall._dirty && wall.walls[0].name === 'other-wall'")
        # Page-only changes use a partial request, including when both users edited this wall.
        page.evaluate("document.querySelector('#export-wall-btn').click()")
        page.select_option('#project-scope','page')
        page.select_option('#project-format','json')
        with page.expect_download() as layout:
            page.click('#pack-project')
        layout_bytes = layout.value.path().read_bytes()
        assert len(json.loads(layout_bytes)['walls']) == 1
        with page.expect_file_chooser() as chooser:
            page.evaluate('wall.importJson()')
        chooser.value.set_files({'name':'layout.json','mimeType':'application/json','buffer':layout_bytes})
        page.select_option('#project-import select','append')
        page.click('#confirm-import')
        page.wait_for_function('wall.walls.length === 2 && wall.getCurrentWall().pages.length === 2 && !wall._dirty')
        assert page.evaluate('new Set(wall.getCurrentWall().pages.map(p=>p.id)).size === 2')
        data = page.request.get(endpoint).json()
        data['walls'][1]['pages'][1]['name'] = 'remote page'
        assert page.request.post(endpoint, data=data).ok
        with page.expect_request(lambda req: req.url == endpoint and req.method == 'PATCH') as write:
            page.evaluate("async () => { wall.getCurrentPage().name = 'local page'; await wall._saveAll(true) }")
        patch = write.value.post_data_json
        assert patch['partial'] and len(patch['walls'][0]['pageUpdates']) == 1
        assert page.evaluate("!wall._dirty && wall.getCurrentWall().pages[1].name === 'remote page'"), errors
        data = page.request.get(endpoint).json()
        assert [p['name'] for p in data['walls'][1]['pages']] == ['local page', 'remote page']
        update = patch['walls'][0]['pageUpdates'][0]
        patch['version'] = data['version']
        patch['walls'][0]['pageUpdates'].append(update)
        assert page.request.patch(endpoint, data=patch).status == 400
        assert page.request.get(endpoint).json() == data
        # A second edit arrives during the first save. Check the server and the final local draft.
        page.evaluate("""async () => {
            const request = window.fetch;
            let release;
            const gate = new Promise(resolve => release = resolve);
            window.fetch = async (...args) => {
                const res = await request(...args);
                await gate;
                return res;
            };
            try {
                wall.getCurrentPage().name = 'first';
                const saving = wall._saveAll(true);
                wall.getCurrentPage().name = 'last';
                wall._saveAll(true);
                if (!wall._savePending) throw Error('second edit not queued');
                release();
                await saving;
            } finally {
                release();
                window.fetch = request;
            }
        }""")
        page.wait_for_function('!wall._dirty && !wall._saveInProgress')
        data = page.request.get(endpoint).json()
        assert data['walls'][1]['pages'][0]['name'] == 'last'
        assert page.evaluate('JSON.parse(localStorage.getItem(wall._draftKey())).walls[1].pages[0].name') == 'last'
        page.evaluate("""() => {
            wall.closeNodeEditor();
            wall.closeConnectionEditor();
            wall.appState.isEditMode = true;
            const p = wall.getCurrentPage();
            window.beforeDrag = {nodes:p.nodes,connections:p.connections};
            p.nodes = ['a','b'].map((id,i)=>({id,title:id,position:{x:100+i*280,y:110+i*200},
                size:{width:60,height:60},color:'#ff9933',shape:'circle'}));
            p.connections = [{id:'thread',fromId:'a',toId:'b',fromType:'node',toType:'node'}];
            wall.canvasState.scale = 1;
            wall.canvasState.offset = {x:0,y:0};
            wall.updateCanvas();
            wall.renderNodes();
            wall.renderConnections();
        }""")
        page.wait_for_timeout(400)
        node = page.locator('#node-a').bounding_box()
        x,y = node['x']+30,node['y']+30
        page.mouse.move(x,y)
        page.mouse.down()
        page.mouse.move(x+104,y+10,steps=9)
        page.mouse.up()
        page.wait_for_timeout(430)
        page.evaluate("""() => {
            const p = wall.getCurrentPage();
            const pos = p.nodes[0].position;
            const d = wall._connRefs.thread.paths[0].getAttribute('d');
            if (pos.x < 190 || !d.startsWith('M '+(pos.x+30)+' '+(pos.y+30)+' Q ')) throw Error(d);
            wall.selectConnection('thread');
        }""")
        handle = page.locator('g[data-connection-id="thread"] .connection-control-point').bounding_box()
        x,y = handle['x']+handle['width']/2, handle['y']+handle['height']/2
        page.mouse.move(x,y)
        page.mouse.down()
        page.mouse.move(x+20,y-45,steps=6)
        page.mouse.up()
        page.evaluate("""() => {
            const p = wall.getCurrentPage();
            if (p.connections[0].curveMode !== 'manual') throw Error('manual bend not recorded');
            const d = wall._connRefs.thread.paths[0].getAttribute('d');
            wall.renderConnections();
            if (wall._connRefs.thread.paths[0].getAttribute('d') !== d) throw Error('bend changed');
            wall.closeConnectionEditor();
            const original = {...wall.getCanvasBounds()};
            const layout = () => JSON.stringify([p.photos,p.nodes,p.bgDecorations].map(items => items?.map(e=>e.position)));
            const saved = layout();
            for (const bounds of [{width:500,height:500},{width:4800,height:3200},null,original]) {
                if (bounds) {
                    document.getElementById('canvas-width-input').value = bounds.width;
                    document.getElementById('canvas-height-input').value = bounds.height;
                    wall.applyCanvasSize();
                    if (wall.getCanvasBounds().width !== bounds.width) throw Error('resize failed');
                } else wall.autoFitCanvasSize();
                wall.renderConnections();
                if (layout() !== saved || wall._connRefs.thread.paths[0].getAttribute('d') !== d)
                    throw Error('canvas resize shifted layout');
            }
            Object.assign(p,beforeDrag);
            wall.renderNodes();
            wall.renderConnections();
            wall._saveAll(true);
        }""")
        page.wait_for_function('!wall._dirty')
        data = page.request.get(endpoint).json()
        page.evaluate("""() => {
            wall._clearMultiSelect();
            const p = wall.getCurrentPage();
            window.original = p.photos;
            p.photos = Array.from({length:1000}, (_,i)=>({...original[0],id:'stress'+i,
                position:{x:i%40*300,y:Math.floor(i/40)*250}}));
            wall.canvasState.scale = 1;
            wall.canvasState.offset = {x:0,y:0};
            wall.updateCanvas();
            wall.renderPhotos();
            document.getElementById('toggle-map').click();
        }""")
        count = page.locator('#photos-container .photo-item').count()
        print('1000 photos, mounted', count)
        assert 0 < count < 150, errors
        page.evaluate("wall.canvasState.offset.x = -8000; wall.updateCanvas()")
        page.wait_for_function("!document.getElementById('photo-stress0') && document.getElementById('photo-stress28')")
        page.evaluate("""() => {
            wall.getCurrentPage().photos = original;
            wall.canvasState.offset.x = 0;
            wall.updateCanvas();
            wall.renderPhotos();
        }""")
        data['walls'][1]['pages'][0]['name'] = 'remote'
        assert page.request.post(endpoint, data=data).ok
        page.evaluate("async () => { wall.getCurrentPage().name = 'pending'; await wall._saveAll(true) }")
        assert page.evaluate("wall._conflict && JSON.parse(localStorage.getItem(wall._draftKey())).dirty")
        assert page.request.get(endpoint).json()['walls'][1]['pages'][0]['name'] == 'remote'
        page.reload()
        page.evaluate("async () => { window.wall = (await import('./js/state.js')).app }")
        page.wait_for_function("wall._conflict && wall.getCurrentPage().name === 'pending'")
        # Simulate a deployment whose proxy does not accept PATCH.
        page.evaluate("localStorage.removeItem(wall._draftKey()); wall._dirty = false")
        page.reload()
        page.evaluate("async () => { window.wall = (await import('./js/state.js')).app }")
        page.wait_for_function("wall.walls.length === 2 && wall._supportsPagePatch")
        page.route(endpoint, lambda route: route.fulfill(status=405) if route.request.method == 'PATCH' else route.continue_())
        page.evaluate("async () => { wall.getCurrentPage().name = 'fallback'; await wall._saveAll(true) }")
        page.wait_for_function("!wall._dirty && !wall._supportsPagePatch")
        assert page.request.get(endpoint).json()['walls'][1]['pages'][0]['name'] == 'fallback'
        backup = next((base / 'data/backups').glob('wall-data-daily-*.json'))
        restored = page.request.post(url + '/api/backups.php', data={'action': 'restore', 'filename': backup.name})
        assert restored.ok, restored.text()
        recovered = page.request.get(endpoint).json()
        assert recovered['version'] > data['version'] + 1
        assert recovered['walls'][0]['name'] == '默认照片墙'
        # Independent PHP process and test login for each writer.
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            second = '127.0.0.1:%s' % sock.getsockname()[1]
        peer = subprocess.Popen(['php', '-S', second, 'router.php'], cwd=base, stderr=subprocess.DEVNULL)
        try:
            def write(client):
                origin, opener = client
                try:
                    return opener.open(Request(origin + '/api/wall-data.php',
                        json.dumps(recovered).encode(), {'Content-Type': 'application/json'}), timeout=5).status
                except HTTPError as error:
                    return error.code

            clients = []
            for origin in [url, 'http://' + second]:
                opener = build_opener(HTTPCookieProcessor(CookieJar()))
                login = opener.open(Request(origin + '/api/auth.php?action=login',
                    json.dumps(dict(username='test', password='tempTest123')).encode(),
                    {'Content-Type': 'application/json'}), timeout=5)
                assert login.status == 200
                clients.append((origin, opener))
            with ThreadPoolExecutor(2) as pool:
                assert sorted(pool.map(write, clients)) == [200, 409]
            assert page.request.get(endpoint).json()['version'] == recovered['version'] + 1
        finally:
            peer.terminate()
            peer.wait()
        # Real HTML5 audio, queue refresh, shuffle and recovery.
        import wave
        music=base/'uploads/bgm'
        for path in music.glob('*.mp3'):
            path.unlink()
        for n in range(3):
            with wave.open(str(music/f'track{n}.wav'),'wb') as f:
                f.setparams((1,2,8000,0,'NONE',''))
                f.writeframes(bytes(8000*2*20))
        page.evaluate("""async () => {
            wall.appState.isEditMode=true;
            await wall._loadBgmPlaylist();
            if(!wall._bgmIsExpanded) wall.toggleBgmPlayer();
            wall._playBgm(1);
        }""")
        page.wait_for_function('wall._bgmIsPlaying && wall._bgmHowl.playing()')
        page.evaluate("""async () => {
            const sound=wall._bgmHowl;
            const id=wall._bgmPlaylist[1].id;
            await wall.renameBgm(wall._bgmPlaylist[1].name,'aaa.wav');
            await wall.deleteBgm('track0.wav');
            if (sound!==wall._bgmHowl || wall._bgmPlaylist[wall._bgmCurrentIndex].id!==id) throw Error('music shifted');
            if (document.querySelector('.bgm-playlist-item.active .bgm-item-name').textContent!=='aaa') throw Error('active track');
            wall.toggleBgm();
            await wall.deleteBgm('aaa.wav');
            if(wall._bgmIsPlaying || wall._bgmProgressTimer) throw Error('pause lost');
            for(const filename of wall._bgmTrash) await wall._modifyMusic('restore',{filename});
            if(wall._bgmPlaylist.length!==3 || wall._bgmTrash.length) throw Error('restore');
            wall._bgmLoopMode='random';
            const order=[wall._bgmCurrentIndex];
            wall.nextBgm();order.push(wall._bgmCurrentIndex);
            wall.nextBgm();order.push(wall._bgmCurrentIndex);
            if(new Set(order).size!==3) throw Error('shuffle');
            wall.prevBgm();
            if(wall._bgmCurrentIndex!==order[1]) throw Error('previous track');
        }""")
        page.wait_for_function('wall._bgmIsPlaying')
        page.evaluate('wall.toggleBgm()')
        (music/'broken.wav').write_bytes(b'not audio')
        page.evaluate('''async () => {
            await wall._loadBgmPlaylist();
            if (wall._bgmIsPlaying || wall._bgmLoading) throw Error('playlist refresh restarted music');
            wall._playBgm(wall._bgmPlaylist.findIndex(f=>f.name==='broken.wav'));
        }''')
        page.wait_for_function("wall._bgmIsPlaying && wall._bgmPlaylist[wall._bgmCurrentIndex].name!=='broken.wav'")
        page.evaluate('''() => {
            wall.toggleBgm();
            wall._syncMusic({files:wall._bgmPlaylist.filter(f=>f.name==='broken.wav')});
            wall._playBgm(0);
        }''')
        page.wait_for_function('wall._bgmFailed.size===1 && !wall._bgmHowl && !wall._bgmLoading')
        assert not errors, errors
        assert not errors, errors
        print('PASS: exterior frame, rounded corners, decoration ratios, corner resize, rotation handles, snapping, mobile reset, page patches, disjoint-page merge, same-page conflict, ZIP round trip, mobile map, appearance, pixel samples, cross-wall merge, shortcuts, import, startup, page history, large save, stale version, local draft, PNG/JPEG, backup restore, offline retry, concurrent writes')
    finally:
        server.terminate()
        server.wait()
