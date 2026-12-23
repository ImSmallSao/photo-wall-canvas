<?php
require_once __DIR__.'/wall-storage.php';

// Match both legacy image URLs and the IDs used by newer projects.
function materialReferences($file, $paths, $ids) {
    $data = json_decode(file_get_contents($file),true);
    if (!is_array($data['walls'] ?? null)) failMaterial('无法核对引用，已停止删除：'.basename($file),409);
    $found = [];
    array_walk_recursive($data['walls'],static function($v,$key) use (&$found,$paths,$ids) {
        if (!is_string($v)) return;
        if ($key==='materialId' && isset($ids[$v])) $found[$v]=true;
        if (!in_array($key,['src','url','thumbUrl','mediumUrl'],true)) return;
        $path = rawurldecode(parse_url($v,PHP_URL_PATH) ?: '');
        if (str_ends_with($path,'decoration-thumb.php')) {
            parse_str(parse_url($v,PHP_URL_QUERY) ?: '',$query);
            if (is_string($query['cat']??null) && is_string($query['file']??null))
                $path='image/'.$query['cat'].'/'.$query['file'];
        }
        if (preg_match('~(?:^|/)(image/[^/]+/[^/]+)$~D',$path,$matches) && isset($paths[$matches[1]]))
            $found[$paths[$matches[1]]]=true;
    });
    return $found;
}

function stageMaterialPurge($ids,$items,&$db,&$staged) {
    $paths=[];
    foreach ($ids as $id) {
        if (!is_string($id) || !isset($items[$id]) || empty($db['shared'][$id]['trash']))
            failMaterial('只能彻底删除仍在回收站中的素材',409);
        $paths[rawurldecode($items[$id]['src'])]=$id;
    }
    $lookup=array_flip($paths);
    $root=__DIR__.'/../data';
    $blocked=materialReferences($root.'/wall-data.json',$paths,$lookup);
    $reasons=array_fill_keys(array_keys($blocked),'当前项目');
    foreach (['backups','backups/trash'] as $dir) {
        $folder=$root.'/'.$dir;
        if (!is_dir($folder)) continue;
        $files=scandir($folder);
        if ($files===false) failMaterial('无法读取备份目录',409);
        foreach ($files as $name) {
            if (!preg_match('/^wall-data-.*\.json$/D',$name)) continue;
            foreach (materialReferences($folder.'/'.$name,$paths,$lookup) as $id=>$_)
                $reasons[$id] ??= '备份 '.$name;
        }
    }
    foreach ($paths as $relative=>$id) {
        if (!empty($db['shared'][$id]['protected'])) $reasons[$id]='已保护';
        if (isset($reasons[$id])) continue;
        $file=__DIR__.'/../'.$relative;
        $temp=dirname($file).'/.purge-'.bin2hex(random_bytes(16));
        if (!rename($file,$temp)) failMaterial('无法删除素材，请检查目录权限',500);
        $staged[$file]=$temp;
        unset($db['shared'][$id]);
        foreach (array_keys($db['users']??[]) as $uid) unset($db['users'][$uid][$id]);
    }
    return $reasons;
}
