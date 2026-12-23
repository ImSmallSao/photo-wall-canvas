<?php
header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

session_start();
if (empty($_SESSION['user'])) {
    http_response_code(401);
    echo json_encode(['error' => 'Unauthorized']);
    exit;
}

$bgmDir = __DIR__ . '/../uploads/bgm/';
if (!is_dir($bgmDir)) {
    mkdir($bgmDir, 0755, true);
}
$admin = ($_SESSION['user']['role'] ?? '') === 'admin';
session_write_close();
$trashDir = $bgmDir . '.trash/';
$lock = fopen(__DIR__.'/../data/bgm.lock','c');
if (!$lock || !flock($lock,$_SERVER['REQUEST_METHOD']==='GET'?LOCK_SH:LOCK_EX)) {
    http_response_code(503);
    exit('{"error":"音乐库繁忙"}');
}
function musicResponse($extra=[]) {
    global $admin,$bgmDir,$trashDir;
    clearstatcache();
    echo json_encode($extra+['success'=>true,'files'=>getBgmList($bgmDir),
        'trash'=>$admin ? array_column(getBgmList($trashDir),'name') : []],JSON_UNESCAPED_UNICODE);
    exit;
}

// 获取 BGM 文件列表
function getBgmList($bgmDir) {
    $files = [];
    if (is_dir($bgmDir)) {
        $iterator = new DirectoryIterator($bgmDir);
        foreach ($iterator as $file) {
            if (!$file->isLink() && $file->isFile() && in_array(strtolower($file->getExtension()), ['mp3', 'wav', 'ogg', 'm4a', 'flac'])) {
                $files[] = [
                    'id' => $file->getInode().'-'.$file->getMTime().'-'.$file->getSize(),
                    'name' => $file->getFilename(),
                    'url' => 'uploads/bgm/' . rawurlencode($file->getFilename()),
                    'size' => $file->getSize(),
                    'mtime' => $file->getMTime()
                ];
            }
        }
    }
    usort($files, function($a, $b) {
        return $b['mtime'] <=> $a['mtime'] ?: strnatcasecmp($a['name'],$b['name']);
    });
    return $files;
}

// GET - 列出 BGM 文件
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    musicResponse();
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if (empty($_FILES['bgm'])) {
        if (!$admin) {
            http_response_code(403);
            exit('{"error":"只有管理员可管理共享音乐"}');
        }
        $data=json_decode(file_get_contents('php://input'),true);
        $action=$data['action'] ?? '';
        $name=$data['oldName'] ?? $data['filename'] ?? '';
        $from=$action==='restore'?$trashDir:$bgmDir;
        if (!in_array($action,['delete','restore','rename'],true) ||
            !in_array($name,array_column(getBgmList($from),'name'),true)) {
            http_response_code(404);
            exit('{"error":"曲目不存在，请刷新音乐库"}');
        }
        $to=$action==='delete'?$trashDir:$bgmDir;
        if (!is_dir($to) && !mkdir($to,0755,true)) exit('{"error":"无法创建音乐回收站"}');
        $ext=pathinfo($name,PATHINFO_EXTENSION);
        $base=pathinfo($name,PATHINFO_FILENAME);
        $target=$name;
        if ($action==='rename') {
            $target=trim($data['newName'] ?? '');
            if (!$target || basename($target)!==$target || preg_match('/[<>\\\\\\x00-\\x1f]/',$target) ||
                strtolower(pathinfo($target,PATHINFO_EXTENSION))!==strtolower($ext)) {
                http_response_code(400);
                exit('{"error":"文件名无效或扩展名改变"}');
            }
            if (file_exists($to.$target)) exit('{"error":"文件名已存在"}');
        } else {
            for ($n=1; file_exists($to.$target); $n++) $target=$base.'_'.$n.'.'.$ext;
        }
        if (!rename($from.$name,$to.$target)) exit('{"error":"移动音乐文件失败"}');
        musicResponse(['name'=>$target]);
    }

    // 文件上传（multipart/form-data）
    if (!empty($_FILES['bgm'])) {
        $file = $_FILES['bgm'];

        // 检查上传错误码
        if ($file['error'] !== UPLOAD_ERR_OK) {
            $errorMap = [
                UPLOAD_ERR_INI_SIZE => '文件超过服务器限制 (upload_max_filesize)',
                UPLOAD_ERR_FORM_SIZE => '文件超过表单限制',
                UPLOAD_ERR_PARTIAL => '文件仅部分上传',
                UPLOAD_ERR_NO_FILE => '没有文件被上传',
                UPLOAD_ERR_NO_TMP_DIR => '服务器缺少临时目录',
                UPLOAD_ERR_CANT_WRITE => '服务器写入失败',
                UPLOAD_ERR_EXTENSION => '上传被扩展程序阻止',
            ];
            $msg = $errorMap[$file['error']] ?? '上传失败 (code: ' . $file['error'] . ')';
            http_response_code(400);
            echo json_encode(['error' => $msg]);
            exit;
        }

        // 检查临时文件是否存在
        if (empty($file['tmp_name']) || !is_uploaded_file($file['tmp_name'])) {
            http_response_code(400);
            echo json_encode(['error' => '上传文件无效']);
            exit;
        }

        $ext = strtolower(pathinfo($file['name'], PATHINFO_EXTENSION));
        if (!in_array($ext, ['mp3', 'wav', 'ogg', 'm4a', 'flac'])) {
            http_response_code(400);
            echo json_encode(['error' => '不支持的文件格式，允许: mp3, wav, ogg, m4a, flac']);
            exit;
        }

        $filename = preg_replace('/[\/\\\\<>:"|?*\x00-\x1f]/', '_', basename($file['name']));
        $base = pathinfo($filename, PATHINFO_FILENAME);
        $ext = pathinfo($filename, PATHINFO_EXTENSION);
        $counter = 1;
        $finalName = $filename;
        while (file_exists($bgmDir . $finalName)) {
            $finalName = $base . '_' . $counter . '.' . $ext;
            $counter++;
        }

        if (!is_writable($bgmDir)) {
            http_response_code(500);
            echo json_encode(['error' => '服务器目录不可写: ' . $bgmDir]);
            exit;
        }

        if (move_uploaded_file($file['tmp_name'], $bgmDir . $finalName)) {
            musicResponse(['file'=>['name'=>$finalName,'url'=>'uploads/bgm/'.rawurlencode($finalName),
                'size'=>filesize($bgmDir.$finalName),'mtime'=>filemtime($bgmDir.$finalName)]]);
        }

        http_response_code(500);
        echo json_encode(['error' => '保存文件失败，请检查目录权限']);
        exit;
    }

    http_response_code(400);
    echo json_encode(['error' => '无效的请求']);
    exit;
}

http_response_code(405);
echo json_encode(['error' => 'Method not allowed']);
