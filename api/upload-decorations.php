<?php
header('Content-Type: application/json');

session_start();
if (empty($_SESSION['user'])) {
    http_response_code(401);
    echo json_encode(['success' => false, 'error' => 'Unauthorized']);
    exit;
}

$baseDir = __DIR__ . '/../image';
$allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp', 'image/svg+xml'];
$allowedExts  = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg'];

// 校验上传文件的真实类型，防止伪造 MIME/扩展名上传恶意文件
function validateUploadedDecoration($tmpPath, $ext) {
    $ext = strtolower($ext);
    if ($ext === 'jpeg') $ext = 'jpg';

    if ($ext === 'svg') {
        $content = @file_get_contents($tmpPath);
        return $content !== false && (strpos($content, '<svg') !== false || strpos($content, '<?xml') !== false);
    }

    $imageTypeMap = [
        'jpg'  => IMAGETYPE_JPEG,
        'jpeg' => IMAGETYPE_JPEG,
        'png'  => IMAGETYPE_PNG,
        'gif'  => IMAGETYPE_GIF,
        'webp' => IMAGETYPE_WEBP,
        'bmp'  => IMAGETYPE_BMP,
    ];

    if (isset($imageTypeMap[$ext])) {
        $detected = @exif_imagetype($tmpPath);
        return $detected === $imageTypeMap[$ext];
    }

    return false;
}

$category = $_POST['category'] ?? '';
$category = basename($category);

if ($category === '' || $category==='.' || $category==='..') {
    echo json_encode(['success' => false, 'error' => '未指定分类']);
    exit;
}

$metaPath=__DIR__.'/../data/materials.php';
$catalogLock=fopen($metaPath.'.lock','c');
if (!$catalogLock || !flock($catalogLock,LOCK_EX)) exit('{"success":false,"error":"素材库繁忙"}');
if (is_file($metaPath)) {
    $catalog=json_decode(explode("\n",file_get_contents($metaPath),2)[1] ?? '',true);
    if (!is_array($catalog) || isset($catalog['deletedCategories'][$category]))
        exit('{"success":false,"error":"分类不可用，请刷新素材库"}');
}
$targetDir = $baseDir . '/' . $category;
if (!is_dir($targetDir)) {
    echo json_encode(['success' => false, 'error' => '分类不存在']);
    exit;
}

// Normalize files array
$files = [];
foreach ($_FILES as $key => $file) {
    if (is_array($file['tmp_name'])) {
        $count = count($file['tmp_name']);
        for ($i = 0; $i < $count; $i++) {
            $files[] = [
                'name'     => $file['name'][$i],
                'type'     => $file['type'][$i],
                'tmp_name' => $file['tmp_name'][$i],
                'error'    => $file['error'][$i],
                'size'     => $file['size'][$i]
            ];
        }
    } else {
        $files[] = $file;
    }
}

if (empty($files)) {
    echo json_encode(['success' => false, 'error' => '未收到文件']);
    exit;
}

function getUniqueFileName($dir, $name) {
    $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
    $base = pathinfo($name, PATHINFO_FILENAME);
    $target = $dir . '/' . $name;
    if (!file_exists($target)) return $name;
    $i = 1;
    while (true) {
        $candidate = $base . '_' . $i . '.' . $ext;
        if (!file_exists($dir . '/' . $candidate)) return $candidate;
        $i++;
        if ($i > 1000) return md5($name . microtime(true)) . '.' . $ext;
    }
}

$uploaded = [];
$failed = [];

foreach ($files as $file) {
    if ($file['error'] !== UPLOAD_ERR_OK) {
        $errorMsg = '上传失败';
        switch ($file['error']) {
            case UPLOAD_ERR_INI_SIZE:
            case UPLOAD_ERR_FORM_SIZE:
                $errorMsg = '文件大小超出限制'; break;
            case UPLOAD_ERR_PARTIAL:
                $errorMsg = '文件仅上传了一部分'; break;
            case UPLOAD_ERR_NO_FILE:
                $errorMsg = '没有文件被上传'; break;
        }
        $failed[] = ['name' => $file['name'] ?? '未知文件', 'error' => $errorMsg];
        continue;
    }

    if (!is_uploaded_file($file['tmp_name'])) {
        $failed[] = ['name' => $file['name'], 'error' => '非法上传文件'];
        continue;
    }

    $ext = strtolower(pathinfo($file['name'], PATHINFO_EXTENSION));
    if ($ext === 'jpeg') $ext = 'jpg';

    if (!in_array($ext, $allowedExts)) {
        $failed[] = ['name' => $file['name'], 'error' => '不支持的文件扩展名: .' . $ext];
        continue;
    }

    if (!validateUploadedDecoration($file['tmp_name'], $ext)) {
        $failed[] = ['name' => $file['name'], 'error' => '文件内容与实际扩展名不符或不是有效的图片/SVG文件'];
        continue;
    }

    $uniqueName = getUniqueFileName($targetDir, $file['name']);
    $destPath = $targetDir . '/' . $uniqueName;

    if (!move_uploaded_file($file['tmp_name'], $destPath)) {
        $failed[] = ['name' => $file['name'], 'error' => '保存失败'];
        continue;
    }

    $uploaded[] = [
        'file' => $uniqueName,
        'src' => 'image/' . rawurlencode($category) . '/' . rawurlencode($uniqueName),
        'thumbUrl' => 'api/decoration-thumb.php?cat=' . rawurlencode($category) . '&file=' . rawurlencode($uniqueName) . '&size=150',
        'mediumUrl' => 'api/decoration-thumb.php?cat=' . rawurlencode($category) . '&file=' . rawurlencode($uniqueName) . '&size=800'
    ];
}

$response = ['success' => true, 'uploaded' => $uploaded, 'failed' => $failed];
if (count($uploaded) === 0 && count($failed) > 0) {
    $response['success'] = false;
    $response['error'] = '所有文件上传失败';
}

echo json_encode($response, JSON_UNESCAPED_UNICODE);
