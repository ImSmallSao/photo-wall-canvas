<?php
header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

require_once __DIR__ . '/wall-storage.php';
session_start();
if (empty($_SESSION['user'])) {
    http_response_code(401);
    echo json_encode(['error' => 'Unauthorized']);
    exit;
}

$dataFile = __DIR__ . '/../data/wall-data.json';

// 确保 data 目录存在
$dataDir = dirname($dataFile);
if (!is_dir($dataDir)) {
    mkdir($dataDir, 0755, true);
}

function readCurrentData($dataFile) {
    if (file_exists($dataFile)) {
        $content = file_get_contents($dataFile);
        if ($content !== false && $content !== '') {
            $data = json_decode($content, true);
            if (is_array($data['walls'] ?? null)) {
                // 向后兼容：旧数据没有 version 字段时自动初始化
                if (!isset($data['version'])) {
                    $data['version'] = 1;
                }
                // 向后兼容：旧数据没有 wallVersions 字段时自动初始化
                if (!isset($data['wallVersions'])) {
                    $data['wallVersions'] = [];
                }

                return $data;
            }
        }
    }
    if (file_exists($dataFile)) {
        http_response_code(500);
        exit('{"error":"Cannot read wall data"}');
    }
    return ['walls' => [], 'currentWallId' => null, 'appState' => null, 'version' => 1, 'wallVersions' => []];
}

