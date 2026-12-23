<?php
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store');
session_start();
$user = $_SESSION['user'] ?? null;
session_write_close();
function failMaterial($message, $code=400) {
    http_response_code($code);
    echo json_encode(['success'=>false,'error'=>$message], JSON_UNESCAPED_UNICODE);
    exit;
}
if (!$user) failMaterial('请先登录',401);
$admin = ($user['role'] ?? '') === 'admin';
$uid = (string)($user['id'] ?? $user['username']);
$post = isset($materialAction) || $_SERVER['REQUEST_METHOD']==='POST';
if ($post && !str_starts_with($_SERVER['CONTENT_TYPE'] ?? '', 'application/json')) failMaterial('请求格式无效');
$base = __DIR__.'/../image';
$path = __DIR__.'/../data/materials.php';
$prefix = "<?php exit; __halt_compiler();\n";
$lock = fopen($path.'.lock','c');
if (!$lock || !flock($lock,$post ? LOCK_EX : LOCK_SH)) failMaterial('素材信息暂不可用',503);
$db = [];
if (is_file($path)) {
    $raw = file_get_contents($path);
    if (!str_starts_with($raw,$prefix) || !is_array($db = json_decode(substr($raw,strlen($prefix)),true)))
        failMaterial('素材信息损坏，请检查备份',500);
}
$categories = [];
$items = [];
foreach (is_dir($base) ? scandir($base) : [] as $dir) {
    $folder = $base.'/'.$dir;
    if ($dir[0]==='.' || !is_dir($folder) || is_link($folder)) continue;
    $categories[$dir] = [];
    foreach (scandir($folder) as $file) {
        $full = $folder.'/'.$file;
        if ($file[0]==='.' || !preg_match('/\.(jpe?g|png|gif|webp|bmp|svg)$/iD',$file) || !is_file($full) || is_link($full)) continue;
        $src = 'image/'.rawurlencode($dir).'/'.rawurlencode($file);
        $id = hash('sha256',$src);
        $thumb = 'api/decoration-thumb.php?cat='.rawurlencode($dir).'&file='.rawurlencode($file).'&size=';
        $items[$id] = ['materialId'=>$id,'src'=>$src,'file'=>$file,'category'=>$dir,
            'thumbUrl'=>$thumb.'150','mediumUrl'=>$thumb.'800','size'=>filesize($full),'modified'=>filemtime($full)];
    }
}
// Resolve virtual moves before deciding which entries belong to a folder.
foreach ($items as $id=>$item) {
    $target=$db['shared'][$id]['category'] ?? null;
    if (isset($categories[$target])) $items[$id]['category']=$target;
}
$deleted=$db['deletedCategories'] ?? [];
if ($post) {
    $input = $materialAction ?? json_decode(file_get_contents('php://input'),true);
    $ids = $input['ids'] ?? [];
    $key = $input['key'] ?? '';
    $value = $input['value'] ?? null;
    $folderAction=in_array($key,['deleteCategory','restoreCategory'],true);
    if ($folderAction) {
        if (!$admin) failMaterial('只有管理员可管理共享分类',403);
        if (!is_string($value) || !isset($categories[$value])) failMaterial('分类不存在');
        $deleting=$key==='deleteCategory';
        if ($deleting===isset($deleted[$value])) failMaterial('分类状态已变化，请刷新',409);
        foreach ($items as $id=>$item) {
            if ($item['category']!==$value) continue;
            $meta=$db['shared'][$id] ?? [];
            if ($deleting) {
                if (!empty($meta['trash'])) continue;
                if (!empty($meta['protected'])) failMaterial('分类中有受保护的素材，请先移出或解除保护',409);
                $db['shared'][$id]['trash']=time();
                $db['shared'][$id]['trashedWith']=$value;
            } elseif (($meta['trashedWith'] ?? null)===$value) {
                unset($db['shared'][$id]['trash'],$db['shared'][$id]['trashedWith']);
            }
        }
        if ($deleting) $db['deletedCategories'][$value]=time();
        else unset($db['deletedCategories'][$value]);
        $ids=[];
    } elseif (!is_array($ids) || !$ids || count($ids)>10000) failMaterial('请选择素材');
    $global = in_array($key,['purge','trash','name','category','tags','protected'],true);
    if ($global && !$admin) failMaterial('只有管理员可修改共享素材',403);
    switch ($key) {
        case 'rating':
            if (!is_int($value) || $value<0 || $value>5) failMaterial('评分无效');
            break;
        case 'favorite': case 'pinned': case 'trash': case 'protected':
            if (!is_bool($value)) failMaterial('状态无效');
            break;
        case 'name': case 'tags': case 'category': case 'collection':
            if (!is_string($value) || strlen($value)>500) failMaterial('名称过长');
            $value = trim($value);
            if ($key==='name' && (!$value || count($ids)!==1)) failMaterial('请输入素材名称');
            if ($key==='category' && (!isset($categories[$value]) || isset($deleted[$value]))) failMaterial('分类不存在');
            break;
        case 'purge':
            if ($value!==true) failMaterial('请确认彻底删除');
            require_once __DIR__.'/material-purge.php';
            $wallLock=lockWallStore(__DIR__.'/../data/wall-data.json');
            $staged=[];
            $committed=false;
            register_shutdown_function(static function() use (&$staged,&$committed) {
                if (!$committed) foreach ($staged as $file=>$temp) rename($temp,$file);
            });
            $skipped=stageMaterialPurge($ids,$items,$db,$staged);
            break;
        case 'deleteCategory': case 'restoreCategory': case 'used': break;
        default: failMaterial('未知操作');
    }
    foreach ($key==='purge' ? [] : $ids as $id) {
        if (!is_string($id) || !isset($items[$id])) failMaterial('素材已变更，请刷新');
        if ($key==='trash' && $value && !empty($db['shared'][$id]['protected'])) failMaterial('请先解除素材保护');
        if ($key==='category' && !empty($db['shared'][$id]['trash'])) failMaterial('请先还原素材');
        if ($key==='trash' && !$value) {
            if (isset($deleted[$items[$id]['category']])) {
                $target=$input['destination'] ?? null;
                if (!is_string($target) || !isset($categories[$target]) || isset($deleted[$target]))
                    failMaterial('原分类已删除，请选择还原到的分类');
                $db['shared'][$id]['category']=$target;
            }
            unset($db['shared'][$id]['trashedWith']);
        }
        if ($key==='used') {
            $db['users'][$uid][$id]['used'] = time();
            $db['users'][$uid][$id]['count'] = ($db['users'][$uid][$id]['count'] ?? 0)+1;
        } elseif ($global) {
            $db['shared'][$id][$key] = $key==='trash' ? ($value ? time() : 0) : $value;
        } else $db['users'][$uid][$id][$key] = $value;
    }
    $bytes = $prefix.json_encode($db,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE);
    $tmp = tempnam(dirname($path),'material-');
    if (!$tmp || file_put_contents($tmp,$bytes)!==strlen($bytes) || !rename($tmp,$path)) {
        if ($tmp) @unlink($tmp);
        failMaterial('素材信息保存失败',500);
    }
    if ($key==='purge') {
        $committed=true;
        $failures=0;
        foreach ($staged as $file=>$temp) {
            if (!unlink($temp)) $failures++;
            foreach ([150,800] as $size) {
                $dir=__DIR__.'/../thumbnails/decos/'.$size.'/'.basename(dirname($file));
                $cache=$dir.'/'.basename($file);
                if (!is_link($dir) && is_file($cache) && !unlink($cache)) $failures++;
            }
        }
        echo json_encode(['success'=>true,'deleted'=>count($staged),'skipped'=>array_values($skipped),'failures'=>$failures]);
        exit;
    }
    echo '{"success":true}';
    exit;
}
flock($lock,LOCK_UN);
$manage = isset($_GET['manage']);
foreach ($items as $id=>$item) {
    $info = $item + ($db['users'][$uid][$id] ?? []);
    $meta = $db['shared'][$id] ?? [];
    if (isset($deleted[$item['category']]) && empty($meta['trash'])) continue;
    if (!$manage && !empty($meta['trash'])) continue;
    if (isset($meta['category'],$categories[$meta['category']])) $info['category']=$meta['category'];
    $info['file']=$meta['name'] ?? $item['file'];
    $info += $meta;
    $age = max(0,time()-($info['used'] ?? 0));
    $score = 50*($info['rating'] ?? 0)/5 + 25*($info['favorite'] ?? 0)
        + max(0,10-$age/86400) + min(10,$info['count'] ?? 0)
        + (time()-$item['modified']<604800 ? 5 : 0);
    $info['score'] = (!empty($info['pinned'])?200:0)+$score;
    if ($manage && isset($_GET['duplicates'])) $info['digest'] = hash_file('sha256',__DIR__.'/../'.rawurldecode($item['src']));
    $categories[$info['category']][]=$info;
}
if (!$manage) $categories=array_diff_key($categories,$deleted);
foreach ($categories as &$files) usort($files,fn($a,$b)=>$b['score']<=>$a['score'] ?: strnatcasecmp($a['file'],$b['file']));
unset($files);
echo json_encode(['success'=>true,'admin'=>$admin,'deletedCategories'=>(object)($manage?$deleted:[]),'categories'=>(object)$categories],JSON_UNESCAPED_UNICODE|JSON_INVALID_UTF8_SUBSTITUTE);
