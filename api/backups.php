<?php
require_once __DIR__ . '/wall-storage.php';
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

$dataFile = __DIR__ . '/../data/wall-data.json';
$backupDir = __DIR__ . '/../data/backups';
$trashDir = $backupDir . '/trash';

// 确保备份目录存在
if (!is_dir($backupDir)) {
    mkdir($backupDir, 0755, true);
}
if (!is_dir($trashDir)) {
    mkdir($trashDir, 0755, true);
}

function listBackups($dir) {
    $allFiles = glob($dir . '/wall-data-*.json');
    $backups = [];

    foreach ($allFiles as $file) {
        $basename = basename($file);
        $size = filesize($file);
        $time = filemtime($file);

        // 判断类型
        $type = 'auto';
        if (strpos($basename, 'MARKED') !== false) {
            $type = 'marked';
        }

        $backups[] = [
            'filename' => $basename,
            'size' => $size,
            'timestamp' => $time,
            'date' => date('Y-m-d H:i:s', $time),
            'type' => $type
        ];
    }

    // 按时间倒序排列，最新的在前面
    usort($backups, function ($a, $b) {
        return $b['timestamp'] <=> $a['timestamp'];
    });

    return $backups;
}

// GET - 列出所有备份或回收站
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $isTrash = isset($_GET['trash']) && $_GET['trash'] === '1';
    $dir = $isTrash ? $trashDir : $backupDir;
    $backups = listBackups($dir);

    echo json_encode(['success' => true, 'backups' => $backups]);
    exit;
}

// POST - 恢复、删除、标记版本、移到回收站、彻底删除
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $input = json_decode(file_get_contents('php://input'), true);
    if ($input === null) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid JSON']);
        exit;
    }

    $action = $input['action'] ?? '';
    // Keep the backup inventory stable during permanent material deletion.
    $storeLock = lockWallStore($dataFile);

    // 恢复备份（从备份目录恢复到主数据）
    if ($action === 'restore') {
        $filename = basename($input['filename'] ?? '');
        if ($filename === '' || !preg_match('/^wall-data-/', $filename)) {
            http_response_code(400);
            echo json_encode(['error' => 'Invalid filename']);
            exit;
        }

        $source = $backupDir . '/' . $filename;
        if (!file_exists($source)) {
            http_response_code(404);
            echo json_encode(['error' => 'Backup not found']);
            exit;
        }

        $restore = json_decode(file_get_contents($source), true);
        if (!is_array($restore['walls'] ?? null)) {
            http_response_code(400);
            exit('{"error":"Invalid backup"}');
        }
        $current = file_exists($dataFile) ? json_decode(file_get_contents($dataFile), true) : [];
        $restore['version'] = max($current['version'] ?? 1, $restore['version'] ?? 1) + 1;
        $restore['wallVersions'] = array_fill_keys(array_column($restore['walls'], 'id'), $restore['version']);
        // 恢复前先备份当前文件（如果存在）
        if (file_exists($dataFile) && filesize($dataFile) > 0) {
            $preRestoreBackup = $backupDir . '/wall-data-' . date('Ymd-His') . '-' . uniqid() . '.json';
            if (!copy($dataFile, $preRestoreBackup)) {
                http_response_code(500);
                exit('{"error":"Backup failed"}');
            }
        }

        if (!replaceWallStore($dataFile, $restore)) {
            http_response_code(500);
            echo json_encode(['error' => 'Failed to restore backup']);
            exit;
        }

        echo json_encode(['success' => true, 'restoredAt' => date('c')]);
        exit;
    }

    // 移到回收站（软删除）
    if ($action === 'trash') {
        $filename = basename($input['filename'] ?? '');
        if ($filename === '' || !preg_match('/^wall-data-/', $filename)) {
            http_response_code(400);
            echo json_encode(['error' => 'Invalid filename']);
            exit;
        }

        $source = $backupDir . '/' . $filename;
        if (!file_exists($source)) {
            http_response_code(404);
            echo json_encode(['error' => 'Backup not found']);
            exit;
        }

        $target = $trashDir . '/' . $filename;
        if (!rename($source, $target)) {
            http_response_code(500);
            echo json_encode(['error' => 'Failed to move to trash']);
            exit;
        }

        echo json_encode(['success' => true]);
        exit;
    }

    // 从回收站恢复
    if ($action === 'restoreFromTrash') {
        $filename = basename($input['filename'] ?? '');
        if ($filename === '' || !preg_match('/^wall-data-/', $filename)) {
            http_response_code(400);
            echo json_encode(['error' => 'Invalid filename']);
            exit;
        }

        $source = $trashDir . '/' . $filename;
        if (!file_exists($source)) {
            http_response_code(404);
            echo json_encode(['error' => 'Backup not found in trash']);
            exit;
        }

        $target = $backupDir . '/' . $filename;
        // 如果目标已存在，追加时间戳避免冲突
        if (file_exists($target)) {
            $info = pathinfo($filename);
            $target = $backupDir . '/' . $info['filename'] . '-restored-' . date('Ymd-His') . '.' . $info['extension'];
        }

        if (!rename($source, $target)) {
            http_response_code(500);
            echo json_encode(['error' => 'Failed to restore from trash']);
            exit;
        }

        echo json_encode(['success' => true]);
        exit;
    }

    // 彻底删除
    if ($action === 'permanentDelete') {
        $filename = basename($input['filename'] ?? '');
        if ($filename === '' || !preg_match('/^wall-data-/', $filename)) {
            http_response_code(400);
            echo json_encode(['error' => 'Invalid filename']);
            exit;
        }

        $target = $trashDir . '/' . $filename;
        if (!file_exists($target)) {
            http_response_code(404);
            echo json_encode(['error' => 'Backup not found in trash']);
            exit;
        }

        if (!unlink($target)) {
            http_response_code(500);
            echo json_encode(['error' => 'Failed to delete backup permanently']);
            exit;
        }

        echo json_encode(['success' => true]);
        exit;
    }

    // 标记当前版本
    if ($action === 'mark') {
        $name = trim($input['name'] ?? '');
        if ($name === '') {
            http_response_code(400);
            echo json_encode(['error' => 'Name is required']);
            exit;
        }

        // 清理名称中的非法字符
        $name = preg_replace('/[^\w\x{4e00}-\x{9fff}-]/u', '_', $name);
        if ($name === '') {
            $name = 'marked';
        }

        if (!file_exists($dataFile) || filesize($dataFile) === 0) {
            http_response_code(404);
            echo json_encode(['error' => 'No data to mark']);
            exit;
        }

        $markedFile = $backupDir . '/wall-data-MARKED-' . $name . '-' . date('Ymd-His') . '.json';
        if (!copy($dataFile, $markedFile)) {
            http_response_code(500);
            echo json_encode(['error' => 'Failed to mark version']);
            exit;
        }
        chmod($markedFile, 0644);

        // 清理旧标记版本：保留最近 5 个
        $allFiles = glob($backupDir . '/wall-data-MARKED-*.json');
        $markedFiles = [];
        foreach ($allFiles as $f) {
            $markedFiles[basename($f)] = filemtime($f);
        }
        if (count($markedFiles) > 5) {
            arsort($markedFiles);
            $toDelete = array_slice($markedFiles, 5, null, true);
            foreach (array_keys($toDelete) as $basename) {
                @unlink($backupDir . '/' . $basename);
            }
        }

        echo json_encode(['success' => true, 'filename' => basename($markedFile)]);
        exit;
    }

    http_response_code(400);
    echo json_encode(['error' => 'Unknown action']);
    exit;
}

http_response_code(405);
echo json_encode(['error' => 'Method not allowed']);