// GET - 读取数据
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $data = readCurrentData($dataFile);
    $serverVersion = isset($data['version']) ? (int)$data['version'] : 1;

    // 增量轮询：客户端提供 sinceVersion，若与服务器一致则返回 204（无变化）
    $sinceVersion = isset($_GET['sinceVersion']) ? (int)$_GET['sinceVersion'] : null;
    if ($sinceVersion !== null && $sinceVersion === $serverVersion) {
        http_response_code(204);
        exit;
    }

    // 若提供 wallId，只返回该墙的数据子集（减少带宽）
    $wallId = isset($_GET['wallId']) ? $_GET['wallId'] : null;
    if ($wallId !== null) {
        $targetWall = null;
        foreach ($data['walls'] as $wall) {
            if (isset($wall['id']) && $wall['id'] === $wallId) {
                $targetWall = $wall;
                break;
            }
        }
        if ($targetWall !== null) {
            $wallVersions = $data['wallVersions'] ?? [];
            $currentWallVersion = $wallVersions[$wallId] ?? 0;

            // 增量轮询：客户端提供 sinceWallVersion，若与服务器一致则返回 204
            $sinceWallVersion = isset($_GET['sinceWallVersion']) ? (int)$_GET['sinceWallVersion'] : null;
            if ($sinceWallVersion !== null && $sinceWallVersion === $currentWallVersion) {
                http_response_code(204);
                exit;
            }

            echo json_encode([
                'version' => $serverVersion,
                'wallVersion' => $currentWallVersion,
                'wall' => $targetWall
            ], JSON_UNESCAPED_UNICODE);
            exit;
        }
        // 墙不存在时返回 404
        http_response_code(404);
        echo json_encode(['error' => 'Wall not found'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    // 默认：返回全量数据
    header('X-Wall-Patch: pages-v1');
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

// POST - 保存数据
if (in_array($_SERVER['REQUEST_METHOD'], ['POST', 'PATCH'], true)) {
    // 限制请求体大小，防止恶意超大 JSON 导致内存耗尽
    $contentLength = isset($_SERVER['CONTENT_LENGTH']) ? (int)$_SERVER['CONTENT_LENGTH'] : 0;
    $maxBodySize = 50 * 1024 * 1024; // 50MB
    if ($contentLength > $maxBodySize) {
        http_response_code(413);
        echo json_encode(['error' => '请求体过大'], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $input = file_get_contents('php://input');
    if (strlen($input) > $maxBodySize) {
        http_response_code(413);
        echo json_encode(['error' => '请求体过大'], JSON_UNESCAPED_UNICODE);
        exit;
    }
    $data = json_decode($input, true);

    if (!is_array($data['walls'] ?? null) || !array_is_list($data['walls'])) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid JSON']);
        exit;
    }

    if ($_SERVER['REQUEST_METHOD'] === 'PATCH' && ($data['partial'] ?? null) !== true) {
        http_response_code(400);
        exit('{"error":"Expected a partial update"}');
    }
    $clientVersion = isset($data['version']) ? (int)$data['version'] : 0;

    // 读取服务器当前数据并校验版本号
    $storeLock = lockWallStore($dataFile);
    $currentData = readCurrentData($dataFile);
    $serverVersion = isset($currentData['version']) ? (int)$currentData['version'] : 1;

    if ($clientVersion !== $serverVersion) {
        http_response_code(409);
        // 关键：冲突响应中不返回完整数据，避免潜在数据泄露
        echo json_encode([
            'error' => 'Conflict',
            'message' => '数据已被其他人修改，请刷新后重试',
            'serverVersion' => $serverVersion,
            'clientVersion' => $clientVersion
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }

    // Partial writes replace existing walls only. Changes to the wall list require a full save.
    if (($data['partial'] ?? false) === true) {
        $updates = [];
        foreach ($data['walls'] as $wall) {
            $key = $wall['id'] ?? null;
            if ((!is_string($key) && !is_int($key)) || isset($updates[$key])) {
                http_response_code(400);
                exit('{"error":"Invalid patch"}');
            }
            $updates[$key] = $wall;
        }
        $data['walls'] = $currentData['walls'];
        foreach ($data['walls'] as $index => $existing) {
            $key = $existing['id'];
            if (isset($updates[$key])) {
                $update = $updates[$key];
                if (array_key_exists('pageUpdates', $update)) {
                    $edits = $update['pageUpdates'];
                    $pages = $existing['pages'] ?? [];
                    $positions = array_flip(array_column($pages, 'id'));
                    $active = $update['currentPageId'] ?? null;
                    if (!is_array($edits) || !array_is_list($edits) || count($positions) !== count($pages)
                        || (!is_string($active) && !is_int($active)) || !isset($positions[$active])) {
                        http_response_code(400);
                        exit('{"error":"Invalid page patch"}');
                    }
                    foreach ($edits as $page) {
                        $id = $page['id'] ?? null;
                        if ((!is_string($id) && !is_int($id)) || !isset($positions[$id])
                            || !is_array($page['photos'] ?? null) || !is_array($page['nodes'] ?? null)
                            || !is_array($page['connections'] ?? null)) {
                            http_response_code(400);
                            exit('{"error":"Invalid or repeated page"}');
                        }
                        $pages[$positions[$id]] = $page;
                        unset($positions[$id]);
                    }
                    $existing['pages'] = $pages;
                    $existing['currentPageId'] = $active;
                    $update = $existing;
                }
                $data['walls'][$index] = $update;
                unset($updates[$key]);
            }
        }
        if ($updates) {
            http_response_code(400);
            exit('{"error":"Unknown wall"}');
        }
        unset($data['partial']);
    }

    // 版本号一致，递增保存
    $data['version'] = $serverVersion + 1;

    $old = array_column($currentData['walls'], null, 'id');
    $data['wallVersions'] = [];
    foreach ($data['walls'] as $wall) {
        $id = $wall['id'] ?? null;
        if ((isset($wall['pages']) && !is_array($wall['pages'])) || (!is_string($id) && !is_int($id)) || isset($data['wallVersions'][$id])) {
            http_response_code(400);
            exit('{"error":"Invalid wall id"}');
        }
        $data['wallVersions'][$id] = ($old[$id] ?? null) === $wall
            ? ($currentData['wallVersions'][$id] ?? 0) : $data['version'];
    }
    if (!snapshotWallStore($dataFile, $currentData, $data) || !replaceWallStore($dataFile, $data)) {
        http_response_code(500);
        exit('{"error":"Failed to save data"}');
    }

    echo json_encode(['success' => true, 'wallVersions' => $data['wallVersions'], 'version' => $data['version'], 'savedAt' => date('c')]);
    exit;
}

// 其他方法不支持
http_response_code(405);
echo json_encode(['error' => 'Method not allowed']);
