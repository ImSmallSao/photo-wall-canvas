<?php
header('Content-Type: application/json');

session_start();
if (empty($_SESSION['user'])) {
    http_response_code(401);
    echo json_encode(['success' => false, 'error' => 'Unauthorized']);
    exit;
}

$baseDir = __DIR__ . '/../image';
if (!is_dir($baseDir)) {
    mkdir($baseDir, 0755, true);
}

$method = $_SERVER['REQUEST_METHOD'];

function sanitizeName($name) {
    $name = basename($name);
    // 保留中文、字母、数字、下划线、连字符、空格
    $name = preg_replace('/[^\x{4e00}-\x{9fa5}a-zA-Z0-9_\-\s]/u', '', $name);
    $name = trim($name);
    return $name;
}

function isUnderBase($path, $base) {
    $real = realpath($path);
    $realBase = realpath($base);
    return $real !== false && strpos($real, $realBase) === 0;
}

function checkMaterialFolder($name) {
    $metaFile = __DIR__.'/../data/materials.php';
    if (!is_file($metaFile)) return;
    $meta = json_decode(explode("\n",file_get_contents($metaFile),2)[1] ?? '',true);
    if (!is_array($meta) || isset($meta['deletedCategories'][$name]) || in_array($name,array_column($meta['shared'] ?? [],'category'),true)) {
        echo json_encode(['success'=>false,'error'=>'分类中仍有素材或无法检查引用']);
        exit;
    }
}

if ($method === 'POST') {
    $input = json_decode(file_get_contents('php://input'), true);
    $name = sanitizeName($input['name'] ?? '');

    if ($name === '') {
        echo json_encode(['success' => false, 'error' => '文件夹名称不能为空']);
        exit;
    }

    $targetDir = $baseDir . '/' . $name;
    $metaFile=__DIR__.'/../data/materials.php';
    if (is_file($metaFile)) {
        $meta=json_decode(explode("\n",file_get_contents($metaFile),2)[1] ?? '',true);
        if (isset($meta['deletedCategories'][$name])) exit('{"success":false,"error":"同名分类在回收站中，请先还原"}');
    }

    if (is_dir($targetDir)) {
        echo json_encode(['success' => false, 'error' => '文件夹已存在']);
        exit;
    }

    if (!mkdir($targetDir, 0755, true)) {
        $err = error_get_last();
        $msg = '创建文件夹失败';
        if (!is_writable($baseDir)) {
            $msg = '创建文件夹失败：image/ 目录无写入权限，请联系管理员修改权限';
        } elseif ($err) {
            $msg = '创建文件夹失败：' . $err['message'];
        }
        echo json_encode(['success' => false, 'error' => $msg]);
        exit;
    }

    echo json_encode(['success' => true, 'name' => $name]);
    exit;
}

if ($method === 'DELETE') {
    // Older clients use the folder route. Apply the same reversible operation.
    $folderRequest=json_decode(file_get_contents('php://input'),true);
    $materialAction=['key'=>'deleteCategory','value'=>$folderRequest['name'] ?? null];
    session_write_close();
    require __DIR__.'/list-decorations.php';
    exit;
}

if ($method === 'PATCH') {
    $input = json_decode(file_get_contents('php://input'), true);
    $oldName = sanitizeName($input['oldName'] ?? '');
    $newName = sanitizeName($input['newName'] ?? '');

    if ($oldName === '' || $newName === '') {
        echo json_encode(['success' => false, 'error' => '文件夹名称不能为空']);
        exit;
    }

    $oldDir = $baseDir . '/' . $oldName;
    $newDir = $baseDir . '/' . $newName;

    if (!is_dir($oldDir) || !isUnderBase($oldDir, $baseDir)) {
        echo json_encode(['success' => false, 'error' => '原文件夹不存在']);
        exit;
    }

    if (is_dir($newDir)) {
        echo json_encode(['success' => false, 'error' => '目标文件夹已存在']);
        exit;
    }

    checkMaterialFolder($oldName);
    if (array_diff(scandir($oldDir),['.','..'])) {
        echo json_encode(['success'=>false,'error'=>'请在资源中心新建分类并移动素材，避免旧作品丢失引用']);
        exit;
    }
    if (!rename($oldDir, $newDir)) {
        echo json_encode(['success' => false, 'error' => '重命名失败']);
        exit;
    }

    echo json_encode(['success' => true, 'name' => $newName]);
    exit;
}

echo json_encode(['success' => false, 'error' => '不支持的方法']);
